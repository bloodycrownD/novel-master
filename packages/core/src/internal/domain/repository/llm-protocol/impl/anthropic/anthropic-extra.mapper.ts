/**
 * Anthropic 响应 → MessageExtra：`stop_reason` 归一与 `stop_sequence` 拼入 `stopRaw`。
 *
 * @module domain/repository/llm-protocol/impl/anthropic/anthropic-extra.mapper
 */

import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import { MessageExtra } from "@/api/model/message/message-extra.js";

export const AnthropicExtraMapper = {
    /** 非流式响应体：顶层 `stop_reason` 与 `stop_sequence`。 */
    fromResponse(raw: unknown): MessageExtra | undefined {
        if (!Guards.isRecord(raw)) {
            return undefined;
        }
        return AnthropicExtraMapper.build(Coerce.strictText(raw.stop_reason), Coerce.strictText(raw.stop_sequence));
    },

    build(stopReason: string | null | undefined, stopSequence: string | null | undefined): MessageExtra | undefined {
        if (stopReason != null) {
            const stopRaw = stopSequence == null ? stopReason : `${stopReason} (stop_sequence: ${JSON.stringify(stopSequence)})`;
            return MessageExtra.builder().stopSignal(stopReason).stopRaw(stopRaw).buildOptional();
        }
        return undefined;
    },
} as const;
