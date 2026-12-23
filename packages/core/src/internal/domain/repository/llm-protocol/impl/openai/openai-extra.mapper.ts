/**
 * OpenAI 响应 → MessageExtra：非流式整包与流式累加字段共用同一套取值规则。
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-extra.mapper
 */

import { Guards } from "@/api/common/util/guards.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import { LlmExtraMapper } from "../../../../component/llm/llm-extra.mapper.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";

export const OpenaiExtraMapper = {
    /** 非流式响应体：`choices[0].finish_reason`、`message.refusal` 与 `usage`。 */
    fromResponse(raw: unknown): MessageExtra | undefined {
        if (Guards.isRecord(raw)) {
            const choices = raw.choices;
            const first = Array.isArray(choices) && Guards.isRecord(choices[0]) ? choices[0] : undefined;
            const message = first != null && Guards.isRecord(first.message) ? first.message : undefined;
            const finishReason = first != null && typeof first.finish_reason === "string" ? first.finish_reason : undefined;
            const refusal = message != null && typeof message.refusal === "string" && message.refusal !== "" ? message.refusal : undefined;
            return OpenaiExtraMapper.build(finishReason, refusal, raw.usage);
        }
        return undefined;
    },

    build(finishReason: string | undefined, refusal: string | undefined, usage: unknown): MessageExtra | undefined {
        const tokens: { reasoningTokens?: number; cacheHitTokens?: number; cacheMissTokens?: number } = {};
        if (Guards.isRecord(usage)) {
            const details = Guards.isRecord(usage.completion_tokens_details) ? usage.completion_tokens_details : undefined;
            const reasoningTokens = details == null ? undefined : UsageParser.nonNegativeNum(details.reasoning_tokens);
            const cacheHitTokens = UsageParser.nonNegativeNum(usage.prompt_cache_hit_tokens);
            const cacheMissTokens = UsageParser.nonNegativeNum(usage.prompt_cache_miss_tokens);
            if (reasoningTokens != null) tokens.reasoningTokens = reasoningTokens;
            if (cacheHitTokens != null) tokens.cacheHitTokens = cacheHitTokens;
            if (cacheMissTokens != null) tokens.cacheMissTokens = cacheMissTokens;
        }
        return LlmExtraMapper.fromFields({ stopSignal: finishReason, stopRaw: finishReason, refusal, ...tokens });
    },
} as const;
