/**
 * Incremental Gemini streamGenerateContent SSE parser (`?alt=sse`).
 *
 * @module domain/repository/llm-protocol/impl/gemini/gemini-sse-parser
 */

import { Guards } from "@/api/common/util/guards.js";
import { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import type { DegradedToolCall, LlmStreamEvent, LlmTokenUsage } from "@/api/model/llm/index.js";
import { GeminiMapper } from "./gemini-content-mapper.js";
import { InlineThinkingParser } from "../../../../component/llm/inline-thinking.parser.js";
import { StreamPartialBlocksBuilder } from "../../../../component/llm/stream-partial-blocks.builder.js";
import { SseJsonEvents } from "../../../../component/llm/sse-json-events.parser.js";
import { SseLineBuffer } from "@/api/common/net/sse-line-buffer.js";
import { SseMalformedLineTracker, type SseFinishResult, type SseParseDiagnostics } from "../../../../component/llm/sse-malformed-line.tracker.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";
import { GeminiExtraMapper } from "./gemini-extra.mapper.js";

type FunctionCallAccumulator = {
    name: string;
    argsJson: string;
    id: string;
    signature?: string;
};

type GeminiToolUse = {
    id: string;
    name: string;
    input: Record<string, unknown>;
    signature?: string;
};

/** 单条流的累加器（parser 实例持有；诊断字段与白盒测试可见）。 */
type GeminiSseParserState = SseParseDiagnostics & {
    buffer: string;
    textParts: string[];
    thinkingParts: string[];
    signature?: string;
    functionCalls: Map<string, FunctionCallAccumulator>;
    usage: LlmTokenUsage | undefined;
    /** 最近一个数据块里的内容片段。 */
    lastParts: unknown[] | undefined;
    emittedFunctionCallKeys: Set<string>;
    /** 上一次 usage 事件 emit 的输出侧累计值（值不变不重发；undefined = 尚未 emit）。 */
    lastEmittedCompletionTokens: number | undefined;
    finishReason: string | undefined;
    finishMessage: string | undefined;
    blockReason: string | undefined;
    candidateSafetyRatings: unknown;
    promptFeedbackSafetyRatings: unknown;
    thoughtsTokenCount: number | undefined;
};

export type GeminiSseParserOptions = {
    readonly onStream?: (event: LlmStreamEvent) => void;
};

export class GeminiSseParser {
    readonly state: GeminiSseParserState;
    private readonly onStream: ((event: LlmStreamEvent) => void) | undefined;

    private constructor(options: GeminiSseParserOptions) {
        this.onStream = options.onStream;
        this.state = {
            buffer: "",
            textParts: [],
            thinkingParts: [],
            functionCalls: new Map(),
            usage: undefined,
            lastParts: undefined,
            malformedLineCount: 0,
            emittedFunctionCallKeys: new Set(),
            lastEmittedCompletionTokens: undefined,
            finishReason: undefined,
            finishMessage: undefined,
            blockReason: undefined,
            candidateSafetyRatings: undefined,
            promptFeedbackSafetyRatings: undefined,
            thoughtsTokenCount: undefined,
        };
    }

    /** 创建一个单流 Gemini SSE parser；`state` 持有本次流的全部累加器。 */
    static create(options: GeminiSseParserOptions = {}): GeminiSseParser {
        return new GeminiSseParser(options);
    }

    functionCallsToToolUses(strict = false): { toolUses: GeminiToolUse[]; degradedToolCalls: DegradedToolCall[] } {
        const toolUses: GeminiToolUse[] = [];
        const degradedToolCalls: DegradedToolCall[] = [];
        for (const acc of this.state.functionCalls.values()) {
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
                ...(acc.signature != null ? { signature: acc.signature } : {}),
            });
        }
        return { toolUses, degradedToolCalls };
    }

    feed(chunk: string): void {
        const state = this.state;
        SseJsonEvents.feed(state, chunk, (event) => {
            const usage = UsageParser.parse("gemini", event);
            if (usage != null) {
                state.usage = usage;
                const completionTokens = usage.completionTokens;
                if (completionTokens != null && completionTokens !== state.lastEmittedCompletionTokens) {
                    state.lastEmittedCompletionTokens = completionTokens;
                    this.onStream?.({ type: "CHAT:USAGE", usage });
                }
            }

            const promptFeedback = Guards.isRecord(event.promptFeedback) ? event.promptFeedback : undefined;
            if (promptFeedback != null) {
                if (typeof promptFeedback.blockReason === "string") {
                    state.blockReason = promptFeedback.blockReason;
                }
                if (Array.isArray(promptFeedback.safetyRatings)) {
                    state.promptFeedbackSafetyRatings = promptFeedback.safetyRatings;
                }
            }
            if (Guards.isRecord(event.usageMetadata)) {
                const thoughtsTokenCount = UsageParser.nonNegativeNum(event.usageMetadata.thoughtsTokenCount);
                if (thoughtsTokenCount != null) {
                    state.thoughtsTokenCount = thoughtsTokenCount;
                }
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
            if (typeof first.finishReason === "string") {
                state.finishReason = first.finishReason;
            }
            if (typeof first.finishMessage === "string") {
                state.finishMessage = first.finishMessage;
            }
            if (Array.isArray(first.safetyRatings)) {
                state.candidateSafetyRatings = first.safetyRatings;
            }
            const content = first.content;
            if (!Guards.isRecord(content) || !Array.isArray(content.parts)) {
                return;
            }

            const perChunkNameSeq = new Map<string, number>();
            for (const part of content.parts) {
                if (!Guards.isRecord(part)) {
                    continue;
                }
                const rawSignature = part.thought_signature ?? part.thoughtSignature;
                const thoughtSignature = typeof rawSignature === "string" && rawSignature !== "" ? rawSignature : undefined;
                if (typeof part.text === "string" && part.text !== "") {
                    if (part.thought) {
                        state.thinkingParts.push(part.text);
                        this.onStream?.({ type: "CHAT:THINKING_DELTA", text: part.text });
                        if (thoughtSignature != null) {
                            state.signature = thoughtSignature;
                        }
                    } else {
                        InlineThinkingParser.emitDirectTextDelta(state, part.text, this.onStream);
                    }
                } else if (part.thought) {
                    if (thoughtSignature != null) {
                        state.signature = thoughtSignature;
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
                            acc.signature = thoughtSignature;
                        }
                        if (!state.emittedFunctionCallKeys.has(key) && acc.name !== "" && acc.argsJson !== "") {
                            let input: Record<string, unknown> | null = null;
                            try {
                                input = JSON.parse(acc.argsJson) as Record<string, unknown>;
                            } catch {
                                input = null;
                            }
                            if (input != null) {
                                state.emittedFunctionCallKeys.add(key);
                                this.onStream?.({ type: "CHAT:TOOL_USE", id: acc.id, name: acc.name, input });
                            }
                        }
                    }
                }
            }
        });
    }

    finish(): Result<SseFinishResult, AppError> {
        SseLineBuffer.drain(this.state, this.feed.bind(this));
        const state = this.state;

        const text = state.textParts.join("");
        const thinking = state.thinkingParts.join("");

        const blocks: ContentBlock[] = [];
        if (thinking !== "" || state.signature != null) {
            blocks.push({
                type: "thinking",
                text: thinking,
                ...(state.signature != null ? { signature: state.signature } : {}),
            });
        }
        if (text !== "") {
            blocks.push({ type: "text", text });
        }
        const { toolUses, degradedToolCalls } = this.functionCallsToToolUses(true);
        let signatureEmitted = false;
        for (const tu of toolUses) {
            const signature = !signatureEmitted && tu.signature != null ? tu.signature : undefined;
            if (signature != null) {
                signatureEmitted = true;
            }
            blocks.push({
                type: "tool_use",
                id: tu.id,
                name: tu.name,
                input: tu.input,
                ...(signature != null ? { signature } : {}),
            });
            if (!state.emittedFunctionCallKeys.has(tu.id)) {
                state.emittedFunctionCallKeys.add(tu.id);
                this.onStream?.({
                    type: "CHAT:TOOL_USE",
                    id: tu.id,
                    name: tu.name,
                    input: tu.input,
                });
            }
        }

        const asserted = SseMalformedLineTracker.checkResult(state, blocks, "gemini");
        if (!asserted.ok) {
            return Result.err(asserted.error);
        }

        const extra = GeminiExtraMapper.build({
            finishReason: state.finishReason,
            finishMessage: state.finishMessage,
            blockReason: state.blockReason,
            candidateSafetyRatings: state.candidateSafetyRatings,
            promptFeedbackSafetyRatings: state.promptFeedbackSafetyRatings,
            thoughtsTokenCount: state.thoughtsTokenCount,
        });
        if (blocks.length === 0 && state.lastParts != null) {
            return Result.ok({ blocks: GeminiMapper.partsToBlocks(state.lastParts), usage: state.usage, degradedToolCalls, ...(extra != null ? { extra } : {}) });
        }

        return Result.ok({ blocks, usage: state.usage, degradedToolCalls, ...(extra != null ? { extra } : {}) });
    }

    finishPartial(): SseFinishResult {
        SseLineBuffer.drain(this.state, this.feed.bind(this));

        const state = this.state;
        const { toolUses } = this.functionCallsToToolUses();
        const partialInput = {
            text: state.textParts.join(""),
            thinking: state.thinkingParts.join(""),
            signature: state.signature,
            toolUses,
        };
        const blocks = StreamPartialBlocksBuilder.build(partialInput, this.onStream);
        const extra = GeminiExtraMapper.build({
            finishReason: state.finishReason,
            finishMessage: state.finishMessage,
            blockReason: state.blockReason,
            candidateSafetyRatings: state.candidateSafetyRatings,
            promptFeedbackSafetyRatings: state.promptFeedbackSafetyRatings,
            thoughtsTokenCount: state.thoughtsTokenCount,
        });

        return { blocks, usage: state.usage, degradedToolCalls: [], ...(extra != null ? { extra } : {}) };
    }
}
