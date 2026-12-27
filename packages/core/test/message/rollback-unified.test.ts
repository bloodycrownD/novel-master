/**
 * 回滚链统一行为（快照截断点模型）：
 *  - entry 已删除的文件在本会话工作区里会被更早的有效版本按路径复活（alignWithRevisions 的
 *    insertFilesFromLatestRevisions 分支）；
 *  - 回滚只作用于会话 workplace 子树，会话 meta 与其他根不受影响。
 *
 * @module test/message/rollback-unified
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { SessionFilesManager } from "../../src/internal/domain/manager/message/session-files.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { unwrap } from "../helpers/result-unwrap.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

/** 会话 workplace 子树内现有文件的绝对路径集合。 */
async function livePaths(projectId: string, sessionId: string): Promise<string[]> {
    const heads = unwrap(await db.entryRepo.queryByPrefix(SessionFilesManager.workplaceRoot(projectId, sessionId), "file"));
    return heads.map((head) => head.path).sort();
}

describe("回滚链（T-RB1a / T-RB3 新形态）", () => {
    it("entry 已删场景按路径复活", async () => {
        const pid = checkpointTestId("rb-revive-p");
        const sid = checkpointTestId("rb-revive-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        const root = `/projects/${pid}/sessions/${sid}/workplace`;
        const keepPath = `${root}/keep.md`;
        const gonePath = `${root}/gone.md`;

        await db.writeWorkplaceFile(pid, sid, "keep.md", "v1");
        await db.writeWorkplaceFile(pid, sid, "gone.md", "g1");
        const m1 = await db.appendMessage(sid, "user", "anchor");
        unwrap(await db.messageCheckpoint.capture(sid, pid, m1.id));
        const snapshot = await db.snapshotVersionOf(m1.id);
        assert.ok(snapshot != null && snapshot.length > 0);

        // 快照之后删文件、改内容，但不重新拍快照；后续消息继承 m1 的截断点。
        unwrap(await db.vfs.rm(gonePath));
        await db.writeWorkplaceFile(pid, sid, "keep.md", "v2");
        const m2 = await db.appendMessage(sid, "user", "later");
        assert.equal(await db.snapshotVersionOf(m2.id), snapshot, "后续消息继承同一截断点");

        unwrap(await db.sessionFs.rollbackTo(m2.id));

        assert.deepEqual(await livePaths(pid, sid), [gonePath, keepPath], "被删的文件条目按更早有效版本复活");
        assert.equal(unwrap(await db.vfs.read(gonePath)).content, "g1", "复活的是快照时的内容");
        assert.equal(unwrap(await db.vfs.read(keepPath)).content, "v1", "改过的文件退回快照内容");
        const messages = unwrap(await db.messages.queryByParams({ sessionId: sid }));
        assert.deepEqual(messages.map((m) => m.id), [m1.id], "只保留锚点之前的消息");
    });

    it("回滚不动会话 meta 子树", async () => {
        const pid = checkpointTestId("rb-meta-p");
        const sid = checkpointTestId("rb-meta-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        const root = `/projects/${pid}/sessions/${sid}/workplace`;
        const metaPath = `/projects/${pid}/sessions/${sid}/meta/notes.md`;

        await db.writeWorkplaceFile(pid, sid, "story.md", "v1");
        unwrap(await db.vfs.write(metaPath, "meta-v1"));
        const m1 = await db.appendMessage(sid, "user", "anchor");
        unwrap(await db.messageCheckpoint.capture(sid, pid, m1.id));

        await db.writeWorkplaceFile(pid, sid, "story.md", "v2");
        unwrap(await db.vfs.write(metaPath, "meta-v2"));
        const m2 = await db.appendMessage(sid, "user", "later");

        unwrap(await db.sessionFs.rollbackTo(m2.id));

        assert.equal(unwrap(await db.vfs.read(`${root}/story.md`)).content, "v1", "workplace 回到快照");
        assert.equal(unwrap(await db.vfs.read(metaPath)).content, "meta-v2", "会话 meta 不在回滚范围内");
        const messages = unwrap(await db.messages.queryByParams({ sessionId: sid }));
        assert.deepEqual(messages.map((m) => m.id), [m1.id]);
    });
});
