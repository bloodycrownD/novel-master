import assert from "node:assert/strict";
import type { HttpRequest } from "../../../src/api/common/net/http-request.js";
import { describe, it } from "node:test";
import { Result } from "../../../src/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import { OpenaiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import type { LlmChatResult, LlmStreamEvent } from "../../../src/api/model/llm/index.js";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import { blocksFromStreamEvents, collectStreamEvents } from "../../helpers/stream-request.js";

/** 一片 SSE 线上格式数据：把 delta 包成解析器认的 data 行。 */
function deltaChunk(delta: Record<string, unknown>): string {
    return `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
}

/**
 * 用假 HTTP 客户端驱动真实仓储的流式路径：抓住 onChunk 手动喂片，手动让流以「用户停止」落定。
 * 增量并发取干净；被按停时结果不带值，半截块从增量里的定型事件上收。
 */
async function driveOpenaiStream(
    chunks: readonly string[],
    opts?: { readonly cancel?: boolean },
): Promise<{ readonly outcome: Outcome<LlmChatResult>; readonly events: LlmStreamEvent[] }> {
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
    resolve(opts?.cancel === true ? new Cancelled("user-stop") : new Completed(Result.ok(undefined)));
    const outcome = await request.result;
    return { outcome, events: await events };
}

describe("openai stream partial blocks", () => {
    it("keeps partial thinking without empty text block", async () => {
        // 只攒到思考、没有正文：用户停止后只该有一条 thinking 块，不补空 text 块。
        const { outcome, events } = await driveOpenaiStream([deltaChunk({ reasoning_content: "half thought" })], { cancel: true });
        assert.equal(outcome.kind, "cancelled");
        const blocks = blocksFromStreamEvents(events);
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "thinking");
        if (blocks[0]?.type === "thinking") {
            assert.equal(blocks[0].text, "half thought");
        }
    });

    it("returns empty when nothing streamed", async () => {
        // 一片都没喂就停止：半截结果为空块列表。
        const { outcome, events } = await driveOpenaiStream([], { cancel: true });
        assert.equal(outcome.kind, "cancelled");
        assert.deepEqual(blocksFromStreamEvents(events), []);
    });

    it("T-partial-abort: 流中带标签 mid-stream 不丢字、不 panic，标签留在 text", async () => {
        const { outcome, events } = await driveOpenaiStream(
            [
                deltaChunk({ content: "<thought>half" }),
                deltaChunk({ content: " thought</thought>可见" }),
                deltaChunk({ reasoning_content: "structured" }),
            ],
            { cancel: true },
        );
        assert.equal(outcome.kind, "cancelled");
        const blocks = blocksFromStreamEvents(events);
        const thinking = blocks.find((b) => b.type === "thinking");
        const text = blocks.find((b) => b.type === "text");
        assert.ok(thinking && thinking.type === "thinking");
        assert.ok(text && text.type === "text");
        assert.equal(thinking.text, "structured");
        assert.equal(text.text, "<thought>half thought</thought>可见");
    });
});
