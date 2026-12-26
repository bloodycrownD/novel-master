import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { RollbackErrorGuards } from "../../src/internal/domain/component/message/rollback-error-guards.js";

import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 双 checkpoint 场景：回滚到第一个 assistant anchor。 */
async function setupR1Scenario() {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const svfs = ctx.sessionVfs(project.id, session.id);
    const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

    const user1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("poem")).build()));
    const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "here" }]).build()));
    await svfs.write(`${wp}/poem.md`, "roses");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

    unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
    const assistant2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "later" }]).build()));
    await svfs.write(`${wp}/poem.md`, "violets");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

    return { ctx, project, session, svfs, wp, user1, assistant1, assistant2 };
}

/** 删某路径最早（anchor）的 revision 行，模拟目标 revision 真缺。 */
async function deleteAnchorRevisionForPath(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    path: string,
) {
    const revisions = await ctx.conn.query<{ version: number }>(
        "SELECT version FROM vfs_revision WHERE path = ? ORDER BY version ASC",
        [path],
    );
    const anchorVersion = revisions[0]!.version;
    await ctx.conn.execute(
        "DELETE FROM vfs_revision WHERE path = ? AND version = ?",
        [path, anchorVersion],
    );
    return anchorVersion;
}

/** 双文件 anchor + tail 修改，/b.md 锚点 revision 可被删除。 */
async function setupMultiFilePartialScenario() {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const svfs = ctx.sessionVfs(project.id, session.id);
    const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

    const user1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
    const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "write" }]).build()));
    await svfs.write(`${wp}/a.md`, "anchor-a");
    await svfs.write(`${wp}/b.md`, "anchor-b");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

    unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
    const assistant2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "later" }]).build()));
    await svfs.write(`${wp}/a.md`, "tail-a");
    await svfs.write(`${wp}/b.md`, "tail-b");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

    return { ctx, project, session, svfs, wp, user1, assistant1, assistant2 };
}

describe("MessageRollbackService (revision missing)", () => {
    it("RB1: 多文件里一个 revision 缺失 — VFS_RESTORE_FAILED 且可降级，消息与 VFS 不变", async () => {
        const { ctx, project, session, svfs, wp, assistant1 } =
            await setupMultiFilePartialScenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/b.md`);

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED"), true);
        assert.equal(RollbackErrorGuards.isVfsDegradable(rejected), true);
        assert.equal((rejected as {messageParams?: { logical_path?: string } }).messageParams?.logical_path, `${wp}/b.md`, "缺失面按锚点会话绝对路径报出");

        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "tail-a");
        assert.equal(unwrap(await svfs.read(`${wp}/b.md`)).content, "tail-b");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 4);
    });

    it("RB4b(纯删除): entry 已删但 revision 在 — 回滚后文件直接复现", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "write" }]).build()));
        await svfs.write(`${wp}/gone2.md`, "anchor-content");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "later" }]).build()));
        unwrap(await svfs.rm(`${wp}/gone2.md`));

        // entry 已删但 anchor revision 行在 → 不算缺失，不需要降级。
        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );

        assert.equal(unwrap(await svfs.read(`${wp}/gone2.md`)).content, "anchor-content");
    });

    it("RB3: 所有 revision 完好 — 与 R1 一致精确恢复", async () => {
        const { ctx, project, session, svfs, wp, user1, assistant1 } =
            await setupR1Scenario();

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "roses");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });
});
