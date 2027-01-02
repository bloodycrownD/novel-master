import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import assert from "node:assert/strict";
import { describe, it, mock, afterEach } from "node:test";
import { ThinkingBodyCodec } from "../../../src/internal/domain/component/llm/thinking-body.codec.js";
import { DefaultLlmHttpClient } from "../../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../../helpers/result-unwrap.js";
import { AnthropicProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import { TransportRegistry, type HttpTransport } from "../../../src/api/driver/transport.js";
import { userMessage } from "../../helpers/user-message.js";

afterEach(() => TransportRegistry.clear());

describe("Anthropic thinking body", () => {
    it("ThinkingBodyCodec.apply('anthropic') 写 output_config.effort，不写 thinking", () => {
        const body: Record<string, unknown> = { model: "claude-opus-5-6" };
        ThinkingBodyCodec.apply("anthropic", body, { protocol: "anthropic", anthropic: { effort: "medium" } });
        assert.equal(body.thinking, undefined);
        assert.deepEqual(body.output_config, { effort: "medium" });
    });

    it("与已有 output_config 浅合并，保留原有键", () => {
        const body: Record<string, unknown> = { model: "claude", output_config: { keep: 1 } };
        ThinkingBodyCodec.apply("anthropic", body, { protocol: "anthropic", anthropic: { effort: "high" } });
        assert.deepEqual(body.output_config, { keep: 1, effort: "high" });
    });

    it("未传 thinking 时什么都不写", () => {
        const body: Record<string, unknown> = { model: "claude" };
        ThinkingBodyCodec.apply("anthropic", body, undefined);
        assert.deepEqual(body, { model: "claude" });
    });

    it("协议不匹配时不写入字段", () => {
        const body: Record<string, unknown> = { model: "claude" };
        ThinkingBodyCodec.apply("anthropic", body, { protocol: "openai", openai: { reasoning_effort: "medium" } });
        assert.deepEqual(body, { model: "claude" });
    });

    it("adapter chat body 只带 output_config.effort，不带 thinking", async () => {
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
            vendorModelId: "claude-opus-5-6",
            history: [userMessage("hi")],
            thinking: { protocol: "anthropic", anthropic: { effort: "medium" } },
        }).result);

        assert.equal(captured.thinking, undefined);
        assert.deepEqual(captured.output_config, { effort: "medium" });
    });
});
