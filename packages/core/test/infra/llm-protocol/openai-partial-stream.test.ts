import assert from "node:assert/strict";
import type { HttpRequest } from "../../../src/api/common/net/http-request.js";
import { describe, it } from "node:test";
import { Result } from "../../../src/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import { OpenaiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import type { LlmChatResult, LlmStreamEvent } from "../../../src/api/model/llm/index.js";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";

/** 一片 SSE 线上格式数据：把 delta 包成解析器认的 data 行。 */
function deltaChunk(delta: Record<string, unknown>): string {
    return `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
}

/**
 * 用假 HTTP 客户端驱动真实仓储的流式路径：抓住 onChunk 手动喂片，手动让流以「用户停止」落定
 * （走仓储 cancelled 分支），取回最终 outcome。半截结果从 EndStreamEvent（req.onStream）上收——
 * Cancelled 分支不带值。
 */
async function driveOpenaiStream(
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
    const repository = new OpenaiProtocolRepository();
    const request = repository.chat({ baseUrl: "https://x/v1", apiKey: "k", vendorModelId: "m", history: [], stream: true, onStream: opts?.onStream });
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(opts?.cancel === true ? new Cancelled("user-stop") : new Completed(Result.ok(undefined)));
    return request.result;
}

describe("openai stream partial blocks", () => {
    it("keeps partial thinking without empty text block", async () => {
        // 只攒到思考、没有正文：用户停止后只该有一条 thinking 块，不补空 text 块。
        let endResult: LlmChatResult | undefined;
        const outcome = await driveOpenaiStream([deltaChunk({ reasoning_content: "half thought" })], {
            cancel: true,
            onStream: (ev) => {
                if (ev.type === "CHAT:END") {
                    endResult = ev.result;
                }
            },
        });
        assert.equal(outcome.kind, "cancelled");
        assert.ok(endResult);
        const { blocks } = endResult!;
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "thinking");
        if (blocks[0]?.type === "thinking") {
            assert.equal(blocks[0].text, "half thought");
        }
    });

    it("returns empty when nothing streamed", async () => {
        // 一片都没喂就停止：半截结果为空块列表。
        let endResult: LlmChatResult | undefined;
        const outcome = await driveOpenaiStream([], {
            cancel: true,
            onStream: (ev) => {
                if (ev.type === "CHAT:END") {
                    endResult = ev.result;
                }
            },
        });
        assert.equal(outcome.kind, "cancelled");
        assert.ok(endResult);
        assert.deepEqual(endResult!.blocks, []);
    });

    it("T-partial-abort: 流中带标签 mid-stream 不丢字、不 panic，标签留在 text", async () => {
        let endResult: LlmChatResult | undefined;
        const outcome = await driveOpenaiStream(
            [
                deltaChunk({ content: "<thought>half" }),
                deltaChunk({ content: " thought</thought>可见" }),
                deltaChunk({ reasoning_content: "structured" }),
            ],
            {
                cancel: true,
                onStream: (ev) => {
                    if (ev.type === "CHAT:END") {
                        endResult = ev.result;
                    }
                },
            },
        );
        assert.equal(outcome.kind, "cancelled");
        assert.ok(endResult);
        const { blocks } = endResult!;
        const thinking = blocks.find((b) => b.type === "thinking");
        const text = blocks.find((b) => b.type === "text");
        assert.ok(thinking && thinking.type === "thinking");
        assert.ok(text && text.type === "text");
        assert.equal(thinking.text, "structured");
        assert.equal(text.text, "<thought>half thought</thought>可见");
    });
});