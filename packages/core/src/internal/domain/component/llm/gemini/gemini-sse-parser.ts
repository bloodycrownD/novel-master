/**
 * Gemini streamGenerateContent SSE parser (`?alt=sse`).
 *
 * 只做解析、不持有状态：把一片数据里认出的内容列成片段交回调用方，写状态由调用方显式做。
 *
 * @module internal/domain/component/llm/gemini/gemini-sse-parser
 */

import { SseDataLine } from "@/api/common/net/sse-data-line.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { UsageParser } from "@/internal/domain/component/llm/usage.parser.js";

/** 解析器从一条 `data:` 事件里认出的一项内容。 */
export class GeminiMalformedLinePiece {
    readonly kind = "malformed_line" as const;
    constructor(readonly payload: string) {}
}

export class GeminiUsagePiece {
    readonly kind = "usage" as const;
    constructor(readonly usage: MessageUsage) {}
}

/** 提示被安全策略整条拦下时的原因。 */
export class GeminiBlockReasonPiece {
    readonly kind = "block_reason" as const;
    constructor(readonly reason: string) {}
}

export class GeminiPromptFeedbackSafetyRatingsPiece {
    readonly kind = "prompt_feedback_safety_ratings" as const;
    constructor(readonly ratings: unknown[]) {}
}

export class GeminiThoughtsTokenCountPiece {
    readonly kind = "thoughts_token_count" as const;
    constructor(readonly count: number) {}
}

/** 这一帧候选内容里的全部零件，原样留着，结果没有任何内容块时兜底用。 */
export class GeminiLastPartsPiece {
    readonly kind = "last_parts" as const;
    constructor(readonly parts: unknown[]) {}
}

export class GeminiFinishReasonPiece {
    readonly kind = "finish_reason" as const;
    constructor(readonly reason: string) {}
}

export class GeminiFinishMessagePiece {
    readonly kind = "finish_message" as const;
    constructor(readonly message: string) {}
}

export class GeminiCandidateSafetyRatingsPiece {
    readonly kind = "candidate_safety_ratings" as const;
    constructor(readonly ratings: unknown[]) {}
}

export class GeminiThinkingPiece {
    readonly kind = "thinking" as const;
    constructor(readonly text: string) {}
}

export class GeminiThoughtSignaturePiece {
    readonly kind = "thought_signature" as const;
    constructor(readonly signature: string) {}
}

export class GeminiTextPiece {
    readonly kind = "text" as const;
    constructor(readonly text: string) {}
}

/** 一次函数调用。`key` 是这一路调用的标识：线上有 `id` 用 `id`，没有就用「函数名#本帧内同名序号」。 */
export class GeminiFunctionCallPiece {
    readonly kind = "function_call" as const;
    constructor(readonly key: string, readonly name: string, readonly argsJson: string | undefined, readonly signature: string | undefined) {}
}

export type GeminiStreamPiece = GeminiMalformedLinePiece | GeminiUsagePiece | GeminiBlockReasonPiece | GeminiPromptFeedbackSafetyRatingsPiece | GeminiThoughtsTokenCountPiece | GeminiLastPartsPiece | GeminiFinishReasonPiece | GeminiFinishMessagePiece | GeminiCandidateSafetyRatingsPiece | GeminiThinkingPiece | GeminiThoughtSignaturePiece | GeminiTextPiece | GeminiFunctionCallPiece;

export const GeminiSseParser = {
    /**
     * 喂入一个 UTF-8 chunk（可能切在行中间），返回其中所有完整 `data:` 行解析出的片段，以及留给下一片的半行。
     * 每条事件按「用量、提示反馈、用量元数据、最近一帧 parts、候选元数据、内容 parts」的顺序拆成片段。
     * 非 `data:` 行与 `[DONE]` 跳过；JSON 解析失败的行以 `malformed_line` 片段交回。
     */
    feed(pendingLine: string, chunk: string): { pieces: GeminiStreamPiece[]; pendingLine: string } {
        const lines = (pendingLine + chunk).split("\n");
        const trailing = lines.pop() ?? "";
        const pieces: GeminiStreamPiece[] = [];
        for (const line of lines) {
            const payload = SseDataLine.parse(line);
            if (payload == null || payload === "[DONE]") {
                continue;
            }
            let event: Record<string, unknown>;
            try {
                event = JSON.parse(payload) as Record<string, unknown>;
            } catch {
                pieces.push({ kind: "malformed_line", payload });
                continue;
            }
            const usage = UsageParser.parse("gemini", event);
            if (usage != null) {
                pieces.push({ kind: "usage", usage });
            }
            const promptFeedback = Guards.isRecord(event.promptFeedback) ? event.promptFeedback : undefined;
            if (promptFeedback != null) {
                if (typeof promptFeedback.blockReason === "string") {
                    pieces.push(new GeminiBlockReasonPiece(promptFeedback.blockReason));
                }
                if (Array.isArray(promptFeedback.safetyRatings)) {
                    pieces.push(new GeminiPromptFeedbackSafetyRatingsPiece(promptFeedback.safetyRatings));
                }
            }
            if (Guards.isRecord(event.usageMetadata)) {
                const thoughtsTokenCount = Coerce.strictNonNegativeNumber(event.usageMetadata.thoughtsTokenCount);
                if (thoughtsTokenCount != null) {
                    pieces.push(new GeminiThoughtsTokenCountPiece(thoughtsTokenCount));
                }
            }
            const candidates = event.candidates;
            const firstCandidate = Array.isArray(candidates) ? candidates[0] : undefined;
            const candidateContent = firstCandidate != null && Guards.isRecord(firstCandidate) ? firstCandidate.content : undefined;
            let lastParts: unknown[] = [];
            if (candidateContent != null && Guards.isRecord(candidateContent) && Array.isArray(candidateContent.parts)) {
                lastParts = candidateContent.parts;
            }
            pieces.push(new GeminiLastPartsPiece(lastParts));
            if (!Array.isArray(candidates) || candidates.length === 0) {
                continue;
            }
            const first = candidates[0];
            if (!Guards.isRecord(first)) {
                continue;
            }
            if (typeof first.finishReason === "string") {
                pieces.push(new GeminiFinishReasonPiece(first.finishReason));
            }
            if (typeof first.finishMessage === "string") {
                pieces.push(new GeminiFinishMessagePiece(first.finishMessage));
            }
            if (Array.isArray(first.safetyRatings)) {
                pieces.push(new GeminiCandidateSafetyRatingsPiece(first.safetyRatings));
            }
            const content = first.content;
            if (!Guards.isRecord(content) || !Array.isArray(content.parts)) {
                continue;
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
                        pieces.push(new GeminiThinkingPiece(part.text));
                        if (thoughtSignature != null) {
                            pieces.push(new GeminiThoughtSignaturePiece(thoughtSignature));
                        }
                    } else {
                        pieces.push(new GeminiTextPiece(part.text));
                    }
                } else if (part.thought) {
                    if (thoughtSignature != null) {
                        pieces.push(new GeminiThoughtSignaturePiece(thoughtSignature));
                    }
                }
                if (part.functionCall != null) {
                    const fcName = Guards.isRecord(part.functionCall) && typeof part.functionCall.name === "string" ? part.functionCall.name : "";
                    const ordinal = perChunkNameSeq.get(fcName) ?? 0;
                    perChunkNameSeq.set(fcName, ordinal + 1);
                    const fc = part.functionCall;
                    if (Guards.isRecord(fc) && typeof fc.name === "string") {
                        const key = typeof fc.id === "string" && fc.id !== "" ? fc.id : `${fc.name}#${ordinal}`;
                        const argsJson = Guards.isRecord(fc.args) ? JSON.stringify(fc.args) : undefined;
                        pieces.push({ kind: "function_call", key, name: fc.name, argsJson, signature: thoughtSignature });
                    }
                }
            }
        }
        return { pieces, pendingLine: trailing };
    },
} as const;
