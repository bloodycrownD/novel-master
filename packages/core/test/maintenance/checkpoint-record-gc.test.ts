/**
 * checkpoint-record-gc 与 purge 链的契约（T-GC3，spec §8 / 变更点 34 / G-2）。
 *
 * - 孤儿记录删除；与 version-cleanup 相互独立、无先后依赖（独立性断言）；
 * - checkpoint 锚点删除（截断 / 单条消息删除）后对应版本可收；
 * - purgeDeletedSoft 无待清理项时计数为 0。
 *
 * 清理不再在写入 / 锚点删除后自动安排（调度器已退役，任务登记为行、由手动清理链调用），
 * 原「purge 后同批安排」的断言随之删除。
 *
 * @module test/maintenance/checkpoint-record-gc
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { unwrap } from "../helpers/result-unwrap.js";
import { SessionFilesManager } from "../../src/internal/domain/manager/message/session-files.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT } from "../../src/api/model/persistent-preferences/preference-keys.js";

// version-cleanup 登记为行 versionCleanup，保留上限 run 时现读（经内部行 repos 读
// nm-preferences KKV，与生产同口径，setPreference 写的就是同一模块同一键）；装一代连接后取行。
/** 装一代连接（freshCore(conn)）后取内部行：freshCore 返回的 CoreServices.get 只认对外行，内部行经 getInternalRow 读。 */
function coreRow<K extends keyof CoreSet>(conn: TdbcConnection, name: K): CoreSet[K] {
    freshCore(conn);
    return getInternalRow(name);
}

const versionCleanupTask = () => coreRow(db.conn, "versionCleanup");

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

const wp = (rel: string): string => SessionFilesManager.workplacePath(projectId, sessionId, rel);

/** 写 n 个版本：版本是检查点快照，写入本身不记版本，每次写后经登记行 vfsVersionManager 记一版（用户保存口径）。 */
async function writeVersions(rel: string, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
        await db.writeWorkplaceFile(projectId, sessionId, rel, `${rel}#${i}`);
        unwrap(await coreRow(db.conn, "vfsVersionManager").record([wp(rel)], "user", "valid"));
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
        unwrap(await coreRow(db.conn, "checkpointRecordGcTask").run());
        assert.equal(await rowCount(), before - 1);
        // 存活锚点引用的记录原样保留。
        assert.ok(unwrap(await db.checkpointRepo.listAliveRecordHashes()).size >= 1);
    });

    it("与 version-cleanup 相互独立：record-gc 不删版本行，version-cleanup 不删 record 行", async () => {
        const message = await db.appendMessage(sessionId, "assistant", "independence");
        await writeVersions("indep.md", 25);
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const revisionsBefore = unwrap(await db.revisionRepo.queryByParams({ path: wp("indep.md") })).length;
        const hashesBefore = unwrap(await db.checkpointRepo.listAliveRecordHashes()).size;
        unwrap(await coreRow(db.conn, "checkpointRecordGcTask").run());
        assert.equal(unwrap(await db.revisionRepo.queryByParams({ path: wp("indep.md") })).length, revisionsBefore, "record-gc 不得动版本行");
        unwrap(await versionCleanupTask().run({ batchBudget: 100 }));
        assert.equal(unwrap(await db.checkpointRepo.listAliveRecordHashes()).size, hashesBefore, "version-cleanup 不得动 record 行");
    });

    it("锚点删除后对应版本可收", async () => {
        const message = await db.appendMessage(sessionId, "assistant", "released");
        await writeVersions("released.md", 25);
        await db.messageCheckpoint.capture(sessionId, projectId, message.id);
        const prefs = freshCore(db.conn).get("persistentPreferences");
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "3");
        try {
            // 锚点删除后手动清理链回收版本（清理不再在锚点删除后自动安排）。
            await db.checkpointRepo.deleteByParams({ sessionId, messageIds: [message.id] });
            unwrap(await versionCleanupTask().run({ batchBudget: 100 }));
            const remaining = unwrap(await db.revisionRepo.queryByParams({ path: wp("released.md") }));
            // 被删锚点释放的版本按无引用口径收：head + 上限 3。
            assert.equal(remaining.length, 4);
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "20");
        }
    });

    it("purgeDeletedSoft 无待清理项时计数为 0", async () => {
        const purged = unwrap(await coreRow(db.conn, "purgeDeletedSoft").runAll());
        assert.equal(purged, 0, "无待清理项：项目计数为 0");
    });
});
