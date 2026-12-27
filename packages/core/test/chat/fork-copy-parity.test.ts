/**
 * 分叉复制一致性：消息快照截断点随消息行复制、版本行按新前缀原样抄走；
 * 分叉后两个会话各自回滚只影响自己的工作区与版本行，互不影响。
 *
 * @module test/chat/fork-copy-parity
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openCheckpointDb, checkpointTestId } from "../helpers/checkpoint-db.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { Path } from "../../src/api/common/util/path.js";

describe("fork copy parity（快照截断点模型）", () => {
    it("分叉后两个会话各自回滚互不影响", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("fork-p");
            const sid = checkpointTestId("fork-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            const sourceRoot = `/projects/${pid}/sessions/${sid}/workplace`;

            // 来源会话：m1 快照 v1，m2 快照 v2。
            await db.writeWorkplaceFile(pid, sid, "story.md", "v1");
            const m1 = await db.appendMessage(sid, "user", "one");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m1.id));
            await db.writeWorkplaceFile(pid, sid, "story.md", "v2");
            const m2 = await db.appendMessage(sid, "user", "two");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m2.id));

            const sourceMessages = unwrap(await db.messages.queryByParams({ sessionId: sid }));
            const sourceSnapshots = sourceMessages.map((message) => message.snapshotVersion ?? null);
            assert.equal(sourceSnapshots.length, 2);
            assert.ok(sourceSnapshots.every((snapshot) => snapshot != null && snapshot.length > 0));
            assert.notEqual(sourceSnapshots[0], sourceSnapshots[1], "两个快照截断点不同");

            const forked = unwrap(await db.sessions.fork(sid, m2.id));
            assert.notEqual(forked.id, sid);
            const targetRoot = `/projects/${pid}/sessions/${forked.id}/workplace`;

            // 复制一致：消息、截断点、文件内容、版本行都对应。
            const targetMessages = unwrap(await db.messages.queryByParams({ sessionId: forked.id }));
            assert.deepEqual(targetMessages.map((message) => message.seq), [1, 2]);
            assert.deepEqual(
                targetMessages.map((message) => message.snapshotVersion ?? null),
                sourceSnapshots,
                "分叉复制消息时截断点原样搬过去",
            );
            assert.equal(unwrap(await db.vfs.read(`${targetRoot}/story.md`)).content, "v2");
            const targetRevisionsBefore = unwrap(await db.revisionRepo.queryByParams({}))
                .filter((row) => row.path.startsWith(`${targetRoot}/`))
                .map((row) => ({ path: row.path, version: row.version }));
            assert.equal(targetRevisionsBefore.length, 2, "副本带上两条版本行（版本号沿用来源）");
            const sourceVersionSet = new Set(sourceSnapshots);
            assert.ok(targetRevisionsBefore.every((row) => sourceVersionSet.has(row.version)), "副本版本号与来源一致");

            // 来源侧：分叉后再改一版并拍快照，然后回滚到 m1。
            await db.writeWorkplaceFile(pid, sid, "story.md", "v3-source");
            const m3 = await db.appendMessage(sid, "user", "three");
            unwrap(await db.messageCheckpoint.capture(sid, pid, m3.id));
            unwrap(await db.sessionFs.rollbackTo(m1.id));

            // 来源回到 v1、消息清空、来源版本只剩 m1 快照那一版。
            assert.equal(unwrap(await db.vfs.read(`${sourceRoot}/story.md`)).content, "v1");
            assert.deepEqual(unwrap(await db.messages.queryByParams({ sessionId: sid })), []);
            const sourceRootEnd = Path.subtreeRangeEnd(sourceRoot);
            const sourceRowsAfter = unwrap(await db.revisionRepo.queryByParams({}))
                .filter((row) => row.path >= sourceRoot && row.path < sourceRootEnd);
            assert.equal(sourceRowsAfter.length, 1, "来源回滚只删自己的新版本");

            // 副本不受来源回滚影响：文件仍是 v2、消息与快照完好、版本行一条不少。
            assert.equal(unwrap(await db.vfs.read(`${targetRoot}/story.md`)).content, "v2", "副本工作区不受来源回滚影响");
            const targetMessagesAfterSourceRollback = unwrap(await db.messages.queryByParams({ sessionId: forked.id }));
            assert.deepEqual(targetMessagesAfterSourceRollback.map((message) => message.id), targetMessages.map((message) => message.id));
            assert.deepEqual(
                targetMessagesAfterSourceRollback.map((message) => message.snapshotVersion ?? null),
                sourceSnapshots,
                "副本消息上的截断点不变",
            );
            const targetRootEnd = Path.subtreeRangeEnd(targetRoot);
            const targetRowsAfterSourceRollback = unwrap(await db.revisionRepo.queryByParams({}))
                .filter((row) => row.path >= targetRoot && row.path < targetRootEnd);
            assert.equal(targetRowsAfterSourceRollback.length, 2, "副本版本行不受来源回滚影响");

            // 副本侧：独立改一版并拍快照，再回滚到副本 m1'。
            await db.writeWorkplaceFile(pid, forked.id, "story.md", "v4-target");
            const targetM3 = await db.appendMessage(forked.id, "user", "three-target");
            unwrap(await db.messageCheckpoint.capture(forked.id, pid, targetM3.id));
            const targetFirst = targetMessagesAfterSourceRollback[0]!;
            unwrap(await db.sessionFs.rollbackTo(targetFirst.id));

            assert.equal(unwrap(await db.vfs.read(`${targetRoot}/story.md`)).content, "v1", "副本回滚到自己的一号快照");
            assert.deepEqual(unwrap(await db.messages.queryByParams({ sessionId: forked.id })), []);
            const targetRowsAfterOwnRollback = unwrap(await db.revisionRepo.queryByParams({}))
                .filter((row) => row.path >= targetRoot && row.path < targetRootEnd);
            assert.equal(targetRowsAfterOwnRollback.length, 1, "副本回滚只删副本自己新增的版本");

            // 来源在副本回滚后仍保持自己的 v1 与版本行，不被副本回滚波及。
            assert.equal(unwrap(await db.vfs.read(`${sourceRoot}/story.md`)).content, "v1");
            const sourceRowsAfterTargetRollback = unwrap(await db.revisionRepo.queryByParams({}))
                .filter((row) => row.path >= sourceRoot && row.path < sourceRootEnd);
            assert.equal(sourceRowsAfterTargetRollback.length, 1, "来源版本行不被副本回滚影响");
        } finally {
            await db.conn.close();
        }
    });
});
