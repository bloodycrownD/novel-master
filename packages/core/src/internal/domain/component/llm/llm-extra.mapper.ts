/**
 * LLM 响应附加字段（MessageExtra）的共用映射：停止原因归一与「只写出现过的字段」。
 *
 * @module domain/component/llm/llm-extra.mapper
 */

import { MessageExtra } from "@/api/model/message/message-extra.js";

type StopReason = NonNullable<MessageExtra["stopReason"]>;

const STOP_REASONS = new Map<string, StopReason>([
    ["stop", "stop"],
    ["end_turn", "stop"],
    ["STOP", "stop"],
    ["length", "max_tokens"],
    ["max_tokens", "max_tokens"],
    ["MAX_TOKENS", "max_tokens"],
    ["content_filter", "blocked"],
    ["refusal", "blocked"],
    ["SAFETY", "blocked"],
    ["tool_calls", "tool_use"],
    ["tool_use", "tool_use"],
]);

/** 构造 extra 的原始字段：值为 undefined / 空时该键不出现。 */
type LlmExtraFields = {
    /** 用于归一的厂商原值（不要传拼接后的 stopRaw）。 */
    readonly stopSignal?: string;
    /** 显式归一值（Gemini blockReason 等场景覆盖 stopSignal）。 */
    readonly stopOverride?: StopReason;
    readonly stopRaw?: string;
    readonly refusal?: string;
    readonly safety?: MessageExtra["safety"];
    readonly reasoningTokens?: number;
    readonly cacheHitTokens?: number;
    readonly cacheMissTokens?: number;
};

export const LlmExtraMapper = {
    /** 汇总出现过的字段；一个都没有时返回 undefined（`extra` 本身不带）。 */
    fromFields(fields: LlmExtraFields): MessageExtra | undefined {
        let stopReason = fields.stopOverride;
        if (stopReason == null && fields.stopSignal != null) {
            stopReason = STOP_REASONS.get(fields.stopSignal);
        }
        const extra = MessageExtra.builder().merge({ stopReason, stopRaw: fields.stopRaw, refusal: fields.refusal, safety: fields.safety != null && fields.safety.length > 0 ? fields.safety : undefined, reasoningTokens: fields.reasoningTokens, cacheHitTokens: fields.cacheHitTokens, cacheMissTokens: fields.cacheMissTokens }).build();
        return Object.keys(extra).length > 0 ? extra : undefined;
    },
} as const;
