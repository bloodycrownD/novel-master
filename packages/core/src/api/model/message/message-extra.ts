/**
 * 消息额外字段模型：厂商响应里跟着消息走的非内容字段（`chat_message.extra_json`）。
 *
 * @module api/model/message/message-extra
 */

import { Coerce } from "@/api/common/util/coerce.js";

type StopReason = "stop" | "max_tokens" | "blocked" | "tool_use";

/** 三家的停止原因原值 → 归一后的停止原因；对不上的原值不归一。 */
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

type MessageExtraFields = {
    stopReason?: StopReason;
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
    declare readonly stopReason?: StopReason;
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

    stopReason(stopReason: StopReason | null | undefined) {
        return this.set("stopReason", stopReason);
    }

    /** 厂商的停止原因原值；查不到对应值时不设置。 */
    stopSignal(signal: string | null | undefined) {
        return this.set("stopReason", signal == null ? undefined : STOP_REASONS.get(signal));
    }

    stopRaw(stopRaw: string | null | undefined) {
        return this.set("stopRaw", stopRaw);
    }

    refusal(refusal: string | null | undefined) {
        return this.set("refusal", refusal);
    }

    safety(safety: { category: string; probability: string }[] | null | undefined) {
        return this.set("safety", safety);
    }

    reasoningTokens(reasoningTokens: number | null | undefined) {
        return this.set("reasoningTokens", reasoningTokens);
    }

    cacheHitTokens(cacheHitTokens: number | null | undefined) {
        return this.set("cacheHitTokens", cacheHitTokens);
    }

    cacheMissTokens(cacheMissTokens: number | null | undefined) {
        return this.set("cacheMissTokens", cacheMissTokens);
    }

    build(): MessageExtra {
        return new MessageExtra(this);
    }

    /** 一个字段都没给时返回 `undefined`，消息行上就不带 `extra`。 */
    buildOptional(): MessageExtra | undefined {
        const extra = new MessageExtra(this);
        return Object.keys(extra).length > 0 ? extra : undefined;
    }

    private set<K extends keyof MessageExtraFields>(key: K, value: MessageExtraFields[K] | null | undefined) {
        if (value != null) {
            this.fields[key] = value;
        }
        return this;
    }
}
