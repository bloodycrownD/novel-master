/**
 * version-cleanup 任务的清理规则（T-GC1 / T-GC2，spec §8 / §3.2）。
 *
 * - T-GC1：五类无引用版本（prd.md:154 ①~⑤）各自被收走（①中间版本 / ④删锚点
 *   后释放两类直接覆盖，③ meta 路径与 ② 界面改动同属「无锚点引用」判定面，
 *   ⑤ 补偿链在 fail-restore-compensation 翻修文件锁）；被存活锚点引用的版本与
 *   当前版本不收；孤儿 record 存在时其版本仍被收走（引用集只算存活锚点）；
 *   rename 后旧路径历史被存活锚点保护、新路径历史含 source='rename' 当前版本；
 *   补偿链 hardDelete 不收走被锚点引用的历史版本（变更点 15 限定）。
 * - T-GC2：保留上限默认 20 只数无引用版本；改设置生效；非法值回落默认；
 *   被引用版本超限不清理。
 *
 * @module test/maintenance/version-cleanup
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createVersionCleanupTask } from "../../src/internal/domain/manager/maintenance/version-cleanup.manager.js";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT, VfsVersionRetention } from "@/api/model/persistent-preferences/preference-keys.js";
import { createPersistentPreferences } from "../../src/api/factory/persistent-preferences/create-persistent-preferences.js";
import { SqliteMessageCheckpointRepository } from "../../src/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";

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

/** 会话 workplace 内某相对路径的绝对路径。 */
const wp = (rel: string): string => SessionFiles.workplacePath(projectId, sessionId, rel);

/** 当前库内某路径的版本号集合（version 升序）。 */
async function versionsOf(path: string): Promise<number[]> {
    return (await db.revisionRepo.listByPath(path)).map((row) => row.version);
}

/** 给某相对路径连写 n 个不同内容版本，返回写入后的版本序列。 */
async function writeVersions(rel: string, n: number): Promise<number[]> {
    for (let i = 0; i < n; i++) {
        await db.writeWorkplaceFile(projectId, sessionId, rel, `${rel}#${i}`);
    }
    return versionsOf(wp(rel));
}

describe("version-cleanup（T-GC2 保留上限）", () => {
    it("默认上限 20：只数无引用版本，超限收最旧，当前版本不收", async () => {
        const rel = "limit-default.md";
        const versions = await writeVersions(rel, 25);
        await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
        const remaining = await versionsOf(wp(rel));
        // head（v25，当前版本）+ 最近 20 份无引用；v1..v4 收走。
        assert.equal(remaining.length, 21);
        assert.equal(remaining.at(-1), versions.at(-1));
        assert.ok(!remaining.includes(versions[0]!));
        assert.ok(remaining.includes(versions[4]!));
    });

    it("改设置生效：上限改小后多收最旧的无引用版本", async () => {
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "5");
        try {
            const rel = "limit-small.md";
            const versions = await writeVersions(rel, 10);
            await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            const remaining = await versionsOf(wp(rel));
            // head（v10）+ 最近 5 份无引用（v5..v9）——当前版本不占候选名额。
            assert.equal(remaining.length, 6);
            assert.equal(remaining.at(-1), versions.at(-1));
            assert.equal(remaining[0], versions[4]!);
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT));
        }
    });

    it("非法值回落默认 20", async () => {
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "abc");
        try {
            const rel = "limit-invalid.md";
            await writeVersions(rel, 25);
            await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            const remaining = await versionsOf(wp("limit-invalid.md"));
            assert.equal(remaining.length, 21);
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT));
        }
    });

    it("被存活锚点引用的版本超限不清理", async () => {
        const rel = "referenced-kept.md";
        const message = await db.appendMessage(sessionId, "assistant", "ref-kept");
        // v1..v10 → capture 保护 v10 → 再写 v11..v25。
        for (let i = 0; i < 10; i++) {
            await db.writeWorkplaceFile(projectId, sessionId, rel, `ref#${i}`);
        }
        const mid = (await versionsOf(wp(rel))).at(-1)!;
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        for (let i = 10; i < 25; i++) {
            await db.writeWorkplaceFile(projectId, sessionId, rel, `ref#${i}`);
        }
        await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
        const remaining = await versionsOf(wp(rel));
        // 无引用候选 = 24 份（v1..v9, v11..v25），收最旧 4 份（v1..v4）；v10 被锚点
        // 引用、不在候选集，无论多旧都保留；v25 是当前版本。
        assert.ok(remaining.includes(mid));
        assert.equal(remaining.length, 22);
    });
});

describe("version-cleanup（T-GC1 引用口径）", () => {
    it("孤儿 record 不保护版本：删锚点后其引用的版本按无引用口径收走", async () => {
        const rel = "orphan-record.md";
        const message = await db.appendMessage(sessionId, "assistant", "orphan");
        await writeVersions(rel, 25);
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        // 锚点删除（record 成为孤儿）：引用集只算存活锚点——被撤销轮次的版本不再受保护。
        await new SqliteMessageCheckpointRepository(db.conn).deleteCheckpointsForMessages(sessionId, [message.id]);
        await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
        const remaining = await versionsOf(wp(rel));
        assert.equal(remaining.length, 21);
    });

    it("rename 两侧：旧路径历史被存活锚点保护不被清理，新路径历史含 source='rename' 当前版本", async () => {
        const rel = "renamed.md";
        const message = await db.appendMessage(sessionId, "assistant", "rename");
        await db.writeWorkplaceFile(projectId, sessionId, rel, "renamed-v1");
        const beforeRename = (await versionsOf(wp(rel))).at(-1)!;
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const moved = await db.vfs.renamePath(wp(rel), wp("renamed-2.md"));
        assert.ok(moved.ok, `renamePath failed: ${moved.ok ? "" : moved.error.detail}`);
        // 人为压低上限并塞满其他无引用版本，逼清理真删东西。
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "1");
        try {
            await writeVersions("noise.md", 30);
            await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            // 旧路径的 rename 前版本仍被存活锚点 record 引用 → 不收。
            assert.deepEqual(await versionsOf(wp(rel)), [beforeRename]);
            // 新路径：head 是 source='rename' 的当前版本。
            const newHistory = await db.revisionRepo.listByPath(wp("renamed-2.md"));
            assert.equal(newHistory.length, 1);
            assert.equal(newHistory[0]!.source, "rename");
            assert.equal(newHistory[0]!.version, (await db.entryRepo.findByPath(wp("renamed-2.md"))).value?.version);
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT));
        }
    });

    it("补偿链 hardDelete 当场清无引用版本，只留被锚点引用的一份（变更点 15 的「无引用」限定）", async () => {
        const rel = "hard-deleted.md";
        const message = await db.appendMessage(sessionId, "assistant", "harddel");
        await writeVersions(rel, 3);
        const kept = (await versionsOf(wp(rel))).at(-1)!;
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const wiped = await db.vfs.hardDelete(wp(rel));
        assert.ok(wiped.ok, `hardDelete failed: ${wiped.ok ? "" : wiped.error.detail}`);
        // 变更点 15 字面口径（2026-12-05 用户拍板）：hardDelete 同事务清掉该路径
        // 无引用版本，只剩被存活锚点引用的一份（回滚按路径恢复仍可达，验收
        // prd.md:227——无脑按路径删全版本会连带仍可回滚到的内容）。
        assert.deepEqual(await versionsOf(wp(rel)), [kept]);
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "1");
        try {
            await writeVersions("noise2.md", 30);
            await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            // 后续清理按上限 1 收 noise2 的无引用候选，但被锚点引用的版本不按
            // 「无引用」收走、超限也不清。
            assert.deepEqual(await versionsOf(wp(rel)), [kept]);
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT));
        }
    });

    it("全局 meta 路径（无检查点引用层）的无引用版本同规则清理（第③类）", async () => {
        const metaPath = "/meta/skills/cleanup-probe.md";
        for (let i = 0; i < 25; i++) {
            const written = await db.vfs.write(metaPath, `meta#${i}`);
            assert.ok(written.ok, `meta write failed: ${written.ok ? "" : written.error.detail}`);
        }
        await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
        const remaining = await versionsOf(metaPath);
        assert.equal(remaining.length, 21);
    });
});
