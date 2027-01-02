/**
 * MessageRepository.countByParams：按条件在 SQL 里数行数，与 queryByParams 的条件口径一致。
 *
 * @module test/chat/message-count-by-params
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TextBlock, NovelMasterChatMessage } from "@novel-master/core/model/message";
import { unwrap } from "../helpers/result-unwrap.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

async function seed(count: number): Promise<string> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-count-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    for (let i = 0; i < count; i += 1) {
        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role(i % 2 === 0 ? "user" : "assistant").content(TextBlock.fromText(`消息 ${i}`)).build()));
        if (i % 2 === 1) {
            unwrap(await ctx.messages.updateHiddenRange(session.id, appended.seq, appended.seq, true));
        }
    }
    return session.id;
}

describe("MessageRepository.countByParams", () => {
    it("hidden 过滤与 queryByParams 同口径：全量 / 未隐藏 / 已隐藏", async () => {
        const ctx = getNovelMasterTestContext();
        const sessionId = await seed(6);
        const queryCount = async (hidden?: boolean) => unwrap(await ctx.messages.queryByParams({ sessionId, hidden })).length;

        assert.equal(unwrap(await ctx.messages.countByParams({ sessionId })), 6);
        assert.equal(unwrap(await ctx.messages.countByParams({ sessionId, hidden: false })), await queryCount(false));
        assert.equal(unwrap(await ctx.messages.countByParams({ sessionId, hidden: true })), await queryCount(true));
        assert.equal(unwrap(await ctx.messages.countByParams({ sessionId, hidden: false })) + unwrap(await ctx.messages.countByParams({ sessionId, hidden: true })), 6);
    });

    it("role 与 seq 范围条件照常生效", async () => {
        const ctx = getNovelMasterTestContext();
        const sessionId = await seed(6);
        assert.equal(unwrap(await ctx.messages.countByParams({ sessionId, role: "user" })), 3);
        assert.equal(unwrap(await ctx.messages.countByParams({ sessionId, fromSeq: 2, toSeq: 4 })), 3);
        assert.equal(unwrap(await ctx.messages.countByParams({ sessionId, beforeSeq: 2 })), 1);
    });

    it("ids 传空数组得 0；没有匹配的会话得 0", async () => {
        const ctx = getNovelMasterTestContext();
        await seed(2);
        assert.equal(unwrap(await ctx.messages.countByParams({ ids: [] })), 0);
        assert.equal(unwrap(await ctx.messages.countByParams({ sessionId: "no-such-session", hidden: false })), 0);
    });
});
