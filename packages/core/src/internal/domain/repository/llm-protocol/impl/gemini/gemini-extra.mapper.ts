/**
 * Gemini 响应 → MessageExtra：`finishReason` / `finishMessage` / `blockReason`、安全评分与推理 token。
 *
 * @module domain/repository/llm-protocol/impl/gemini/gemini-extra.mapper
 */

import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import { MessageExtra } from "@/api/model/message/message-extra.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";

type SafetyRating = { category: string; probability: string };

/** 流式累加或非流式响应体共用的原始字段。 */
type GeminiExtraFields = {
    readonly finishReason?: string | null;
    readonly finishMessage?: string | null;
    readonly blockReason?: string | null;
    readonly candidateSafetyRatings?: unknown;
    readonly promptFeedbackSafetyRatings?: unknown;
    readonly thoughtsTokenCount?: number;
};

export const GeminiExtraMapper = {
    /** 非流式响应体：候选上的字段与 `promptFeedback`。 */
    fromResponse(raw: unknown): MessageExtra | undefined {
        if (Guards.isRecord(raw)) {
            const candidates = raw.candidates;
            const first = Array.isArray(candidates) && Guards.isRecord(candidates[0]) ? candidates[0] : undefined;
            const promptFeedback = Guards.isRecord(raw.promptFeedback) ? raw.promptFeedback : undefined;
            const usageMetadata = Guards.isRecord(raw.usageMetadata) ? raw.usageMetadata : undefined;
            return GeminiExtraMapper.build({
                finishReason: Coerce.strictText(first?.finishReason),
                finishMessage: Coerce.strictText(first?.finishMessage),
                blockReason: Coerce.strictText(promptFeedback?.blockReason),
                candidateSafetyRatings: first?.safetyRatings,
                promptFeedbackSafetyRatings: promptFeedback?.safetyRatings,
                thoughtsTokenCount: usageMetadata == null ? undefined : UsageParser.nonNegativeNum(usageMetadata.thoughtsTokenCount),
            });
        }
        return undefined;
    },

    build(fields: GeminiExtraFields): MessageExtra | undefined {
        const safety: SafetyRating[] = [];
        for (const group of [fields.candidateSafetyRatings, fields.promptFeedbackSafetyRatings]) {
            if (!Array.isArray(group)) {
                continue;
            }
            for (const item of group) {
                if (Guards.isRecord(item) && typeof item.category === "string" && typeof item.probability === "string") {
                    safety.push({ category: item.category, probability: item.probability });
                }
            }
        }
        const base = fields.finishReason ?? fields.blockReason;
        const details: string[] = [];
        if (fields.finishReason != null && fields.blockReason != null && fields.blockReason !== fields.finishReason) {
            details.push(`blockReason: ${fields.blockReason}`);
        }
        if (fields.finishMessage != null && fields.finishMessage !== "") {
            details.push(fields.finishMessage);
        }
        let stopRaw = base;
        if (base != null) {
            if (details.length > 0) {
                stopRaw = `${base} (${details.join("; ")})`;
            }
        } else if (details.length > 0) {
            stopRaw = details.join("; ");
        }
        return MessageExtra.builder()
            .stopSignal(fields.finishReason)
            .stopReason(fields.blockReason == null ? null : "blocked")
            .stopRaw(stopRaw)
            .safety(safety.length > 0 ? safety : null)
            .reasoningTokens(fields.thoughtsTokenCount)
            .buildOptional();
    },
} as const;
