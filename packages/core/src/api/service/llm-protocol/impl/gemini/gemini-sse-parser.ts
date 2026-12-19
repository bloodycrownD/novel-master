/**
 * Incremental Gemini streamGenerateContent SSE parser (`?alt=sse`).
 *
 * 驱动系统整改（2026-12-13，spec A.2）：自 internal/domain/repository/llm/gemini-sse-parser.ts 逐字搬入，原名保留。
 *
 * State 收在 {@link GeminiSseParser.create} 闭包里，同名动词归位到对象方法。
 *
 * @module domain/repo/llm/gemini-sse-parser
 */

import { Guards } from "@/api/common/util/guards.js";
import type { ContentBlock } from "@/api/model/chat/content-block.js";
import type { DegradedToolCall, LlmStreamEvent, LlmTokenUsage } from "@/api/model/llm/index.js";
import { GeminiMapper } from "./gemini-content-mapper.js";
import { InlineThinkingParser } from "@/api/service/llm-protocol/impl/inline-thinking-parser.js";
import { StreamPartialBlocks } from "@/api/service/llm-protocol/impl/stream-partial-blocks.js";
import { SseJsonEvents } from "@/api/service/llm-protocol/impl/sse-json-events.js";
import { SseLineBuffer } from "@/api/common/net/sse-line-buffer.js";
import { SseParseErrors, type SseFinishResult, type SseParseDiagnostics } from "@/api/service/llm-protocol/impl/sse-parse-errors.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { UsageParser } from "@/api/service/llm-protocol/impl/usage-parser.js";

type FunctionCallAccumulator = {
    name: string;
    argsJson: string;
    id: string;
    thinkingSignature?: string;
};

type GeminiToolUse = {
    id: string;
    name: string;
    input: Record<string, unknown>;
    thinkingSignature?: string;
};

/** 单条流的累加器（工厂闭包持有；诊断字段与白盒测试可见）。 */
type GeminiSseParserState = SseParseDiagnostics & {
    buffer: string;
    textParts: string[];
    thinkingParts: string[];
    thinkingSignature?: string;
    functionCalls: Map<string, FunctionCallAccumulator>;
    usage: LlmTokenUsage | undefined;
    /** 最近一个数据块里的内容片段。 */
    lastParts: unknown[] | undefined;
    emittedFunctionCallKeys: Set<string>;
    /** 上一次 usage 事件 emit 的输出侧累计值（值不变不重发；undefined = 尚未 emit）。 */
    lastEmittedCompletionTokens: number | undefined;
};

export type GeminiSseParserOptions = {
    readonly onStream?: (event: LlmStreamEvent) => void;
};

type GeminiSseParserHandle = {
    readonly state: GeminiSseParserState;
    readonly feed: (chunk: string) => void;
    readonly finish: () => SseFinishResult;
    readonly finishPartial: () => SseFinishResult;
};

export const GeminiSseParser = {
    functionCallsToToolUses(state: GeminiSseParserState, strict = false): { toolUses: GeminiToolUse[]; degradedToolCalls: DegradedToolCall[] } {
        const toolUses: GeminiToolUse[] = [];
        const degradedToolCalls: DegradedToolCall[] = [];
        for (const acc of state.functionCalls.values()) {
            let input: Record<string, unknown> = {};
            if (acc.argsJson !== "") {
                if (strict) {
                    const parsed = ToolArguments.tryParseJson(acc.argsJson);
                    if (parsed.ok) {
                        input = parsed.value;
                    } else {
                        degradedToolCalls.push({
                            id: acc.id,
                            name: acc.name,
                            rawArguments: parsed.raw,
                            reason: "INVALID_TOOL_ARGUMENTS",
                        });
                    }
                } else {
                    try {
                        input = JSON.parse(acc.argsJson) as Record<string, unknown>;
                    } catch {
                        input = {};
                    }
                }
            }
            toolUses.push({
                id: acc.id,
                name: acc.name,
                input,
                ...(acc.thinkingSignature != null ? { thinkingSignature: acc.thinkingSignature } : {}),
            });
        }
        return { toolUses, degradedToolCalls };
    },

    /**
   * 创建一个单流 Gemini SSE parser；`state` 持有本次流的全部累加器。
   *
   * Gemini 每个 chunk 是候选块快照：
   * - 每个候选块到达时同步 emit 流中 usage 事件（累计口径；同值不重发）。
   * - 结构化 thought → CHAT:THINKING_DELTA；非 thought 正文直通 CHAT:TEXT_DELTA，不做内嵌标签拆分。
   * - functionCall 用「call id，缺失时函数名 + 同一 chunk 内同名出现序」归并——裸函数名会把
   *   并行的两个同名调用压成一个累加器（argsJson 是覆盖不是累加，最终静默丢调用 + 参数串味）。
   */
    create(options: GeminiSseParserOptions = {}): GeminiSseParserHandle {
        const onStream = options.onStream;
        const state: GeminiSseParserState = {
            buffer: "",
            textParts: [],
            thinkingParts: [],
            functionCalls: new Map(),
            usage: undefined,
            lastParts: undefined,
            malformedLineCount: 0,
            emittedFunctionCallKeys: new Set(),
            lastEmittedCompletionTokens: undefined,
        };

        // nm-style: keep-closure — 与 anthropic feed 同构：per-stream handle 动词 + 资源生命周期，feed 经 drain 以值引用；重逻辑已归位 functionCallsToToolUses/InlineThinkingParser/SseJsonEvents。
        const feed = (chunk: string): void => {
            SseJsonEvents.feed(state, chunk, (event) => {
                // usage 在 candidates 早退之前 emit：usage-only 收尾块也能发。
                const usage = UsageParser.parse("gemini", event);
                const completionTokens = usage?.completionTokens;
                if (usage != null && completionTokens != null && completionTokens !== state.lastEmittedCompletionTokens) {
                    state.lastEmittedCompletionTokens = completionTokens;
                    onStream?.({ type: "CHAT:USAGE", usage });
                }

                const candidates = event.candidates;
                const firstCandidate = Array.isArray(candidates) ? candidates[0] : undefined;
                const candidateContent = firstCandidate != null && Guards.isRecord(firstCandidate) ? firstCandidate.content : undefined;
                state.lastParts = [];
                if (candidateContent != null && Guards.isRecord(candidateContent) && Array.isArray(candidateContent.parts)) {
                    state.lastParts = candidateContent.parts;
                }
                if (!Array.isArray(candidates) || candidates.length === 0) {
                    return;
                }
                const first = candidates[0];
                if (!Guards.isRecord(first)) {
                    return;
                }
                const content = first.content;
                if (!Guards.isRecord(content) || !Array.isArray(content.parts)) {
                    return;
                }

                // 同名 functionCall 的 0 基出现序号（**逐 chunk 重置**，见工厂注释）。
                const perChunkNameSeq = new Map<string, number>();
                for (const part of content.parts) {
                    if (!Guards.isRecord(part)) {
                        continue;
                    }
                    const rawSignature = part.thought_signature ?? part.thoughtSignature;
                    const thoughtSignature = typeof rawSignature === "string" && rawSignature !== "" ? rawSignature : undefined;
                    if (typeof part.text === "string" && part.text !== "") {
                        if (part.thought) {
                            // 结构化 thought → CHAT:THINKING_DELTA
                            state.thinkingParts.push(part.text);
                            onStream?.({ type: "CHAT:THINKING_DELTA", text: part.text });
                            if (thoughtSignature != null) {
                                state.thinkingSignature = thoughtSignature;
                            }
                        } else {
                            // 非 thought 正文直通 CHAT:TEXT_DELTA，不做内嵌标签拆分
                            InlineThinkingParser.emitDirectTextDelta(state, part.text, onStream);
                        }
                    } else if (part.thought) {
                        if (thoughtSignature != null) {
                            state.thinkingSignature = thoughtSignature;
                        }
                    }
                    if (part.functionCall != null) {
                        const fcName = Guards.isRecord(part.functionCall) && typeof part.functionCall.name === "string" ? part.functionCall.name : "";
                        const ordinal = perChunkNameSeq.get(fcName) ?? 0;
                        perChunkNameSeq.set(fcName, ordinal + 1);

                        const fc = part.functionCall;
                        if (Guards.isRecord(fc) && typeof fc.name === "string") {
                            const key = typeof fc.id === "string" && fc.id !== "" ? fc.id : `${fc.name}#${ordinal}`;
                            let acc = state.functionCalls.get(key);
                            if (acc == null) {
                                acc = { name: fc.name, argsJson: "", id: key };
                                state.functionCalls.set(key, acc);
                            }
                            if (Guards.isRecord(fc.args)) {
                                const newJson = JSON.stringify(fc.args);
                                if (newJson !== acc.argsJson) {
                                    acc.argsJson = newJson;
                                }
                            }
                            if (thoughtSignature != null) {
                                acc.thinkingSignature = thoughtSignature;
                            }
                            // 参数齐了且该 key 未 emit 过 → 发 CHAT:TOOL_USE 事件。
                            if (!state.emittedFunctionCallKeys.has(key) && acc.name !== "" && acc.argsJson !== "") {
                                let input: Record<string, unknown> | null = null;
                                try {
                                    input = JSON.parse(acc.argsJson) as Record<string, unknown>;
                                } catch {
                                    input = null;
                                }
                                if (input != null) {
                                    state.emittedFunctionCallKeys.add(key);
                                    onStream?.({ type: "CHAT:TOOL_USE", id: acc.id, name: acc.name, input });
                                }
                            }
                        }
                    }
                }
            });
        };

        // nm-style: keep-closure — 同族 handle 动词，抽取无复用收益。
        const finish = (): SseFinishResult => {
            SseLineBuffer.drain(state, feed);

            const text = state.textParts.join("");
            const thinking = state.thinkingParts.join("");

            const blocks: ContentBlock[] = [];
            if (thinking !== "" || state.thinkingSignature != null) {
                blocks.push({
                    type: "thinking",
                    text: thinking,
                    ...(state.thinkingSignature != null ? { thinkingSignature: state.thinkingSignature } : {}),
                });
            }
            if (text !== "") {
                blocks.push({ type: "text", text });
            }
            const { toolUses, degradedToolCalls } = GeminiSseParser.functionCallsToToolUses(state, true);
            let signatureEmitted = false;
            for (const tu of toolUses) {
                const thinkingSignature = !signatureEmitted && tu.thinkingSignature != null ? tu.thinkingSignature : undefined;
                if (thinkingSignature != null) {
                    signatureEmitted = true;
                }
                blocks.push({
                    type: "tool_use",
                    id: tu.id,
                    name: tu.name,
                    input: tu.input,
                    ...(thinkingSignature != null ? { thinkingSignature } : {}),
                });
                if (!state.emittedFunctionCallKeys.has(tu.id)) {
                    state.emittedFunctionCallKeys.add(tu.id);
                    onStream?.({
                        type: "CHAT:TOOL_USE",
                        id: tu.id,
                        name: tu.name,
                        input: tu.input,
                    });
                }
            }

            // nm-throw: keep — 断言失败沿 parser 既有 throw 通道上行（transport catch → reject），不新增构造。
            const asserted = SseParseErrors.assertSucceededOrThrow(state, blocks, "gemini");
            // nm-throw: keep — parser 既有 throw 通道上行（transport catch → reject）。
            if (!asserted.ok) throw asserted.error;

            if (blocks.length === 0 && state.lastParts != null) {
                return { blocks: GeminiMapper.partsToBlocks(state.lastParts), usage: state.usage, degradedToolCalls };
            }

            return { blocks, usage: state.usage, degradedToolCalls };
        };

        // nm-style: keep-closure — 同族 handle 动词，捕获集与 finish 高度重叠（state,feed,onStream）；同族一次性同构抽取才可动。
        const finishPartial = (): SseFinishResult => {
            SseLineBuffer.drain(state, feed);

            const { toolUses } = GeminiSseParser.functionCallsToToolUses(state);
            const partialInput = {
                text: state.textParts.join(""),
                thinking: state.thinkingParts.join(""),
                // 与正常收尾路径（finish）同源：同一份 state.thinkingSignature。
                // 不传它 ⇒ 中断收尾产出的 thinking 块比正常收尾少一个签名，回传时会被 400。
                thinkingSignature: state.thinkingSignature,
                toolUses,
            };
            const blocks = StreamPartialBlocks.build(partialInput, onStream);

            return {
                blocks,
                usage: state.usage,
                degradedToolCalls: [],
            };
        };

        return { state, feed, finish, finishPartial };
    },
} as const;
