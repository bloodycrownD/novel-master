/**
 * 批量文件导入（importFiles）与版本层对齐的验收：导入成功后每个写入文件的
 * head_version 都有对应 vfs_revision 行（不悬空），检查点钉住的版本能在版本表按路径解到。
 *
 * 版本模型：普通写入不记版；批量导入、用户保存这些时刻经版本记录入口记版。
 * 这里的「既有版本」用 saveVersion（写入后显式记一版）造，和用户保存同口径。
 *
 * 观测面一律用直查表，不用「read 必抛 / 必不抛」——内容寻址缓存命中会让后者失真。
 *
 * @module test/vfs/vfs-batch-ingest-revision-alignment
 */

import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import {  CheckpointPayload  } from "../../src/internal/domain/component/message/checkpoint-payload-codec.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import { DefaultVfsIoService } from "../../src/api/service/vfs/impl/vfs-io.service.js";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repository/message/impl/sqlite-message-checkpoint.repository.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import type { VfsImportFileEntry } from "../../src/api/model/vfs/vfs-io.js";
import {  openNovelMasterTestConnection, type NovelMasterTestContext  } from "../helpers/novel-master.js";
import {  testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

function enc(s: string): Uint8Array {
    return new TextEncoder().encode(s);
}

describe("批量文件导入与版本层对齐", () => {
    let ctx: NovelMasterTestContext;
    let conn: TdbcConnection;
    const io = new DefaultVfsIoService();

    before(async () => {
        ctx = await openNovelMasterTestConnection();
        conn = ctx.conn;
        freshCore(conn);
    });

    after(async () => {
        await ctx.conn.close();
    });

    /** 写入并记一版（与用户保存同口径），给「覆盖写推进 head」的断言造既有版本。 */
    async function saveVersion(path: string, content: string): Promise<void> {
        unwrap(await freshCore(conn).get("vfsManager").write(path, content));
        unwrap(await getInternalRow("vfsVersionManager").record([path], "user", "valid"));
    }

    /** 某子树内全部 file entry 的 (path, head_version) 与该 (path, version) 的 revision 行数。 */
    async function headTable(root: string): Promise<Array<{ path: string; head: number; revRows: number }>> {
        const rows = await conn.query<{ path: string; head: number; rev_rows: number }>(
            `SELECT e.path AS path, e.head_version AS head, (SELECT COUNT(*)
    FROM vfs_revision r
    WHERE r.path = e.path AND r.version = e.head_version) AS rev_rows
    FROM vfs_entry e
    WHERE e.path >= ? AND e.path < ? AND e.entry_kind = 'file'
    ORDER BY e.path`,
            [`${root}/`, `${root}0`],
        );
        return rows.map((r) => ({ path: String(r.path), head: Number(r.head), revRows: Number(r.rev_rows) }));
    }

    function versionsOf(path: string): Promise<number[]> {
        return conn.query<{ version: number }>(`SELECT version FROM vfs_revision WHERE path = ? ORDER BY version`, [path]).then((rows) => rows.map((r) => Number(r.version)));
    }

    it("D1: 批量导入（含覆盖写）后每个 head_version 都有对应 vfs_revision 行", async () => {
        const project = unwrap(await ctx.projects.create(`P-d1-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        await saveVersion(`${root}/chap/a.md`, "old-a");

        const outcome = unwrap(await io.importFiles({ targetDir: `${root}/chap`, overwriteConfirmed: true, entries: [
            { kind: "file", relativePath: "a.md", bytes: enc("new-a") },
            { kind: "file", relativePath: "b.md", bytes: enc("B") },
            { kind: "file", relativePath: "sub/c.md", bytes: enc("C") },
        ] }));
        assert.equal(outcome.kind, "done");
        if (outcome.kind !== "done") {
            return;
        }
        assert.deepEqual(outcome.skippedBinary, []);
        assert.deepEqual([...outcome.written].sort(), [`${root}/chap/a.md`, `${root}/chap/b.md`, `${root}/chap/sub/c.md`]);

        const table = await headTable(`${root}/chap`);
        assert.equal(table.length, 3);
        for (const row of table) {
            assert.equal(row.revRows, 1, `${row.path} 的 head_version=${row.head} 没有对应 revision 行（悬空 head）`);
        }
        // 覆盖写后 head 推进到新全局号（该路径的 revision 序列最末一条）。
        const a = table.find((r) => r.path === `${root}/chap/a.md`)!;
        const versions = await versionsOf(`${root}/chap/a.md`);
        assert.equal(a.head, versions[versions.length - 1], "覆盖写后 head 应指向最新全局版本");
        assert.equal(versions.length, 2, "覆盖写应产生两版（old-a + new-a）");
    });

    it("D2: 新建与覆盖写都落版本行；版本行按 path 记账", async () => {
        const project = unwrap(await ctx.projects.create(`P-d2-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        await saveVersion(`${root}/a.md`, "old");

        unwrap(await io.importFiles({ targetDir: root, overwriteConfirmed: true, entries: [
            { kind: "file", relativePath: "a.md", bytes: enc("new") },
            { kind: "file", relativePath: "b.md", bytes: enc("b") },
        ] }));

        const rows = await conn.query<{ path: string; version: number; status: string }>(
            `SELECT path, version, status
    FROM vfs_revision
    WHERE path >= ? AND path < ?
    ORDER BY path, version`,
            [`${root}/`, `${root}0`],
        );
        const aVersions = rows.filter((r) => r.path === `${root}/a.md`).map((r) => r.status);
        const bVersions = rows.filter((r) => r.path === `${root}/b.md`).map((r) => r.status);
        // a.md 两版（old + new）、b.md 一版；全部 active——按路径记账即全量账本。
        assert.deepEqual(aVersions, ["active", "active"]);
        assert.deepEqual(bVersions, ["active"]);
    });

    it("D3: checkpoint 钉住批量导入的 head——payload 版本号能在 revision 表按 path 解到", async () => {
        const project = unwrap(await ctx.projects.create(`P-d3-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const session = unwrap(await ctx.sessions.create(project.id));
        const messageId = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content([{ type: "text", text: "hi" }]).build())).id;

        unwrap(await io.importFiles({ targetDir: `${root}/chap`, overwriteConfirmed: false, entries: [
            { kind: "file", relativePath: "pinned.md", bytes: enc("pinned-body") },
        ] }));
        const entry = unwrap(await new SqliteVfsEntryRepository(new TdbcTemplate(conn)).queryByPath(`${root}/chap/pinned.md`))!;

        // 锚点行写 record_hash、payload 记 workplace 相对路径 + 全局版本号（insertCheckpoint 已收编为 insert，入参形态不变）。
        unwrap(await new SqliteMessageCheckpointRepository(new TdbcTemplate(conn)).insert({
            sessionId: session.id,
            messageId,
            createdAtMs: Date.now(),
            record: CheckpointPayload.encode([{ path: "chap/pinned.md", version: entry.version }]),
        }));

        // 钉住的 (path, version) 必须在 revision 表解得到（回滚按路径恢复的取数口）。
        assert.deepEqual(await versionsOf(`${root}/chap/pinned.md`), [entry.version], "锚点 payload 版本在 revision 表按 path 可解");
    });

    it("D5: 覆盖写版本单调 —— 既有 v1/v2 后批量导入追加第三版，历史按时间序完整", async () => {
        const project = unwrap(await ctx.projects.create(`P-d5-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        await saveVersion(`${root}/x.md`, "v1");
        await saveVersion(`${root}/x.md`, "v2");

        unwrap(await io.importFiles({ targetDir: root, overwriteConfirmed: true, entries: [{ kind: "file", relativePath: "x.md", bytes: enc("v3") }] }));

        const versions = await versionsOf(`${root}/x.md`);
        assert.equal(versions.length, 3, "x.md 应有三版历史");
        // 全局发号下单调递增（时间序）。
        assert.deepEqual([...versions].sort((a, b) => a - b), versions, "版本号全局单调");
        const head = unwrap(await new SqliteVfsEntryRepository(new TdbcTemplate(conn)).queryByPath(`${root}/x.md`))!;
        assert.equal(head.version, versions[versions.length - 1], "head 指向最新版本");
    });

    it("幂等：同内容再导入一次不新增 revision", async () => {
        const project = unwrap(await ctx.projects.create(`P-idem-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const entries: VfsImportFileEntry[] = [{ kind: "file", relativePath: "same.md", bytes: enc("same") }];

        unwrap(await io.importFiles({ targetDir: root, overwriteConfirmed: false, entries }));
        const countSql = `SELECT COUNT(*) AS n FROM vfs_revision WHERE path >= ? AND path < ?`;
        const before = await conn.query<{ n: number }>(countSql, [`${root}/`, `${root}0`]);
        unwrap(await io.importFiles({ targetDir: root, overwriteConfirmed: true, entries }));
        const after = await conn.query<{ n: number }>(countSql, [`${root}/`, `${root}0`]);
        assert.equal(Number(after[0]!.n), Number(before[0]!.n), "同文重导入不得新增 revision 行");
        assert.equal((await headTable(root))[0]!.head > 0, true);
    });

    it("条目名不合法的导入被拒：任何文件都不写入", async () => {
        const project = unwrap(await ctx.projects.create(`P-name-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;

        const err = unwrapErr(await io.importFiles({ targetDir: root, overwriteConfirmed: false, entries: [
            { kind: "file", relativePath: "控制符\u0001.md", bytes: enc("z") },
            { kind: "file", relativePath: "正常.md", bytes: enc("y") },
        ] }));
        assert.equal(err.key, "VFS_INVALID_PATH");
        const rows = await conn.query<{ n: number }>(`SELECT COUNT(*) AS n FROM vfs_entry WHERE path >= ? AND path < ?`, [`${root}/`, `${root}0`]);
        assert.equal(Number(rows[0]!.n), 0, "被拒的导入不留下任何条目");
    });
});
