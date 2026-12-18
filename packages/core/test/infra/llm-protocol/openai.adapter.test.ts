import assert from "node:assert/strict";
import {  AbortScopeFactory  } from "../../../src/internal/domain/component/abort/abort-scope-factory.js";
import {  after, describe, it, mock  } from "node:test";
import {  OpenAiProtocolService  } from "../../../src/api/service/llm-protocol/impl/openai/openai-protocol.service.js";
import {  TransportRegistry  } from "../../../src/api/driver/transport.js";
import type { SsePostParams } from "../../../src/api/driver/transport.js";

const sseChunks = [
    'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n',
    "data: [DONE]\n\n",
];

const postSseMock = mock.fn(
    async (p: SsePostParams): Promise<void> => {
        for (const chunk of sseChunks) {
            p.onChunk(chunk);
        }
    },
);

/** 非 2xx 分支的替身：postSse 已 mock，fetch 被调到即失败（守卫语义照搬原构造参数）。 */
const noFetch = async (): Promise<Response> => {
    throw new Error("fetch must not be called when postSse is mocked");
};

TransportRegistry.register({ name: "fake-sse", fetch: noFetch, postSse: postSseMock });

after(() => {
    TransportRegistry.clear();
    mock.restoreAll();
});

describe("OpenAiProtocolService chatStream", () => {
    it("ADAPTER-01: mock postSse delivers incremental onStream and final done with blocks/usage", async () => {
        const textDeltas: string[] = [];
        let doneEvent:
            | { readonly type: "done"; readonly result: { assistantText: string } }
            | undefined;

        const adapter = new OpenAiProtocolService();

        const result = await adapter.chat({
            baseUrl: "https://api.example.com/v1",
            apiKey: "sk-test",
            vendorModelId: "gpt-4o",
            userContent: "hi",
            scope: AbortScopeFactory.create({ controller: new AbortController() }),
            stream: true,
            onStream: (ev) => {
                if (ev.type === "text-delta") {
                    textDeltas.push(ev.text);
                }
                if (ev.type === "done") {
                    doneEvent = ev;
                }
            },
        });

        assert.equal(postSseMock.mock.calls.length, 1);
        const call = postSseMock.mock.calls[0]!.arguments[0] as { url: string; init: RequestInit; onChunk: unknown };
        assert.equal(call.url, "https://api.example.com/v1/chat/completions");
        assert.equal(call.init.method, "POST");
        assert.equal(typeof call.onChunk, "function");

        const body = JSON.parse(String(call.init.body)) as {
            stream?: boolean;
            stream_options?: { include_usage?: boolean };
        };
        assert.equal(body.stream, true);
        assert.equal(body.stream_options?.include_usage, true);

        assert.deepEqual(textDeltas, ["Hel", "lo"]);
        assert.equal(result.assistantText, "Hello");
        assert.equal(result.blocks.length, 1);
        assert.equal(result.blocks[0]!.type, "text");
        if (result.blocks[0]!.type === "text") {
            assert.equal(result.blocks[0].text, "Hello");
        }
        assert.deepEqual(result.usage, {
            promptTokens: 10,
            completionTokens: 2,
            totalTokens: 12,
        });

        assert.ok(doneEvent);
        assert.equal(doneEvent!.type, "done");
        assert.equal(doneEvent!.result.assistantText, "Hello");
        assert.deepEqual(doneEvent!.result, result);
    });
});

const sampleTools = [
    {
        name: "write",
        description: "写文件",
        inputSchema: { type: "object", properties: { path: { type: "string" } } },
    },
] as const;

describe("OpenAiProtocolService extraBody 合并", () => {
    it("EX-1: extraBody 存在时原样合并进 body 顶层（含非标准字段）", async () => {
        postSseMock.mock.resetCalls();

        const adapter = new OpenAiProtocolService();

        await adapter.chat({
            baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
            apiKey: "sk-test",
            vendorModelId: "glm-5.2",
            userContent: "hi",
            scope: AbortScopeFactory.create({ controller: new AbortController() }),
            stream: true,
            tools: [...sampleTools],
            extraBody: { tool_stream: true, enable_thinking: false, custom_top_k: 5 },
        });

        assert.equal(postSseMock.mock.calls.length, 1);
        const init = (postSseMock.mock.calls[0]!.arguments[0] as SsePostParams).init;
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        // 用户显式配置的 tool_stream 原样进入请求体（智谱官方直连的自定义参数场景）
        assert.equal(body.tool_stream, true);
        assert.equal(body.enable_thinking, false);
        assert.equal(body.custom_top_k, 5);
    });

    it("EX-2: extraBody 与 sampling temperature 冲突时 extraBody 覆盖", async () => {
        postSseMock.mock.resetCalls();

        const adapter = new OpenAiProtocolService();

        await adapter.chat({
            baseUrl: "https://api.example.com/v1",
            apiKey: "sk-test",
            vendorModelId: "gpt-4o",
            userContent: "hi",
            scope: AbortScopeFactory.create({ controller: new AbortController() }),
            stream: true,
            sampling: { protocol: "openai", openai: { temperature: 0.5 } },
            extraBody: { temperature: 0.9 },
        });

        const init = (postSseMock.mock.calls[0]!.arguments[0] as SsePostParams).init;
        const body = JSON.parse(String(init.body)) as { temperature?: number };
        assert.equal(body.temperature, 0.9);
    });

    it("EX-3: 不传 extraBody 时 body 无多余字段（tool_stream 硬注入已移除）", async () => {
        postSseMock.mock.resetCalls();

        const adapter = new OpenAiProtocolService();

        await adapter.chat({
            baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
            apiKey: "sk-test",
            vendorModelId: "glm-5.2",
            userContent: "hi",
            scope: AbortScopeFactory.create({ controller: new AbortController() }),
            stream: true,
            tools: [...sampleTools],
        });

        const init = (postSseMock.mock.calls[0]!.arguments[0] as SsePostParams).init;
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        assert.equal("tool_stream" in body, false);
        // 基础字段仍齐全
        assert.equal(body.model, "glm-5.2");
        assert.ok(Array.isArray(body.tools));
    });
});
