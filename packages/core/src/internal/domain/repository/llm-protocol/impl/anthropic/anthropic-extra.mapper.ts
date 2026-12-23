/**
 * Anthropic 响应 → MessageExtra：`stop_reason` 归一与 `stop_sequence` 拼入 `stopRaw`。
 *
 * @module domain/repository/llm-protocol/impl/anthropic/anthropic-extra.mapper
 */

import { Guards } from "@/api/common/util/guards.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import { LlmExtraMapper } from "../../../../component/llm/llm-extra.mapper.js";

export const AnthropicExtraMapper = {
    /** 非流式响应体：顶层 `stop_reason` 与 `stop_sequence`。 */
    fromResponse(raw: unknown): MessageExtra | undefined {
        if (Guards.isRecord(raw)) {
            const stopReason = typeof raw.stop_reason === "string" ? raw.stop_reason : undefined;
            const stopSequence = typeof raw.stop_sequence === "string" ? raw.stop_sequence : undefined;
            return AnthropicExtraMapper.build(stopReason, stopSequence);
        }
        return undefined;
    },

    build(stopReason: string | undefined, stopSequence: string | undefined): MessageExtra | undefined {
        if (stopReason != null) {
            const stopRaw = stopSequence == null ? stopReason : `${stopReason} (stop_sequence: ${JSON.stringify(stopSequence)})`;
            return LlmExtraMapper.fromFields({ stopSignal: stopReason, stopRaw });
        }
        return undefined;
    },
} as const;
