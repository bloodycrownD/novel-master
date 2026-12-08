/**
 * 锚点删除链的清理安排接线（T-MT2，spec §8 / 变更点 24 / §3.5 安排点②）。
 *
 * truncateAfter（清空与 tail 两分支）/ truncateMessagesAfter / 单条消息删除
 * 不再需要 sweep 且提交后安排 version-cleanup + checkpoint-record-gc——旧形态
 * 「截断链传 sweepRevisions:false 不做任何回收」的缺口就此消除（prd.md:195）。
 * 安排用 mock 观测；实际回收由 runOne 走通（版本按无引用口径收走）。
 *
 * @module test/maintenance/truncate-cleanup-wiring
 */

import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import { Maintenance } from "../../src/internal/infra/task-scheduler/maintenance-registry.js";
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

describe("锚点删除链的清理安排（T-MT2）", () => {
    it("单条消息删除：安排 version-cleanup + checkpoint-record-gc，删除后无引用残留", async () => {
        const message = await db.appendMessage(sessionId, "assistant", "single-del");
        for (let i = 0; i < 25; i++) await db.writeWorkplaceFile(projectId, sessionId, "single.md", `v${i}`);
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "3");
        try {
            const scheduled: string[] = [];
            const scheduleMock = mock.method(Maintenance, "schedule", (_conn: unknown, ...ids: readonly string[]) => {
                scheduled.push(...ids);
            });
            try {
                const deleted = await db.messages.delete(message.id);
                assert.ok(deleted.ok, `messages.delete failed: ${deleted.ok ? "" : deleted.error.detail}`);
                assert.ok(scheduled.includes("version-cleanup"), `安排点缺 version-cleanup: ${scheduled.join(",")}`);
                assert.ok(scheduled.includes("checkpoint-record-gc"), `安排点缺 checkpoint-record-gc: ${scheduled.join(",")}`);
            } finally {
                scheduleMock.mock.restore();
            }
            // 实际回收走通：被删锚点释放的版本按无引用口径收（head + 上限 3）。
            await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            const remaining = await db.revisionRepo.listByPath(wp("single.md"));
            assert.equal(remaining.length, 4);
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "20");
        }
    });

    it("truncateAfter（anchor 分支）：安排清理且无需 sweep，删除后无引用残留", async () => {
        const m1 = await db.appendMessage(sessionId, "assistant", "t1");
        const m2 = await db.appendMessage(sessionId, "assistant", "t2");
        for (let i = 0; i < 25; i++) await db.writeWorkplaceFile(projectId, sessionId, "truncate.md", `v${i}`);
        await db.messageCheckpoint.capture(sessionId, projectId, m2.id);
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "3");
        try {
            const scheduled: string[] = [];
            const scheduleMock = mock.method(Maintenance, "schedule", (_conn: unknown, ...ids: readonly string[]) => {
                scheduled.push(...ids);
            });
            try {
                const truncated = await db.messages.truncateAfter(sessionId, m1.id);
                assert.ok(truncated.ok, `truncateAfter failed: ${truncated.ok ? "" : truncated.error.detail}`);
                assert.ok(scheduled.includes("version-cleanup") && scheduled.includes("checkpoint-record-gc"), `安排点缺失: ${scheduled.join(",")}`);
            } finally {
                scheduleMock.mock.restore();
            }
            await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            const remaining = await db.revisionRepo.listByPath(wp("truncate.md"));
            assert.equal(remaining.length, 4);
            // 锚点已随 tail 截断删除。
            assert.equal(await db.checkpointRepo.hasCheckpoint(sessionId, m2.id), false);
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "20");
        }
    });

    it("truncateAfter（anchor=null 清空整会话分支）：同款安排点且锚点全清", async () => {
        // 清空重聊的生产分支（message.service truncateAfter null 早退，与 anchor 分支
        // 是两处独立语句）：删除全部消息与锚点后同样必须安排清理——删掉 null 分支的
        // Maintenance.schedule 本用例必红。
        const m1 = await db.appendMessage(sessionId, "assistant", "wipe-1");
        for (let i = 0; i < 25; i++) await db.writeWorkplaceFile(projectId, sessionId, "wipe.md", `v${i}`);
        await db.messageCheckpoint.capture(sessionId, projectId, m1.id);
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "3");
        try {
            const scheduled: string[] = [];
            const scheduleMock = mock.method(Maintenance, "schedule", (_conn: unknown, ...ids: readonly string[]) => {
                scheduled.push(...ids);
            });
            try {
                const truncated = await db.messages.truncateAfter(sessionId, null);
                assert.ok(truncated.ok, `truncateAfter(null) failed: ${truncated.ok ? "" : truncated.error.detail}`);
                assert.ok(scheduled.includes("version-cleanup") && scheduled.includes("checkpoint-record-gc"), `清空分支安排点缺失: ${scheduled.join(",")}`);
            } finally {
                scheduleMock.mock.restore();
            }
            await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            const remaining = await db.revisionRepo.listByPath(wp("wipe.md"));
            assert.equal(remaining.length, 4);
            // 整会话锚点已随清空删除。
            assert.equal(await db.checkpointRepo.hasCheckpoint(sessionId, m1.id), false);
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "20");
        }
    });

    it("truncateMessagesAfter（transcript-effects 通道）：同款安排点", async () => {
        const m1 = await db.appendMessage(sessionId, "assistant", "tm1");
        const m2 = await db.appendMessage(sessionId, "assistant", "tm2");
        const { ChatServiceFactory } = await import("../../src/api/factory/chat/chat-service-factory.js");
        const effectsService = ChatServiceFactory.createMessageTranscriptEffects(db.conn);
        const anchor = await db.messages.get(m1.id);
        assert.ok(anchor.ok);
        const scheduled: string[] = [];
        const scheduleMock = mock.method(Maintenance, "schedule", (_conn: unknown, ...ids: readonly string[]) => {
            scheduled.push(...ids);
        });
        try {
            await effectsService.truncateMessagesAfter(sessionId, anchor.value.seq);
            assert.ok(scheduled.includes("version-cleanup") && scheduled.includes("checkpoint-record-gc"), `安排点缺失: ${scheduled.join(",")}`);
            assert.equal(await db.checkpointRepo.hasCheckpoint(sessionId, m2.id), false);
        } finally {
            scheduleMock.mock.restore();
        }
    });
});
