import assert from "node:assert/strict";
import type { HttpRequest } from "../../../src/api/common/net/http-request.js";
import { describe, it } from "node:test";
import { Result } from "../../../src/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import { AnthropicProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import type { LlmChatResult, LlmStreamEvent } from "../../../src/api/model/llm/index.js";
import type { ContentBlock } from "../../../src/api/model/message/content-block.js";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import { blocksFromStreamEvents, collectStreamEvents } from "../../helpers/stream-request.js";

/**
 * 用假 HTTP 客户端驱动真实仓储的流式路径：抓住 onChunk 手动喂片，手动让流以「用户停止」落定。
 * 增量并发取干净；被按停时结果不带值，半截块从增量里的定型事件上收。
 */
async function driveAnthropicStream(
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
    const repository = new AnthropicProtocolRepository();
    const request = repository.streamChat({ baseUrl: "https://x.anthropic.com", apiKey: "k", vendorModelId: "m", history: [] });
    const events = collectStreamEvents(request);
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(opts?.cancel === true ? new Cancelled("user-stop") : new Completed(Result.ok(undefined)));
    const outcome = await request.result;
    return { outcome, events: await events };
}

/** 驱动真实仓储走用户停止分支，返回从增量里取出的半截内容块。 */
async function driveAnthropicCancelled(chunks: readonly string[]): Promise<ContentBlock[]> {
    const { outcome, events } = await driveAnthropicStream(chunks, { cancel: true });
    assert.equal(outcome.kind, "cancelled");
    return blocksFromStreamEvents(events);
}

describe("anthropic partial stream", () => {
    it("finishAnthropicSsePartial: only thinking → thinking only", async () => {
        // 只攒到思考、没有正文：用户停止后只该有一条 thinking 块。
        const blocks = await driveAnthropicCancelled(['data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"partial"}}\n\n']);
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "thinking");
        if (blocks[0]?.type === "thinking") {
            assert.equal(blocks[0].text, "partial");
        }
    });

    it("T4: abort mid-stream returns partial blocks via adapter", async () => {
        // 流里只到一段正文就被用户停止：半截结果带那条 text 块，文本一字不丢。
        const blocks = await driveAnthropicCancelled(['data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Par"}}\n\n']);
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "text");
        if (blocks[0]?.type === "text") {
            assert.equal(blocks[0].text, "Par");
        }
    });
});
