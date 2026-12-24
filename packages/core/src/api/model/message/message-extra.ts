/**
 * 消息额外字段模型：厂商响应里跟着消息走的非内容字段（`chat_message.extra_json`）。
 *
 * @module api/model/message/message-extra
 */

import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";

/** 厂商响应里跟着消息走的非内容字段，只存不展示。 */
export interface MessageExtra {
    /** 归一后的停止原因。 */
    stopReason?: "stop" | "max_tokens" | "blocked" | "tool_use";
    /** 厂商原值 + 补充说明（Gemini finishMessage、Anthropic stop_sequence）。 */
    stopRaw?: string;
    /** OpenAI 的拒绝说明。 */
    refusal?: string;
    /** Gemini 的安全评分。 */
    safety?: { category: string; probability: string }[];
    /** OpenAI reasoning_tokens / Gemini thoughtsTokenCount。 */
    reasoningTokens?: number;
    /** DeepSeek 等兼容接口 prompt_cache_hit_tokens。 */
    cacheHitTokens?: number;
    /** DeepSeek 等兼容接口 prompt_cache_miss_tokens。 */
    cacheMissTokens?: number;
}

export const MessageExtra = {
    /** `extra_json` 列 → MessageExtra：空值、不是合法 JSON 或不是对象时按没有 extra。 */
    fromJson(raw: unknown): MessageExtra | undefined {
        const text = Coerce.nullableText(raw);
        if (text != null && text !== "") {
            const parsed = Json.parseText(text);
            return parsed.ok && Guards.isRecord(parsed.value) ? (parsed.value as MessageExtra) : undefined;
        }
        return undefined;
    },
} as const;
