/**
 * Message visibility (hidden field) tests.
 *
 * @module test/chat/message-visibility
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message"
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

novelMasterTestFixture();

// 删除说明（c902836ec「消息仓储收成条件增删改查」，20 个方法收成 8 个）：
// listMessageHeadersBySession / listBySessionOffset / listBySessionTailOfRole 三个头投影读口
// 随仓储收成整体移除（src 已无同名符号与等价投影参数），对应三条 SQL 形状守卫用例一并删除。

describe("Message visibility", () => {
    it("hides a range of messages by seq", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S" }));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("3")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("4")).build()));

        const count = unwrap(await ctx.messages.updateHiddenRange(session.id, 2, 3, true));
        assert.equal(count, 2);

        const list = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(list[0]!.hidden, false); // seq 1
        assert.equal(list[1]!.hidden, true); // seq 2
        assert.equal(list[2]!.hidden, true); // seq 3
        assert.equal(list[3]!.hidden, false); // seq 4
    });

    it("queryByParams hidden:false 在 SQL 层只回可见消息（chip 读口口径；旧 listBySession includeHidden:false 同义迁移）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S" }));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("visible-1")).build()));
        const m2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("hidden-1")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("visible-2")).build()));
        unwrap(await ctx.messages.updateHiddenRange(session.id, m2.seq, m2.seq, true));

        const visibleOnly = unwrap(await ctx.messages.queryByParams({ sessionId: session.id, hidden: false }));
        assert.deepEqual(
            visibleOnly.map((m) => m.hidden),
            [false, false],
            "隐藏行不出现在结果里"
        );
        assert.equal(visibleOnly.length, 2);

        // 默认口径不变：含 hidden 全量（回滚锚定等既有消费方）。
        const all = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(all.length, 3);
        assert.equal(all[1]!.hidden, true);
    });

    it("shows a range of messages by seq", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S" }));
        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        const m2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));

        unwrap(await ctx.messages.updateHiddenRange(session.id, m1.seq, m1.seq, true));
        unwrap(await ctx.messages.updateHiddenRange(session.id, m2.seq, m2.seq, true));

        const count = unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 2, false));
        assert.equal(count, 2);

        const list = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(list[0]!.hidden, false);
        assert.equal(list[1]!.hidden, false);
    });

    it("fork preserves hidden state", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S" }));
        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        const m2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));

        unwrap(await ctx.messages.updateHiddenRange(session.id, m1.seq, m1.seq, true));

        const forked = unwrap(await ctx.messages.fork(session.id, m2.id));
        const forkedMsgs = unwrap(await ctx.messages.queryByParams({ sessionId: forked.id }));

        assert.equal(forkedMsgs.length, 2);
        assert.equal(forkedMsgs[0]!.hidden, true); // m1 was hidden
        assert.equal(forkedMsgs[1]!.hidden, false); // m2 was visible
    });

    it("session copy preserves hidden state", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S" }));
        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));

        unwrap(await ctx.messages.updateHiddenRange(session.id, m1.seq, m1.seq, true));

        const copy = unwrap(await ctx.sessions.copy(session.id));
        const copyMsgs = unwrap(await ctx.messages.queryByParams({ sessionId: copy.id }));

        assert.equal(copyMsgs.length, 2);
        assert.equal(copyMsgs[0]!.hidden, true); // m1 was hidden
        assert.equal(copyMsgs[1]!.hidden, false); // m2 was visible
    });

    it("updateHiddenRange returns 0 when fromSeq > toSeq", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S" }));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));

        const count = unwrap(await ctx.messages.updateHiddenRange(session.id, 5, 3, true));
        assert.equal(count, 0);
    });

    it("updateHiddenRange only affects existing messages", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S" }));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));

        const count = unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 10, true));
        assert.equal(count, 2); // Only 2 messages exist
    });

    it("updateHiddenRange returns 0 when hiding already hidden messages", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S" }));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));

        const first = unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 2, true));
        assert.equal(first, 2);

        const second = unwrap(await ctx.messages.updateHiddenRange(session.id, 1, 2, true));
        assert.equal(second, 0);
    });

    it("new messages are visible by default", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S" }));
        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("msg1")).build()));

        assert.equal(m1.hidden, false);
    });
});
