import { ensureCoreContainerBound, registerInternalRow } from "../helpers/fresh-core.js";
import assert from "node:assert/strict";
import {  DefaultLlmHttpClient  } from "../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  after, describe, it, mock  } from "node:test";
import { MessageBodyText } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import {  AnthropicProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import {  OpenaiProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import {  GeminiProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  FetchTransportForTests  } from "../helpers/fetch-transport.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";

import {  ToolDefinitionsRegistry  } from "../../src/internal/domain/component/tool/tool-definitions.registry.js";
import { userMessage } from "../helpers/user-message.js";

after(() => {
    TransportRegistry.clear();
});

describe("ModelRequest tools + stream (adapters)", () => {
    it("Anthropic chat sends tools in request body", async () => {
        const calls: Array<{ body: string }> = [];
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            calls.push({ body: String(init?.body ?? "") });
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
            apiKey: "key",
            vendorModelId: "claude-3-5-sonnet",
            history: [userMessage("hi")],
            system: "You are helpful",
            tools: [
                {
                    name: "read",
                    description: "read",
                    inputSchema: { type: "object", properties: { path: { type: "string" } } },
                },
            ],
        }).result);

        assert.equal(calls.length, 1);
        const parsed = JSON.parse(calls[0]!.body) as {
            system?: string;
            tools?: unknown[];
        };
        assert.equal(parsed.system, "You are helpful");
        assert.ok(Array.isArray(parsed.tools));
        assert.equal((parsed.tools as unknown[]).length, 1);
    });

    it("Anthropic stream emits text-delta and done", async () => {
        const sse = [
            'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}',
            "",
            'data: {"type":"message_stop"}',
            "",
        ].join("\n");

        const fetchFn = mock.fn(async () => {
            return new Response(sse, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        const deltas: string[] = [];
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "key",
            vendorModelId: "claude",
            history: [userMessage("hi")],
            stream: true,
            onStream: (ev) => {
                if (ev.type === "CHAT:TEXT_DELTA") {
                    deltas.push(ev.text);
                }
            },
        }).result);

        assert.deepEqual(deltas, ["Hi"]);
        assert.equal(MessageBodyText.fromBlocks(result.blocks), "Hi");
    });

    it("OpenAI chat sends tools in request body", async () => {
        const calls: Array<{ body: string }> = [];
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            calls.push({ body: String(init?.body ?? "") });
            return new Response(
                JSON.stringify({
                    choices: [
                        {
                            message: {
                                role: "assistant",
                                tool_calls: [
                                    {
                                        id: "call_1",
                                        type: "function",
                                        function: {
                                            name: "read",
                                            arguments: '{"path":"/a"}',
                                        },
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
        const adapter = new OpenaiProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "k",
            vendorModelId: "gpt-4",
            history: [userMessage("hi")],
            system: "sys",
            tools: [
                {
                    name: "read",
                    description: "read",
                    inputSchema: { type: "object" },
                },
            ],
        }).result);

        const parsed = JSON.parse(calls[0]!.body) as { tools?: unknown[]; tool_choice?: string };
        assert.ok(Array.isArray(parsed.tools));
        assert.equal(parsed.tool_choice, "auto");
        assert.equal(result.blocks.length, 1);
        assert.equal(result.blocks[0]!.type, "tool_use");
    });

    it("OpenAI stream emits text-delta and done", async () => {
        const sse = [
            'data: {"choices":[{"delta":{"content":"Hi"}}]}',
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

        const deltas: string[] = [];
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new OpenaiProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://api.openai.com/v1",
            apiKey: "k",
            vendorModelId: "gpt-4",
            history: [userMessage("hi")],
            stream: true,
            onStream: (ev) => {
                if (ev.type === "CHAT:TEXT_DELTA") {
                    deltas.push(ev.text);
                }
            },
        }).result);

        assert.deepEqual(deltas, ["Hi"]);
        assert.equal(MessageBodyText.fromBlocks(result.blocks), "Hi");
    });

    it("Gemini stream emits text-delta and done", async () => {
        const sse = [
            'data: {"candidates":[{"content":{"parts":[{"text":"Hi"}],"role":"model"}}]}',
            "",
        ].join("\n");

        const fetchFn = mock.fn(async () => {
            return new Response(sse, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        const deltas: string[] = [];
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new GeminiProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://generativelanguage.googleapis.com/v1beta",
            apiKey: "k",
            vendorModelId: "gemini-2.0-flash",
            history: [userMessage("hi")],
            stream: true,
            onStream: (ev) => {
                if (ev.type === "CHAT:TEXT_DELTA") {
                    deltas.push(ev.text);
                }
            },
        }).result);

        assert.deepEqual(deltas, ["Hi"]);
        assert.equal(MessageBodyText.fromBlocks(result.blocks), "Hi");
    });

    it("Gemini chat sends tools in request body", async () => {
        const calls: Array<{ body: string }> = [];
        const fetchFn = mock.fn(async (_url: string, init?: RequestInit) => {
            calls.push({ body: String(init?.body ?? "") });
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
            apiKey: "k",
            vendorModelId: "gemini",
            history: [userMessage("hi")],
            tools: [{ name: "read", description: "read", inputSchema: { type: "object" } }],
        }).result);

        const parsed = JSON.parse(calls[0]!.body) as {
            tools?: Array<{ functionDeclarations?: unknown[] }>;
        };
        assert.ok(Array.isArray(parsed.tools));
        assert.equal(parsed.tools![0]!.functionDeclarations!.length, 1);
    });

    it("ToolDefinitionsRegistry.fromRegistry produces serializable schemas", () => {
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const tools = ToolDefinitionsRegistry.fromRegistry(registry.resolveTools(registry.list()), { subagent: { callableAgents: [{ name: "general" }] } });
        assert.ok(tools.length >= 6);
        for (const t of tools) {
            assert.equal(typeof t.name, "string");
            assert.equal(typeof t.description, "string");
            assert.equal(typeof t.inputSchema, "object");
            assert.ok(JSON.stringify(t.inputSchema).length > 2);
        }
    });
});
