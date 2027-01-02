import { ensureCoreContainerBound, registerInternalRow } from "../helpers/fresh-core.js";
import {  after, describe, it, mock  } from "node:test";
import { MessageBodyText } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import assert from "node:assert/strict";
import {  DefaultLlmHttpClient  } from "../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  GeminiProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  FetchTransportForTests  } from "../helpers/fetch-transport.js";
import { userMessage } from "../helpers/user-message.js";
import { collectStreamEvents } from "../helpers/stream-request.js";

after(() => {
    TransportRegistry.clear();
});

describe("GeminiProtocolRepository HTTP", () => {
    it("listModels uses GET /models with key query param", async () => {
        const calls: Array<{ url: string; init: RequestInit }> = [];
        const fetchFn = mock.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} });
            return new Response(
                JSON.stringify({
                    models: [{ name: "models/gemini-2.0-flash", displayName: "Flash" }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new GeminiProtocolRepository();
        const result = unwrap(await adapter.listModels({
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "gem-key",
        }).result);

        assert.equal(calls.length, 1);
        assert.match(calls[0]!.url, /\/v1beta\/models\?key=gem-key$/);
        assert.equal(calls[0]!.init.method, "GET");
        assert.equal(result.models[0]?.vendorModelId, "gemini-2.0-flash");
    });

    it("chat uses POST generateContent with key in URL", async () => {
        const calls: Array<{ url: string; init: RequestInit }> = [];
        const fetchFn = mock.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} });
            return new Response(
                JSON.stringify({
                    candidates: [{ content: { parts: [{ text: "ok" }] } }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new GeminiProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "gem-key",
            vendorModelId: "gemini-2.0-flash",
            history: [userMessage("ping")],
        }).result);

        assert.equal(
            calls[0]!.url,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=gem-key",
        );
        assert.equal(calls[0]!.init.method, "POST");
        assert.equal(MessageBodyText.fromBlocks(result.blocks), "ok");
    });

    it("EX-GEM: extraBody 原样合并进 body 顶层并覆盖 generationConfig", async () => {
        const calls: Array<{ init: RequestInit }> = [];
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            calls.push({ init: init ?? {} });
            return new Response(
                JSON.stringify({
                    candidates: [{ content: { parts: [{ text: "ok" }] } }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new GeminiProtocolRepository();
        unwrap(await adapter.chat({
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "gem-key",
            vendorModelId: "gemini-2.0-flash",
            history: [userMessage("ping")],
            sampling: { protocol: "gemini", gemini: { temperature: 0.4 } },
            extraBody: {
                generationConfig: { temperature: 0.7, customKnob: 2 },
            },
        }).result);

        const body = JSON.parse(String(calls[0]!.init.body)) as Record<
            string,
            unknown
        >;
        // extraBody 整体覆盖 sampling 写入的 generationConfig
        assert.deepEqual(body.generationConfig, { temperature: 0.7, customKnob: 2 });
    });

    it("T8: chat with tools includes functionDeclarations in body", async () => {
        const calls: Array<{ body: string }> = [];
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            calls.push({ body: String(init?.body ?? "") });
            return new Response(
                JSON.stringify({
                    candidates: [
                        {
                            content: {
                                parts: [
                                    {
                                        functionCall: { name: "read", args: { path: "/a" } },
                                    },
                                ],
                            },
                        },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new GeminiProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "gem-key",
            vendorModelId: "gemini-2.0-flash",
            history: [userMessage("hi")],
            tools: [
                {
                    name: "read",
                    description: "read",
                    inputSchema: { type: "object", properties: { path: { type: "string" } } },
                },
            ],
        }).result);

        const parsed = JSON.parse(calls[0]!.body) as {
            tools?: Array<{ functionDeclarations?: unknown[] }>;
        };
        assert.ok(Array.isArray(parsed.tools));
        assert.ok(parsed.tools![0]!.functionDeclarations!.length >= 1);
        assert.equal(result.blocks[0]?.type, "tool_use");
    });

    it("stream uses streamGenerateContent with alt=sse", async () => {
        const calls: Array<{ url: string }> = [];
        const fetchFn = mock.fn(async (url: string) => {
            calls.push({ url });
            const sse = [
                'data: {"candidates":[{"content":{"parts":[{"text":"Hi"}],"role":"model"}}]}',
                "",
            ].join("\n");
            return new Response(sse, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new GeminiProtocolRepository();
        const request = adapter.streamChat({
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "gem-key",
            vendorModelId: "gemini-2.0-flash",
            history: [userMessage("hi")],
        });
        await collectStreamEvents(request);
        const result = unwrap(await request.result);

        assert.match(calls[0]!.url, /streamGenerateContent/);
        assert.match(calls[0]!.url, /alt=sse/);
        assert.equal(MessageBodyText.fromBlocks(result.blocks), "Hi");
    });
});
