/**
 * CS-05 导入分片提交的验收（fix-spec/wave-c2.md §C2-1 A1/A2/A3/A4/A6 + 测试策略三条）。
 *
 * 观测面一律是**计数式**（事务调用次数 / 单事务内语句条数 / 直查表行数）——
 * RULE 明禁「拿墙钟卡线」，也明禁 `spyListBySession` 这类「读口一换就静默失效」
 * 的观测面。旧形态（整批一条事务）在同样断言下事务数是 3（段 B0 + 一条大事务 +
 * 段 R），本文件全部用例在旧形态下必红 ⇒ 有牙。
 *
 * 统一路径模型：zip 条目 logical = targetDir（项目 workplace 根）拼接的绝对路径。
 *
 * @module test/vfs/vfs-import-shard
 */

import {  DefaultVfsZipIoService  } from "../../src/api/service/vfs/impl/vfs-zip-io.service.js";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  AppErrorOps  } from "../../src/internal/errors/app-error.js";
import {  isVfsError  } from "../../src/internal/errors/guards.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  VfsZipBuild  } from "../../src/internal/domain/component/zip/vfs-zip-build.js";
import {  ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK  } from "../../src/internal/domain/component/vfs/vfs-import-chunk.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";

import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import type { VfsService } from "@novel-master/core/vfs";
import {  openNovelMasterTestConnection, type NovelMasterTestContext  } from "../helpers/novel-master.js";
import {  testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  probeTransactions, type TransactionProbe  } from "../helpers/transaction-probe.js";
import {  LogFactory  } from "@novel-master/core/log";
import type { LogRecord } from "@novel-master/core/log";

/** 分片大小上界（与实现共用常量，防止测试悄悄跟实现漂移）。 */
const CHUNK = ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK;

/** 单个文件在一条分片事务内的语句条数上界（findByPath ×2 + 落 entry/blob/revision）。 */
const STATEMENTS_PER_FILE_UPPER_BOUND = 15;

function pad(n: number): string {
    return String(n).padStart(4, "0");
}

function filesMap(count: number, prefix = "f"): Map<string, string> {
    const map = new Map<string, string>();
    for (let i = 0; i < count; i++) {
        map.set(`${prefix}${pad(i)}.md`, `body-${prefix}-${i}-正文`);
    }
    return map;
}

function countSql(probe: TransactionProbe, txIndex: number, needle: string): number {
    return probe
        .statementsInTransaction(txIndex)
        .filter((s) => s.sql.includes(needle)).length;
}

describe("CS-05 导入分片提交（vfs-zip-io）", () => {
    let ctx: NovelMasterTestContext;
    let conn: TdbcConnection;
    let probe: TransactionProbe;

    const singleTree = (): VfsService => new DefaultVfsService(new SqliteVfsEntryRepository(conn));

    before(async () => {
        ctx = await openNovelMasterTestConnection();
        const probed = probeTransactions(ctx.conn);
        conn = probed.conn;
        probe = probed.probe;
    });

    after(async () => {
        await ctx.conn.close();
    });

    it("A1: 450 文件 = 段 B0 ×1 + 文件片 ×3 + 段 R ×1，恰好 5 条事务", async () => {
        const project = unwrap(await ctx.projects.create(`P-a1-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        // 先种一个文件把父链目录行建出（新装库无 /projects 行），让段 B0 只需
        // 保证目标目录行自身存在（已存在 ⇒ 不发 INSERT）；种子文件由 B0 删前缀清掉。
        await ctx.projectVfs(root).write(`${root}/seed.md`, "old");

        probe.reset();
        // 钉住每片 200：耗时自适应的片边界会漂移，这里要恰好 3 片 + 5 条事务。
        await new DefaultVfsZipIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv, testHook: { fixedShardSize: CHUNK } }).import(
            VfsZipBuild.build(filesMap(450)),
            { confirmed: true, directoryPath: root }
        );

        // 牙齿：旧形态（整批一条事务）这里是 3；中间那片数随 CHUNK 改而变。
        assert.equal(probe.transactionCount, 5);
        assert.equal(
            Math.ceil(450 / CHUNK),
            3,
            "450 / 200 必须是 3 片（分片大小常量被改也会红）"
        );
        // 段 B0（索引 0）不写文件行：只有删前缀 + 目标目录行补种（≤1 条 INSERT INTO vfs_entry）。
        assert.ok(
            countSql(probe, 0, "INSERT INTO vfs_entry") <= 1,
            "段 B0 只允许补目标目录行（无显式目录条目时恰 1 条）"
        );
        // 段 R（最后一条索引）只碰 workplace_dir_rule，不写 vfs 表。
        const last = probe.transactionCount - 1;
        assert.equal(countSql(probe, last, "INSERT INTO vfs_entry"), 0);
    });

    it("A2: 450 个文件全部落 revision（每文件恰好一条版本行）", async () => {
        const project = unwrap(await ctx.projects.create(`P-a2-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;

        probe.reset();
        await new DefaultVfsZipIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv }).import(
            VfsZipBuild.build(filesMap(450)),
            { confirmed: true, directoryPath: root }
        );

        // 批量播种：同一事务内逐文件落版本行（基准号 + 序数连续取号），
        // 文件片事务的 `INSERT INTO vfs_revision` 总数 == 文件数。
        const lastTx = probe.transactionCount - 1;
        let revisionInserts = 0;
        for (let i = 1; i < lastTx; i++) {
            revisionInserts += countSql(probe, i, "INSERT INTO vfs_revision");
        }
        assert.equal(revisionInserts, 450);
        // 行数对账：450 个文件必须全部落 revision，不许漏。
        const total = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_revision
    WHERE path >= ? AND path < ?`,
            [`${root}/`, `${root}0`]
        );
        assert.equal(Number(total[0]!.n), 450);
    });

    it("A3: 分片数与落库集合/正文无关（450 文件逐条比对）", async () => {
        const project = unwrap(await ctx.projects.create(`P-a3-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const expected = filesMap(450);

        await new DefaultVfsZipIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv }).import(
            VfsZipBuild.build(expected),
            { confirmed: true, directoryPath: root }
        );

        const rows = unwrap(await new SqliteVfsEntryRepository(conn).scanContents(`${root}/`));
        const actual = new Map(rows.map((r) => [r.path, r.content]));
        assert.equal(actual.size, 450);
        for (const [path, content] of expected) {
            assert.equal(actual.get(`${root}/${path}`), content, `${path} 正文应逐字节一致`);
        }
    });

    it("A4/钩子: 第 3 片注入既有钩子 → 抛原始 Error、半棵新树被补偿、旧内容不恢复", async () => {
        const project = unwrap(await ctx.projects.create(`P-a4hook-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = singleTree();
        await vfs.write(`${root}/before.md`, "旧内容");

        const files = filesMap(450);
        // 注入路径不在首片（首片恒为前 8 个）即可，具体片序随实测耗时漂移。
        // 钩子匹配条目落库绝对路径（zip 条目 logical = targetDir 拼接）。
        const failPath = `${root}/f0200.md`;
        await assert.rejects(
            () =>
                new DefaultVfsZipIoService(conn, new SqliteVfsEntryRepository(conn), {
            sessionKkv: ctx.sessionKkv,
                    testHook: { throwOnInsertLogical: failPath },
                }).import(VfsZipBuild.build(files), { confirmed: true, directoryPath: root }),
            (e: unknown) =>
                // 测试钩子直抛分支绕过了 IMPORT_FAILED 包装 ⇒ 断言必须是原始 Error。
                e instanceof Error && e.message === "test import failure"
        );

        // 前 2 片的文件已被补偿删除（补偿挂在片失败的内层，不挂外层 catch）。
        await rejectsErr(() => vfs.read(`${root}/f0000.md`), (e: unknown) => isVfsError(e, "NOT_FOUND"));
        await rejectsErr(() => vfs.read(`${root}/f0199.md`), (e: unknown) => isVfsError(e, "NOT_FOUND"));
        // 失败片本身未落库。
        await rejectsErr(() => vfs.read(failPath), (e: unknown) => isVfsError(e, "NOT_FOUND"));
        // 旧内容**不恢复**（段 B0 已删，补偿只清半棵新树）——这是分片的既定行为损失。
        await rejectsErr(() => vfs.read(`${root}/before.md`), (e: unknown) => isVfsError(e, "NOT_FOUND"));

        // 补偿走 deletePrefix 只删 entry 行，目标前缀回「空的可重试态」；挤出的
        // 版本行成为孤儿、交 version-cleanup 回收（deletePrefix 不连带删 revision；
        // hardDelete 的同事务清无引用版本是另一条原语，补偿链不经它）。
        const leftoverEntries = await new SqliteVfsEntryRepository(conn).listEntriesUnderPrefix(root);
        assert.deepEqual(leftoverEntries, [], "补偿后 entry 层应为空（可重试态）");
    });

    it("A4/真实失败: 非钩子失败 → IMPORT_FAILED 且消息带分片进度", async () => {
        const project = unwrap(await ctx.projects.create(`P-a4real-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = singleTree();

        // 文件序：先 200 个正常文件（第 1 片），再「a.md」+「a.md/b.md」。
        // 第二片的第二条让 ParentDirs.ensure 撞上「父路径是文件行」⇒ 真实
        // 语句级失败（不是测试钩子）。
        const files = filesMap(200, "ok");
        files.set("a.md", "A");
        files.set("a.md/b.md", "B");

        // 真实失败沿 Err 返回（不再 reject）：IMPORT_FAILED 且消息带分片进度。
        // 钉住每片 200：第 1 片恰好装下 200 个正常文件，失败发生在第 2 片。
        const failed = await new DefaultVfsZipIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv, testHook: { fixedShardSize: CHUNK } }).import(
            VfsZipBuild.build(files),
            { confirmed: true, directoryPath: root }
        );
        assert.ok(!failed.ok, "真实失败应返回 Err");
        assert.ok(
            AppErrorOps.is(failed.error, "VFS_IMPORT_FAILED") &&
            (failed.error as {messageKey?: string}).messageKey === "error.vfs.import_failed.with_progress" &&
            (failed.error as {messageParams?: {committed?: number; failed_shard?: number}}).messageParams?.committed === 1 &&
            (failed.error as {messageParams?: {committed?: number; failed_shard?: number}}).messageParams?.failed_shard === 2
        );

        // 补偿照跑：目标前缀回到「空的可重试态」（目录行自身一并清掉）。
        await rejectsErr(() => vfs.read(`${root}/a.md`), (e: unknown) => isVfsError(e, "NOT_FOUND"));
        const remaining = await new SqliteVfsEntryRepository(conn).listEntriesUnderPrefix(root);
        assert.deepEqual(remaining, [], "补偿后目标前缀应为空");
    });

    it("A4/补偿自身失败: 补偿里再抛也不掩盖主错误（且不冒泡）", async () => {
        const project = unwrap(await ctx.projects.create(`P-a4comp-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;

        // 只拦补偿要删的那批新文件的 entry 删除；段 B0 删的旧文件不受影响，
        // 于是「片失败 → 补偿 → 补偿抛」这条路径被单独隔离出来。
        await ctx.conn.execute(
            `CREATE TRIGGER t_block_compensate_delete
       BEFORE DELETE ON vfs_entry
       WHEN OLD.path LIKE '${root}/f01%'
       BEGIN SELECT RAISE(ABORT, 'blocked'); END`
        );

        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        try {
            await assert.rejects(
                () =>
                    new DefaultVfsZipIoService(conn, new SqliteVfsEntryRepository(conn), {
            sessionKkv: ctx.sessionKkv,
                        testHook: { throwOnInsertLogical: `${root}/f0200.md` },
                    }).import(VfsZipBuild.build(filesMap(450)), { confirmed: true, directoryPath: root }),
                (e: unknown) =>
                    e instanceof Error && e.message === "test import failure"
            );
        } finally {
            LogFactory.restoreDefaultSink();
            await ctx.conn.execute(`DROP TRIGGER IF EXISTS t_block_compensate_delete`);
        }

        assert.ok(
            records.some((record) => record.level === "warn" && record.message.includes("import compensation failed")),
            "补偿失败必须被吞掉并记 warn"
        );
    });

    it("A6: 5000 文件 → 事务调用次数 == ceil(5000/200)+2 == 27，单事务语句数有界", async () => {
        const project = unwrap(await ctx.projects.create(`P-a6-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const files = filesMap(5000);

        probe.reset();
        // 钉住每片 200：5000 文件必须恰好 25 片。
        await new DefaultVfsZipIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv, testHook: { fixedShardSize: CHUNK } }).import(
            VfsZipBuild.build(files),
            { confirmed: true, directoryPath: root }
        );

        const expectedShards = Math.ceil(5000 / CHUNK);
        assert.equal(expectedShards, 25);
        assert.equal(
            probe.transactionCount,
            expectedShards + 2,
            "段 B0 ×1 + 文件片 ×25 + 段 R ×1"
        );

        // 单事务语句条数上界：≤ 200 × K（K = 单文件语句条数上界）。
        for (let i = 0; i < expectedShards; i++) {
            const n = probe.statementCountInTransaction(i + 1);
            assert.ok(
                n <= CHUNK * STATEMENTS_PER_FILE_UPPER_BOUND,
                `第 ${i + 1} 片事务内语句数 ${n} 越界`
            );
            assert.ok(n > 0, `第 ${i + 1} 片必须真的写了东西`);
        }

        const revisions = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_revision
    WHERE path >= ? AND path < ?`,
            [`${root}/`, `${root}0`]
        );
        assert.equal(Number(revisions[0]!.n), 5000);
    });
});
