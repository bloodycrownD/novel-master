import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  OpenAiProtocolService  } from "../../src/api/service/llm-protocol/impl/openai/openai-protocol.service.js";
import {  AnthropicProtocolService  } from "../../src/api/service/llm-protocol/impl/anthropic/anthropic-protocol.service.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import { FetchTransportForTests } from "../helpers/fetch-transport.js";
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";

describe("adapter sampling", () => {
    it("T9: OpenAI sampling merged into request body", async () => {
        let captured: Record<string, unknown> = {};
        const fetchFn = mock.fn(async (_url, init) => {
            captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(
                JSON.stringify({
                    choices: [{ message: { role: "assistant", content: "ok" } }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        const adapter = new OpenAiProtocolService();
        await adapter.chat({
            scope: AbortScopeFactory.create(),
            baseUrl: "https://api.example.com/v1",
            apiKey: "k",
            vendorModelId: "gpt-4",
            userContent: "hi",
            system: "sys",
            sampling: {
                protocol: "openai",
                openai: { temperature: 0.5, top_p: 0.9 },
            },
        });

        assert.equal(captured.temperature, 0.5);
        assert.equal(captured.top_p, 0.9);
    });

    it("T10: Anthropic top_k in body", async () => {
        let captured: Record<string, unknown> = {};
        const fetchFn = mock.fn(async (_url, init) => {
            captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(
                JSON.stringify({
                    content: [{ type: "text", text: "ok" }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        const adapter = new AnthropicProtocolService();
        await adapter.chat({
            scope: AbortScopeFactory.create(),
            baseUrl: "https://api.anthropic.com",
            apiKey: "k",
            vendorModelId: "claude",
            userContent: "hi",
            sampling: {
                protocol: "anthropic",
                anthropic: { top_k: 40 },
            },
        });

        assert.equal(captured.top_k, 40);
    });
});
