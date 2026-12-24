/**
 * 一条模型消息的 token 用量与耗时。
 *
 * @module api/model/message/message-usage
 */

import type { Row } from "@/api/driver/tdbc.js";

type MessageUsageFields = {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
    firstTokenMs?: number;
    durationMs?: number;
};

/** Token usage reported by the LLM for one assistant response. */
export class MessageUsage {
    declare readonly promptTokens?: number;
    declare readonly completionTokens?: number;
    declare readonly totalTokens?: number;
    declare readonly cacheReadTokens?: number;
    declare readonly cacheCreationTokens?: number;
    declare readonly firstTokenMs?: number;
    declare readonly durationMs?: number;

    constructor(builder: MessageUsageBuilder) {
        if (builder.fields.promptTokens != null) {
            this.promptTokens = builder.fields.promptTokens;
        }
        if (builder.fields.completionTokens != null) {
            this.completionTokens = builder.fields.completionTokens;
        }
        if (builder.fields.totalTokens != null) {
            this.totalTokens = builder.fields.totalTokens;
        }
        if (builder.fields.cacheReadTokens != null) {
            this.cacheReadTokens = builder.fields.cacheReadTokens;
        }
        if (builder.fields.cacheCreationTokens != null) {
            this.cacheCreationTokens = builder.fields.cacheCreationTokens;
        }
        if (builder.fields.firstTokenMs != null) {
            this.firstTokenMs = builder.fields.firstTokenMs;
        }
        if (builder.fields.durationMs != null) {
            this.durationMs = builder.fields.durationMs;
        }
    }

    static builder(): MessageUsageBuilder {
        return new MessageUsageBuilder();
    }

    /** 存储行 → 用量；七列全空时为 `undefined`。 */
    static fromRow(row: Row): MessageUsage | undefined {
        const builder = MessageUsage.builder();
        if (row.prompt_tokens != null) {
            builder.promptTokens(Number(row.prompt_tokens));
        }
        if (row.completion_tokens != null) {
            builder.completionTokens(Number(row.completion_tokens));
        }
        if (row.total_tokens != null) {
            builder.totalTokens(Number(row.total_tokens));
        }
        if (row.cache_read_tokens != null) {
            builder.cacheReadTokens(Number(row.cache_read_tokens));
        }
        if (row.cache_creation_tokens != null) {
            builder.cacheCreationTokens(Number(row.cache_creation_tokens));
        }
        if (row.first_token_ms != null) {
            builder.firstTokenMs(Number(row.first_token_ms));
        }
        if (row.duration_ms != null) {
            builder.durationMs(Number(row.duration_ms));
        }
        const usage = builder.build();
        return Object.keys(usage).length === 0 ? undefined : usage;
    }
}

class MessageUsageBuilder {
    readonly fields: MessageUsageFields = {};

    promptTokens(promptTokens: number | null | undefined) {
        return this.set("promptTokens", promptTokens);
    }

    completionTokens(completionTokens: number | null | undefined) {
        return this.set("completionTokens", completionTokens);
    }

    totalTokens(totalTokens: number | null | undefined) {
        return this.set("totalTokens", totalTokens);
    }

    cacheReadTokens(cacheReadTokens: number | null | undefined) {
        return this.set("cacheReadTokens", cacheReadTokens);
    }

    cacheCreationTokens(cacheCreationTokens: number | null | undefined) {
        return this.set("cacheCreationTokens", cacheCreationTokens);
    }

    firstTokenMs(firstTokenMs: number | null | undefined) {
        return this.set("firstTokenMs", firstTokenMs);
    }

    durationMs(durationMs: number | null | undefined) {
        return this.set("durationMs", durationMs);
    }

    build(): MessageUsage {
        return new MessageUsage(this);
    }

    /** 值为 `null` / `undefined` 表示厂商没给这个字段，实例上就不带这个键。 */
    private set<K extends keyof MessageUsageFields>(key: K, value: MessageUsageFields[K] | null | undefined) {
        if (value != null) {
            this.fields[key] = value;
        }
        return this;
    }
}
