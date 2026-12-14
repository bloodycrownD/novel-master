/**
 * agent-subagent M1 / Step 4 (C5 + C36) ToolResultBlock.meta 持久化闭环测试。
 *
 * T-S5（P1-A）：写入 tool_result 带 meta.subagentSessionId 后，重读消息
 * （走 MessageContentParse.parse 反序列化）仍能拿到同一个 subagentSessionId。
 *
 * 这里同时覆盖纯函数层（MessageContentParse.parse）和集成层（messages service
 * 写 → list 读 → MessageContentParse.parse）。
 *
 * @module test/chat/tool-result-meta.test
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat";
import type { ToolResultBlock } from "../../src/api/model/chat/content-block.js";
import {  MessageContentParse  } from "../../src/internal/domain/component/chat/content/parse-message-content.js";
import {  DefaultSessionManager  } from "../../src/internal/domain/manager/chat/session.manager.js";
import {  SqliteProjectRepository  } from "../../src/internal/domain/repo/project/impl/sqlite-project.repository.js";
import {  SqliteSessionRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import {  SqliteMessageRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type {  NovelMasterTestContext  } from "../helpers/novel-master.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** createSubSession 仅管理器有（门面已删）：直构 manager/chat 会话管理器。 */
function sessionManagerFor(ctx: NovelMasterTestContext): DefaultSessionManager {
    return new DefaultSessionManager({
        conn: ctx.conn,
        projects: new SqliteProjectRepository(ctx.conn),
        sessions: new SqliteSessionRepository(ctx.conn),
        messages: new SqliteMessageRepository(ctx.conn),
        vfs: new SqliteVfsEntryRepository(ctx.conn),
        state: ctx.state,
        agentRegistry: ctx.agentRegistry,
    });
}

describe("ToolResultBlock.meta parse（C5 + C36）单元", () => {
    it("tool_result 带 meta.subagentSessionId round-trip", () => {
        const payload = {
            blocks: [
                {
                    type: "tool_result",
                    toolUseId: "tu_1",
                    content: "子代理回流文本",
                    meta: { subagentSessionId: "sess-child-001" },
                },
            ],
        };
        const parsed = MessageContentParse.parse(JSON.stringify(payload));
        assert.ok(parsed.ok);
        assert.equal(parsed.value.blocks.length, 1);
        const block = parsed.value.blocks[0] as ToolResultBlock;
        assert.equal(block.type, "tool_result");
        assert.equal(block.meta?.subagentSessionId, "sess-child-001");
    });

    it("tool_result meta 不存在时 meta 为 undefined（老消息兼容）", () => {
        const payload = {
            blocks: [
                {
                    type: "tool_result",
                    toolUseId: "tu_1",
                    content: "old",
                    ok: true,
                },
            ],
        };
        const parsed = MessageContentParse.parse(JSON.stringify(payload));
        assert.ok(parsed.ok);
        const block = parsed.value.blocks[0] as ToolResultBlock;
        assert.equal(block.meta, undefined);
    });

    it("tool_result meta 是对象但无 subagentSessionId 时 meta 为 undefined（未知字段静默忽略）", () => {
        const payload = {
            blocks: [
                {
                    type: "tool_result",
                    toolUseId: "tu_1",
                    content: "x",
                    meta: { unknownFutureField: "foo" },
                },
            ],
        };
        const parsed = MessageContentParse.parse(JSON.stringify(payload));
        assert.ok(parsed.ok);
        const block = parsed.value.blocks[0] as ToolResultBlock;
        // subagentSessionId 缺失 → meta 折叠成 undefined（向前兼容）。
        assert.equal(block.meta, undefined);
    });

    it("tool_result meta.subagentSessionId 非字符串时返回 CHAT_INVALID_ARGUMENT", () => {
        const parsed = MessageContentParse.parse(
            JSON.stringify({
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "tu_1",
                        content: "x",
                        meta: { subagentSessionId: 123 },
                    },
                ],
            }),
        );
        assert.equal(parsed.ok, false);
        if (parsed.ok) return;
        assert.equal(parsed.error.key, "CHAT_INVALID_ARGUMENT");
        assert.match(parsed.error.message, /subagentSessionId must be a string/);
    });

    it("tool_result meta 非对象时返回 CHAT_INVALID_ARGUMENT", () => {
        const parsed = MessageContentParse.parse(
            JSON.stringify({
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "tu_1",
                        content: "x",
                        meta: "not-an-object",
                    },
                ],
            }),
        );
        assert.equal(parsed.ok, false);
        if (parsed.ok) return;
        assert.equal(parsed.error.key, "CHAT_INVALID_ARGUMENT");
        assert.match(parsed.error.message, /meta must be an object/);
    });

    it("meta 与 summary/ok 可同时存在", () => {
        const payload = {
            blocks: [
                {
                    type: "tool_result",
                    toolUseId: "tu_1",
                    content: "ok body",
                    ok: true,
                    summary: "3 行",
                    meta: { subagentSessionId: "child-1" },
                },
            ],
        };
        const parsed = MessageContentParse.parse(JSON.stringify(payload));
        assert.ok(parsed.ok);
        const block = parsed.value.blocks[0] as ToolResultBlock;
        assert.equal(block.ok, true);
        assert.equal(block.summary, "3 行");
        assert.equal(block.meta?.subagentSessionId, "child-1");
    });
});

describe("ToolResultBlock.meta 持久化闭环（T-S5，集成）", () => {
    it("messages.append 写入带 meta.subagentSessionId 的 tool_result，重读仍拿到同一值", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "main"));

        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_subagent_1",
            content: "子代理末条 assistant 文本回流",
            meta: { subagentSessionId: "sess-subagent-xyz" },
        };

        unwrap(await ctx.messages.append(session.id, "user", { blocks: [block] }));

        const list = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(list.length, 1);
        const loaded = list[0]!;
        assert.equal(loaded.role, "user");
        const loadedBlock = loaded.content.blocks[0] as ToolResultBlock;
        assert.equal(loadedBlock.type, "tool_result");
        assert.equal(loadedBlock.meta?.subagentSessionId, "sess-subagent-xyz");
        assert.equal(loadedBlock.content, "子代理末条 assistant 文本回流");
    });

    it("子 agent 场景：createSubSession + append tool_result meta，闭环一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, "父"));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(
            parent.id,
            project.id,
            "查大纲",
        ));

        // 子 session 写一条 assistant 消息（模拟子 agent 跑完落库）。
        unwrap(await ctx.messages.append(child.id, "assistant", TextBlocks.of("子代理结果")));

        // 父 session 写一条 user 消息带 tool_result，meta.subagentSessionId 指向 child。
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu_task_1",
            content: "子代理结果",
            meta: { subagentSessionId: child.id },
        };
        unwrap(await ctx.messages.append(parent.id, "user", { blocks: [block] }));

        const parentMessages = outcomeValue(await ctx.messages.listBySession(parent.id));
        assert.equal(parentMessages.length, 1);
        const loaded = parentMessages[0]!.content.blocks[0] as ToolResultBlock;
        assert.equal(loaded.meta?.subagentSessionId, child.id);
    });
});
