/**
 * session run_state 的 fork/copy/置位/压缩守护测试（T-U8）。
 *
 * run_state 描述「该会话当前 run 的现场」，属于会话运行态而非会话
 * 内容：fork/copy 产出的新会话不得继承；置位（compactAtMessage）/压缩
 * （truncateMessagesAfter）是消息面操作，不得动到既有 run_state。
 *
 * @module test/session-run-state/session-run-state.fork-copy-guard.test
 */

import { unwrap } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { freshCore } from "../helpers/fresh-core.js";
import type { SessionRunState } from "@/api/model/session-run-state/session-run-state.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 构造一份运行中的 run_state（部分字段可覆盖）。 */
function makeRunningState(overrides: Partial<SessionRunState> = {}): SessionRunState {
    return {
        runId: "run-state",
        status: "running",
        startedAtMs: 1000,
        textChars: 42,
        thinkingChars: 7,
        completionTokens: 13,
        tokenSource: "usage",
        updatedAtMs: 2000,
        ...overrides,
    };
}

async function setRunState(ctx: ReturnType<typeof getNovelMasterTestContext>, sessionId: string, state: SessionRunState): Promise<void> {
    unwrap(await ctx.sessions.updateByParams({ id: sessionId, runState: state }));
}

async function readRunState(ctx: ReturnType<typeof getNovelMasterTestContext>, sessionId: string): Promise<SessionRunState | null> {
    return unwrap(await ctx.sessions.queryById(sessionId))?.runState ?? null;
}

describe("session run_state fork/置位/压缩守护（T-U8）", () => {
    it("fork：新会话无 run_state，源会话状态原样保留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        const m2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));

        const state = makeRunningState({runId: `run-${session.id}`});
        await setRunState(ctx, session.id, state);

        const forked = unwrap(await ctx.sessions.fork(session.id, m2.id));

        assert.equal(await readRunState(ctx, forked.id), null);
        assert.deepEqual(await readRunState(ctx, session.id), state);
        assert.notEqual(forked.id, session.id);
        void m1;
    });

    it("置位（compactAtMessage）后既有 run_state 不变", async () => {
        const ctx = getNovelMasterTestContext();
        const effects = freshCore(ctx.conn).get("messageTranscriptEffectsService");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const anchor = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("锚点")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("a")).build()));

        const state = makeRunningState({runId: `run-${session.id}`});
        await setRunState(ctx, session.id, state);

        unwrap(await effects.compactAtMessage(session.id, anchor.id));

        assert.deepEqual(await readRunState(ctx, session.id), state);
    });

    it("压缩（checkpoint truncateFrom）后既有 run_state 不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("3")).build()));

        const state = makeRunningState({runId: `run-${session.id}`});
        await setRunState(ctx, session.id, state);

        unwrap(await ctx.messageCheckpoint.truncateFrom(m1.id));

        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 0);
        assert.deepEqual(await readRunState(ctx, session.id), state);
    });
});
