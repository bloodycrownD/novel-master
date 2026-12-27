/**
 * SessionFsService 回滚入口（rollbackTo / truncateFrom）配合消息快照截断点的行为。
 *
 * 快照瘦身后 `chat_message.snapshot_version` 是唯一快照来源：
 *  - 正常截断点：恢复该时刻的工作区，再删掉目标消息及之后全部消息；
 *  - `NULL`：没有快照，只删消息、不动工作区；
 *  - `''`：拍快照时工作区从未有过版本，从消息模型读回仍是空串，回滚清空工作区；
 *  - `truncateFrom`：只删对话，工作区保持原样；
 *  - 未知消息：两个入口都返回 SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND。
 *
 * @module test/session-fs/rollback-to-message
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from "@novel-master/core/model/message";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

type Ctx = ReturnType<typeof getNovelMasterTestContext>;

const appendUser = (ctx: Ctx, sessionId: string, text: string) =>
    ctx.messages.append(sessionId, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(text)).build());

const messageIds = async (ctx: Ctx, sessionId: string): Promise<string[]> =>
    (await ctx.conn.query<{ id: string }>("SELECT id FROM chat_message WHERE session_id = ? ORDER BY seq", [sessionId])).map((row) => row.id);

async function createSession(ctx: Ctx): Promise<{ projectId: string; sessionId: string; wp: string }> {
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    return {
        projectId: project.id,
        sessionId: session.id,
        wp: `/projects/${project.id}/sessions/${session.id}/workplace`,
    };
}

describe("SessionFsService.rollbackTo / truncateFrom（快照截断点模型）", () => {
    it("正常截断点：恢复目标快照的工作区并删除目标及之后消息", async () => {
        const ctx = getNovelMasterTestContext();
        const { projectId, sessionId, wp } = await createSession(ctx);
        const svfs = ctx.sessionVfs(projectId, sessionId);

        await svfs.write(`${wp}/poem.md`, "roses");
        const m1 = unwrap(await appendUser(ctx, sessionId, "write poem"));
        unwrap(await ctx.messageCheckpoint.capture(sessionId, projectId, m1.id));
        const snapshot = unwrap(await ctx.messages.queryById(m1.id)).snapshotVersion;
        assert.ok(snapshot != null && snapshot.length > 0);

        await svfs.write(`${wp}/poem.md`, "violets");
        await svfs.write(`${wp}/notes.md`, "later");
        const m2 = unwrap(await appendUser(ctx, sessionId, "later"));
        unwrap(await appendUser(ctx, sessionId, "tail"));
        assert.equal(unwrap(await ctx.messages.queryById(m2.id)).snapshotVersion, snapshot, "后续消息继承截断点");

        unwrap(await ctx.sessionFs.rollbackTo(m2.id));

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "roses", "文件退回快照内容");
        assert.equal((await svfs.read(`${wp}/notes.md`)).ok, false, "快照之后新建的文件消失");
        assert.deepEqual(await messageIds(ctx, sessionId), [m1.id], "目标及之后全删，之前消息保留");
    });

    it("NULL 快照：只删消息，工作区保持现状", async () => {
        const ctx = getNovelMasterTestContext();
        const { projectId, sessionId, wp } = await createSession(ctx);
        const svfs = ctx.sessionVfs(projectId, sessionId);

        const m1 = unwrap(await appendUser(ctx, sessionId, "first"));
        assert.equal(unwrap(await ctx.messages.queryById(m1.id)).snapshotVersion ?? null, null);
        await svfs.write(`${wp}/keep.md`, "draft");
        unwrap(await appendUser(ctx, sessionId, "second"));
        await svfs.write(`${wp}/keep.md`, "changed");

        unwrap(await ctx.sessionFs.rollbackTo(m1.id));

        assert.deepEqual(await messageIds(ctx, sessionId), [], "消息全删");
        assert.equal(unwrap(await svfs.read(`${wp}/keep.md`)).content, "changed", "NULL 快照不回退工作区");
    });

    it("空串快照：读回仍是空串，回滚清空工作区", async () => {
        const ctx = getNovelMasterTestContext();
        const { projectId, sessionId, wp } = await createSession(ctx);
        const svfs = ctx.sessionVfs(projectId, sessionId);

        const m1 = unwrap(await appendUser(ctx, sessionId, "empty"));
        unwrap(await ctx.messageCheckpoint.capture(sessionId, projectId, m1.id));
        const readBack = unwrap(await ctx.messages.queryById(m1.id));
        assert.ok(readBack != null);
        assert.equal(readBack.snapshotVersion, "", "空串截断点不被读成 null");

        await svfs.write(`${wp}/a.md`, "a");
        await svfs.write(`${wp}/sub/b.md`, "b");

        unwrap(await ctx.sessionFs.rollbackTo(m1.id));

        assert.deepEqual(await messageIds(ctx, sessionId), []);
        assert.equal((await svfs.read(`${wp}/a.md`)).ok, false, "空串快照回滚清空工作区");
        assert.equal((await svfs.read(`${wp}/sub/b.md`)).ok, false);
    });

    it("truncateFrom：只删消息，不恢复工作区", async () => {
        const ctx = getNovelMasterTestContext();
        const { projectId, sessionId, wp } = await createSession(ctx);
        const svfs = ctx.sessionVfs(projectId, sessionId);

        await svfs.write(`${wp}/poem.md`, "roses");
        const m1 = unwrap(await appendUser(ctx, sessionId, "first"));
        unwrap(await ctx.messageCheckpoint.capture(sessionId, projectId, m1.id));
        await svfs.write(`${wp}/poem.md`, "violets");
        const m2 = unwrap(await appendUser(ctx, sessionId, "second"));
        unwrap(await appendUser(ctx, sessionId, "third"));

        unwrap(await ctx.sessionFs.truncateFrom(m2.id));

        assert.deepEqual(await messageIds(ctx, sessionId), [m1.id], "目标及之后消息删除");
        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets", "工作区保持原样");
        assert.equal(unwrap(await ctx.messages.queryById(m1.id)).snapshotVersion != null, true, "保留消息的快照还在");
    });

    it("未知消息：rollbackTo 与 truncateFrom 都报 SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        await createSession(ctx);

        const rollbackErr = unwrapErr(await ctx.sessionFs.rollbackTo("missing-message-id"));
        assert.equal(rollbackErr.key, "SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND");
        const truncateErr = unwrapErr(await ctx.sessionFs.truncateFrom("missing-message-id"));
        assert.equal(truncateErr.key, "SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND");
    });
});
