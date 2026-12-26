/**
 * tool_use 会话往返（模型请求能力搬家后口径）：旧 ModelRequestService（saved-model
 * 编排入口）已退役，请求编排内联进 AgentRunner（savedModelId fail-fast 由
 * agent-runner-usage.test.ts 覆盖）。本用例保留的意图——假传输层返回 anthropic 形态
 * （tool_use + 空 text + text）→ 协议仓储解析 blocks → assistant 落库 → queryById
 * 重载：tool_use 字段逐项对上、空 text 块不落库——改经 AnthropicProtocolRepository
 * 直连验证（history 多轮入参保留）。
 *
 * @module test/provider/model-request-tool-use-session
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  AnthropicProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import {  DefaultLlmHttpClient  } from "../../src/internal/infra/http/llm-http-client.js";
import { ensureCoreContainerBound, registerInternalRow } from "../helpers/fresh-core.js";

novelMasterTestFixture();

describe("tool_use session round-trip（协议仓储 → 落库）", () => {
    it("persists tool_use block after request with history", async () => {
        const fetchFn = mock.fn(async () => {
            return new Response(
                JSON.stringify({
                    content: [
                        {
                            type: "tool_use",
                            id: "tu_1",
                            name: "grep",
                            input: { pattern: "foo" },
                        },
                        { type: "text", text: "" },
                        { type: "text", text: "done" },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: async () => undefined });

        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("find foo")).build()));

        const history = (unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))).filter(
            (m) => !m.hidden,
        );

        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "sk-ant-test",
            vendorModelId: "claude-3-5-sonnet",
            history,
        }).result);

        const saved = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(result.blocks).build()));
        const reloaded = unwrap(await ctx.messages.queryById(saved.id));
        const toolUse = reloaded.content.find((b) => b.type === "tool_use");
        assert.ok(toolUse);
        assert.equal(toolUse.type === "tool_use" && toolUse.id, "tu_1");
        assert.equal(toolUse.type === "tool_use" && toolUse.name, "grep");
        assert.ok(
            !reloaded.content.some(
                (b) => b.type === "text" && b.text === "",
            ),
        );
        TransportRegistry.clear();
    });
});