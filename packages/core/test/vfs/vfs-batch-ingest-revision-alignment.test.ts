/**
 * CS-06「批量 ingest 走共享 revision 写路径」的验收
 * （fix-spec/wave-c2.md §C2-4 D1/D2/D3/D5 + 测试策略「直查表」口径）。
 *
 * 旧实现 `writeOrUpdateFile` 直接 `repo.update`，不 append vfs_revision ⇒
 * `vfs_entry.head_version` 指向一条根本不存在的版本（悬空 head）。本文件全部
 * 用例在旧实现下必红：
 * - D1 直查 `vfs_revision` 是否有 (path, head_version) 行；
 * - D3 用 checkpoint 钉住该 head（锚点 payload 的版本必须能在 revision 表解到）。
 *
 * 观测面一律用**直查表**，不用「read 必抛/必不抛」——内容寻址缓存命中会让后者失真。
 *
 * 统一路径模型（变更点 14）：版本全局发号、版本行直接记 path、ref_count 账本
 * 退役——「引用现算」下 live head 由 entry.head_version 表达、被锚点引用由
 * checkpoint_record payload 表达，均不再有 ref_count 列。
 *
 * @module test/vfs/vfs-batch-ingest-revision-alignment
 */

import {  DefaultVfsBatchIoService  } from "../../src/api/service/vfs/impl/vfs-batch-io.service.js";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  RevisionAwareVfsService  } from "../../src/api/service/vfs/impl/revision-aware-vfs.service.js";
import {  CheckpointPayload  } from "@/internal/domain/component/message-checkpoint/checkpoint-payload.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  SqliteMessageCheckpointRepository  } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {  SqliteVfsEntryRepository  } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { VfsService } from "@novel-master/core/vfs";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {  openNovelMasterTestConnection, type NovelMasterTestContext  } from "../helpers/novel-master.js";
import {  testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

function enc(s: string): Uint8Array {
    return new TextEncoder().encode(s);
}

describe("CS-06 批量 ingest 与 revision 层对齐", () => {
    let ctx: NovelMasterTestContext;
    let conn: TdbcConnection;
    let vfs: VfsService;

    before(async () => {
        ctx = await openNovelMasterTestConnection();
        conn = ctx.conn;
        // 生产同款装配（RevisionAware 包装）：种子写入与 batch 覆盖写共享同一套
        // 全局发号版本语义，D1/D5 的「多版历史」断言才有对照物。
        vfs = new RevisionAwareVfsService(conn, new DefaultVfsService(new SqliteVfsEntryRepository(conn)));
    });

    after(async () => {
        await ctx.conn.close();
    });

    /** 某子树内全部 file entry 的 (path, head_version) 与该 (path, version) 的 revision 行数。 */
    async function headTable(root: string): Promise<
        Array<{ path: string; head: number; revRows: number }>
    > {
        const rows = await conn.query<{
            path: string;
            head: number;
            rev_rows: number;
        }>(
            `SELECT e.path AS path, e.head_version AS head, (SELECT COUNT(*)
    FROM vfs_revision r
    WHERE r.path = e.path AND r.version = e.head_version) AS rev_rows
    FROM vfs_entry e
    WHERE e.path >= ? AND e.path < ? AND e.entry_kind = 'file'
    ORDER BY e.path`,
            [`${root}/`, `${root}0`]
        );
        return rows.map((r) => ({
            path: String(r.path),
            head: Number(r.head),
            revRows: Number(r.rev_rows),
        }));
    }

    it("D1: 批量 ingest（含覆盖写）后每个 head_version 都有对应 vfs_revision 行", async () => {
        const project = unwrap(await ctx.projects.create(`P-d1-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        unwrap(await vfs.write(`${root}/chap/a.md`, "old-a"));

        const batch = new DefaultVfsBatchIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(`${root}/chap`, [
            { kind: "file", relativePath: "a.md", bytes: enc("new-a") },
            { kind: "file", relativePath: "b.md", bytes: enc("B") },
            { kind: "file", relativePath: "sub/c.md", bytes: enc("C") },
        ]));
        const report = unwrap(await batch.applyBatchIngest(`${root}/chap`, plan, {
            overwriteConfirmed: true,
        }));
        assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
        assert.deepEqual(report.written.sort(), [
            `${root}/chap/a.md`,
            `${root}/chap/b.md`,
            `${root}/chap/sub/c.md`,
        ]);

        const table = await headTable(`${root}/chap`);
        assert.equal(table.length, 3);
        for (const row of table) {
            assert.equal(
                row.revRows,
                1,
                `${row.path} 的 head_version=${row.head} 没有对应 revision 行（悬空 head）`
            );
        }
        // 覆盖写后 head 推进到新全局号（该路径的 revision 序列最末一条）。
        const a = table.find((r) => r.path === `${root}/chap/a.md`)!;
        const versions = await conn.query<{ version: number }>(
            `SELECT version FROM vfs_revision WHERE path = ? ORDER BY version`,
            [`${root}/chap/a.md`]
        );
        assert.equal(a.head, versions[versions.length - 1]!.version, "覆盖写后 head 应指向最新全局版本");
        assert.equal(versions.length, 2, "覆盖写应产生两版（old-a + new-a）");
    });

    it("D2: 新建与覆盖写都落版本行；版本行按 path 记账（ref 账本已退役）", async () => {
        const project = unwrap(await ctx.projects.create(`P-d2-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        unwrap(await vfs.write(`${root}/a.md`, "old"));

        const batch = new DefaultVfsBatchIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(root, [
            { kind: "file", relativePath: "a.md", bytes: enc("new") },
            { kind: "file", relativePath: "b.md", bytes: enc("b") },
        ]));
        unwrap(await batch.applyBatchIngest(root, plan, { overwriteConfirmed: true }));

        const rows = await conn.query<{ path: string; version: number; status: string }>(
            `SELECT path, version, status
    FROM vfs_revision
    WHERE path >= ? AND path < ?
    ORDER BY path, version`,
            [`${root}/`, `${root}0`]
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
        const messageId = (
            unwrap(await ctx.messages.append(session.id, "user", {
                blocks: [{ type: "text", text: "hi" }],
            }))
        ).id;

        const batch = new DefaultVfsBatchIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(`${root}/chap`, [
            { kind: "file", relativePath: "pinned.md", bytes: enc("pinned-body") },
        ]));
        unwrap(await batch.applyBatchIngest(`${root}/chap`, plan, { overwriteConfirmed: false }));

        const entry = (unwrap(await new SqliteVfsEntryRepository(conn).findByPath(
            `${root}/chap/pinned.md`
        )))!;

        // 旧实现下这里抛 `VfsError NOT_FOUND: Revision not found`。
        // 新形态：锚点行写 record_hash、payload 记 workplace 相对路径 + 全局版本号。
        await assert.doesNotReject(() =>
            new SqliteMessageCheckpointRepository(conn).insertCheckpoint({
                sessionId: session.id,
                messageId,
                createdAtMs: Date.now(),
                record: CheckpointPayload.encode([
                    { path: "chap/pinned.md", version: entry.version },
                ]),
            })
        );

        // 钉住的 (path, version) 必须在 revision 表解得到（回滚按路径恢复的取数口）。
        const rows = await conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n FROM vfs_revision WHERE path = ? AND version = ?`,
            [`${root}/chap/pinned.md`, entry.version]
        );
        assert.equal(Number(rows[0]!.n), 1, "锚点 payload 版本在 revision 表按 path 可解");
    });

    it("D5: 覆盖写版本单调 —— 既有 v1/v2 后批量 ingest 追加第三版，历史按时间序完整", async () => {
        const project = unwrap(await ctx.projects.create(`P-d5-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        unwrap(await vfs.write(`${root}/x.md`, "v1"));
        unwrap(await vfs.write(`${root}/x.md`, "v2"));

        const batch = new DefaultVfsBatchIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(root, [
            { kind: "file", relativePath: "x.md", bytes: enc("v3") },
        ]));
        unwrap(await batch.applyBatchIngest(root, plan, { overwriteConfirmed: true }));

        const rows = await conn.query<{ version: number }>(
            `SELECT r.version
    FROM vfs_revision r
    WHERE r.path = ?
    ORDER BY r.version`,
            [`${root}/x.md`]
        );
        assert.equal(rows.length, 3, "x.md 应有三版历史");
        // 全局发号下单调递增（时间序）。
        const versions = rows.map((r) => Number(r.version));
        assert.deepEqual([...versions].sort((a, b) => a - b), versions, "版本号全局单调");
        const head = (unwrap(await new SqliteVfsEntryRepository(conn).findByPath(`${root}/x.md`)))!;
        assert.equal(head.version, versions[versions.length - 1]!, "head 指向最新版本");
    });

    it("幂等：同内容再导入一次不新增 revision（共享 WriteWithRevision.write 的同文短路）", async () => {
        const project = unwrap(await ctx.projects.create(`P-idem-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;

        const batch = new DefaultVfsBatchIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv });
        const entries = [{ kind: "file" as const, relativePath: "same.md", bytes: enc("same") }];
        unwrap(await batch.applyBatchIngest(
            root,
            unwrap(await batch.planBatchIngest(root, entries)),
            { overwriteConfirmed: false }
        ));
        const before = await conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_revision
    WHERE path >= ? AND path < ?`,
            [`${root}/`, `${root}0`]
        );
        unwrap(await batch.applyBatchIngest(
            root,
            unwrap(await batch.planBatchIngest(root, entries)),
            { overwriteConfirmed: true }
        ));
        const after = await conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_revision
    WHERE path >= ? AND path < ?`,
            [`${root}/`, `${root}0`]
        );
        assert.equal(Number(after[0]!.n), Number(before[0]!.n), "同文重导入不得新增 revision 行");
        assert.equal((await headTable(root))[0]!.head > 0, true);
    });

    it("WriteWithRevision.write 复用：批量通道保留导入链路的外部文件名语义（跳过名校验）", async () => {
        // 牙齿：把 `skipNameValidation` 去掉，本条立刻红（以前能导入的外部文件名
        // 变成「导入失败」，改变了 validate-entry-name.ts 已拍板的导入语义）。
        const project = unwrap(await ctx.projects.create(`P-name-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;

        const batch = new DefaultVfsBatchIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv });
        const plan = unwrap(await batch.planBatchIngest(root, [
            { kind: "file", relativePath: "尾随空格.md ", bytes: enc("x") },
            { kind: "file", relativePath: "控制符\u0001.md", bytes: enc("z") },
            { kind: "file", relativePath: "正常.md", bytes: enc("y") },
        ]));
        const report = unwrap(await batch.applyBatchIngest(root, plan, {
            overwriteConfirmed: false,
        }));
        assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
        // 尾随空格被规范化掉；控制符原样保留（这正是「以前能导入」的形态）。
        assert.deepEqual(report.written.sort(), [
            `${root}/尾随空格.md`,
            `${root}/控制符\u0001.md`,
            `${root}/正常.md`,
        ]);

        // 复用共享写路径的另一面：落下的 revision 行与 entry 的 content_hash 同源。
        const rows = await conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_entry e
    WHERE e.path >= ? AND e.path < ? AND e.entry_kind = 'file' AND NOT EXISTS ( SELECT 1
    FROM vfs_revision r
    WHERE r.path = e.path AND r.content_hash = e.content_hash )`,
            [`${root}/`, `${root}0`]
        );
        assert.equal(Number(rows[0]!.n), 0, "每个 entry 的 content_hash 都必须有 revision 支撑");
    });
});
