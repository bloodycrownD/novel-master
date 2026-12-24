/**
 * 消息额外字段模型：厂商响应里跟着消息走的非内容字段（`chat_message.extra_json`）。
 *
 * @module api/model/message/message-extra
 */

import { Coerce } from "@/api/common/util/coerce.js";

type MessageExtraFields = {
    /** 归一后的停止原因。 */
    readonly stopReason?: "stop" | "max_tokens" | "blocked" | "tool_use";
    /** 厂商原值 + 补充说明（Gemini finishMessage、Anthropic stop_sequence）。 */
    readonly stopRaw?: string;
    /** OpenAI 的拒绝说明。 */
    readonly refusal?: string;
    /** Gemini 的安全评分。 */
    readonly safety?: { category: string; probability: string }[];
    /** OpenAI reasoning_tokens / Gemini thoughtsTokenCount。 */
    readonly reasoningTokens?: number;
    /** DeepSeek 等兼容接口 prompt_cache_hit_tokens。 */
    readonly cacheHitTokens?: number;
    /** DeepSeek 等兼容接口 prompt_cache_miss_tokens。 */
    readonly cacheMissTokens?: number;
};

/** 厂商响应里跟着消息走的非内容字段，只存不展示。 */
export class MessageExtra {
    declare readonly stopReason?: MessageExtraFields["stopReason"];
    declare readonly stopRaw?: string;
    declare readonly refusal?: string;
    declare readonly safety?: MessageExtraFields["safety"];
    declare readonly reasoningTokens?: number;
    declare readonly cacheHitTokens?: number;
    declare readonly cacheMissTokens?: number;

    /** 字段对象（值为 `undefined` 的字段不带进实例）。 */
    constructor(fields: MessageExtraFields) {
        if (fields.stopReason != null) {
            this.stopReason = fields.stopReason;
        }
        if (fields.stopRaw != null) {
            this.stopRaw = fields.stopRaw;
        }
        if (fields.refusal != null) {
            this.refusal = fields.refusal;
        }
        if (fields.safety != null) {
            this.safety = fields.safety;
        }
        if (fields.reasoningTokens != null) {
            this.reasoningTokens = fields.reasoningTokens;
        }
        if (fields.cacheHitTokens != null) {
            this.cacheHitTokens = fields.cacheHitTokens;
        }
        if (fields.cacheMissTokens != null) {
            this.cacheMissTokens = fields.cacheMissTokens;
        }
    }

    /** `extra_json` 列 → MessageExtra：空值、不是合法 JSON 或不是对象时为 `undefined`。 */
    static fromJson(raw: unknown): MessageExtra | undefined {
        const record = Coerce.record(Coerce.nullableText(raw));
        return record == null ? undefined : new MessageExtra(record);
    }
}
