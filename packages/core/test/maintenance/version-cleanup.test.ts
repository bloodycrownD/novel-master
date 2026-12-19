/**
 * version-cleanup 任务的清理规则（T-GC1 / T-GC2，spec §8 / §3.2）。
 *
 * - T-GC1：五类无引用版本（prd.md:154 ①~⑤）各自被收走（①中间版本 / ④删锚点
 *   后释放两类直接覆盖，③ meta 路径与 ② 界面改动同属「无锚点引用」判定面，
 *   ⑤ 补偿链在 fail-restore-compensation 翻修文件锁）；被存活锚点引用的版本与
 *   当前版本不收；孤儿 record 存在时其版本仍被收走（引用集只算存活锚点）；
 * - T-GC2：保留上限默认 20 只数无引用版本；改设置生效；非法值回落默认；
 *   被引用版本超限不清理。
 *
 * 版本是检查点快照：写入本身不记版本，本文件的多版本夹具每次写后经登记行 vfsVersionManager 记一版。
 * rename 专版与补偿链 hardDelete 两个行为已不存在（renamePath / hardDelete 已删），对应用例删除。
 *
 * @module test/maintenance/version-cleanup
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VFS_VERSION_RETENTION_DEFAULT } from "../../src/api/model/persistent-preferences/preference-keys.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";

/** version-cleanup 登记为行 versionCleanup；保留上限 run 时现读 nm-preferences KKV，本文件的偏好写入走同一存储。 */
/** 装一代连接（freshCore(conn)）后取内部行：freshCore 返回的 CoreServices.get 只认对外行，内部行经 getInternalRow 读。 */
function coreRow<K extends keyof CoreSet>(conn: TdbcConnection, name: K): CoreSet[K] {
    freshCore(conn);
    return getInternalRow(name);
}

const runCleanup = async (batchBudget: number): Promise<void> => {
    unwrap(await coreRow(db.conn, "versionCleanup").run({ batchBudget }));
};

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
    return unwrap(await db.revisionRepo.queryByParams({ path })).map((row) => row.version);
}

/** 给某相对路径写 n 个版本（每次写后记一版），返回写入后的版本序列。 */
async function writeVersions(rel: string, n: number): Promise<number[]> {
    await writeVersionsFrom(rel, 0, n);
    return versionsOf(wp(rel));
}

/** 从 start 序号起给某相对路径写 n 个版本。 */
async function writeVersionsFrom(rel: string, start: number, n: number): Promise<void> {
    for (let i = start; i < start + n; i++) {
        await db.writeWorkplaceFile(projectId, sessionId, rel, `${rel}#${i}`);
        unwrap(await coreRow(db.conn, "vfsVersionManager").record([wp(rel)], "user", "valid"));
    }
}

describe("version-cleanup（T-GC2 保留上限）", () => {
    it("默认上限 20：只数无引用版本，超限收最旧，当前版本不收", async () => {
        const rel = "limit-default.md";
        const versions = await writeVersions(rel, 25);
        await runCleanup(100);
        const remaining = await versionsOf(wp(rel));
        // head（v25，当前版本）+ 最近 20 份无引用；v1..v4 收走。
        assert.equal(remaining.length, 21);
        assert.equal(remaining.at(-1), versions.at(-1));
        assert.ok(!remaining.includes(versions[0]!));
        assert.ok(remaining.includes(versions[4]!));
    });

    it("改设置生效：上限改小后多收最旧的无引用版本", async () => {
        const prefs = freshCore(db.conn).get("persistentPreferences");
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "5");
        try {
            const rel = "limit-small.md";
            const versions = await writeVersions(rel, 10);
            await runCleanup(100);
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
        const prefs = freshCore(db.conn).get("persistentPreferences");
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "abc");
        try {
            const rel = "limit-invalid.md";
            await writeVersions(rel, 25);
            await runCleanup(100);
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
        await writeVersionsFrom(rel, 0, 10);
        const mid = (await versionsOf(wp(rel))).at(-1)!;
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        await writeVersionsFrom(rel, 10, 15);
        await runCleanup(100);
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
        unwrap(await db.checkpointRepo.deleteCheckpointsForMessages(sessionId, [message.id]));
        await runCleanup(100);
        const remaining = await versionsOf(wp(rel));
        assert.equal(remaining.length, 21);
    });

    it("全局 meta 路径（无检查点引用层）的无引用版本同规则清理（第③类）", async () => {
        const metaPath = "/meta/skills/cleanup-probe.md";
        for (let i = 0; i < 25; i++) {
            unwrap(await db.vfs.write(metaPath, `meta#${i}`));
            unwrap(await coreRow(db.conn, "vfsVersionManager").record([metaPath], "user", "valid"));
        }
        await runCleanup(100);
        const remaining = await versionsOf(metaPath);
        assert.equal(remaining.length, 21);
    });
});
