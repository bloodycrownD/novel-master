import assert from "node:assert/strict";
import {  AbortScopeFactory  } from "../../../src/internal/domain/component/abort/abort-scope-factory.js";
import {  describe, it, mock, afterEach  } from "node:test";
import {  ThinkingBody  } from "../../../src/api/service/llm-protocol/impl/apply-thinking-to-body.js";
import {  AnthropicProtocolService  } from "../../../src/api/service/llm-protocol/impl/anthropic/anthropic-protocol.service.js";
import { TransportRegistry, type HttpTransport } from "../../../src/api/driver/transport.js";

afterEach(() => TransportRegistry.clear());

describe("Anthropic thinking body", () => {
    it("ThinkingBody.apply('anthropic') 写入 thinking 字段", () => {
        const body: Record<string, unknown> = { model: "claude" };
        ThinkingBody.apply("anthropic", body, {
            protocol: "anthropic",
            anthropic: { type: "enabled", budget_tokens: 8000 },
        });
        assert.deepEqual(body.thinking, { type: "enabled", budget_tokens: 8000 });
    });

    it("未传 thinking 时不写入字段", () => {
        const body: Record<string, unknown> = { model: "claude" };
        ThinkingBody.apply("anthropic", body, undefined);
        assert.equal(body.thinking, undefined);
    });

    it("协议不匹配时不写入字段", () => {
        const body: Record<string, unknown> = { model: "claude" };
        ThinkingBody.apply("anthropic", body, {
            protocol: "openai",
            openai: { reasoning_effort: "medium" },
        });
        assert.equal(body.thinking, undefined);
    });

    it("adapter chat body 含 thinking", async () => {
        let captured: Record<string, unknown> = {};
        const fetchFn = mock.fn(async (_url, init) => {
            captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(
                JSON.stringify({ content: [{ type: "text", text: "ok" }] }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        const transport: HttpTransport = { name: "test", fetch: fetchFn as typeof fetch, postSse: () => Promise.reject(new Error("streaming not covered by this test")) };
        TransportRegistry.register(transport);
        const adapter = new AnthropicProtocolService();
        await adapter.chat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "k",
            vendorModelId: "claude-3-5-sonnet",
            userContent: "hi",
            scope: AbortScopeFactory.create({ controller: new AbortController() }),
            thinking: {
                protocol: "anthropic",
                anthropic: { type: "enabled", budget_tokens: 4095 },
            },
        });

        assert.deepEqual(captured.thinking, { type: "enabled", budget_tokens: 4095 });
    });
});
