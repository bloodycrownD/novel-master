/**
 * LLM token usage for a single assistant message.
 *
 * @module domain/model/message/message-usage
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

    promptTokens(promptTokens: number) {
        this.fields.promptTokens = promptTokens;
        return this;
    }

    completionTokens(completionTokens: number) {
        this.fields.completionTokens = completionTokens;
        return this;
    }

    totalTokens(totalTokens: number) {
        this.fields.totalTokens = totalTokens;
        return this;
    }

    cacheReadTokens(cacheReadTokens: number) {
        this.fields.cacheReadTokens = cacheReadTokens;
        return this;
    }

    cacheCreationTokens(cacheCreationTokens: number) {
        this.fields.cacheCreationTokens = cacheCreationTokens;
        return this;
    }

    firstTokenMs(firstTokenMs: number) {
        this.fields.firstTokenMs = firstTokenMs;
        return this;
    }

    durationMs(durationMs: number) {
        this.fields.durationMs = durationMs;
        return this;
    }

    build(): MessageUsage {
        return new MessageUsage(this);
    }
}
