/**
 * 消息额外字段模型：厂商响应里跟着消息走的非内容字段（`chat_message.extra_json`）。
 *
 * @module api/model/message/message-extra
 */

import { Coerce } from "@/api/common/util/coerce.js";

type MessageExtraFields = {
    stopReason?: "stop" | "max_tokens" | "blocked" | "tool_use";
    stopRaw?: string;
    refusal?: string;
    safety?: { category: string; probability: string }[];
    reasoningTokens?: number;
    cacheHitTokens?: number;
    cacheMissTokens?: number;
}
/** 厂商响应里跟着消息走的非内容字段，只存不展示。 */
export class MessageExtra {
    /** 归一后的停止原因。 */
    declare readonly stopReason?: "stop" | "max_tokens" | "blocked" | "tool_use";
    /** 厂商原值 + 补充说明（Gemini finishMessage、Anthropic stop_sequence）。 */
    declare readonly stopRaw?: string;
    /** OpenAI 的拒绝说明。 */
    declare readonly refusal?: string;
    /** Gemini 的安全评分。 */
    declare readonly safety?: { category: string; probability: string }[];
    /** OpenAI reasoning_tokens / Gemini thoughtsTokenCount。 */
    declare readonly reasoningTokens?: number;
    /** DeepSeek 等兼容接口 prompt_cache_hit_tokens。 */
    declare readonly cacheHitTokens?: number;
    /** DeepSeek 等兼容接口 prompt_cache_miss_tokens。 */
    declare readonly cacheMissTokens?: number;

    constructor(builder: MessageExtraBuilder) {
        if (builder.fields.stopReason != null) {
            this.stopReason = builder.fields.stopReason;
        }
        if (builder.fields.stopRaw != null) {
            this.stopRaw = builder.fields.stopRaw;
        }
        if (builder.fields.refusal != null) {
            this.refusal = builder.fields.refusal;
        }
        if (builder.fields.safety != null) {
            this.safety = builder.fields.safety;
        }
        if (builder.fields.reasoningTokens != null) {
            this.reasoningTokens = builder.fields.reasoningTokens;
        }
        if (builder.fields.cacheHitTokens != null) {
            this.cacheHitTokens = builder.fields.cacheHitTokens;
        }
        if (builder.fields.cacheMissTokens != null) {
            this.cacheMissTokens = builder.fields.cacheMissTokens;
        }

    }

    static builder(): MessageExtraBuilder {
        return new MessageExtraBuilder();
    }

    /** `extra_json` 列 → MessageExtra：空值、不是合法 JSON 或不是对象时为 `undefined`。 */
    static fromJson(raw: unknown): MessageExtra | undefined {
        const record = Coerce.record(Coerce.nullableText(raw));
        return record == null ? undefined : MessageExtra.builder().merge(record).build();
    }
}
class MessageExtraBuilder {
    readonly fields: MessageExtraFields = {
    };

    /** 一次给一组字段；值为 `undefined` 的不带进实例。 */
    merge(fields: Partial<MessageExtra>) {
        for (const [key, value] of Object.entries(fields)) {
            if (value !== undefined) {
                Object.assign(this.fields, { [key]: value });
            }
        }
        return this;
    }

    stopReason(stopReason: "stop" | "max_tokens" | "blocked" | "tool_use" | undefined) {
        if (stopReason !== undefined) {
            this.fields.stopReason = stopReason;
        }
        return this;
    }

    stopRaw(stopRaw: string | undefined) {
        if (stopRaw !== undefined) {
            this.fields.stopRaw = stopRaw;
        }
        return this;
    }

    refusal(refusal: string | undefined) {
        if (refusal !== undefined) {
            this.fields.refusal = refusal;
        }
        return this;
    }

    safety(safety: { category: string; probability: string }[] | undefined) {
        if (safety !== undefined) {
            this.fields.safety = safety;
        }
        return this;
    }

    reasoningTokens(reasoningTokens: number | undefined) {
        if (reasoningTokens !== undefined) {
            this.fields.reasoningTokens = reasoningTokens;
        }
        return this;
    }

    cacheHitTokens(cacheHitTokens: number | undefined) {
        if (cacheHitTokens !== undefined) {
            this.fields.cacheHitTokens = cacheHitTokens;
        }
        return this;
    }

    cacheMissTokens(cacheMissTokens: number | undefined) {
        if (cacheMissTokens !== undefined) {
            this.fields.cacheMissTokens = cacheMissTokens;
        }
        return this;
    }

    build(): MessageExtra {
        return new MessageExtra(this);
    }
}