import {  AppErrorOps  } from "../../src/internal/errors/app-error.js";
import {  Result  } from "../../src/internal/errors/either.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  DefaultVfsIoService, DefaultVfsService, type VfsService  } from "@novel-master/core/vfs";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT  } from "../../src/internal/domain/model/session-kkv/session-kkv-domains.js";
import {  DefaultVfsBatchIoService  } from "../../src/api/service/vfs/impl/vfs-batch-io.service.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK  } from "../../src/internal/domain/component/vfs/vfs-import-chunk.js";
import {  openNovelMasterTestConnection  } from "../helpers/novel-master.js";
import {  probeTransactions, type TransactionProbe  } from "../helpers/transaction-probe.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

function enc(s: string): Uint8Array {
    return new TextEncoder().encode(s);
}

/** 分片大小上界（与实现共用常量，防止测试悄悄跟实现漂移）。 */
const CHUNK = ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK;

describe("VfsBatchIoService", () => {
    it("T-B1: ingest two files into /chap keeps siblings", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);
        unwrap(await vfs.write(`${root}/keep.md`, "keep"));

        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(`${root}/chap`, [
            { kind: "file", relativePath: "a.md", bytes: enc("A") },
            { kind: "file", relativePath: "b.md", bytes: enc("B") },
        ]));
        const report = unwrap(await batch.applyBatchIngest(`${root}/chap`, plan, {
            overwriteConfirmed: false,
        }));

        assert.deepEqual(report.written.sort(), [`${root}/chap/a.md`, `${root}/chap/b.md`]);
        assert.equal(report.failed.length, 0);
        assert.equal(unwrap(await vfs.read(`${root}/keep.md`)).content, "keep");
        assert.equal(unwrap(await vfs.read(`${root}/chap/a.md`)).content, "A");
    });

    it("T-B2: conflicts without confirm → zero writes", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);
        unwrap(await vfs.write(`${root}/chap/a.md`, "old"));

        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(`${root}/chap`, [
            { kind: "file", relativePath: "a.md", bytes: enc("new") },
        ]));
        assert.equal(plan.conflicts.length, 1);
        const report = unwrap(await batch.applyBatchIngest(`${root}/chap`, plan, {
            overwriteConfirmed: false,
        }));
        assert.deepEqual(report.written, []);
        assert.ok(report.skipped.includes(`${root}/chap/a.md`));
        assert.equal(unwrap(await vfs.read(`${root}/chap/a.md`)).content, "old");
    });

    it("T-B3: invalid UTF-8 goes to skipped, not written", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);

        const bad = new Uint8Array([0xff, 0xfe, 0xfd]);
        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(root, [
            { kind: "file", relativePath: "bad.bin", bytes: bad },
            { kind: "file", relativePath: "ok.md", bytes: enc("ok") },
        ]));
        assert.ok(plan.skippedBinary.includes("bad.bin"));
        assert.equal(plan.writes.length, 1);
        const report = unwrap(await batch.applyBatchIngest(root, plan, {
            overwriteConfirmed: false,
        }));
        assert.deepEqual(report.written, [`${root}/ok.md`]);
        assert.ok(report.skipped.includes("bad.bin"));
        await rejectsErr(() => vfs.read(`${root}/bad.bin`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("T-B4: empty directory entry creates directory node", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);

        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(root, [
            { kind: "directory", relativePath: "empty" },
        ]));
        assert.deepEqual(plan.mkdirPaths, [`${root}/empty`]);
        unwrap(await batch.applyBatchIngest(root, plan, { overwriteConfirmed: false }));

        const listed = unwrap(await vfs.list(root, { recursive: false }));
        const empty = listed.find((e) => e.path === `${root}/empty`);
        assert.ok(empty);
        assert.equal(empty.kind, "directory");
    });

    it("T-B5: export plan keeps relative structure", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);
        unwrap(await vfs.write(`${root}/chap/a.md`, "A"));
        unwrap(await vfs.write(`${root}/chap/sub/b.md`, "B"));

        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchExport([`${root}/chap`]));
        const rels = plan.files.map((f) => f.relativePath).sort();
        assert.deepEqual(rels, ["a.md", "sub/b.md"]);
    });

    it("T-B10: 多选两个同名文件（不同父目录）都要进 plan", async () => {
        // 牙齿：把锚点改回 `Path.basename(logical)` 这条立刻红（files.length === 1，
        // 第二条被 seenFileRels 静默丢弃 ⇒ ZIP 少一个文件且 UI 零提示）。
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);
        unwrap(await vfs.write(`${root}/卷一/第一章.md`, "A"));
        unwrap(await vfs.write(`${root}/卷二/第一章.md`, "B"));

        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchExport([
            `${root}/卷一/第一章.md`,
            `${root}/卷二/第一章.md`,
        ]));
        const rels = plan.files.map((f) => f.relativePath);
        assert.equal(plan.files.length, 2);
        assert.equal(new Set(rels).size, 2, "两个 relativePath 必须互不相同");
        assert.deepEqual([...rels].sort(), ["卷一/第一章.md", "卷二/第一章.md"]);
    });

    it("T-B11: 单选一个文件仍导出该文件（防锚点取父目录改错）", async () => {
        // 陷阱专测：`relativePathUnderAnchor(p, p)` 按定义返回空串 ⇒ 任何「锚点用自身」
        // 的错修都会让单选文件被 `rel.length === 0` 整条丢掉。
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);
        unwrap(await vfs.write(`${root}/卷一/第一章.md`, "A"));

        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchExport([`${root}/卷一/第一章.md`]));
        assert.equal(plan.files.length, 1);
        assert.equal(plan.files[0]!.relativePath, "第一章.md");
    });

    it("T-B12: 同名冲突进入 skipped 通道", async () => {
        // 「文件 + 同名目录同选」仍会撞 rel（文件分支得 `卷一/a.md`、目录分支也得
        // `卷一/a.md`）——skipped 是**必需通道**、不是死字段。
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);
        unwrap(await vfs.write(`${root}/卷一/a.md`, "单文件"));
        unwrap(await vfs.write(`${root}/卷一/子/b.md`, "目录里的"));

        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchExport([
            // 单文件在前 ⇒ 它先占住 `卷一/a.md`；随后目录分支再产出同 rel ⇒ 撞名
            `${root}/卷一/a.md`,
            `${root}/卷一`,
        ]));
        const rels = plan.files.map((f) => f.relativePath);
        assert.equal(new Set(rels).size, rels.length, "plan.files 不得含重复项");
        assert.equal((plan.skipped ?? []).length, 1, "被去重的那条必须进 skipped");
        assert.equal(plan.skipped![0]!.logicalPath, `${root}/卷一/a.md`);
        assert.equal(plan.skipped![0]!.reason, "DUPLICATE_RELATIVE_PATH");
    });

    // CS-05 分片提交后的失败语义：**已提交分片保留、失败片回滚**。
    // 用例名里的「整事务回滚」按新口径换掉——否则后来者会按名字误判语义
    // （旧形态确实是一条事务，现在是一条事务 per ≤200 文件）。
    // 「2 文件同片失败 ⇒ written=[]」是**同片**形态：第 1 片就抛，没有任何已提交片。
    it("T-B6: 同片内失败 → written 为空、失败片整体回滚", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);

        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: { throwOnWriteLogical: `${root}/chap/b.md` },
        });
        const plan = unwrap(await batch.planBatchIngest(`${root}/chap`, [
            { kind: "file", relativePath: "a.md", bytes: enc("A") },
            { kind: "file", relativePath: "b.md", bytes: enc("B") },
        ]));
        const report = unwrap(await batch.applyBatchIngest(`${root}/chap`, plan, {
            overwriteConfirmed: false,
        }));
        assert.deepEqual(report.written, [], "失败发生在第 1 片，无已提交分片");
        assert.ok(report.failed.length >= 1);
        // failed[0].path 报的是**失败片的首个 logical**（不是真正抛错的那条）。
        assert.equal(report.failed[0]!.path, `${root}/chap/a.md`);
        await rejectsErr(() => vfs.read(`${root}/chap/a.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        await rejectsErr(() => vfs.read(`${root}/chap/b.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    // A-8 契约（主差分断言）：跨片失败时 `written` 必须**如实报告已提交分片**。
    it("T-B6b: 跨片失败 → written 等于已提交分片，failed[0].path 是失败片首个 logical", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(project.id);

        const total = 401;
        const failIndex = 200; // 第 2 片（0-based）的首个文件
        const failLogical = `${root}/chap/f${String(failIndex).padStart(4, "0")}.md`;
        // 自适应分片的片边界随实测耗时漂移 ⇒ 钉住每片 200，「前 200 个 = 第 1 片」才确定。
        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: { throwOnWriteLogical: failLogical, fixedShardSize: CHUNK },
        });
        const entries = Array.from({ length: total }, (_, i) => ({
            kind: "file" as const,
            relativePath: `f${String(i).padStart(4, "0")}.md`,
            bytes: enc(`B${i}`),
        }));
        const plan = unwrap(await batch.planBatchIngest(`${root}/chap`, entries));
        assert.equal(plan.writes.length, total);

        const report = unwrap(await batch.applyBatchIngest(`${root}/chap`, plan, {
            overwriteConfirmed: false,
        }));

        // 第 1 片 200 个全部提交 ⇒ 必须在 written 里，且顺序稳定。
        const expectedCommitted = entries
            .slice(0, 200)
            .map((e) => `${root}/chap/${e.relativePath}`);
        assert.deepEqual(report.written, expectedCommitted);
        assert.equal(report.failed.length, 1);
        assert.equal(report.failed[0]!.path, failLogical);

        // 未到失败片的文件不得出现在 written 里（反向断言）。
        for (let i = failIndex; i < total; i++) {
            assert.ok(
                !report.written.includes(`${root}/chap/f${String(i).padStart(4, "0")}.md`),
                `f${i} 未提交，不得进 written`
            );
        }
        // 第 1 片确实落库可读。
        assert.equal(unwrap(await vfs.read(expectedCommitted[0]!)).content, "B0");
        await rejectsErr(() => vfs.read(failLogical), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("T-B7: plan detects same-path file/directory type conflict", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(root, [
            { kind: "file", relativePath: "foo", bytes: enc("file") },
            { kind: "directory", relativePath: "foo" },
        ]));
        assert.equal(plan.typeConflicts.length, 1);
        assert.match(plan.typeConflicts[0]!.message, /both file and directory/);
        const report = unwrap(await batch.applyBatchIngest(root, plan, {
            overwriteConfirmed: false,
        }));
        assert.deepEqual(report.written, []);
        assert.equal(report.failed.length, 1);
    });

    it("T-B9: plan detects file-under-file type conflict", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(root, [
            { kind: "file", relativePath: "foo", bytes: enc("parent") },
            { kind: "file", relativePath: "foo/bar.txt", bytes: enc("child") },
        ]));
        assert.equal(plan.typeConflicts.length, 1);
        assert.match(plan.typeConflicts[0]!.message, /under file/);
        const report = unwrap(await batch.applyBatchIngest(root, plan, {
            overwriteConfirmed: false,
        }));
        assert.deepEqual(report.written, []);
        assert.equal(report.failed.length, 1);
    });

    it("T-B8: session writer keeps first success when second fails", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        const batch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(`${root}/chap`, [
            { kind: "file", relativePath: "a.md", bytes: enc("A") },
            { kind: "file", relativePath: "b.md", bytes: enc("B") },
        ]));

        const writtenViaWriter: string[] = [];
        const report = unwrap(await batch.applyBatchIngestWithWriter({
            sessionId: session.id,
            targetDir: `${root}/chap`,
            plan,
            options: { overwriteConfirmed: false },
            writer: {
                async mkdir() {
                    return Result.ok(undefined);
                },
                async writeFile(logical, content) {
                    if (logical.endsWith("/b.md")) {
                        throw new Error("simulated write fail");
                    }
                    unwrap(await vfs.write(logical, content, { versionCheck: false }));
                    writtenViaWriter.push(logical);
                    return Result.ok(undefined);
                },
            },
        }));

        assert.deepEqual(report.written, [`${root}/chap/a.md`]);
        assert.equal(report.failed.length, 1);
        assert.equal(unwrap(await vfs.read(`${root}/chap/a.md`)).content, "A");
        await rejectsErr(() => vfs.read(`${root}/chap/b.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.deepEqual(writtenViaWriter, [`${root}/chap/a.md`]);
    });
});

/**
 * R5：session 导入成功后清空提示词缓存（rule_snapshot + file_cache）。
 *
 * 口径「有成功写入才清」——**零写入**早退（typeConflicts / 冲突未确认 / 同片失败）不清；
 * 分片失败只要有已提交分片就清（清理排在 failedPath 早退之前）；
 * 清理是 best-effort（helper 自吞错）。与 zip / 角色卡导入的既有范式同款。
 * 统一路径模型：session 归属由 targetDir 前缀反推（变更点 12）。
 */
describe("VfsBatchIoService 导入后清 session 提示词缓存", () => {
    /** 预置两域脏数据，返回 session scope 与 kkv 上的取值函数。 */
    async function seedDirtyCaches(
        sessionId: string,
        tag: string,
    ): Promise<{ ruleKeys: string[]; fileKeys: string[] }> {
        const ctx = getNovelMasterTestContext();
        await ctx.sessionKkv.set(
            sessionId,
            SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
            `${tag}:canon`,
            "snap",
        );
        await ctx.sessionKkv.set(
            sessionId,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            `${tag}:full:/a.md`,
            "a",
        );
        return {
            ruleKeys: await ctx.sessionKkv.listKeys(
                sessionId,
                SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
            ),
            fileKeys: await ctx.sessionKkv.listKeys(
                sessionId,
                SESSION_KKV_DOMAIN_FILE_CACHE,
            ),
        };
    }

    it("T-C1: session 导入成功后两域被清空", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        const seeded = await seedDirtyCaches(session.id, "tc1");
        assert.deepEqual(seeded.ruleKeys, ["tc1:canon"]);
        assert.deepEqual(seeded.fileKeys, ["tc1:full:/a.md"]);

        const batch = new DefaultVfsBatchIoService(
            ctx.conn,
            new SqliteVfsEntryRepository(ctx.conn),
            { sessionKkv: ctx.sessionKkv },
        );
        const plan = unwrap(await batch.planBatchIngest(`${root}/导入`, [
            { kind: "file", relativePath: "a.md", bytes: enc("A") },
        ]));
        const report = unwrap(await batch.applyBatchIngest(`${root}/导入`, plan, {
            overwriteConfirmed: false,
        }));

        assert.deepEqual(report.written, [`${root}/导入/a.md`]);
        assert.equal(unwrap(await vfs.read(`${root}/导入/a.md`)).content, "A");
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            [],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            [],
        );
    });

    it("T-C2: project 导入成功后两域不动", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc2-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        // session 只用来埋脏数据：验证走 project 目标时缓存对齐门闸不触发
        const session = unwrap(await ctx.sessions.create(project.id));
        const pvfs = ctx.projectVfs(project.id);

        const seeded = await seedDirtyCaches(session.id, "tc2");
        assert.deepEqual(seeded.ruleKeys, ["tc2:canon"]);

        const batch = new DefaultVfsBatchIoService(
            ctx.conn,
            new SqliteVfsEntryRepository(ctx.conn),
            { sessionKkv: ctx.sessionKkv },
        );
        const plan = unwrap(await batch.planBatchIngest(`${root}/导入`, [
            { kind: "file", relativePath: "a.md", bytes: enc("A") },
        ]));
        const report = unwrap(await batch.applyBatchIngest(`${root}/导入`, plan, {
            overwriteConfirmed: false,
        }));

        assert.deepEqual(report.written, [`${root}/导入/a.md`]);
        assert.equal(unwrap(await pvfs.read(`${root}/导入/a.md`)).content, "A");
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            ["tc2:canon"],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            ["tc2:full:/a.md"],
        );
    });

    it("T-C3: sessionKkv 抛错时导入仍成功返回（best-effort 吞错）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc3-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        const throwingKkv = Object.assign(createMemorySessionKkv(), {
            clearDomain: async (): Promise<void> => {
                throw new Error("kkv-boom");
            },
        });
        const batch = new DefaultVfsBatchIoService(
            ctx.conn,
            new SqliteVfsEntryRepository(ctx.conn),
            { sessionKkv: throwingKkv },
        );

        const originalWarn = console.warn;
        const warnCalls: unknown[][] = [];
        console.warn = (...args: unknown[]) => {
            warnCalls.push(args);
        };
        let report:
            | Awaited<ReturnType<typeof batch.applyBatchIngest>>
            | undefined;
        try {
            const plan = unwrap(await batch.planBatchIngest(`${root}/导入`, [
                { kind: "file", relativePath: "a.md", bytes: enc("A") },
            ]));
            await assert.doesNotReject(async () => {
                report = unwrap(await batch.applyBatchIngest(`${root}/导入`, plan, {
                    overwriteConfirmed: false,
                }));
            });
        } finally {
            console.warn = originalWarn;
        }

        // 导入本体已落库；缓存对齐失败只 warn 留痕
        assert.deepEqual(report!.written, [`${root}/导入/a.md`]);
        assert.equal(unwrap(await vfs.read(`${root}/导入/a.md`)).content, "A");
        assert.ok(warnCalls.length >= 1);
    });

    it("T-C4: 冲突未确认早退不清缓存；确认覆盖成功后清理", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc4-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.write(`${root}/导入/a.md`, "old"));

        const batch = new DefaultVfsBatchIoService(
            ctx.conn,
            new SqliteVfsEntryRepository(ctx.conn),
            { sessionKkv: ctx.sessionKkv },
        );
        const plan = unwrap(await batch.planBatchIngest(`${root}/导入`, [
            { kind: "file", relativePath: "a.md", bytes: enc("new") },
        ]));
        assert.equal(plan.conflicts.length, 1);
        await seedDirtyCaches(session.id, "tc4");

        // 未确认覆盖 ⇒ 零写入早退 ⇒ 缓存不动
        const skippedReport = unwrap(await batch.applyBatchIngest(`${root}/导入`, plan, {
            overwriteConfirmed: false,
        }));
        assert.deepEqual(skippedReport.written, []);
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            ["tc4:canon"],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            ["tc4:full:/a.md"],
        );

        // 确认覆盖 ⇒ 真写入 ⇒ 两域清理
        const applied = unwrap(await batch.applyBatchIngest(`${root}/导入`, plan, {
            overwriteConfirmed: true,
        }));
        assert.deepEqual(applied.written, [`${root}/导入/a.md`]);
        assert.equal(unwrap(await vfs.read(`${root}/导入/a.md`)).content, "new");
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            [],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            [],
        );
    });

    it("T-C4b: typeConflicts 早退（零写入）两域保持脏 key 原样", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc4b-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const batch = new DefaultVfsBatchIoService(
            ctx.conn,
            new SqliteVfsEntryRepository(ctx.conn),
            { sessionKkv: ctx.sessionKkv },
        );
        // 同一相对路径既是文件又是目录 ⇒ plan 带 typeConflicts（T-B7 同款构造）。
        const plan = unwrap(await batch.planBatchIngest(`${root}/冲突`, [
            { kind: "file", relativePath: "foo", bytes: enc("file") },
            { kind: "directory", relativePath: "foo" },
        ]));
        assert.equal(plan.typeConflicts.length, 1);

        await seedDirtyCaches(session.id, "tc4b");
        const report = unwrap(await batch.applyBatchIngest(`${root}/冲突`, plan, {
            overwriteConfirmed: true,
        }));

        // 零写入 ⇒ 两域不动，脏 key 原样（这里 overwriteConfirmed=true 也不改变口径：
        // 门闸看的是 written，不是确认位）。
        assert.deepEqual(report.written, []);
        assert.equal(report.failed.length, 1);
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            ["tc4b:canon"],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            ["tc4b:full:/a.md"],
        );
    });

    it("T-C5: DefaultVfsIoService 注入 sessionKkv 后导入能清两域", async () => {
        const ctx = getNovelMasterTestContext();
        const batch = new DefaultVfsIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        // 统一路径模型下 VfsServiceFactory 退役（变更点 11/12），两端 runtime 自行
        // new DefaultVfsIoService——这里锁「sessionKkv 注入后导入能清空两域」。

        const project = unwrap(await ctx.projects.create(`P-tc5-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await seedDirtyCaches(session.id, "tc5");

        const plan = unwrap(await batch.planBatchIngest(`${root}/导入`, [
            { kind: "file", relativePath: "a.md", bytes: enc("A") },
        ]));
        const report = unwrap(await batch.applyBatchIngest(`${root}/导入`, plan, {
            overwriteConfirmed: false,
        }));

        assert.deepEqual(report.written, [`${root}/导入/a.md`]);
        assert.equal(unwrap(await vfs.read(`${root}/导入/a.md`)).content, "A");
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            [],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            [],
        );
    });

    it("T-C6: applyBatchIngestWithWriter session 写入通道 + written 非空清理", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc6-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        // 预置同名文件 ⇒ plan 带 conflict，才能造出「零写入早退」
        unwrap(await vfs.write(`${root}/导入/a.md`, "old"));

        const batch = new DefaultVfsBatchIoService(
            ctx.conn,
            new SqliteVfsEntryRepository(ctx.conn),
            { sessionKkv: ctx.sessionKkv },
        );
        const plan = unwrap(await batch.planBatchIngest(`${root}/导入`, [
            { kind: "file", relativePath: "a.md", bytes: enc("A") },
        ]));
        assert.equal(plan.conflicts.length, 1);

        // 零写入（冲突未确认早退）⇒ 不清
        await seedDirtyCaches(session.id, "tc6-early");
        const zeroWritten = unwrap(await batch.applyBatchIngestWithWriter({ sessionId: session.id, targetDir: `${root}/导入`, plan, options: { overwriteConfirmed: false }, writer: { async mkdir() { return Result.ok(undefined); }, async writeFile() { return Result.ok(undefined); } } }));
        assert.deepEqual(zeroWritten.written, []);
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            ["tc6-early:canon"],
        );

        // 真写入 ⇒ 清（这条链自身不清缓存：user-vfs-turn + vfs write 工具只 upsert
        // 单条 file_cache，不清 rule_snapshot）
        await seedDirtyCaches(session.id, "tc6");
        const report = unwrap(await batch.applyBatchIngestWithWriter({
            sessionId: session.id,
            targetDir: `${root}/导入`,
            plan,
            options: { overwriteConfirmed: true },
            writer: {
                async mkdir() {
                    return Result.ok(undefined);
                },
                async writeFile(logical, content) {
                    unwrap(await vfs.write(logical, content, { versionCheck: false }));
                    return Result.ok(undefined);
                },
            },
        }));

        assert.deepEqual(report.written, [`${root}/导入/a.md`]);
        assert.equal(unwrap(await vfs.read(`${root}/导入/a.md`)).content, "A");
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            [],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            [],
        );

        // 第三段：writer **部分失败**（b.md 抛错、a.md 成功，T-B8 同款 writer）⇒ written
        // 非空 ⇒ 两域照清。护的是「writer 链只看 written、不看 failed」这条口径。
        // 两个执行要点（不这么做就恒绿）：
        // ① 必须**重新埋脏**——第二段结尾两域已被清空，不重新 seed 就成「空集断空集」；
        // ② 必须**重新 plan 一份含 a.md+b.md 的 plan**——第二段的 plan 只有 a.md，
        // writer 碰不到 b.md，「b.md 抛错」根本无从发生。
        await seedDirtyCaches(session.id, "tc6-writer-partial");
        const partialPlan = unwrap(await batch.planBatchIngest(`${root}/导入2`, [
            { kind: "file", relativePath: "a.md", bytes: enc("A2") },
            { kind: "file", relativePath: "b.md", bytes: enc("B2") },
        ]));
        assert.equal(partialPlan.writes.length, 2);
        const partial = unwrap(await batch.applyBatchIngestWithWriter({
            sessionId: session.id,
            targetDir: `${root}/导入2`,
            plan: partialPlan,
            options: { overwriteConfirmed: false },
            writer: {
                async mkdir() {
                    return Result.ok(undefined);
                },
                async writeFile(logical, content) {
                    if (logical.endsWith("/b.md")) {
                        throw new Error("simulated write fail");
                    }
                    await vfs.write(logical, content, { versionCheck: false });
                    return Result.ok(undefined);
                },
            },
        }));

        assert.deepEqual(partial.written, [`${root}/导入2/a.md`]);
        assert.equal(partial.failed.length, 1);
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            [],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            [],
        );
    });

    it("T-C7: 跨片失败已有已提交分片 ⇒ 两域清空；同片失败（零写入）⇒ 两域不动", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc7-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;

        // 场景一：**同片**失败（零写入）⇒ 两域保持脏 key 原样。抛错点在第 1 片内，
        // 没有任何已提交分片，门闸 writtenLogical.length > 0 不该放行。
        const sameShardBatch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: { throwOnWriteLogical: `${root}/chap/b.md` },
        });
        await seedDirtyCaches(session.id, "tc7-same-shard");
        const sameShardPlan = unwrap(await sameShardBatch.planBatchIngest(`${root}/chap`, [
            { kind: "file", relativePath: "a.md", bytes: enc("A") },
            { kind: "file", relativePath: "b.md", bytes: enc("B") },
        ]));
        const sameShardReport = unwrap(await sameShardBatch.applyBatchIngest(
            `${root}/chap`,
            sameShardPlan,
            { overwriteConfirmed: false }
        ));
        assert.deepEqual(sameShardReport.written, [], "同片失败没有任何已提交分片");
        assert.equal(sameShardReport.failed.length, 1);
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            ["tc7-same-shard:canon"],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            ["tc7-same-shard:full:/a.md"],
        );

        // 场景二：**跨片**失败——401 文件切 3 片，第 2 片首个文件抛错 ⇒ 第 1 片 200 个
        // **已真实落库**。下一轮提示词必须按这 200 个新文件重评，所以两域要清
        // （清理排在 failedPath 早退之前，按 writtenLogical.length > 0 判定）。
        const total = 401;
        const failIndex = 200;
        const failLogical = `${root}/chap2/f${String(failIndex).padStart(4, "0")}.md`;
        const crossShardBatch = new DefaultVfsBatchIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: { throwOnWriteLogical: failLogical, fixedShardSize: CHUNK },
        });
        const entries = Array.from({ length: total }, (_, i) => ({
            kind: "file" as const,
            relativePath: `f${String(i).padStart(4, "0")}.md`,
            bytes: enc(`T${i}`),
        }));
        const crossShardPlan = unwrap(await crossShardBatch.planBatchIngest(
            `${root}/chap2`,
            entries
        ));
        assert.equal(crossShardPlan.writes.length, total);

        await seedDirtyCaches(session.id, "tc7-cross-shard");
        const crossShardReport = unwrap(await crossShardBatch.applyBatchIngest(
            `${root}/chap2`,
            crossShardPlan,
            { overwriteConfirmed: false }
        ));

        assert.equal(crossShardReport.written.length, 200, "第 1 片 200 个已提交");
        assert.equal(crossShardReport.failed.length, 1);
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            [],
            "跨片失败有已提交分片 ⇒ rule_snapshot 必须清",
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            [],
            "跨片失败有已提交分片 ⇒ file_cache 必须清",
        );
    });
});

/**
 * CS-05 分片提交在 `applyBatchIngest` 上的事务计数口径。
 *
 * 自带一条被探针装饰的连接（共享 fixture 的连接不做事务观测，避免与其它
 * 用例的连接状态互相污染）。
 */
describe("VfsBatchIoService 分片事务计数", () => {
    let conn: TdbcConnection;
    let probe: TransactionProbe;
    let ctx: Awaited<ReturnType<typeof openNovelMasterTestConnection>>;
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

    it("T-B6c: 401 个文件（无显式目录）⇒ 恰好 3 条文件分片事务，段 B0 不跑", async () => {
        const project = unwrap(await ctx.projects.create(`P-batchio-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        // 父链目录行先建出（/chap 已存在 ⇒ B0 不跑、第 1 片无父目录行插入），
        // 「total + 1」的对账基线才稳定。
        await ctx.projectVfs(project.id).write(`${root}/chap/seed.md`, "seed");
        const total = 401;
        const entries = Array.from({ length: total }, (_, i) => ({
            kind: "file" as const,
            relativePath: `f${String(i).padStart(4, "0")}.md`,
            bytes: enc(`C${i}`),
        }));

        // 「恰好 3 条事务」要求片边界确定 ⇒ 钉住每片 200。
        const batch = new DefaultVfsBatchIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv, testHook: { fixedShardSize: CHUNK } });
        const plan = unwrap(await batch.planBatchIngest(`${root}/chap`, entries));
        probe.reset();
        const report = unwrap(await batch.applyBatchIngest(`${root}/chap`, plan, {
            overwriteConfirmed: false,
        }));

        assert.equal(report.failed.length, 0);
        assert.equal(report.written.length, total);
        // 401 个文件没有显式目录 ⇒ 不跑段 B0，只有 3 条文件分片事务。
        assert.equal(plan.mkdirPaths.length, 0);
        assert.equal(probe.transactionCount, 3, "旧形态（整批一条事务）这里是 1");
        // 每片文件数上界：单条事务内的 entry 插入只可能来自本片文件。
        let totalInserts = 0;
        for (let i = 0; i < probe.transactionCount; i++) {
            const inserts = probe
                .statementsInTransaction(i)
                .filter((s) => /INSERT INTO vfs_entry/i.test(s.sql)).length;
            totalInserts += inserts;
            assert.ok(inserts <= 202, `第 ${i + 1} 片插了 ${inserts} 个 entry`);
        }
        assert.equal(totalInserts, total, "401 个文件逐条插入（seed.md 行不算：它在 plan 前）");
    });

    it("T-B6d: plan.writes 为空（纯 mkdir）⇒ 只跑段 B0 一条事务；全空 plan ⇒ 零事务", async () => {
        const project = unwrap(await ctx.projects.create(`P-batchio-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const batch = new DefaultVfsBatchIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv });

        const mkdirOnly = unwrap(await batch.planBatchIngest(root, [
            { kind: "directory", relativePath: "empty-dir" },
        ]));
        probe.reset();
        unwrap(await batch.applyBatchIngest(root, mkdirOnly, {
            overwriteConfirmed: false,
        }));
        assert.equal(probe.transactionCount, 1, "纯 mkdir 只跑段 B0");

        const nothing = unwrap(await batch.planBatchIngest(root, []));
        probe.reset();
        const report = unwrap(await batch.applyBatchIngest(root, nothing, {
            overwriteConfirmed: false,
        }));
        assert.equal(probe.transactionCount, 0, "空 plan 不开任何事务");
        assert.deepEqual(report.written, []);
        const listed = unwrap(await singleTree().list(root, { recursive: false }));
        assert.ok(
            listed.some((e) => e.path === `${root}/empty-dir`),
            "目录行确实建出来了"
        );
    });
});
