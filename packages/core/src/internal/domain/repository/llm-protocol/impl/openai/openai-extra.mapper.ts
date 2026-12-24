/**
 * OpenAI 响应 → MessageExtra：非流式整包与流式累加字段共用同一套取值规则。
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-extra.mapper
 */

import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import { MessageExtra } from "@/api/model/message/message-extra.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";

export const OpenaiExtraMapper = {
    /** 非流式响应体：`choices[0].finish_reason`、`message.refusal` 与 `usage`。 */
    fromResponse(raw: unknown): MessageExtra | undefined {
        if (Guards.isRecord(raw)) {
            const choices = raw.choices;
            const first = Array.isArray(choices) && Guards.isRecord(choices[0]) ? choices[0] : undefined;
            const message = first != null && Guards.isRecord(first.message) ? first.message : undefined;
            const refusal = Coerce.strictText(message?.refusal);
            return OpenaiExtraMapper.build(Coerce.strictText(first?.finish_reason), refusal === "" ? undefined : refusal, raw.usage);
        }
        return undefined;
    },

    build(finishReason: string | null | undefined, refusal: string | null | undefined, usage: unknown): MessageExtra | undefined {
        const record = Guards.isRecord(usage) ? usage : undefined;
        const details = Guards.isRecord(record?.completion_tokens_details) ? record.completion_tokens_details : undefined;
        return MessageExtra.builder()
            .stopSignal(finishReason)
            .stopRaw(finishReason)
            .refusal(refusal)
            .reasoningTokens(UsageParser.nonNegativeNum(details?.reasoning_tokens))
            .cacheHitTokens(UsageParser.nonNegativeNum(record?.prompt_cache_hit_tokens))
            .cacheMissTokens(UsageParser.nonNegativeNum(record?.prompt_cache_miss_tokens))
            .buildOptional();
    },
} as const;
