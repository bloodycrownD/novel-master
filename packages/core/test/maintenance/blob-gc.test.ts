/**
 * blob 回收的契约（T-GC4，spec §6.2 步骤 8 的自动化版，防触发器时序事故）。
 *
 * blob 计数精确等式：对每个 content_hash，`vfs_content_blob.ref_count = COUNT(vfs_revision WHERE
 * content_hash = H)`，且 blob 行存在 ⟺ `ref_count > 0` 或 entry head 引用；写入后与手动跑
 * 一轮 blob-gc 后都成立。
 *
 * 清理任务不再在写入后自动安排（core-rows.ts 的 blobGcTask 行注释），统一由用户手动触发，
 * 原「四条链提交后安排 blob-gc」的用例随调度器一起退役。
 *
 * @module test/maintenance/blob-gc
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";

/** 装一代连接（freshCore(conn)）后取内部行：freshCore 返回的 CoreServices.get 只认对外行，内部行经 getInternalRow 读。 */
function coreRow<K extends keyof CoreSet>(conn: TdbcConnection, name: K): CoreSet[K] {
    freshCore(conn);
    return getInternalRow(name);
}

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

/** blob-gc 现跑一代：任务登记为行 blobGcTask，装一代连接后取行 run。 */
async function runBlobGc(): Promise<void> {
    const ran = await coreRow(db.conn, "blobGcTask").run();
    assert.ok(ran.ok, `blob-gc run failed: ${ran.ok ? "" : ran.error.key}`);
}

/** blob 计数精确等式：ref_count = revision 引用计数，存在性 ⟺ 被引用。 */
async function assertBlobCountingInvariant(label: string): Promise<void> {
    const rows = await db.conn.query<{ content_hash: string; ref_count: number; revision_refs: number; entry_refs: number }>(
        `SELECT b.content_hash, b.ref_count,
                (SELECT COUNT(*) FROM vfs_revision r WHERE r.content_hash = b.content_hash) AS revision_refs,
                (SELECT COUNT(*) FROM vfs_entry e WHERE e.content_hash = b.content_hash) AS entry_refs
         FROM vfs_content_blob b`,
    );
    for (const row of rows) {
        assert.equal(Number(row.ref_count), Number(row.revision_refs), `[${label}] ref_count 精确等式：${row.content_hash}`);
        assert.ok(Number(row.ref_count) > 0 || Number(row.entry_refs) > 0, `[${label}] blob 行存在 ⟺ ref_count>0 或 entry 引用：${row.content_hash}`);
    }
    // 反向：revision 引用的 hash 必有 blob 行。
    const missing = await db.conn.query<{ n: number }>(
        `SELECT COUNT(*) AS n FROM vfs_revision WHERE content_hash IS NOT NULL
         AND content_hash NOT IN (SELECT content_hash FROM vfs_content_blob)`,
    );
    assert.equal(Number(missing[0]!.n), 0, `[${label}] revision 引用的 blob 行齐备`);
}

describe("blob 回收契约（T-GC4）", () => {
    it("blob 计数精确等式在写入与清理后成立", async () => {
        const projectId = checkpointTestId("bgc-proj");
        const sessionId = checkpointTestId("bgc-sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        await db.writeWorkplaceFile(projectId, sessionId, "a.md", "shared-content");
        await db.writeWorkplaceFile(projectId, sessionId, "b.md", "shared-content");
        await db.writeWorkplaceFile(projectId, sessionId, "c.md", "unique-content");
        await assertBlobCountingInvariant("写入后");
        await runBlobGc();
        await assertBlobCountingInvariant("gc 后");
    });
});
