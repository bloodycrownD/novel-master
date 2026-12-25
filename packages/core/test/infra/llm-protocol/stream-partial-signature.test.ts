/**
 * C1-10：中断（partial）路径必须与正常收尾路径一样保留 `signature`。
 *
 * 修复前 `StreamPartialToolUse` 类型里根本没有该字段、thinking 块构造也不带签名
 * ⇒ 同一份输入「正常收尾带签名、中断收尾不带」，回传时无签名的 thought/thinking
 * 块会被 400。核心断言是**两条路径的 `(type, signature)` 序列一致**。
 *
 * 两条路径的块都改由**真仓储**产出：正常收尾走 onSuccess 回调，中断收尾走 cancelled 分支
 * （StreamPartialBlocksBuilder 组半截块 + toResult(partial=true)）。测试不再复刻收尾逻辑，
 * 只比对两条真路径的签名序列。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { Result } from "../../../src/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import {  GeminiProtocolRepository  } from "../../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository.js";
import {  AnthropicProtocolRepository  } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import type { ContentBlock } from "../../../src/api/model/message/content-block.js";
import type { LlmChatResult, LlmStreamEvent } from "../../../src/api/model/llm/index.js";

type Block = { type: string; signature?: string } & Record<
    string,
    unknown
>;

function signatureShape(blocks: readonly unknown[]): Array<[string, unknown]> {
    return (blocks as Block[]).map((b) => [b.type, b.signature]);
}

function geminiChunk(parts: unknown[]): string {
    return `data: ${JSON.stringify({
    candidates: [{ content: { parts, role: "model" } }],
  })}\n\n`;
}

/** 用假 HTTP 客户端驱动真实 gemini 仓储的流式路径；`cancel=true` 走 cancelled 分支，否则正常收尾。 */
async function driveGeminiStream(
    chunks: readonly string[],
    opts?: { readonly cancel?: boolean; readonly onStream?: (event: LlmStreamEvent) => void },
): Promise<Outcome<LlmChatResult>> {
    let resolve!: (outcome: Outcome<Result<void, Error>>) => void;
    let emitChunk!: (chunk: string) => void;
    const http = {
        startPostSse: (p: { onChunk: (chunk: string) => void }) => {
            emitChunk = p.onChunk;
            return { result: new Promise<Outcome<Result<void, Error>>>((r) => { resolve = r; }), abort: () => {} };
        },
    };
    const repository = new GeminiProtocolRepository(http as unknown as ConstructorParameters<typeof GeminiProtocolRepository>[0]);
    const request = repository.chat({ baseUrl: "https://x.googleapis.com/v1beta", apiKey: "k", vendorModelId: "m", history: [], stream: true, onStream: opts?.onStream });
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(opts?.cancel === true ? new Cancelled("user-stop") : new Completed(Result.ok(undefined)));
    return request.result;
}

/** 用假 HTTP 客户端驱动真实 anthropic 仓储的流式路径；`cancel=true` 走 cancelled 分支，否则正常收尾。 */
async function driveAnthropicStream(
    chunks: readonly string[],
    opts?: { readonly cancel?: boolean; readonly onStream?: (event: LlmStreamEvent) => void },
): Promise<Outcome<LlmChatResult>> {
    let resolve!: (outcome: Outcome<Result<void, Error>>) => void;
    let emitChunk!: (chunk: string) => void;
    const http = {
        startPostSse: (p: { onChunk: (chunk: string) => void }) => {
            emitChunk = p.onChunk;
            return { result: new Promise<Outcome<Result<void, Error>>>((r) => { resolve = r; }), abort: () => {} };
        },
    };
    const repository = new AnthropicProtocolRepository(http as unknown as ConstructorParameters<typeof AnthropicProtocolRepository>[0]);
    const request = repository.chat({ baseUrl: "https://x.anthropic.com", apiKey: "k", vendorModelId: "m", history: [], stream: true, onStream: opts?.onStream });
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(opts?.cancel === true ? new Cancelled("user-stop") : new Completed(Result.ok(undefined)));
    return request.result;
}

/** 真仓储正常收尾组出的内容块。 */
async function geminiNormalBlocks(chunks: readonly string[]): Promise<ContentBlock[]> {
    const outcome = await driveGeminiStream(chunks);
    assert.equal(outcome.kind, "completed");
    if (outcome.kind !== "completed") {
        throw new Error("unreachable");
    }
    return outcome.value.blocks;
}

/** 真仓储用户停止（partial）分支组出的半截内容块（从 EndStreamEvent 上收）。 */
async function geminiPartialBlocks(chunks: readonly string[], onStream?: (event: LlmStreamEvent) => void): Promise<ContentBlock[]> {
    let endResult: LlmChatResult | undefined;
    const outcome = await driveGeminiStream(chunks, {
        cancel: true,
        onStream: (ev) => {
            if (ev.type === "CHAT:END") {
                endResult = ev.result;
            }
            onStream?.(ev);
        },
    });
    assert.equal(outcome.kind, "cancelled");
    assert.ok(endResult);
    return endResult!.blocks;
}

/** 真仓储正常收尾组出的内容块（anthropic）。 */
async function anthropicNormalBlocks(chunks: readonly string[]): Promise<ContentBlock[]> {
    const outcome = await driveAnthropicStream(chunks);
    assert.equal(outcome.kind, "completed");
    if (outcome.kind !== "completed") {
        throw new Error("unreachable");
    }
    return outcome.value.blocks;
}

/** 真仓储用户停止（partial）分支组出的半截内容块（anthropic，从 EndStreamEvent 上收）。 */
async function anthropicPartialBlocks(chunks: readonly string[]): Promise<ContentBlock[]> {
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
    assert.ok(endResult);
    return endResult!.blocks;
}

describe("中断 partial 与正常收尾的 signature 对称性", () => {
    it("T-SPS1 gemini：有文本档 + signature-only 档两条路径签名序列一致", async () => {
        // 档①：thinking 有文本。
        const chunkWithText = geminiChunk([
            { text: "thinking", thought: true, thought_signature: "SIG" },
            {
                functionCall: { name: "read", args: { path: "/a" }, thought_signature: "SIG2" },
            },
        ]);
        assert.deepEqual(
            signatureShape(await geminiPartialBlocks([chunkWithText])),
            signatureShape(await geminiNormalBlocks([chunkWithText])),
            "有文本档：中断与正常收尾的 (type, signature) 序列必须相同",
        );

        // 档②：signature-only（thinking 文本为空、只有签名——Claude 4+ 的常态形态）。
        const chunkSignatureOnly = geminiChunk([
            { thought: true, thought_signature: "SIG_ONLY" },
            {
                functionCall: { name: "read", args: { path: "/a" }, thought_signature: "SIG2" },
            },
        ]);
        // 这条在「只补字段、不放宽 thinking 守卫」的实现下必红——它就是放宽守卫的牙齿。
        assert.deepEqual(
            signatureShape(await geminiPartialBlocks([chunkSignatureOnly])),
            signatureShape(await geminiNormalBlocks([chunkSignatureOnly])),
            "signature-only 档：中断与正常收尾必须仍然对称",
        );
    });

    it("T-SPS2 anthropic：thinking + tool_use 两块签名两条路径一致（两档）", async () => {
        const lines = (withText: boolean) =>
            [
                'data: {"type":"content_block_start","content_block":{"type":"thinking","thinking":""}}',
                "",
                withText
                    ? 'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"plan"}}'
                    : "",
                "",
                'data: {"type":"content_block_delta","delta":{"type":"signature_delta","signature":"SIG"}}',
                "",
                'data: {"type":"content_block_stop"}',
                "",
                'data: {"type":"content_block_start","content_block":{"type":"tool_use","id":"t1","name":"read"}}',
                "",
                'data: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{}"}}',
                "",
                'data: {"type":"content_block_stop"}',
                "",
            ]
                .filter((l) => l !== "")
                .join("\n");

        for (const withText of [true, false]) {
            const chunks = [lines(withText)];
            assert.deepEqual(
                signatureShape(await anthropicPartialBlocks(chunks)),
                signatureShape(await anthropicNormalBlocks(chunks)),
                `anthropic withText=${withText}：两条路径签名序列必须相同`,
            );
        }
    });

    it("T-SPS3 无签名输入不产生 signature 键（严格 deepEqual）", async () => {
        const blocks = (await geminiPartialBlocks([geminiChunk([{ text: "plain" }])])) as unknown as Block[];
        for (const b of blocks) {
            assert.equal(
                Object.prototype.hasOwnProperty.call(b, "signature"),
                false,
                "无签名时不得凭空造出该键",
            );
        }
    });

    it("T-SPS4 流事件 tool-use 不带签名字段", async () => {
        const events: Array<Record<string, unknown>> = [];
        const onStream = (ev: LlmStreamEvent) => events.push(ev as Record<string, unknown>);
        await geminiPartialBlocks([geminiChunk([
            {
                functionCall: { name: "read", args: { path: "/a" }, thought_signature: "SIG2" },
            },
        ])], onStream);
        const toolUseEvents = events.filter((e) => e["type"] === "CHAT:TOOL_USE");
        assert.ok(toolUseEvents.length >= 1);
        for (const e of toolUseEvents) {
            assert.equal(
                Object.prototype.hasOwnProperty.call(e, "signature"),
                false,
                "LlmStreamEvent 的 tool-use 变体不扩该字段",
            );
        }
    });
});