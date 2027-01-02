import assert from "node:assert/strict";
import type { HttpRequest } from "../../../src/api/common/net/http-request.js";
import { describe, it } from "node:test";
import { AppErrorOps } from "../../../src/api/common/errors/app-error.js";
import { Result } from "../../../src/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import { GeminiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository.js";
import { GeminiReplyCoalescer } from "../../../src/internal/domain/component/llm/gemini/gemini-reply.coalescer.js";
import { GeminiReplyStateTracker } from "../../../src/internal/domain/component/llm/gemini/gemini-reply-state.tracker.js";
import type { LlmChatResult, LlmStreamEvent } from "../../../src/api/model/llm/index.js";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";

/** 一块带候选 parts 的 Gemini SSE 数据；`extra` 用来附 usageMetadata 等同级事件字段。 */
function chunkOf(parts: unknown[], extra?: Record<string, unknown>): string {
    return `data: ${JSON.stringify({ candidates: [{ content: { parts, role: "model" } }], ...extra })}\n\n`;
}

/**
 * 用假 HTTP 客户端驱动真实仓储的流式路径：抓住 onChunk 手动喂片，手动让流落定，取回最终 outcome。
 * `cancel=true` 让流以「用户停止」落定（走仓储 cancelled 分支：StreamPartialBlocksBuilder 组半截块 + toResult(partial=true)）；
 * 否则正常结束（走仓储正常收尾回调）。`onStream` 原样作为 req.onStream 传给仓储，途中所有事件
 * （含收尾的 EndStreamEvent）都从这里收——取消时 Cancelled 分支不带值，半截结果只能从 EndStreamEvent 上取。
 */
async function driveGeminiStream(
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
    const repository = new GeminiProtocolRepository();
    const request = repository.chat({ baseUrl: "https://x.googleapis.com/v1beta", apiKey: "k", vendorModelId: "m", history: [], stream: true, onStream: opts?.onStream });
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(opts?.cancel === true ? new Cancelled("user-stop") : new Completed(Result.ok(undefined)));
    return request.result;
}

describe("gemini-sse-parser", () => {
    it("SSE-DATA-NS-01: `data:` 无空格形态不再被整流静默丢弃", async () => {
        // 牙齿：把 SseDataLine.parse 改回 `startsWith("data: ")` 形态，这条必红——
        // 无空格行拿不到 text 片段，真仓储收尾组不出正文块（blocks 为空 ⇒ 秒回空消息或坏流报错）。
        const deltas: string[] = [];
        const outcome = await driveGeminiStream(['data:{"candidates":[{"content":{"parts":[{"text":"Hi"}]}}]}\n\n'], {
            onStream: (ev) => {
                if (ev.type === "CHAT:TEXT_DELTA") {
                    deltas.push(ev.text);
                }
            },
        });
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            assert.deepEqual(deltas, ["Hi"]);
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0]!.type, "text");
        }
    });

    it("SSE-DATA-NS-02: 有空格形态不回归", async () => {
        const outcome = await driveGeminiStream(['data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}]}\n\n']);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0]!.type, "text");
        }
    });

    it("T6: parses incremental text SSE and done", async () => {
        const deltas: string[] = [];
        const outcome = await driveGeminiStream([chunkOf([{ text: "Hel" }]), chunkOf([{ text: "lo" }])], {
            onStream: (ev) => {
                if (ev.type === "CHAT:TEXT_DELTA") {
                    deltas.push(ev.text);
                }
            },
        });
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            assert.deepEqual(deltas, ["Hel", "lo"]);
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            if (blocks[0]?.type === "text") {
                assert.equal(blocks[0].text, "Hello");
            }
        }
    });

    it("T7b: 内嵌 >thought 泄漏留在 text，结构化 thought 仍进 thinking", async () => {
        const streamEvents: LlmStreamEvent[] = [];
        const outcome = await driveGeminiStream([chunkOf([{ text: "plan", thought: true }]), chunkOf([{ text: "黎明前94>thought plan\n\n" }]), chunkOf([{ text: "你好。" }])], {
            onStream: (ev) => streamEvents.push(ev),
        });
        const leakDelta = streamEvents.find((ev) => ev.type === "CHAT:TEXT_DELTA" && ev.text.includes(">thought"));
        assert.ok(leakDelta, "含 >thought 的 chunk 应以 text-delta 原文流出");
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 2);
            assert.equal(blocks[0]?.type, "thinking");
            assert.equal(blocks[1]?.type, "text");
            if (blocks[0]?.type === "thinking") {
                assert.equal(blocks[0].text, "plan");
            }
            if (blocks[1]?.type === "text") {
                // 不再从 content 挖标签：泄漏段与可见回复均留在 text
                assert.equal(blocks[1].text, "黎明前94>thought plan\n\n你好。");
            }
        }
    });

    it("extracts signature from streamed thinking parts", async () => {
        const outcome = await driveGeminiStream([chunkOf([{ text: "plan", thought: true, thought_signature: "sig-stream" }])]);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0]?.type, "thinking");
            if (blocks[0]?.type === "thinking") {
                assert.equal(blocks[0].signature, "sig-stream");
            }
        }
    });

    it("functionCall thought_signature stays on tool_use, not empty thinking block", async () => {
        const outcome = await driveGeminiStream([chunkOf([{ functionCall: { name: "read", args: { path: "/a" }, id: "call_1" }, thought_signature: "sig-fc-only" }])]);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0]?.type, "tool_use");
            if (blocks[0]?.type === "tool_use") {
                assert.equal(blocks[0].name, "read");
                assert.equal(blocks[0].signature, "sig-fc-only");
            }
        }
    });

    it("functionCall 参数增长时累积 args 并在 finish 时 emit tool-use", async () => {
        const toolUses: unknown[] = [];
        const outcome = await driveGeminiStream([chunkOf([{ functionCall: { name: "write", args: { path: "/a" }, id: "c1" } }]), chunkOf([{ functionCall: { name: "write", args: { path: "/a", content: "hello" }, id: "c1" } }])], {
            onStream: (ev) => {
                if (ev.type === "CHAT:BLOCK_END" && ev.block.type === "tool_use") {
                    toolUses.push(ev.block);
                }
            },
        });
        // 同一调用跨两片增长：只 emit 一次 tool-use，收尾不重复发。
        assert.equal(outcome.kind, "completed");
        assert.equal(toolUses.length, 1);
    });

    it("T7: abort partial keeps thinking without empty text", async () => {
        let endResult: LlmChatResult | undefined;
        const outcome = await driveGeminiStream([chunkOf([{ text: "thought", thought: true }])], {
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
    });

    it("SSE-MAL-01: only malformed lines throw on finish", async () => {
        // 坏流判定在仓储收尾回调：一个内容块都没有、却遇到过坏行 ⇒ PROVIDER_MALFORMED_SSE。
        const outcome = await driveGeminiStream(["data: {not-json\n\n"]);
        assert.equal(outcome.kind, "failed");
        if (outcome.kind === "failed") {
            assert.ok(AppErrorOps.is(outcome.error, "PROVIDER_MALFORMED_SSE"));
        }
    });

    it("SSE-MAL-02: malformed line with valid text", async () => {
        // 坏行与正文行混在一条流里：有正文块 ⇒ 正常收尾（坏行只计数不致错）。
        const outcome = await driveGeminiStream(["data: oops\n\n", chunkOf([{ text: "x" }])]);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            if (blocks[0]?.type === "text") {
                assert.equal(blocks[0].text, "x");
            }
        }
    });

    it("TU-02: midway tool-use when functionCall args complete", () => {
        // 增量 tool-use 时序是累积器在 absorb 途中的行为：参数完整即 emit、同键第二片不重发。
        // 逐片喂、看事件数 1→1 的不变，故留在累积器级（真仓储驱动一次性喂完，看不到中间态）；不做收尾。
        const state = new GeminiReplyStateTracker();
        const toolUses: unknown[] = [];
        const onStream = (ev: LlmStreamEvent) => {
            if (ev.type === "CHAT:BLOCK_END" && ev.block.type === "tool_use") {
                toolUses.push(ev.block);
            }
        };
        GeminiReplyCoalescer.absorb(state, chunkOf([{ functionCall: { name: "write", args: { path: "/a" }, id: "c1" } }]), onStream);
        assert.equal(toolUses.length, 1);
        GeminiReplyCoalescer.absorb(state, chunkOf([{ functionCall: { name: "write", args: { path: "/a", content: "hi" }, id: "c1" } }]), onStream);
        assert.equal(toolUses.length, 1);
    });

    it("T-ITA-02 / TU-04: invalid args JSON at finish degrades, no throw", () => {
        // ⚠️ 例外：这条不走真仓储。gemini 解析器只对对象 args 做 JSON.stringify（永远合法），
        // 字符串 args 一律归 undefined——非法 argsJson（"{bad"）从 SSE 线上根本造不出来，
        // 只能在累积器级直接置入状态、直调 toResult 验降级（传 [] 不组思考/正文块，不是收尾复刻）。
        const state = new GeminiReplyStateTracker();
        state.setFunctionCall("c1", "read", "{bad", undefined);
        const { blocks } = GeminiReplyCoalescer.toResult(state, [], undefined, false);
        const toolUse = blocks.find((b) => b.type === "tool_use");
        assert.ok(toolUse && toolUse.type === "tool_use");
        assert.equal(toolUse.id, "c1");
        assert.equal(toolUse.invalidArguments, "{bad");
        assert.deepEqual(toolUse.input, {});
    });

    it("T-M2: 每块 usageMetadata 累计值变化时 emit usage 事件；值不变不发", () => {
        // usage 事件是累积器在 absorb 途中逐块 emit 的行为，不涉及收尾 ⇒ 留在累积器级。
        const state = new GeminiReplyStateTracker();
        const usageEvents: Array<{ completionTokens?: number }> = [];
        const onStream = (ev: LlmStreamEvent) => {
            if (ev.type === "CHAT:USAGE") {
                usageEvents.push(ev.usage ?? {});
            }
        };
        GeminiReplyCoalescer.absorb(state, chunkOf([{ text: "Hel" }], { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, totalTokenCount: 13 } }), onStream);
        GeminiReplyCoalescer.absorb(state, chunkOf([{ text: "lo" }], { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 7, totalTokenCount: 17 } }), onStream);
        // candidatesTokenCount 不变：不重发（仅 prompt 侧字段变化也不发）
        GeminiReplyCoalescer.absorb(state, chunkOf([{ text: "!" }], { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 7, totalTokenCount: 17 } }), onStream);
        assert.deepEqual(
            usageEvents.map((u) => u.completionTokens),
            [3, 7],
        );
    });

    it("T-M2: 无候选内容的 usage-only 收尾块也 emit（用量片段先于 candidates 早退）", () => {
        const state = new GeminiReplyStateTracker();
        const usageEvents: Array<{ completionTokens?: number }> = [];
        const onStream = (ev: LlmStreamEvent) => {
            if (ev.type === "CHAT:USAGE") {
                usageEvents.push(ev.usage ?? {});
            }
        };
        GeminiReplyCoalescer.absorb(state, chunkOf([{ text: "Hi" }], { usageMetadata: { candidatesTokenCount: 2, totalTokenCount: 12 } }), onStream);
        GeminiReplyCoalescer.absorb(state, `data: ${JSON.stringify({ usageMetadata: { candidatesTokenCount: 9, totalTokenCount: 19 } })}\n\n`, onStream);
        assert.deepEqual(
            usageEvents.map((u) => u.completionTokens),
            [2, 9],
        );
    });

    it("T-M2: 块缺 usageMetadata 时不 emit 不报错", () => {
        const state = new GeminiReplyStateTracker();
        let usageCount = 0;
        GeminiReplyCoalescer.absorb(state, chunkOf([{ text: "x" }]), (ev) => {
            if (ev.type === "CHAT:USAGE") {
                usageCount += 1;
            }
        });
        assert.equal(usageCount, 0);
    });
});