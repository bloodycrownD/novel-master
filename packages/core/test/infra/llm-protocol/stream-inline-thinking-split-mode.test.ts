import assert from "node:assert/strict";
import type { HttpRequest } from "../../../src/api/common/net/http-request.js";
import { describe, it } from "node:test";
import { Result } from "../../../src/api/common/errors/result.js";
import { Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import type { ContentBlock } from "../../../src/api/model/message/content-block.js";
import type { LlmStreamEvent } from "../../../src/api/model/llm/index.js";
import { OpenaiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import { OpenaiReplyCoalescer } from "../../../src/internal/domain/component/llm/openai/openai-reply.coalescer.js";
import { OpenaiReplyStateTracker } from "../../../src/internal/domain/component/llm/openai/openai-reply-state.tracker.js";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import { collectStreamEvents } from "../../helpers/stream-request.js";

/** 一片 SSE 线上格式数据：把 delta 包成解析器认的 data 行。 */
function deltaChunk(delta: Record<string, unknown>): string {
    return `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
}

/** 用假 HTTP 客户端驱动真实仓储的流式路径到正常结束，取回仓储收尾组出的内容块。 */
async function finishBlocks(chunks: readonly string[]): Promise<ContentBlock[]> {
    let resolve!: (outcome: Outcome<Result<void, Error>>) => void;
    let emitChunk!: (chunk: string) => void;
    const http = {
        startPostSse: (_request: HttpRequest, onChunk: (chunk: string) => void) => {
            emitChunk = onChunk;
            const result: Promise<Outcome<Result<void, Error>>> = new Promise((r) => { resolve = r; });
            return { result, abort: () => {} };
        },
    };
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", http as never);
    const repository = new OpenaiProtocolRepository();
    const request = repository.streamChat({ baseUrl: "https://x/v1", apiKey: "k", vendorModelId: "m", history: [] });
    const events = collectStreamEvents(request);
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(new Completed(Result.ok(undefined)));
    const outcome = await request.result;
    await events;
    if (outcome.kind !== "completed") {
        throw new Error("stream should complete");
    }
    return outcome.value.blocks;
}

function collectEvents(fn: (onStream: (ev: LlmStreamEvent) => void) => void): LlmStreamEvent[] {
    const events: LlmStreamEvent[] = [];
    fn((ev) => events.push(ev));
    return events;
}

describe("openai stream text passthrough", () => {
    it("T-direct-default: content Hello 发出一条 text-delta", () => {
        const state = new OpenaiReplyStateTracker();
        const events = collectEvents((onStream) => {
            OpenaiReplyCoalescer.absorb(state, deltaChunk({ content: "Hello" }), onStream);
        });
        assert.equal(events.length, 1);
        assert.equal(events[0]!.type, "CHAT:TEXT_DELTA");
        if (events[0]!.type === "CHAT:TEXT_DELTA") {
            assert.equal(events[0].text, "Hello");
        }
    });

    it("T-direct-tags: 流式内嵌标签均为 text-delta，finish 时标签留在 text", async () => {
        const state = new OpenaiReplyStateTracker();
        const chunks = ["<thought>", "a", "</thought>", "b"];
        const events: LlmStreamEvent[] = [];

        for (const chunk of chunks) {
            OpenaiReplyCoalescer.absorb(state, deltaChunk({ content: chunk }), (ev) => events.push(ev));
        }

        assert.ok(events.every((ev) => ev.type === "CHAT:TEXT_DELTA"));
        assert.equal(
            events
                .filter((ev) => ev.type === "CHAT:TEXT_DELTA")
                .map((ev) => (ev.type === "CHAT:TEXT_DELTA" ? ev.text : ""))
                .join(""),
            "<thought>a</thought>b",
        );

        const blocks = await finishBlocks(chunks.map((content) => deltaChunk({ content })));
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]!.type, "text");
        if (blocks[0]!.type === "text") {
            assert.equal(blocks[0].text, "<thought>a</thought>b");
        }
    });

    it("T-direct-entities: 分 chunk 直通实体原文，finish 时实体留在 text", async () => {
        const state = new OpenaiReplyStateTracker();
        const chunks = ["&lt;thought&gt;", "a", "&lt;/thought&gt;", "b"];
        const events: LlmStreamEvent[] = [];

        for (const chunk of chunks) {
            OpenaiReplyCoalescer.absorb(state, deltaChunk({ content: chunk }), (ev) => events.push(ev));
        }

        assert.ok(events.every((ev) => ev.type === "CHAT:TEXT_DELTA"));
        assert.equal(
            events
                .filter((ev) => ev.type === "CHAT:TEXT_DELTA")
                .map((ev) => (ev.type === "CHAT:TEXT_DELTA" ? ev.text : ""))
                .join(""),
            "&lt;thought&gt;a&lt;/thought&gt;b",
        );

        const blocks = await finishBlocks(chunks.map((content) => deltaChunk({ content })));
        assert.equal(blocks.length, 1);
        if (blocks[0]!.type === "text") {
            assert.equal(blocks[0].text, "&lt;thought&gt;a&lt;/thought&gt;b");
        }
    });

    it("T-dual-field: 同 chunk content 先于 reasoning_content", () => {
        const state = new OpenaiReplyStateTracker();
        const events = collectEvents((onStream) => {
            OpenaiReplyCoalescer.absorb(state, deltaChunk({ content: "B", reasoning_content: "R" }), onStream);
        });
        assert.deepEqual(
            events.map((ev) => ({ type: ev.type, text: "text" in ev ? ev.text : undefined })),
            [
                { type: "CHAT:TEXT_DELTA", text: "B" },
                { type: "CHAT:THINKING_DELTA", text: "R" },
            ],
        );
    });

    it("T-structured-only: reasoning_content 进入 thinking，content 标签不挖空", async () => {
        const blocks = await finishBlocks([deltaChunk({ content: "<thought>leak</thought>可见", reasoning_content: "structured" })]);
        assert.equal(blocks.length, 2);
        assert.equal(blocks[0]!.type, "thinking");
        assert.equal(blocks[1]!.type, "text");
        if (blocks[0]!.type === "thinking" && blocks[1]!.type === "text") {
            assert.equal(blocks[0].text, "structured");
            assert.equal(blocks[1].text, "<thought>leak</thought>可见");
        }
    });
});
