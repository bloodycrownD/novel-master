import {  after, describe, it, mock  } from "node:test";
import { MessageBodyText } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import assert from "node:assert/strict";
import {  DefaultLlmHttpClient  } from "../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../helpers/result-unwrap.js";
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import {  OpenaiProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  FetchTransportForTests  } from "../helpers/fetch-transport.js";
import { userMessage } from "../helpers/user-message.js";
import { ensureCoreContainerBound, registerInternalRow } from "../helpers/fresh-core.js";
import { collectStreamEvents } from "../helpers/stream-request.js";

after(() => {
    TransportRegistry.clear();
});

describe("OpenaiProtocolRepository HTTP", () => {
    it("listModels uses GET /models with bearer auth", async () => {
        const calls: Array<{ url: string; init: RequestInit }> = [];
        const fetchFn = mock.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} });
            return new Response(JSON.stringify({ data: [{ id: "gpt-4o" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        const result = unwrap(await adapter.listModels({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-test",
        }).result);

        assert.equal(calls[0]!.url, "https://api.openai.com/v1/models");
        assert.equal(calls[0]!.init.method, "GET");
        const headers = calls[0]!.init.headers as Record<string, string>;
        assert.equal(headers.Authorization, "Bearer sk-test");
        assert.equal(result.models[0]?.vendorModelId, "gpt-4o");
    });

    it("O4: chat sends tools and tool_choice in request body", async () => {
        const calls: Array<{ body: string }> = [];
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            calls.push({ body: String(init?.body ?? "") });
            const reply = { choices: [{ message: { role: "assistant", content: "ok" } }] };
            return new Response(JSON.stringify(reply), { status: 200, headers: { "Content-Type": "application/json" } });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        unwrap(await adapter.chat({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-test",
            vendorModelId: "gpt-4o",
            history: [userMessage("hello")],
            system: "You are helpful",
            tools: [
                {
                    name: "read",
                    description: "read file",
                    inputSchema: { type: "object", properties: { path: { type: "string" } } },
                },
            ],
        }).result);

        assert.equal(calls.length, 1);
        const parsed = JSON.parse(calls[0]!.body) as {
            messages?: unknown[];
            tools?: unknown[];
            tool_choice?: string;
        };
        assert.equal(parsed.tool_choice, "auto");
        assert.ok(Array.isArray(parsed.tools));
        assert.equal((parsed.tools as unknown[]).length, 1);
        const firstMsg = (parsed.messages as Array<{ role: string }>)[0];
        assert.equal(firstMsg?.role, "system");
    });

    it("O4c: 非流式回复里参数不是合法 JSON 的工具调用，块上带 invalidArguments", async () => {
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            const reply = {
                choices: [
                    {
                        message: {
                            role: "assistant",
                            content: "",
                            tool_calls: [
                                { id: "c1", type: "function", function: { name: "read", arguments: '{"path":' } },
                                { id: "c2", type: "function", function: { name: "read", arguments: '{"path":"/ok"}' } },
                            ],
                        },
                    },
                ],
            };
            return new Response(JSON.stringify(reply), { status: 200, headers: { "Content-Type": "application/json" } });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-test",
            vendorModelId: "gpt-4o",
            history: [userMessage("hello")],
            tools: [{ name: "read", description: "read file", inputSchema: { type: "object" } }],
        }).result);

        const toolUses = result.blocks.filter((b) => b.type === "tool_use");
        assert.equal(toolUses.length, 2);
        const bad = toolUses[0]!;
        assert.equal(bad.type === "tool_use" ? bad.invalidArguments : undefined, '{"path":');
        assert.deepEqual(bad.type === "tool_use" ? bad.input : null, {});
        const good = toolUses[1]!;
        assert.equal(good.type === "tool_use" ? good.invalidArguments : undefined, undefined);
        assert.deepEqual(good.type === "tool_use" ? good.input : null, { path: "/ok" });
    });

    it("O4b: 带工具时 tool_choice 为 auto", async () => {
        const calls: Array<{ body: string }> = [];
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            calls.push({ body: String(init?.body ?? "") });
            const reply = { choices: [{ message: { role: "assistant", content: "ok" } }] };
            return new Response(JSON.stringify(reply), { status: 200, headers: { "Content-Type": "application/json" } });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        unwrap(
            await adapter.chat({
                baseUrl: "https://api.openai.com/v1",
                apiKey: "sk-test",
                vendorModelId: "gpt-4o",
                history: [userMessage("hello")],
                tools: [
                    {
                        name: "write",
                        description: "write file",
                        inputSchema: { type: "object", properties: { path: { type: "string" } } },
                    },
                ],
            }).result,
        );

        const parsed = JSON.parse(calls[0]!.body) as { tool_choice?: string };
        assert.equal(parsed.tool_choice, "auto");
    });

    it("O5: stream emits text-delta and done", async () => {
        const sse = [
            'data: {"choices":[{"delta":{"content":"Hel"}}]}',
            "",
            'data: {"choices":[{"delta":{"content":"lo"}}]}',
            "",
            "data: [DONE]",
            "",
        ].join("\n");

        const fetchFn = mock.fn(async () => {
            return new Response(sse, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        const request = adapter.streamChat({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-test",
            vendorModelId: "gpt-4o",
            history: [userMessage("hi")],
        });
        const events = await collectStreamEvents(request);
        const result = unwrap(await request.result);
        const deltas = events.flatMap((ev) => (ev.type === "CHAT:TEXT_DELTA" ? [ev.text] : []));

        assert.deepEqual(deltas, ["Hel", "lo"]);
        assert.equal(MessageBodyText.fromBlocks(result.blocks), "Hello");
        assert.ok(events.some((ev) => ev.type === "CHAT:BLOCK_END"));
    });

    it("O5b: stream requests include_usage and parses usage from final SSE chunk", async () => {
        const calls: Array<{ body: string }> = [];
        const sse = [
            'data: {"choices":[{"delta":{"content":"Hi"}}]}',
            "",
            'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":3,"total_tokens":14}}',
            "",
            "data: [DONE]",
            "",
        ].join("\n");

        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            calls.push({ body: String(init?.body ?? "") });
            return new Response(sse, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        const request = adapter.streamChat({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-test",
            vendorModelId: "gpt-4o",
            history: [userMessage("hi")],
        });
        await collectStreamEvents(request);
        const result = unwrap(await request.result);

        const parsed = JSON.parse(calls[0]!.body) as {
            stream?: boolean;
            stream_options?: { include_usage?: boolean };
        };
        assert.equal(parsed.stream, true);
        assert.equal(parsed.stream_options?.include_usage, true);
        assert.equal(MessageBodyText.fromBlocks(result.blocks), "Hi");
        assert.deepEqual({ ...result.usage }, {
            promptTokens: 11,
            completionTokens: 3,
            totalTokens: 14,
        });
    });

    it("M1: stream accumulates delta.tool_calls by index", async () => {
        const chunk1 = {
            choices: [
                {
                    delta: {
                        tool_calls: [
                            {
                                index: 0,
                                id: "call_1",
                                function: { name: "read", arguments: '{"path":' },
                            },
                        ],
                    },
                },
            ],
        };
        const chunk2 = {
            choices: [
                {
                    delta: {
                        tool_calls: [{ index: 0, function: { arguments: '"/tmp/x"}' } }],
                    },
                },
            ],
        };
        const sse = [
            `data: ${JSON.stringify(chunk1)}`,
            "",
            `data: ${JSON.stringify(chunk2)}`,
            "",
            "data: [DONE]",
            "",
        ].join("\n");

        const fetchFn = mock.fn(async () => {
            return new Response(sse, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        const toolUses: Array<{ id: string; name: string; input: Record<string, unknown> }> = [];
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        const request = adapter.streamChat({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-test",
            vendorModelId: "gpt-4o",
            history: [userMessage("read file")],
            tools: [{ name: "read", description: "read", inputSchema: {} }],
        });
        const events = await collectStreamEvents(request);
        const result = unwrap(await request.result);
        for (const ev of events) {
            if (ev.type === "CHAT:BLOCK_END" && ev.block.type === "tool_use") {
                toolUses.push({ id: ev.block.id, name: ev.block.name, input: ev.block.input });
            }
        }

        assert.equal(toolUses.length, 1);
        assert.equal(toolUses[0]!.name, "read");
        assert.equal(toolUses[0]!.input.path, "/tmp/x");
        const toolBlock = result.blocks.find((b) => b.type === "tool_use");
        assert.ok(toolBlock && toolBlock.type === "tool_use");
        assert.equal(toolBlock.name, "read");
        assert.equal((toolBlock as { input: Record<string, unknown> }).input.path, "/tmp/x");
        assert.ok(events.some((ev) => ev.type === "CHAT:BLOCK_END"));
    });

    it("不带历史的纯文本请求发一条 user 消息", async () => {
        const calls: Array<{ body: string }> = [];
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            calls.push({ body: String(init?.body ?? "") });
            const reply = { choices: [{ message: { role: "assistant", content: "pong" } }] };
            return new Response(JSON.stringify(reply), { status: 200, headers: { "Content-Type": "application/json" } });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-test",
            vendorModelId: "gpt-4o",
            history: [userMessage("ping")],
        }).result);

        const parsed = JSON.parse(calls[0]!.body) as {
            messages?: Array<{ role: string; content: string }>;
        };
        assert.equal(parsed.messages?.length, 1);
        assert.equal(parsed.messages?.[0]?.role, "user");
        assert.deepEqual(parsed.messages?.[0]?.content, [{ type: "text", text: "ping" }]);
        assert.equal(MessageBodyText.fromBlocks(result.blocks), "pong");
    });

    it("O5c: stream maps reasoning-only deltas to thinking block (GLM)", async () => {
        const sse = [
            'data: {"choices":[{"delta":{"reasoning_content":"你好"}}]}',
            "",
            "data: [DONE]",
            "",
        ].join("\n");

        const fetchFn = mock.fn(async () => {
            return new Response(sse, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        const request = adapter.streamChat({
            baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
            apiKey: "sk-test",
            vendorModelId: "glm-4.7",
            history: [userMessage("hello")],
        });
        await collectStreamEvents(request);
        const result = unwrap(await request.result);

        assert.equal(MessageBodyText.fromBlocks(result.blocks), "");
        assert.equal(result.blocks.length, 1);
        assert.equal(result.blocks[0]!.type, "thinking");
        assert.equal(result.blocks[0]!.text, "你好");
    });

    it("passes thinking blocks outbound as reasoning_content", async () => {
        const calls: Array<{ body: string }> = [];
        const fetchFn = async (_url: string, init?: RequestInit) => {
            calls.push({ body: String(init?.body ?? "") });
            const reply = { choices: [{ message: { role: "assistant", content: "ok" } }] };
            return new Response(JSON.stringify(reply), { status: 200, headers: { "Content-Type": "application/json" } });
        };

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        const history: NovelMasterChatMessage[] = [
            {
                id: "m1",
                sessionId: "s1",
                seq: 1,
                role: "assistant",
                content: [
                        { type: "thinking", text: "internal reasoning" },
                        { type: "text", text: "visible reply" },
                    ],
                provider: null,
                createdAtMs: 0,
                hidden: false,
            },
        ];

        unwrap(await adapter.chat({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-test",
            vendorModelId: "gpt-4o",
            history,
            tools: [{ name: "t", description: "d", inputSchema: {} }],
        }).result);

        const parsed = JSON.parse(calls[0]!.body) as {
            messages?: Array<{
                role: string;
                content?: string;
                reasoning_content?: string;
            }>;
        };
        const assistant = parsed.messages?.find((m) => m.role === "assistant");
        assert.deepEqual(assistant?.content, [{ type: "text", text: "visible reply" }]);
        // openai 出站以 reasoning_content 回传思考（容量 1 剥离后的保留集合）
        assert.equal(assistant?.reasoning_content, "internal reasoning");
    });
});
