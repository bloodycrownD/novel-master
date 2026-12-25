/**
 * Gemini streamGenerateContent SSE parser (`?alt=sse`).
 *
 * 只做解析、不持有状态：把一片数据里认出的内容列成片段交回调用方，写状态由调用方显式做。
 *
 * @module domain/repository/llm-protocol/impl/gemini/gemini-sse-parser
 */

import { SseDataLine } from "@/api/common/net/sse-data-line.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";

/** 解析器从一条 `data:` 事件里认出的一项内容。 */
export type GeminiStreamPiece =
    | { kind: "malformed_line"; payload: string }
    | { kind: "usage"; usage: MessageUsage }
    | { kind: "block_reason"; reason: string }
    | { kind: "prompt_feedback_safety_ratings"; ratings: unknown[] }
    | { kind: "thoughts_token_count"; count: number }
    | { kind: "last_parts"; parts: unknown[] }
    | { kind: "finish_reason"; reason: string }
    | { kind: "finish_message"; message: string }
    | { kind: "candidate_safety_ratings"; ratings: unknown[] }
    | { kind: "thinking"; text: string }
    | { kind: "thought_signature"; signature: string }
    | { kind: "text"; text: string }
    | { kind: "function_call"; key: string; name: string; argsJson: string | undefined; signature: string | undefined };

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
                    pieces.push({ kind: "block_reason", reason: promptFeedback.blockReason });
                }
                if (Array.isArray(promptFeedback.safetyRatings)) {
                    pieces.push({ kind: "prompt_feedback_safety_ratings", ratings: promptFeedback.safetyRatings });
                }
            }
            if (Guards.isRecord(event.usageMetadata)) {
                const thoughtsTokenCount = Coerce.strictNonNegativeNumber(event.usageMetadata.thoughtsTokenCount);
                if (thoughtsTokenCount != null) {
                    pieces.push({ kind: "thoughts_token_count", count: thoughtsTokenCount });
                }
            }
            const candidates = event.candidates;
            const firstCandidate = Array.isArray(candidates) ? candidates[0] : undefined;
            const candidateContent = firstCandidate != null && Guards.isRecord(firstCandidate) ? firstCandidate.content : undefined;
            let lastParts: unknown[] = [];
            if (candidateContent != null && Guards.isRecord(candidateContent) && Array.isArray(candidateContent.parts)) {
                lastParts = candidateContent.parts;
            }
            pieces.push({ kind: "last_parts", parts: lastParts });
            if (!Array.isArray(candidates) || candidates.length === 0) {
                continue;
            }
            const first = candidates[0];
            if (!Guards.isRecord(first)) {
                continue;
            }
            if (typeof first.finishReason === "string") {
                pieces.push({ kind: "finish_reason", reason: first.finishReason });
            }
            if (typeof first.finishMessage === "string") {
                pieces.push({ kind: "finish_message", message: first.finishMessage });
            }
            if (Array.isArray(first.safetyRatings)) {
                pieces.push({ kind: "candidate_safety_ratings", ratings: first.safetyRatings });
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
                        pieces.push({ kind: "thinking", text: part.text });
                        if (thoughtSignature != null) {
                            pieces.push({ kind: "thought_signature", signature: thoughtSignature });
                        }
                    } else {
                        pieces.push({ kind: "text", text: part.text });
                    }
                } else if (part.thought) {
                    if (thoughtSignature != null) {
                        pieces.push({ kind: "thought_signature", signature: thoughtSignature });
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
