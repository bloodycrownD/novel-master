import { ensureCoreContainerBound, registerInternalRow } from "../helpers/fresh-core.js";
import assert from "node:assert/strict";
import {  DefaultLlmHttpClient  } from "../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  describe, it, mock  } from "node:test";
import {  OpenaiProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import {  AnthropicProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import { FetchTransportForTests } from "../helpers/fetch-transport.js";
import { userMessage } from "../helpers/user-message.js";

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
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        unwrap(await adapter.chat({
            baseUrl: "https://api.example.com/v1",
            apiKey: "k",
            vendorModelId: "gpt-4",
            history: [userMessage("hi")],
            system: "sys",
            sampling: {
                protocol: "openai",
                openai: { temperature: 0.5, top_p: 0.9 },
            },
        }).result);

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
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        unwrap(await adapter.chat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "k",
            vendorModelId: "claude",
            history: [userMessage("hi")],
            sampling: {
                protocol: "anthropic",
                anthropic: { top_k: 40 },
            },
        }).result);

        assert.equal(captured.top_k, 40);
    });
});
