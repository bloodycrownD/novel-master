/**
 * session_run_state 的 fork/copy/置位/压缩守护测试（T-U8）。
 *
 * run_state 行描述「该会话当前 run 的现场」，属于会话运行态而非会话
 * 内容：fork/copy 产出的新会话不得继承（无行）；置位
 * （setMessageFloorAtMessage）/压缩（truncateMessagesAfter）是消息面
 * 操作，不得动到既有 run_state 行（运行中的 run 不因消息整理而失忆）。
 *
 * @module test/session-run-state/session-run-state.fork-copy-guard.test
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  freshCore  } from "../helpers/fresh-core.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  SqliteSessionRunStateRepository  } from "../../src/internal/domain/repository/session-run-state/impl/sqlite-session-run-state.repository.js";
import type { SessionRunState } from "@/api/model/session-run-state/session-run-state.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 构造一行运行中的 run_state（部分字段可覆盖）。 */
function makeRunningRow(
    sessionId: string,
    projectId: string,
    overrides: Partial<SessionRunState> = {}
): SessionRunState {
    return {
        sessionId,
        projectId,
        runId: `run-${sessionId}`,
        status: "running",
        startedAtMs: 1000,
        textChars: 42,
        thinkingChars: 7,
        completionTokens: 13,
        tokenSource: "usage",
        partialText: "在途 partial",
        partialThinking: "在途思考",
        pendingChildrenJson: '["child-1"]',
        updatedAtMs: 2000,
        ...overrides,
    };
}

describe("session_run_state fork/copy/置位/压缩守护（T-U8）", () => {
    it("fork：新会话无 run_state 行，源会话行原样保留", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        const m2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));

        const row = makeRunningRow(session.id, project.id);
        unwrap(await svc.upsert(row));

        const forked = unwrap(await ctx.messages.fork(session.id, m2.id));

        // get 已随服务端口死方法退役：断言改打同一仓储（工厂原样转发，语义不变）。
        const repo = new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn));
        assert.equal(unwrap(await repo.get(forked.id)), null);
        assert.deepEqual(unwrap(await repo.get(session.id)), row);
        // 语义补充：m1 之后 fork 与全量 fork 一致——本守护只关心 run_state，
        // 不重复覆盖 fork 内容语义。
        assert.notEqual(forked.id, session.id);
        void m1;
    });

    it("copy：新会话无 run_state 行，源会话行原样保留", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("u")).build()));

        const row = makeRunningRow(session.id, project.id);
        unwrap(await svc.upsert(row));

        const copied = unwrap(await ctx.sessions.copy(session.id));

        const repo = new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn));
        assert.equal(unwrap(await repo.get(copied.id)), null);
        assert.deepEqual(unwrap(await repo.get(session.id)), row);
    });

    it("置位（setMessageFloorAtMessage）后既有 run_state 行不变", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        const effects = freshCore(ctx.conn).get("messageTranscriptEffectsService");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const anchor = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("锚点")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("a")).build()));

        const row = makeRunningRow(session.id, project.id);
        unwrap(await svc.upsert(row));

        unwrap(await effects.setMessageFloorAtMessage(project.id, session.id, anchor.id));

        assert.deepEqual(unwrap(await new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn)).get(session.id)), row);
    });

    it("压缩（truncateMessagesAfter）后既有 run_state 行不变", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        const effects = freshCore(ctx.conn).get("messageTranscriptEffectsService");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("3")).build()));

        const row = makeRunningRow(session.id, project.id);
        unwrap(await svc.upsert(row));

        await effects.truncateMessagesAfter(session.id, m1.seq);

        // 消息 tail 已删，但 run 态不是消息面数据——行原样。
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 1);
        assert.deepEqual(unwrap(await new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn)).get(session.id)), row);
    });
});
