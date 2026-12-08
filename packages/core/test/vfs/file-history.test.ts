/**
 * 文件历史服务面（T-FH1 / T-FH2 / T-FH3，变更点 36，spec §8）。
 *
 * - T-FH1：三层（全局 / 项目 / 会话）按 path 列版本序列（时间序、source、当前
 *   标记）；相邻同 content_hash 合并展示（组保留最新版本）；rename 后新路径历史
 *   以 source='rename' 当前版本开始、旧路径历史保留（验收 prd.md:230-233）。
 * - T-FH2：单文件还原产生 source='restore' 新版本、消息不动、只改该文件；同文
 *   还原也发新版本（restore 不走短路）；对墓碑版本的还原 = 恢复已删除文件（软删
 *   墓碑取前驱 active 内容；hardDelete 当场清无引用历史，被检查点引用的版本仍可
 *   还原复活 entry——变更点 15 字面口径）。
 * - T-FH3：超保留上限清理后，当前内容与最近若干版不受影响、更早无引用版本被清，
 *   且历史条目仍可还原（与 T-GC2 衔接；同时锁「合并组保留最新」——组代表指向
 *   组内最新版本才不会落在已被清理的行上）。
 *
 * @module test/vfs/file-history
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { FileHistory } from "../../src/internal/domain/manager/vfs/file-history.manager.js";
import { createVersionCleanupTask } from "../../src/internal/domain/manager/maintenance/version-cleanup.manager.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT, VfsVersionRetention } from "@/api/model/persistent-preferences/preference-keys.js";
import { createPersistentPreferences } from "../../src/api/factory/persistent-preferences/create-persistent-preferences.js";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { outcomeValue } from "../helpers/outcome-value.js";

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

/** 列某路径的文件历史（断言前先解包，失败即抛）。 */
async function historyOf(path: string) {
    const listed = await FileHistory.listHistory(db.conn, path);
    assert.ok(listed.ok, `listHistory failed: ${listed.ok ? "" : listed.error.detail}`);
    return listed.value;
}

/** 给某路径连写 n 个不同内容版本，返回版本序列。 */
async function writeVersions(path: string, contents: readonly string[]): Promise<number[]> {
    for (const content of contents) {
        const written = await db.vfs.write(path, content);
        assert.ok(written.ok, `write failed: ${written.ok ? "" : written.error.detail}`);
    }
    return (await db.revisionRepo.listByPath(path)).map((row) => row.version);
}

describe("T-FH1 文件历史查看", () => {
    it("三层路径同一入口按时间序列出：version 升序、source、当前标记落最新版", async () => {
        const globalPath = "/workplace/fh-global.md";
        const projectPath = `/projects/${projectId}/workplace/fh-project.md`;
        const sessionPath = wp("fh-session.md");
        const globalVersions = await writeVersions(globalPath, ["g1", "g2"]);
        const projectVersions = await writeVersions(projectPath, ["p1"]);
        const sessionVersions = await writeVersions(sessionPath, ["s1"]);

        const globalHistory = await historyOf(globalPath);
        assert.deepEqual(globalHistory.map((e) => e.version), globalVersions, "全局路径历史应为 version 升序全序列");
        assert.equal(globalHistory.at(-1)?.isCurrent, true);
        assert.equal(globalHistory[0]?.isCurrent, false);
        assert.equal(globalHistory[0]?.source, "user");
        assert.equal(globalHistory[0]?.status, "active");

        const projectHistory = await historyOf(projectPath);
        assert.deepEqual(projectHistory.map((e) => e.version), projectVersions);
        assert.equal(projectHistory[0]?.isCurrent, true);

        const sessionHistory = await historyOf(sessionPath);
        assert.deepEqual(sessionHistory.map((e) => e.version), sessionVersions);
        assert.equal(sessionHistory[0]?.isCurrent, true);
    });

    it("相邻同 content_hash 合并且组保留最新版本：restore 同文链 + 墓碑隔断不合并", async () => {
        const path = wp("fh-merge.md");
        // v1(A) → restore(v1) 同文发 v2(A, restore)（相邻同 hash）→ v3(B)。
        const versions = await writeVersions(path, ["A"]);
        const restored = await FileHistory.restoreToVersion(db.conn, path, versions[0]!);
        assert.ok(restored.ok, `restore failed: ${restored.ok ? "" : restored.error.detail}`);
        await writeVersions(path, ["B"]);
        const rows = await db.revisionRepo.listByPath(path);
        assert.equal(rows.length, 3, "夹具前置：相邻同 hash 链未造出");

        const history = await historyOf(path);
        // v1(A) 与 v2(A) 合并、组代表保留最新 v2；v3(B) 独立且是当前条目。
        assert.deepEqual(history.map((e) => e.version), [rows[1]!.version, rows[2]!.version]);
        assert.equal(history[0]?.source, "restore");
        assert.equal(history[0]?.isCurrent, false);
        assert.equal(history[1]?.version, rows[2]!.version);
        assert.equal(history[1]?.isCurrent, true);

        // 墓碑隔断：删除后墓碑独立成条，不与相邻 active 合并。
        const removed = await db.vfs.delete(path);
        assert.ok(removed.ok, `delete failed: ${removed.ok ? "" : removed.error.detail}`);
        const tombstoned = await historyOf(path);
        assert.equal(tombstoned.length, 3);
        assert.equal(tombstoned.at(-1)?.status, "deleted");
        // entry 行已删：全序列无当前条目。
        assert.ok(tombstoned.every((e) => !e.isCurrent));
    });

    it("rename 后新路径历史以 source='rename' 当前版本开始、旧路径历史保留", async () => {
        const from = wp("fh-rename-from.md");
        const to = wp("fh-rename-to.md");
        const versions = await writeVersions(from, ["r1", "r2"]);
        const moved = await db.vfs.renamePath(from, to);
        assert.ok(moved.ok, `renamePath failed: ${moved.ok ? "" : moved.error.detail}`);

        const newHistory = await historyOf(to);
        assert.equal(newHistory.length, 1, "新路径历史从改名那一刻开始");
        assert.equal(newHistory[0]?.source, "rename");
        assert.equal(newHistory[0]?.isCurrent, true);
        assert.notEqual(newHistory[0]?.version, versions.at(-1), "rename 版本行是新全局号");

        const oldHistory = await historyOf(from);
        assert.deepEqual(oldHistory.map((e) => e.version), versions, "旧路径历史按路径断开但保留");
        assert.ok(oldHistory.every((e) => !e.isCurrent), "旧路径已无 entry 行，无当前条目");
    });

    it("hardDelete 当场清掉无引用历史（变更点 15 字面口径）；被检查点引用的版本保留可查", async () => {
        const path = wp("fh-hard-deleted.md");
        await writeVersions(path, ["h1", "h2"]);
        const wiped = await db.vfs.hardDelete(path);
        assert.ok(wiped.ok, `hardDelete failed: ${wiped.ok ? "" : wiped.error.detail}`);
        assert.deepEqual(await historyOf(path), [], "无引用历史随 hardDelete 当场清掉");

        // 被存活锚点引用的版本保留（回滚仍可达）：历史仍可查、无当前条目
        const keptPath = wp("fh-hard-kept.md");
        const keptVersions = await writeVersions(keptPath, ["k1", "k2"]);
        const message = await db.appendMessage(sessionId, "assistant", "fh-hardkept");
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const wipedKept = await db.vfs.hardDelete(keptPath);
        assert.ok(wipedKept.ok, `hardDelete failed: ${wipedKept.ok ? "" : wipedKept.error.detail}`);
        const keptHistory = await historyOf(keptPath);
        assert.deepEqual(keptHistory.map((e) => e.version), [keptVersions.at(-1)!]);
        assert.ok(keptHistory.every((e) => !e.isCurrent), "entry 已删，无当前条目");
    });

    it("不存在的路径返回空序列不报错", async () => {
        assert.deepEqual(await historyOf(wp("fh-never-existed.md")), []);
    });
});

describe("T-FH2 单文件还原", () => {
    it("还原产生 source='restore' 新版本且只改该文件，历史追加 restore 记录", async () => {
        const path = wp("fh-restore.md");
        const untouched = wp("fh-restore-other.md");
        const versions = await writeVersions(path, ["v1", "v2"]);
        await writeVersions(untouched, ["keep"]);
        const restored = await FileHistory.restoreToVersion(db.conn, path, versions[0]!);
        assert.ok(restored.ok, `restore failed: ${restored.ok ? "" : restored.error.detail}`);

        const read = await db.vfs.read(path);
        assert.ok(read.ok && read.value.content === "v1", "还原后内容回到所选版本");
        const head = await db.entryRepo.findByPath(path);
        assert.equal(head.value?.version, restored.value.restoredVersion, "head 推进到还原产生的新号");
        assert.notEqual(restored.value.restoredVersion, versions[0]!, "还原是普通写入（新版本），不是拨回");

        const history = await historyOf(path);
        const last = history.at(-1);
        assert.equal(last?.source, "restore");
        assert.equal(last?.version, restored.value.restoredVersion);
        assert.equal(last?.isCurrent, true);
        const other = await db.vfs.read(untouched);
        assert.ok(other.ok && other.value.content === "keep", "只改该文件，其他文件不受影响");
    });

    it("还原不碰消息链：消息与检查点锚点在还原前后一致", async () => {
        const path = wp("fh-restore-quiet.md");
        const versions = await writeVersions(path, ["q1", "q2"]);
        const message = await db.appendMessage(sessionId, "assistant", "fh-quiet");
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const messagesBefore = outcomeValue(await db.messages.listBySession(sessionId));
        const anchorsBefore = [...(await db.checkpointRepo.listAliveRecordHashes())].sort();

        const restored = await FileHistory.restoreToVersion(db.conn, path, versions[0]!);
        assert.ok(restored.ok, `restore failed: ${restored.ok ? "" : restored.error.detail}`);

        const messagesAfter = outcomeValue(await db.messages.listBySession(sessionId));
        assert.equal(messagesAfter.length, messagesBefore.length, "消息不动：还原不截断消息");
        assert.deepEqual(messagesAfter.map((m) => m.id), messagesBefore.map((m) => m.id));
        const anchorsAfter = [...(await db.checkpointRepo.listAliveRecordHashes())].sort();
        assert.deepEqual(anchorsAfter, anchorsBefore, "检查点锚点不动：还原不新建、不删除锚点");
    });

    it("同文还原也发新版本（restore 不走同文短路）", async () => {
        const path = wp("fh-restore-same.md");
        // v1(A) → v2(B) → v3(A)：head 内容与所选版本 v1 相同。
        const versions = await writeVersions(path, ["A", "B", "A"]);
        const restored = await FileHistory.restoreToVersion(db.conn, path, versions[0]!);
        assert.ok(restored.ok, `restore failed: ${restored.ok ? "" : restored.error.detail}`);
        assert.notEqual(restored.value.restoredVersion, versions.at(-1), "同文还原仍发新版本");
        const head = await db.entryRepo.findByPath(path);
        assert.equal(head.value?.version, restored.value.restoredVersion);
        const rows = await db.revisionRepo.listByPath(path);
        assert.equal(rows.at(-1)?.source, "restore", "还原动作记入历史");
    });

    it("对墓碑版本的还原 = 恢复已删除文件：取墓碑前最近 active 内容（软删）", async () => {
        const path = wp("fh-restore-tombstone.md");
        // v1(A) → v2(B) → v3 墓碑：恢复墓碑应取 v2(B)，不是更早的 v1(A)。
        const versions = await writeVersions(path, ["A", "B"]);
        const removed = await db.vfs.delete(path);
        assert.ok(removed.ok, `delete failed: ${removed.ok ? "" : removed.error.detail}`);
        const tombstone = (await db.revisionRepo.listByPath(path)).at(-1)!.version;
        assert.equal(tombstone, versions.at(-1)! + 1, "夹具前置：墓碑是新全局号");

        const restored = await FileHistory.restoreToVersion(db.conn, path, tombstone);
        assert.ok(restored.ok, `墓碑还原失败: ${restored.ok ? "" : restored.error.detail}`);
        const read = await db.vfs.read(path);
        assert.ok(read.ok && read.value.content === "B", "恢复的是删除前最近内容 B（非更早的 A）");
        const rows = await db.revisionRepo.listByPath(path);
        assert.equal(rows.at(-1)?.source, "restore");
        assert.equal(rows.at(-1)?.version, restored.value.restoredVersion);
    });

    it("hardDelete 后被检查点引用的历史版本仍可还原复活 entry", async () => {
        const path = wp("fh-restore-revive.md");
        const versions = await writeVersions(path, ["alive"]);
        const message = await db.appendMessage(sessionId, "assistant", "fh-revive");
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const wiped = await db.vfs.hardDelete(path);
        assert.ok(wiped.ok, `hardDelete failed: ${wiped.ok ? "" : wiped.error.detail}`);
        const gone = await db.entryRepo.findByPath(path);
        assert.equal(gone.value, null, "夹具前置：entry 行已被硬删");

        const restored = await FileHistory.restoreToVersion(db.conn, path, versions[0]!);
        assert.ok(restored.ok, `复活还原失败: ${restored.ok ? "" : restored.error.detail}`);
        const read = await db.vfs.read(path);
        assert.ok(read.ok && read.value.content === "alive", "entry 已按路径复活且内容还原");
    });

    it("还原不存在的版本报 VFS_NOT_FOUND", async () => {
        const path = wp("fh-restore-missing.md");
        await writeVersions(path, ["m1"]);
        const restored = await FileHistory.restoreToVersion(db.conn, path, 999999);
        assert.ok(!restored.ok && restored.error.key === "VFS_NOT_FOUND");
    });
});

describe("T-FH3 超保留上限清理后的文件历史", () => {
    it("清理后当前内容与最近若干版保留、更早无引用版本被清且条目仍可还原", async () => {
        const path = wp("fh-cleanup.md");
        const versions = await writeVersions(path, ["c1", "c2", "c3", "c4"]);
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "2");
        try {
            const cleaned = await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            assert.equal(cleaned.done, true);
            const remaining = (await db.revisionRepo.listByPath(path)).map((row) => row.version);
            // 上限 2 只数无引用版本：head(v4) + 最近两份无引用（v2、v3），v1 被收走。
            assert.ok(!remaining.includes(versions[0]!), "更早无引用版本被清理");
            assert.equal(remaining.length, 3);

            const history = await historyOf(path);
            assert.deepEqual(history.map((e) => e.version), remaining, "文件历史反映清理结果");
            assert.equal(history.at(-1)?.version, versions.at(-1));
            assert.equal(history.at(-1)?.isCurrent, true, "当前内容不受影响");
            // 幸存的历史条目仍可还原（文件历史是恢复入口，不能指向已清理行）。
            const restored = await FileHistory.restoreToVersion(db.conn, path, history[0]!.version);
            assert.ok(restored.ok, `清理后历史条目应仍可还原: ${restored.ok ? "" : restored.error.detail}`);
            const read = await db.vfs.read(path);
            assert.ok(read.ok && read.value.content === "c2");
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT));
        }
    });

    it("合并条目指向组内最新版本：清理收走组内旧版本后条目仍可还原", async () => {
        const path = wp("fh-cleanup-merge.md");
        // v1(A) → restore 同文发 v2(A, restore)：相邻同 hash 组，合并后组代表是 v2。
        const versions = await writeVersions(path, ["A"]);
        await FileHistory.restoreToVersion(db.conn, path, versions[0]!);
        await writeVersions(path, ["B"]);
        const prefs = createPersistentPreferences(db.conn);
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "1");
        try {
            await VersionCleanupTask.run({ conn: db.conn, batchBudget: 100 });
            const remaining = await db.revisionRepo.listByPath(path);
            const history = await historyOf(path);
            // 组代表保留组内最新 v2：v1 被清理后，合并条目仍指向幸存版本。
            assert.equal(history.length, 2);
            assert.equal(history[0]?.version, remaining[0]?.version, "合并条目必须是组内幸存的最新版本，不是已被清理的最早版本");
            assert.ok(remaining.every((row) => history.some((e) => e.version === row.version)), "历史条目不得指向已清理的版本行");
            const restored = await FileHistory.restoreToVersion(db.conn, path, history[0]!.version);
            assert.ok(restored.ok, `合并条目还原失败: ${restored.ok ? "" : restored.error.detail}`);
            const read = await db.vfs.read(path);
            assert.ok(read.ok && read.value.content === "A");
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT));
        }
    });
});
