/**
 * 流式入口（streamChat）的生命周期契约：起工前按停、半途按停、完成后按停。
 * 三家协议各跑一遍，传输用测试侧可控的假 fetch（流开着时按需要喂片或保持挂起）。
 */
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { DefaultLlmHttpClient } from "../../../src/internal/infra/http/llm-http-client.js";
import { OpenaiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import { AnthropicProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import { GeminiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository.js";
import type { LlmProtocolPort } from "../../../src/internal/domain/repository/llm-protocol/port/llm-protocol.port.js";
import { LlmChatRequest } from "../../../src/internal/domain/model/llm/llm-chat-request.js";
import type { LlmStreamEvent } from "../../../src/api/model/llm/index.js";
import { FetchTransportForTests } from "../../helpers/fetch-transport.js";
import { TransportRegistry } from "../../../src/api/driver/transport.js";
import { userMessage } from "../../helpers/user-message.js";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import { blocksFromStreamEvents, collectStreamEvents } from "../../helpers/stream-request.js";

function chatRequest(baseUrl: string, vendorModelId: string): LlmChatRequest {
    return new LlmChatRequest({ baseUrl, apiKey: "k", vendorModelId, history: [userMessage("hi")] });
}

function abortError(): Error {
    const error = new Error("aborted");
    error.name = "AbortError";
    return error;
}

type ControlledSse = {
    readonly fetchFn: typeof fetch;
    emit(chunk: string): void;
    close(): void;
};

/** 可控 SSE 假 fetch：body 流由测试手动喂片/关闭；abort 信号触发时让读循环以 AbortError 结束。 */
function controlledSseFetch(): ControlledSse {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    let finished = false;
    const fetchFn = mock.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
        const signal = init?.signal ?? undefined;
        const body = new ReadableStream<Uint8Array>({
            start(streamController) {
                controller = streamController;
                const fail = (): void => {
                    if (finished) {
                        return;
                    }
                    finished = true;
                    streamController.error(abortError());
                };
                if (signal?.aborted === true) {
                    fail();
                    return;
                }
                signal?.addEventListener("abort", fail, { once: true });
            },
        });
        return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });
    return {
        fetchFn: fetchFn as unknown as typeof fetch,
        emit(chunk: string): void {
            controller!.enqueue(new TextEncoder().encode(chunk));
        },
        close(): void {
            finished = true;
            controller!.close();
        },
    };
}

function mountTransport(sse: ControlledSse): void {
    TransportRegistry.register({ name: "test", fetch: sse.fetchFn, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: sse.fetchFn }) });
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
}

/** 给 next() 的等待加个上限：等待中的 next 必须在按停后很快结束，不能挂着。 */
async function nextWithin(promise: Promise<IteratorResult<LlmStreamEvent>>, ms = 500): Promise<IteratorResult<LlmStreamEvent>> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout: Promise<IteratorResult<LlmStreamEvent>> = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`next() 未在 ${ms}ms 内结束`)), ms);
    });
    try {
        return await Promise.race([promise, timeout]);
    } finally {
        if (timer != null) {
            clearTimeout(timer);
        }
    }
}

type ProtocolCase = {
    readonly name: string;
    readonly makeRepository: () => LlmProtocolPort;
    readonly request: () => LlmChatRequest;
    readonly firstDeltaChunk: string;
    readonly completeChunks: readonly string[];
};

const PROTOCOL_CASES: readonly ProtocolCase[] = [
    {
        name: "openai",
        makeRepository: () => new OpenaiProtocolRepository(),
        request: () => chatRequest("https://x.openai.test/v1", "m"),
        firstDeltaChunk: 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
        completeChunks: ['data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n', "data: [DONE]\n\n"],
    },
    {
        name: "anthropic",
        makeRepository: () => new AnthropicProtocolRepository(),
        request: () => chatRequest("https://x.anthropic.test", "m"),
        firstDeltaChunk: 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hel"}}\n\n',
        completeChunks: [
            'data: {"type":"content_block_start","content_block":{"type":"text","text":""}}\n\n',
            'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n',
            'data: {"type":"content_block_stop"}\n\n',
        ],
    },
    {
        name: "gemini",
        makeRepository: () => new GeminiProtocolRepository(),
        request: () => chatRequest("https://x.googleapis.test/v1beta", "gemini-2.0-flash"),
        firstDeltaChunk: 'data: {"candidates":[{"content":{"parts":[{"text":"Hel"}],"role":"model"}}]}\n\n',
        completeChunks: ['data: {"candidates":[{"content":{"parts":[{"text":"Hi"}],"role":"model"}}]}\n\n'],
    },
];

afterEach(() => {
    TransportRegistry.clear();
});

describe("streamChat 生命周期（三家协议）", () => {
    for (const protocolCase of PROTOCOL_CASES) {
        it(`${protocolCase.name}: 起工前按停 → next 很快落 done，result 落 cancelled`, async () => {
            const sse = controlledSseFetch();
            mountTransport(sse);
            const request = protocolCase.makeRepository().streamChat(protocolCase.request());
            request.abort();
            const next = await nextWithin(request.next());
            assert.deepEqual(next, { done: true, value: undefined });
            const outcome = await request.result;
            assert.equal(outcome.kind, "cancelled");
        });

        it(`${protocolCase.name}: 跑到一半按停 → 增量取完带半截块，result 落 cancelled`, async () => {
            const sse = controlledSseFetch();
            mountTransport(sse);
            const request = protocolCase.makeRepository().streamChat(protocolCase.request());
            sse.emit(protocolCase.firstDeltaChunk);
            const events: LlmStreamEvent[] = [];
            for (let next = await nextWithin(request.next()); !next.done; next = await nextWithin(request.next())) {
                events.push(next.value);
                if (next.value.type === "CHAT:TEXT_DELTA") {
                    request.abort();
                }
            }
            const outcome = await request.result;
            assert.equal(outcome.kind, "cancelled");
            assert.ok(events.some((ev) => ev.type === "CHAT:BLOCK_END"), "半截块应以定型事件出现在增量里");
            const blocks = blocksFromStreamEvents(events);
            assert.ok(blocks.some((block) => block.type === "text" && block.text === "Hel"), "半截文本一字不丢");
        });

        it(`${protocolCase.name}: 完成后再按停无效 → result 仍是 completed`, async () => {
            const sse = controlledSseFetch();
            mountTransport(sse);
            const request = protocolCase.makeRepository().streamChat(protocolCase.request());
            for (const chunk of protocolCase.completeChunks) {
                sse.emit(chunk);
            }
            sse.close();
            const events = await collectStreamEvents(request);
            const outcome = await request.result;
            assert.equal(outcome.kind, "completed");
            request.abort();
            const afterAbort = await request.result;
            assert.equal(afterAbort, outcome);
            assert.equal(afterAbort.kind, "completed");
            assert.ok(events.some((ev) => ev.type === "CHAT:BLOCK_END"));
        });
    }
});

describe("streamChat 按停时半截结果需要的东西都在增量里", () => {
    it("anthropic: message_start 带来的输入侧用量在按停时以用量增量交出", async () => {
        const sse = controlledSseFetch();
        mountTransport(sse);
        const request = new AnthropicProtocolRepository().streamChat(chatRequest("https://x.anthropic.test", "m"));
        const collecting = collectStreamEvents(request);
        sse.emit('data: {"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":60,"output_tokens":1}}}\n\n');
        sse.emit('data: {"type":"content_block_start","content_block":{"type":"text","text":""}}\n\n');
        sse.emit('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Par"}}\n\n');
        // 等读循环把喂进去的片消化掉再按停
        await new Promise((resolve) => setTimeout(resolve, 50));
        request.abort();
        const events = await collecting;

        assert.equal((await request.result).kind, "cancelled");
        const usage = events.filter((event) => event.type === "CHAT:USAGE").at(-1);
        assert.ok(usage != null && usage.type === "CHAT:USAGE");
        assert.equal(usage.usage.promptTokens, 100);
        assert.equal(usage.usage.cacheReadTokens, 60);
        const blocks = blocksFromStreamEvents(events);
        assert.equal(blocks.length, 1);
        assert.ok(blocks[0].type === "text" && blocks[0].text === "Par");
    });

    it("gemini: 已吐出的工具调用在按停时带签名定型", async () => {
        const sse = controlledSseFetch();
        mountTransport(sse);
        const request = new GeminiProtocolRepository().streamChat(chatRequest("https://x.googleapis.test/v1beta", "gemini-2.0-flash"));
        const collecting = collectStreamEvents(request);
        sse.emit('data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read","args":{"path":"/a"},"id":"call_1"},"thought_signature":"sig-fc-only"}],"role":"model"}}]}\n\n');
        // 等读循环把喂进去的片消化掉再按停
        await new Promise((resolve) => setTimeout(resolve, 50));
        request.abort();
        const events = await collecting;

        assert.equal((await request.result).kind, "cancelled");
        const toolUse = blocksFromStreamEvents(events).find((block) => block.type === "tool_use");
        assert.ok(toolUse != null && toolUse.type === "tool_use");
        assert.equal(toolUse.signature, "sig-fc-only");
    });
});
