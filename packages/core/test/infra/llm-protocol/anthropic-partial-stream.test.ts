import assert from "node:assert/strict";
import type { HttpRequest } from "../../../src/api/common/net/http-request.js";
import { describe, it } from "node:test";
import { Result } from "../../../src/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import { AnthropicProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import type { LlmChatResult, LlmStreamEvent } from "../../../src/api/model/llm/index.js";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";

/**
 * 用假 HTTP 客户端驱动真实仓储的流式路径：抓住 onChunk 手动喂片，手动让流以「用户停止」落定
 * （走仓储 cancelled 分支：先收掉活动块，再 toResult(partial=true) 组半截结果），取回最终 outcome。
 * 半截结果从 EndStreamEvent（req.onStream）上收——Cancelled 分支不带值。
 */
async function driveAnthropicStream(
    chunks: readonly string[],
    opts?: { readonly cancel?: boolean; readonly onStream?: (event: LlmStreamEvent) => void },
): Promise<Outcome<LlmChatResult>> {
    let resolve!: (outcome: Outcome<Result<void, Error>>) => void;
    let emitChunk!: (chunk: string) => void;
    const http = {
        startPostSse: (_request: HttpRequest, onChunk: (chunk: string) => void) => {
            emitChunk = onChunk;
            return { result: new Promise<Outcome<Result<void, Error>>>((r) => { resolve = r; }), abort: () => {} };
        },
    };
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", http as never);
    const repository = new AnthropicProtocolRepository();
    const request = repository.chat({ baseUrl: "https://x.anthropic.com", apiKey: "k", vendorModelId: "m", history: [], stream: true, onStream: opts?.onStream });
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(opts?.cancel === true ? new Cancelled("user-stop") : new Completed(Result.ok(undefined)));
    return request.result;
}

/** 驱动真实仓储走用户停止分支，返回收尾时的半截结果（从 EndStreamEvent 上收）。 */
async function driveAnthropicCancelled(chunks: readonly string[]): Promise<LlmChatResult> {
    let endResult: LlmChatResult | undefined;
    const outcome = await driveAnthropicStream(chunks, {
        cancel: true,
        onStream: (ev) => {
            if (ev.type === "CHAT:END") {
                endResult = ev.result;
            }
        },
    });
    assert.equal(outcome.kind, "cancelled");
    assert.ok(endResult, "用户停止时仓储应发出带半截结果的 EndStreamEvent");
    return endResult!;
}

describe("anthropic partial stream", () => {
    it("finishAnthropicSsePartial: only thinking → thinking only", async () => {
        // 只攒到思考、没有正文：用户停止后只该有一条 thinking 块。
        const result = await driveAnthropicCancelled(['data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"partial"}}\n\n']);
        assert.equal(result.blocks.length, 1);
        assert.equal(result.blocks[0]?.type, "thinking");
        if (result.blocks[0]?.type === "thinking") {
            assert.equal(result.blocks[0].text, "partial");
        }
    });

    it("T4: abort mid-stream returns partial blocks via adapter", async () => {
        // 流里只到一段正文就被用户停止：半截结果带那条 text 块，文本一字不丢。
        const result = await driveAnthropicCancelled(['data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Par"}}\n\n']);
        assert.equal(result.blocks.length, 1);
        assert.equal(result.blocks[0]?.type, "text");
        if (result.blocks[0]?.type === "text") {
            assert.equal(result.blocks[0].text, "Par");
        }
    });
});