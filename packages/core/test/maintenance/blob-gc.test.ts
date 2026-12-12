/**
 * blob 回收在统一接线后的契约（T-GC4，spec §8 / §3.2 / prd.md:249）。
 *
 * - **blob 计数精确等式回归**（§6.2 步骤 8 的自动化版，防触发器时序事故）：
 *   对每个 content_hash，`vfs_content_blob.ref_count = COUNT(vfs_revision WHERE
 *   content_hash = H)`，且 blob 行存在 ⟺ `ref_count > 0` 或 entry head 引用。
 * - **四条链提交后自动安排 blob-gc（安排点①，prd.md:249）**：技能整目录删除链、
 *   ZIP 导入链、角色卡导入链、批量导入链（applyBatchIngest 直调写入原语）各自以
 *   真实链路跑通并 mock 断言安排点——删掉任一链的 Maintenance.schedule 本用例必红
 *   （ZIP/角色卡/批量链此前只靠读代码背书，无牙）。
 *
 * @module test/maintenance/blob-gc
 */

import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import { Maintenance } from "../../src/internal/infra/task-scheduler/maintenance-registry.js";
import { BlobGcTask } from "../../src/internal/domain/manager/maintenance/blob-gc.manager.js";
import { freshCore } from "../helpers/fresh-core.js";
import { VfsZipIoManager } from "../../src/internal/domain/manager/vfs/vfs-zip-io.manager.js";
import { CharacterCardImportManager } from "../../src/internal/domain/manager/vfs/character-card-import.manager.js";
import { VfsBatchIoManager } from "../../src/internal/domain/manager/vfs/vfs-batch-io.manager.js";
import { SqliteVfsEntryRepository } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { VfsZipBuild } from "../../src/internal/domain/component/zip/vfs-zip-build.js";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

/** mock Maintenance.schedule 收集安排的任务 id（链路安排点断言的观测面）。schedule 现签名无 conn（对象装配：连接在任务类内经取值属性取），mock 签名跟住真实形态，首参吞 id 的旧形态会把 blob-gc 记漏。 */
function watchSchedule(): { scheduled: string[]; restore(): void } {
    const scheduled: string[] = [];
    const scheduleMock = mock.method(Maintenance, "schedule", (...ids: readonly string[]) => {
        scheduled.push(...ids);
    });
    return {
        scheduled,
        restore: (): void => scheduleMock.mock.restore(),
    };
}

/** blob-gc 现跑一代：任务类由 bootstrap 装配点现造（不登记行），freshCore 装一代连接后 new 出实例再 run——原静态 run({conn, batchBudget}) 随注入面退役，预算收进任务类内。 */
async function runBlobGc(): Promise<void> {
    freshCore(db.conn);
    await new BlobGcTask().run();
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

    it("技能整目录删除链提交后自动安排 blob-gc 与 version-cleanup（prd.md:249）", async () => {
        const skills = freshCore(db.conn).get("skills");
        const name = `gc-probe-${Date.now()}`;
        const written = await skills.writeSkillFile({ domain: "global", name, content: "---\nname: " + name + "\ndescription: probe\n---\n\n# probe\n" });
        assert.ok(written.ok, `writeSkillFile failed: ${written.ok ? "" : (written.error as { detail?: string }).detail}`);
        const watcher = watchSchedule();
        try {
            const deleted = await skills.deleteSkill({ domain: "global", name });
            assert.ok(deleted.ok, `deleteSkill failed: ${deleted.ok ? "" : (deleted.error as { detail?: string }).detail}`);
            assert.ok(watcher.scheduled.includes("blob-gc"), `删除链应安排 blob-gc: ${watcher.scheduled.join(",")}`);
            assert.ok(watcher.scheduled.includes("version-cleanup"), `删除链应安排 version-cleanup: ${watcher.scheduled.join(",")}`);
        } finally {
            watcher.restore();
        }
        await runBlobGc();
        await assertBlobCountingInvariant("技能删除后");
    });

    it("ZIP 导入链提交后自动安排 blob-gc 与 version-cleanup（T-GC4 三链之二）", async () => {
        const projectId = checkpointTestId("bgc-zip-proj");
        const sessionId = checkpointTestId("bgc-zip-sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        // 替换目标已有一份内容（import 段 B0 deletePrefix + 覆盖写都会挤出旧 blob 引用）。
        await db.writeWorkplaceFile(projectId, sessionId, "zip-old.md", "zip-resident-content");
        const zipSvc = new VfsZipIoManager(db.conn, new SqliteVfsEntryRepository(db.conn));
        const bytes = VfsZipBuild.build(new Map([["zip-new.md", "zip-imported-content"]]));
        const watcher = watchSchedule();
        try {
            const imported = await zipSvc.import(bytes, { confirmed: true, directoryPath: SessionFiles.workplaceRoot(projectId, sessionId) });
            assert.ok(imported.ok, `zip import failed: ${imported.ok ? "" : (imported.error as { detail?: string }).detail}`);
            assert.ok(watcher.scheduled.includes("blob-gc"), `ZIP 导入链应安排 blob-gc: ${watcher.scheduled.join(",")}`);
            assert.ok(watcher.scheduled.includes("version-cleanup"), `ZIP 导入链应安排 version-cleanup: ${watcher.scheduled.join(",")}`);
        } finally {
            watcher.restore();
        }
        await runBlobGc();
        await assertBlobCountingInvariant("ZIP 导入后");
    });

    it("角色卡导入链提交后自动安排 blob-gc 与 version-cleanup（T-GC4 三链之三）", async () => {
        const projectId = checkpointTestId("bgc-card-proj");
        const sessionId = checkpointTestId("bgc-card-sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        await db.writeWorkplaceFile(projectId, sessionId, "card-old.md", "card-resident-content");
        const cardSvc = new CharacterCardImportManager(db.conn, new SqliteVfsEntryRepository(db.conn));
        const watcher = watchSchedule();
        try {
            const imported = await cardSvc.import(new Map([["card-new.md", "# card\n\n角色卡正文"]]), { confirmed: true, directoryPath: SessionFiles.workplaceRoot(projectId, sessionId) });
            assert.ok(imported.ok, `card import failed: ${imported.ok ? "" : (imported.error as { detail?: string }).detail}`);
            assert.ok(watcher.scheduled.includes("blob-gc"), `角色卡导入链应安排 blob-gc: ${watcher.scheduled.join(",")}`);
            assert.ok(watcher.scheduled.includes("version-cleanup"), `角色卡导入链应安排 version-cleanup: ${watcher.scheduled.join(",")}`);
        } finally {
            watcher.restore();
        }
        await runBlobGc();
        await assertBlobCountingInvariant("角色卡导入后");
    });

    it("批量导入链（applyBatchIngest 直调写入原语）提交后自动安排 blob-gc 与 version-cleanup（§3.5 安排点①）", async () => {
        const projectId = checkpointTestId("bgc-batch-proj");
        const sessionId = checkpointTestId("bgc-batch-sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        // 覆盖写：applyBatchIngest 绕过 revision-aware 服务直调 WriteWithRevision.write，
        // 旧版本行被挤出「当前」、blob 引用转移——没有提交后安排就要等下一次任意
        // 安排点或启动兜底才回收（正是审查点名的缺口）。
        await db.writeWorkplaceFile(projectId, sessionId, "overwrite.md", "batch-resident-content");
        const batchSvc = new VfsBatchIoManager(db.conn, new SqliteVfsEntryRepository(db.conn));
        const targetDir = SessionFiles.workplaceRoot(projectId, sessionId);
        const plan = unwrap(await batchSvc.planBatchIngest(targetDir, [
            { kind: "file", relativePath: "overwrite.md", bytes: new TextEncoder().encode("batch-overwritten-content") },
        ]));
        assert.equal(plan.conflicts.length, 1, "覆盖既有路径需确认后写入");
        const watcher = watchSchedule();
        try {
            const applied = await batchSvc.applyBatchIngest(targetDir, plan, { overwriteConfirmed: true });
            assert.ok(applied.ok, `batch apply failed: ${applied.ok ? "" : (applied.error as { detail?: string }).detail}`);
            assert.deepEqual(applied.value.written, [`${targetDir}/overwrite.md`]);
            assert.ok(watcher.scheduled.includes("blob-gc"), `批量导入链应安排 blob-gc: ${watcher.scheduled.join(",")}`);
            assert.ok(watcher.scheduled.includes("version-cleanup"), `批量导入链应安排 version-cleanup: ${watcher.scheduled.join(",")}`);
        } finally {
            watcher.restore();
        }
        await runBlobGc();
        await assertBlobCountingInvariant("批量导入后");
    });
});
