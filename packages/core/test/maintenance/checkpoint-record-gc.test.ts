/**
 * checkpoint-record-gc 与 purge 链的安排点（T-GC3，spec §8 / 变更点 34 / G-2）。
 *
 * - 孤儿记录删除；与 version-cleanup 相互独立、无先后依赖（独立性断言）；
 * - checkpoint 锚点删除（截断 / 单条消息删除）后对应版本可收；
 * - purge-deleted 队列清空后同批安排 version-cleanup 与 checkpoint-record-gc
 *   （安排点②含 purge 链的回归锁，G-2）。
 *
 * @module test/maintenance/checkpoint-record-gc
 */

import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import { Maintenance } from "../../src/internal/domain/manager/maintenance/index.js";
import { CheckpointRecordGcTask } from "../../src/internal/domain/manager/maintenance/checkpoint-record-gc.manager.js";
import { PurgeDeletedTask } from "../../src/internal/domain/manager/maintenance/purge-deleted.manager.js";
import { createVersionCleanupTask } from "../../src/internal/domain/manager/maintenance/version-cleanup.manager.js";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { createPersistentPreferences } from "../../src/api/factory/persistent-preferences/create-persistent-preferences.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention } from "@/api/model/persistent-preferences/preference-keys.js";

/** 与 service/maintenance 装配点同款的保留上限读取口（读偏好 + parse 统一口径）。 */
const VersionCleanupTask = createVersionCleanupTask(async (conn) => {
    const rawLimit = await createPersistentPreferences(conn).getPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
    return VfsVersionRetention.parse(rawLimit.ok ? rawLimit.value : undefined);
});

let db: CheckpointDb;
let projectId: string;
let sessionId: string;

before(async () => {
    db = await openCheckpointDb();
    projectId = checkpointTestId("proj");
    sessionId = checkpointTestId("sess");
    await db.createProject(projectId);
    await db.createSession(projectId, sessionId);
});
after(async () => {
    await db.conn.close();
});

const wp = (rel: string): string => SessionFiles.workplacePath(projectId, sessionId, rel);

async function writeVersions(rel: string, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
        await db.writeWorkplaceFile(projectId, sessionId, rel, `${rel}#${i}`);
    }
}

describe("checkpoint-record-gc（T-GC3）", () => {
    it("只删无存活锚点引用的孤儿记录，被引用记录不删", async () => {
        const message = await db.appendMessage(sessionId, "assistant", "record-gc");
        await db.writeWorkplaceFile(projectId, sessionId, "gc-a.md", "a");
        await db.writeWorkplaceFile(projectId, sessionId, "gc-b.md", "b");
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        // 改两文件后再次 capture 同一消息：树 A 的 record 失去引用成为孤儿。
        await db.writeWorkplaceFile(projectId, sessionId, "gc-a.md", "a2");
        await db.writeWorkplaceFile(projectId, sessionId, "gc-b.md", "b2");
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const rowCount = async (): Promise<number> => Number((await db.conn.query<{ n: number }>("SELECT COUNT(*) AS n FROM checkpoint_record"))[0]?.n ?? 0);
        const before = await rowCount();
        assert.ok(before >= 2, "夹具应产生两条不同树状态的记录（树 A 为孤儿）");
        await CheckpointRecordGcTask.run({ conn: db.conn, batchBudget: 100 });
        assert.equal(await rowCount(), before - 1);
        // 存活锚点引用的记录原样保留。
        assert.ok((await db.checkpointRepo.listAliveRecordHashes()).size >= 1);
    });

    it("与 version-cleanup 相互独立：record-gc 不删版本行，version-cleanup 不删 record 行", async () => {
        const message = await db.appendMessage(sessionId, "assistant", "independence");
        await writeVersions("indep.md", 25);
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const revisionsBefore = (await db.revisionRepo.listByPath(wp("indep.md"))).length;
        const hashesBefore = (await db.checkpointRepo.listAliveRecordHashes()).size;
        await CheckpointRecordGcTask.run({ conn: db.conn, batchBudget: 100 });
        assert.equal((await db.revisionRepo.listByPath(wp("indep.md"))).length, revisionsBefore, "record-gc 不得动版本行");
        await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
        assert.equal((await db.checkpointRepo.listAliveRecordHashes()).size, hashesBefore, "version-cleanup 不得动 record 行");
    });

    it("锚点删除后对应版本可收：单条消息删除链的安排点承接（安排点②）", async () => {
        const message = await db.appendMessage(sessionId, "assistant", "released");
        await writeVersions("released.md", 25);
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "3");
        try {
            // 模拟单条消息删除链的锚点删除 + 提交后安排的清理（同款组合）。
            await db.checkpointRepo.deleteCheckpointsForMessages(sessionId, [message.id]);
            await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            const remaining = await db.revisionRepo.listByPath(wp("released.md"));
            // 被删锚点释放的版本按无引用口径收：head + 上限 3。
            assert.equal(remaining.length, 4);
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "20");
        }
    });

    it("purge-deleted 队列清空后同批安排 version-cleanup 与 checkpoint-record-gc（G-2）", async () => {
        const scheduled: string[] = [];
        const scheduleMock = mock.method(Maintenance, "schedule", (_conn: unknown, ...ids: readonly string[]) => {
            scheduled.push(...ids);
        });
        try {
            const result = await PurgeDeletedTask.run({ conn: db.conn, batchBudget: 100 });
            assert.deepEqual(result, { done: true });
            assert.ok(scheduled.includes("version-cleanup"), `安排点缺 version-cleanup: ${scheduled.join(",")}`);
            assert.ok(scheduled.includes("checkpoint-record-gc"), `安排点缺 checkpoint-record-gc: ${scheduled.join(",")}`);
            // 末尾双 GC 兜底（标记与清理之间被杀的项只剩这里能回收）。
            assert.ok(scheduled.includes("blob-gc") && scheduled.includes("file-cache-gc"));
        } finally {
            scheduleMock.mock.restore();
        }
    });
});
