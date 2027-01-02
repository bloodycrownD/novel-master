import { ensureCoreContainerBound, registerInternalRow } from "../helpers/fresh-core.js";
import {  after, describe, it, mock  } from "node:test";
import { MessageBodyText } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import assert from "node:assert/strict";
import {  DefaultLlmHttpClient  } from "../../src/internal/infra/http/llm-http-client.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  AnthropicProtocolRepository  } from "../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  FetchTransportForTests  } from "../helpers/fetch-transport.js";
import { userMessage } from "../helpers/user-message.js";
import { collectStreamEvents } from "../helpers/stream-request.js";

after(() => {
    TransportRegistry.clear();
});

describe("AnthropicProtocolRepository HTTP", () => {
    it("listModels uses GET /v1/models with anthropic headers", async () => {
        const calls: Array<{ url: string; init: RequestInit }> = [];
        const fetchFn = mock.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} });
            return new Response(
                JSON.stringify({ data: [{ id: "claude-3-5-sonnet", display_name: "Sonnet" }] }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        const result = unwrap(await adapter.listModels({
            baseUrl: "https://api.anthropic.com",
            apiKey: "sk-ant-test",
        }).result);

        assert.equal(calls.length, 1);
        assert.equal(calls[0]!.url, "https://api.anthropic.com/v1/models");
        assert.equal(calls[0]!.init.method, "GET");
        const headers = calls[0]!.init.headers as Record<string, string>;
        assert.equal(headers["x-api-key"], "sk-ant-test");
        assert.equal(headers["anthropic-version"], "2023-06-01");
        assert.equal(result.models[0]?.vendorModelId, "claude-3-5-sonnet");
    });

    it("chat uses POST /v1/messages", async () => {
        const calls: Array<{ url: string; init: RequestInit }> = [];
        const fetchFn = mock.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} });
            return new Response(
                JSON.stringify({ content: [{ type: "text", text: "hi" }] }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://api.anthropic.com/",
            apiKey: "key",
            vendorModelId: "claude-3-5-sonnet",
            history: [userMessage("hello")],
        }).result);

        assert.equal(calls[0]!.url, "https://api.anthropic.com/v1/messages");
        assert.equal(calls[0]!.init.method, "POST");
        assert.equal(MessageBodyText.fromBlocks(result.blocks), "hi");
        assert.equal(result.blocks.length, 1);
        assert.equal(result.blocks[0]!.type, "text");
    });

    it("chat encodes dotted tool names for strict anthropic gateways", async () => {
        const calls: Array<{ url: string; init: RequestInit }> = [];
        const fetchFn = mock.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} });
            return new Response(
                JSON.stringify({
                    content: [
                        {
                            type: "tool_use",
                            id: "tu_1",
                            name: "foo_bar",
                            input: { path: "/a.txt" },
                        },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        const result = unwrap(await adapter.chat({
            baseUrl: "https://api.deepseek.com/anthropic",
            apiKey: "key",
            vendorModelId: "deepseek-v4-flash",
            history: [userMessage("read file")],
            tools: [
                {
                    name: "foo.bar",
                    description: "read",
                    inputSchema: { type: "object", properties: { path: { type: "string" } } },
                },
            ],
        }).result);

        const body = JSON.parse(String(calls[0]!.init.body)) as {
            tools: Array<{ name: string }>;
        };
        assert.equal(body.tools[0]?.name, "foo_bar");
        assert.equal(result.blocks[0]?.type, "tool_use");
        if (result.blocks[0]?.type === "tool_use") {
            assert.equal(result.blocks[0].name, "foo.bar");
        }
    });

    it("EX-ANT: extraBody 原样合并进 body 顶层并覆盖同名标准字段", async () => {
        const calls: Array<{ url: string; init: RequestInit }> = [];
        const fetchFn = mock.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init: init ?? {} });
            return new Response(
                JSON.stringify({ content: [{ type: "text", text: "ok" }] }),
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
            history: [userMessage("hello")],
            sampling: { protocol: "anthropic", anthropic: { temperature: 0.3 } },
            extraBody: { temperature: 0.8, custom_field: { nested: true } },
        }).result);

        const body = JSON.parse(String(calls[0]!.init.body)) as Record<
            string,
            unknown
        >;
        // 用户显式配置覆盖 sampling 的 temperature，自定义字段原样进顶层
        assert.equal(body.temperature, 0.8);
        assert.deepEqual(body.custom_field, { nested: true });
    });

    it("P-ANT-01: stream tool_use emits tool-use at content_block_stop", async () => {
        const sse = [
            "data: {\"type\":\"content_block_start\",\"content_block\":{\"type\":\"tool_use\",\"id\":\"tu_1\",\"name\":\"read\"}}",
            "",
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"path\\\":\"}}",
            "",
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"\\\"/tmp\\\"}\"}}",
            "",
            "data: {\"type\":\"content_block_stop\"}",
            "",
        ].join("\n");

        const fetchFn = mock.fn(async () => {
            return new Response(sse, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        const toolUses: Array<{ input: Record<string, unknown> }> = [];
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        const request = adapter.streamChat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "key",
            vendorModelId: "claude-3-5-sonnet",
            history: [userMessage("read")],
            tools: [{ name: "read", description: "d", inputSchema: {} }],
        });
        const events = await collectStreamEvents(request);
        unwrap(await request.result);
        for (const ev of events) {
            if (ev.type === "CHAT:BLOCK_END" && ev.block.type === "tool_use") toolUses.push(ev.block);
        }

        assert.equal(toolUses.length, 1);
        assert.equal(toolUses[0]!.input.path, "/tmp");
    });

    it("P-ANT-02: stream accumulates tool_use input across chunks", async () => {
        const sse = [
            "data: {\"type\":\"content_block_start\",\"content_block\":{\"type\":\"tool_use\",\"id\":\"call_1\",\"name\":\"read\"}}",
            "",
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"path\\\":\"}}",
            "",
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"\\\"/tmp/x\\\"}\"}}",
            "",
            "data: {\"type\":\"content_block_stop\"}",
            "",
        ].join("\n");

        const fetchFn = mock.fn(async () => {
            return new Response(sse, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        });

        const toolUses: Array<{ id: string; name: string; input: Record<string, unknown> }> =
            [];
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });
        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const adapter = new AnthropicProtocolRepository();
        const request = adapter.streamChat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "key",
            vendorModelId: "claude-3-5-sonnet",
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
        assert.equal(toolUses[0]!.id, "call_1");
        assert.equal(toolUses[0]!.name, "read");
        assert.equal(toolUses[0]!.input.path, "/tmp/x");
        const toolBlock = result.blocks.find((b) => b.type === "tool_use");
        assert.ok(toolBlock && toolBlock.type === "tool_use");
        assert.equal(toolBlock.name, "read");
        assert.equal((toolBlock as { input: Record<string, unknown> }).input.path, "/tmp/x");
        assert.ok(events.some((ev) => ev.type === "CHAT:BLOCK_END"));
    });
});

