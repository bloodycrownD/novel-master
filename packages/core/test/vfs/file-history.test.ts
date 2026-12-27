/**
 * 文件历史服务面（T-FH1 / T-FH2 / T-FH3）。
 *
 * 版本模型：普通写入（write / edit / 移动 / 拷贝）不记版本；版本行只在删除（墓碑）、
 * 用户保存与智能体落盘、检查点捕获、导入、还原这些时刻经版本记录入口追加。
 * 本文件用 `saveVersion`（写入后显式记一版）造历史，再从 `fileHistoryService` 读。
 *
 * - T-FH1：三层（全局 / 项目 / 会话）按 path 列版本序列（时间序、source、当前标记）；
 *   相邻同 content_hash 合并展示（组保留最新版本）；墓碑独立成条；不存在的路径返回空。
 * - T-FH2：还原是一次新的保存（产生新版本），只改该文件、不碰消息与消息快照截断点；
 *   对墓碑版本的还原 = 恢复已删除文件（取墓碑前最近一个有效版本的内容）。
 * - T-FH3：超保留上限清理后，当前内容与最近若干版不受影响、更早无引用版本被清，
 *   且历史条目仍可还原（合并组指向组内最新版本）。
 *
 * @module test/vfs/file-history
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { VersionCleanup } from "../../src/internal/domain/manager/maintenance/version-cleanup.manager.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT } from "../../src/api/model/persistent-preferences/preference-keys.js";
import { SessionFilesManager } from "../../src/internal/domain/manager/message/session-files.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { outcomeValue } from "../helpers/outcome-value.js";
import { unwrap } from "../helpers/result-unwrap.js";
import type { VfsRevisionSource } from "../../src/internal/domain/model/vfs/vfs-revision.js";
import { Hash } from "../../src/api/common/util/hash.js";
import { Random } from "../../src/api/common/util/random.js";
import { VfsRoots } from "../../src/api/model/vfs/vfs-roots.js";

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
const wp = (rel: string): string => `${VfsRoots.sessionWorkplace(projectId, sessionId)}/${rel}`;

const fileHistoryService = () => freshCore(db.conn).get("fileHistoryService");
const versionManager = () => getInternalRow("vfsVersionManager");

/** 列某路径的文件历史（断言前先解包，失败即抛）。 */
async function historyOf(path: string) {
    const listed = await fileHistoryService().listHistory(path);
    assert.ok(listed.ok, `listHistory failed: ${listed.ok ? "" : listed.error.message}`);
    return listed.value;
}

/** 写入并记一版：普通 write 自己不记版，用户保存 / 智能体落盘之后才经版本记录入口记版。 */
async function saveVersion(path: string, content: string, source: VfsRevisionSource = "user"): Promise<string> {
    unwrap(await db.vfs.write(path, content));
    return unwrap(await versionManager().record([path], source, "valid"))[0]!;
}

/** 直接追加一条有效版本行：造「相邻同内容」这种存量库里才有的历史（现在的记录入口遇到同内容会沿用上一版，不新增）。 */
async function appendActiveRow(path: string, version: string, content: string): Promise<void> {
    unwrap(await db.revisionRepo.insert([{ version, path, contentHash: Hash.sha256Hex(content), status: "active", mtimeMs: Date.now(), source: "user" }]));
}

/** 给某路径连写 n 个不同内容版本，返回版本序列。 */
async function writeVersions(path: string, contents: readonly string[]): Promise<string[]> {
    const versions: string[] = [];
    for (const content of contents) {
        versions.push(await saveVersion(path, content));
    }
    return versions;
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

    it("智能体落盘记的版本 source 是 agent", async () => {
        const path = wp("fh-agent.md");
        await saveVersion(path, "a1", "agent");
        assert.equal((await historyOf(path))[0]?.source, "agent");
    });

    it("相邻同 content_hash 合并且组保留最新版本：存量同内容链 + 墓碑隔断不合并", async () => {
        const path = wp("fh-merge.md");
        // v1(A) → v2(A)（相邻同 hash）→ v3(B)。
        const first = await saveVersion(path, "A");
        await appendActiveRow(path, Random.uuid(), "A");
        await writeVersions(path, ["B"]);
        const rows = unwrap(await db.revisionRepo.queryByParams({ path }));
        assert.equal(rows.length, 3, "夹具前置：相邻同 hash 链未造出");

        const history = await historyOf(path);
        // v1(A) 与 v2(A) 合并、组代表保留最新 v2；v3(B) 独立且是当前条目。
        assert.deepEqual(history.map((e) => e.version), [rows[1]!.version, rows[2]!.version]);
        assert.equal(history[0]?.isCurrent, false);
        assert.equal(history[1]?.version, rows[2]!.version);
        assert.equal(history[1]?.isCurrent, true);

        // 墓碑隔断：删除后墓碑独立成条，不与相邻 active 合并。
        unwrap(await db.vfs.rm(path));
        const tombstoned = await historyOf(path);
        assert.equal(tombstoned.length, 3);
        assert.equal(tombstoned.at(-1)?.status, "deleted");
        // entry 行已删：全序列无当前条目。
        assert.ok(tombstoned.every((e) => !e.isCurrent));
    });

    it("移动不改历史：旧路径的历史留在旧路径且都不是当前，新路径没有历史", async () => {
        const from = wp("fh-move-from.md");
        const to = wp("fh-move-to.md");
        const versions = await writeVersions(from, ["r1", "r2"]);
        unwrap(await db.vfs.mv(from, to));

        assert.deepEqual(await historyOf(to), [], "移动不记版本，新路径没有历史");
        const oldHistory = await historyOf(from);
        assert.deepEqual(oldHistory.map((e) => e.version), versions, "旧路径的历史按路径保留");
        assert.ok(oldHistory.every((e) => !e.isCurrent), "旧路径已无 entry 行，无当前条目");
    });

    it("不存在的路径返回空序列不报错", async () => {
        assert.deepEqual(await historyOf(wp("fh-never-existed.md")), []);
    });
});

describe("T-FH2 单文件还原", () => {
    it("还原是一次新的保存：产生新版本且只改该文件，历史追加一条", async () => {
        const path = wp("fh-restore.md");
        const untouched = wp("fh-restore-other.md");
        const versions = await writeVersions(path, ["v1", "v2"]);
        await writeVersions(untouched, ["keep"]);
        const restored = await fileHistoryService().restoreToVersion(path, versions[0]!);
        assert.ok(restored.ok, `restore failed: ${restored.ok ? "" : restored.error.message}`);

        const read = await db.vfs.read(path);
        assert.ok(read.ok && read.value.content === "v1", "还原后内容回到所选版本");
        const head = unwrap(await db.entryRepo.queryByPath(path));
        assert.equal(head?.version, restored.value.restoredVersion, "条目头推进到还原产生的新号");
        assert.notEqual(restored.value.restoredVersion, versions[0]!, "还原是普通写入（新版本），不是拨回");

        const history = await historyOf(path);
        const last = history.at(-1);
        assert.equal(last?.version, restored.value.restoredVersion);
        assert.equal(last?.isCurrent, true);
        const other = await db.vfs.read(untouched);
        assert.ok(other.ok && other.value.content === "keep", "只改该文件，其他文件不受影响");
    });

    it("还原不碰消息链：消息与快照截断点在还原前后一致", async () => {
        const path = wp("fh-restore-quiet.md");
        const versions = await writeVersions(path, ["q1", "q2"]);
        const message = await db.appendMessage(sessionId, "user", "fh-quiet");
        unwrap(await db.messageCheckpoint.capture(sessionId, projectId, message.id));
        const messagesBefore = unwrap(await db.messages.queryByParams({ sessionId: sessionId }));
        const snapshotBefore = await db.snapshotVersionOf(message.id);
        assert.ok(snapshotBefore != null && snapshotBefore.length > 0, "夹具前置：capture 应写入非空截断点");

        const restored = await fileHistoryService().restoreToVersion(path, versions[0]!);
        assert.ok(restored.ok, `restore failed: ${restored.ok ? "" : restored.error.message}`);

        const messagesAfter = unwrap(await db.messages.queryByParams({ sessionId: sessionId }));
        assert.equal(messagesAfter.length, messagesBefore.length, "消息不动：还原不截断消息");
        assert.deepEqual(messagesAfter.map((m) => m.id), messagesBefore.map((m) => m.id));
        const after = unwrap(await db.messages.queryById(message.id));
        assert.equal(after?.snapshotVersion, snapshotBefore, "快照截断点不动：还原不新建、不删除快照");
    });

    it("当前内容与所选版本相同时，还原沿用那一版、不新增版本行", async () => {
        const path = wp("fh-restore-same.md");
        // v1(A) → v2(B) → v3(A)：当前内容与所选版本 v1 相同。
        const versions = await writeVersions(path, ["A", "B", "A"]);
        const restored = await fileHistoryService().restoreToVersion(path, versions[0]!);
        assert.ok(restored.ok, `restore failed: ${restored.ok ? "" : restored.error.message}`);
        assert.equal(restored.value.restoredVersion, versions.at(-1), "同内容沿用已有的那一版");
        const rows = unwrap(await db.revisionRepo.queryByParams({ path }));
        assert.equal(rows.length, 3, "没有新增版本行");
    });

    it("对墓碑版本的还原 = 恢复已删除文件：取墓碑前最近 active 内容", async () => {
        const path = wp("fh-restore-tombstone.md");
        // v1(A) → v2(B) → 墓碑：恢复墓碑应取 v2(B)，不是更早的 v1(A)。
        const versions = await writeVersions(path, ["A", "B"]);
        unwrap(await db.vfs.rm(path));
        const tombstone = unwrap(await db.revisionRepo.queryByParams({ path })).at(-1)!.version;
        assert.ok(tombstone > versions.at(-1)!, "夹具前置：墓碑是新的全局号");

        const restored = await fileHistoryService().restoreToVersion(path, tombstone);
        assert.ok(restored.ok, `墓碑还原失败: ${restored.ok ? "" : restored.error.message}`);
        const read = await db.vfs.read(path);
        assert.ok(read.ok && read.value.content === "B", "恢复的是删除前最近内容 B（非更早的 A）");
        const rows = unwrap(await db.revisionRepo.queryByParams({ path }));
        assert.equal(rows.at(-1)?.version, restored.value.restoredVersion);
        assert.equal(rows.at(-1)?.status, "active");
    });

    it("还原不存在的版本报 VFS_NOT_FOUND", async () => {
        const path = wp("fh-restore-missing.md");
        await writeVersions(path, ["m1"]);
        const restored = await fileHistoryService().restoreToVersion(path, "00000000-0000-7000-8000-000000000000");
        assert.ok(!restored.ok && restored.error.key === "VFS_NOT_FOUND");
    });
});

describe("T-FH3 超保留上限清理后的文件历史", () => {
    /** T-FH3 用独立无快照会话：有快照会话的工作区版本按截断上限规则清理，不走 limit。 */
    async function isolatedSession(prefix: string): Promise<{ pid: string; sid: string; path: (rel: string) => string }> {
        const pid = checkpointTestId(`${prefix}-p`);
        const sid = checkpointTestId(`${prefix}-s`);
        await db.createProject(pid);
        await db.createSession(pid, sid);
        return { pid, sid, path: (rel) => `${VfsRoots.sessionWorkplace(pid, sid)}/${rel}` };
    }

    it("清理后当前内容与最近若干版保留、更早无引用版本被清且条目仍可还原", async () => {
        const iso = await isolatedSession("fh-cleanup");
        const path = iso.path("fh-cleanup.md");
        const versions = await writeVersions(path, ["c1", "c2", "c3", "c4"]);
        const prefs = freshCore(db.conn).get("persistentPreferences");
        unwrap(await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "2"));
        try {
            const cleaned = unwrap(await new VersionCleanup().run({ batchBudget: 100 }));
            assert.equal(cleaned.done, true);
            const remaining = unwrap(await db.revisionRepo.queryByParams({ path })).map((row) => row.version);
            // 上限 2 只数无引用版本：head(v4) + 最近两份无引用（v2、v3），v1 被收走。
            assert.ok(!remaining.includes(versions[0]!), "更早无引用版本被清理");
            assert.equal(remaining.length, 3);

            const history = await historyOf(path);
            assert.deepEqual(history.map((e) => e.version), remaining, "文件历史反映清理结果");
            assert.equal(history.at(-1)?.version, versions.at(-1));
            assert.equal(history.at(-1)?.isCurrent, true, "当前内容不受影响");
            // 幸存的历史条目仍可还原（文件历史是恢复入口，不能指向已清理行）。
            const restored = await fileHistoryService().restoreToVersion(path, history[0]!.version);
            assert.ok(restored.ok, `清理后历史条目应仍可还原: ${restored.ok ? "" : restored.error.message}`);
            const read = await db.vfs.read(path);
            assert.ok(read.ok && read.value.content === "c2");
        } finally {
            unwrap(await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT)));
        }
    });

    it("合并条目指向组内最新版本：清理收走组内旧版本后条目仍可还原", async () => {
        const iso = await isolatedSession("fh-cleanup-merge");
        const path = iso.path("fh-cleanup-merge.md");
        // v1(A) → v2(A)：相邻同 hash 组，合并后组代表是 v2；再写 v3(B) 让 v1、v2 都成为无引用版本。
        const first = await saveVersion(path, "A");
        await appendActiveRow(path, Random.uuid(), "A");
        await writeVersions(path, ["B"]);
        const prefs = freshCore(db.conn).get("persistentPreferences");
        unwrap(await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "1"));
        try {
            unwrap(await new VersionCleanup().run({ batchBudget: 100 }));
            const remaining = unwrap(await db.revisionRepo.queryByParams({ path }));
            const history = await historyOf(path);
            // 组代表保留组内最新 v2：v1 被清理后，合并条目仍指向幸存版本。
            assert.equal(history.length, 2);
            assert.equal(history[0]?.version, remaining[0]?.version, "合并条目必须是组内幸存的最新版本，不是已被清理的最早版本");
            assert.ok(remaining.every((row) => history.some((e) => e.version === row.version)), "历史条目不得指向已清理的版本行");
            const restored = await fileHistoryService().restoreToVersion(path, history[0]!.version);
            assert.ok(restored.ok, `合并条目还原失败: ${restored.ok ? "" : restored.error.message}`);
            const read = await db.vfs.read(path);
            assert.ok(read.ok && read.value.content === "A");
        } finally {
            unwrap(await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(VFS_VERSION_RETENTION_DEFAULT)));
        }
    });
});
