/**
 * LLM token usage for a single assistant message.
 *
 * @module domain/model/message/message-usage
 */

import type { Row } from "@/api/driver/tdbc.js";

type MessageUsageFields = {
    readonly promptTokens?: number;
    readonly completionTokens?: number;
    readonly totalTokens?: number;
    readonly cacheReadTokens?: number;
    readonly cacheCreationTokens?: number;
    readonly firstTokenMs?: number;
    readonly durationMs?: number;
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

    /** 新建收字段对象；读回已有的一行收存储行（列为空就不带对应字段）。 */
    constructor(fields: MessageUsageFields);
    constructor(row: Row);
    constructor(source: Row) {
        if (!("prompt_tokens" in source)) {
            const fields: MessageUsageFields = source;
            if (fields.promptTokens != null) {
                this.promptTokens = fields.promptTokens;
            }
            if (fields.completionTokens != null) {
                this.completionTokens = fields.completionTokens;
            }
            if (fields.totalTokens != null) {
                this.totalTokens = fields.totalTokens;
            }
            if (fields.cacheReadTokens != null) {
                this.cacheReadTokens = fields.cacheReadTokens;
            }
            if (fields.cacheCreationTokens != null) {
                this.cacheCreationTokens = fields.cacheCreationTokens;
            }
            if (fields.firstTokenMs != null) {
                this.firstTokenMs = fields.firstTokenMs;
            }
            if (fields.durationMs != null) {
                this.durationMs = fields.durationMs;
            }
            return;
        }
        if (source.prompt_tokens != null) {
            this.promptTokens = Number(source.prompt_tokens);
        }
        if (source.completion_tokens != null) {
            this.completionTokens = Number(source.completion_tokens);
        }
        if (source.total_tokens != null) {
            this.totalTokens = Number(source.total_tokens);
        }
        if (source.cache_read_tokens != null) {
            this.cacheReadTokens = Number(source.cache_read_tokens);
        }
        if (source.cache_creation_tokens != null) {
            this.cacheCreationTokens = Number(source.cache_creation_tokens);
        }
        if (source.first_token_ms != null) {
            this.firstTokenMs = Number(source.first_token_ms);
        }
        if (source.duration_ms != null) {
            this.durationMs = Number(source.duration_ms);
        }
    }

    /** 存储行 → 用量；七列全空时为 `undefined`。 */
    static fromRow(row: Row): MessageUsage | undefined {
        const usage = new MessageUsage(row);
        return Object.keys(usage).length === 0 ? undefined : usage;
    }
}
