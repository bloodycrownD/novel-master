/**
 * 回滚执行顺序（快照截断点模型）：多次拍快照后可以逐级往回滚，每一级恢复对应截断点的内容；
 * truncateFrom 只删对话，之后仍能回滚到保留的较早快照。
 *
 * @module test/message/rollback-execution-redesign
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from "@novel-master/core/model/message";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

type Ctx = ReturnType<typeof getNovelMasterTestContext>;

const appendUser = (ctx: Ctx, sessionId: string, text: string) =>
    ctx.messages.append(sessionId, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(text)).build());

async function seedThreeSnapshots(ctx: Ctx, prefix: string) {
    const project = unwrap(await ctx.projects.create(`P-${prefix}-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const svfs = ctx.sessionVfs(project.id, session.id);
    const path = `/projects/${project.id}/sessions/${session.id}/workplace/stable.md`;

    const messages: string[] = [];
    for (const chapter of ["chapter-1", "chapter-2", "chapter-3"]) {
        await svfs.write(path, chapter);
        const message = unwrap(await appendUser(ctx, session.id, `write ${chapter}`));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, message.id));
        messages.push(message.id);
    }
    return { session, svfs, path, messages };
}

describe("rollback execution（快照截断点）", () => {
    it("多级快照可逐级回滚：内容与消息都退到对应层级", async () => {
        const ctx = getNovelMasterTestContext();
        const { session, svfs, path, messages } = await seedThreeSnapshots(ctx, "redesign-multi");
        const [m1, m2, m3] = messages as [string, string, string];
        const snapshot1 = unwrap(await ctx.messages.queryById(m1)).snapshotVersion;
        const snapshot2 = unwrap(await ctx.messages.queryById(m2)).snapshotVersion;
        const snapshot3 = unwrap(await ctx.messages.queryById(m3)).snapshotVersion;
        assert.ok(snapshot1 != null && snapshot2 != null && snapshot3 != null);
        assert.ok(snapshot1 < snapshot2 && snapshot2 < snapshot3, "三次 capture 的截断点依次递增");

        unwrap(await ctx.sessionFs.rollbackTo(m3));
        assert.equal(unwrap(await svfs.read(path)).content, "chapter-3", "回滚到第 3 条快照：内容不变");
        assert.deepEqual(unwrap(await ctx.messages.queryByParams({ sessionId: session.id })).map((m) => m.id), [m1, m2], "只删第 3 条");

        unwrap(await ctx.sessionFs.rollbackTo(m2));
        assert.equal(unwrap(await svfs.read(path)).content, "chapter-2", "回滚到第 2 条快照");
        assert.deepEqual(unwrap(await ctx.messages.queryByParams({ sessionId: session.id })).map((m) => m.id), [m1], "只保留第 1 条之前的消息");

        unwrap(await ctx.sessionFs.rollbackTo(m1));
        assert.equal(unwrap(await svfs.read(path)).content, "chapter-1", "回滚到第 1 条快照");
        assert.deepEqual(unwrap(await ctx.messages.queryByParams({ sessionId: session.id })), []);
    });

    it("truncateFrom 后仍可回滚到保留的较早快照", async () => {
        const ctx = getNovelMasterTestContext();
        const { session, svfs, path, messages } = await seedThreeSnapshots(ctx, "redesign-truncate");
        const [m1, m2, m3] = messages as [string, string, string];

        unwrap(await ctx.sessionFs.truncateFrom(m3));
        assert.deepEqual(unwrap(await ctx.messages.queryByParams({ sessionId: session.id })).map((m) => m.id), [m1, m2]);
        assert.equal(unwrap(await svfs.read(path)).content, "chapter-3", "truncateFrom 不动工作区");

        unwrap(await ctx.sessionFs.rollbackTo(m2));
        assert.equal(unwrap(await svfs.read(path)).content, "chapter-2", "仍能回滚到保留的第 2 条快照");
        assert.deepEqual(unwrap(await ctx.messages.queryByParams({ sessionId: session.id })).map((m) => m.id), [m1]);

        unwrap(await ctx.sessionFs.rollbackTo(m1));
        assert.equal(unwrap(await svfs.read(path)).content, "chapter-1");
        assert.deepEqual(unwrap(await ctx.messages.queryByParams({ sessionId: session.id })), []);
    });
});
