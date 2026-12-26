import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import assert from "node:assert/strict";
import {  describe, it, mock, afterEach  } from "node:test";
import {  ThinkingBodyCodec  } from "../../../src/internal/domain/component/llm/thinking-body.codec.js";
import {  DefaultLlmHttpClient  } from "../../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../../helpers/result-unwrap.js";
import {  AnthropicProtocolRepository  } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import { TransportRegistry, type HttpTransport } from "../../../src/api/driver/transport.js";
import { userMessage } from "../../helpers/user-message.js";

afterEach(() => TransportRegistry.clear());

describe("Anthropic thinking body", () => {
    it("ThinkingBodyCodec.apply('anthropic') 写入 thinking 字段", () => {
        const body: Record<string, unknown> = { model: "claude" };
        ThinkingBodyCodec.apply("anthropic", body, {
            protocol: "anthropic",
            anthropic: { type: "enabled", budget_tokens: 8000 },
        });
        assert.deepEqual(body.thinking, { type: "enabled", budget_tokens: 8000 });
    });

    it("未传 thinking 时不写入字段", () => {
        const body: Record<string, unknown> = { model: "claude" };
        ThinkingBodyCodec.apply("anthropic", body, undefined);
        assert.equal(body.thinking, undefined);
    });

    it("协议不匹配时不写入字段", () => {
        const body: Record<string, unknown> = { model: "claude" };
        ThinkingBodyCodec.apply("anthropic", body, {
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
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        unwrap(await adapter.chat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "k",
            vendorModelId: "claude-3-5-sonnet",
            history: [userMessage("hi")],
            thinking: {
                protocol: "anthropic",
                anthropic: { type: "enabled", budget_tokens: 4095 },
            },
        }).result);

        assert.deepEqual(captured.thinking, { type: "enabled", budget_tokens: 4095 });
    });
});
