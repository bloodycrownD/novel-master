/**
 * LLM token usage for a single assistant message.
 *
 * @module domain/model/message/message-usage
 */

import type { Row } from "@/api/driver/tdbc.js";

/** Token usage reported by the LLM for one assistant response. */
export interface MessageUsage {
    readonly promptTokens?: number;
    readonly completionTokens?: number;
    readonly totalTokens?: number;
    /** 命中 prompt cache 的输入 token 数（供应商原始值，不改 promptTokens 语义）。 */
    readonly cacheReadTokens?: number;
    /** 本次请求新写入 prompt cache 的输入 token 数（OpenAI/Gemini 无此概念，仅 Anthropic）。 */
    readonly cacheCreationTokens?: number;
    /**
   * 首字延迟（TTFT，ms）：首个内容事件（CHAT:TEXT_DELTA / CHAT:THINKING_DELTA）到达
   * 时刻 − 请求发起时刻；非流式请求（无 onStream 或未收到内容事件）取请求
   * 完成时刻，即 firstTokenMs === durationMs。
   */
    readonly firstTokenMs?: number;
    /** 请求发起 → 完成的总耗时（ms），与 token 字段独立（可仅有耗时无 token）。 */
    readonly durationMs?: number;
}

export const MessageUsage = {
    /** 存储行 → 用量；七列全空时为 `undefined`。 */
    fromRow(row: Row): MessageUsage | undefined {
        const { prompt_tokens, completion_tokens, total_tokens, cache_read_tokens, cache_creation_tokens, first_token_ms, duration_ms } = row;
        if (prompt_tokens != null || completion_tokens != null || total_tokens != null || cache_read_tokens != null || cache_creation_tokens != null || first_token_ms != null || duration_ms != null) {
            return {
                ...(prompt_tokens != null ? { promptTokens: Number(prompt_tokens) } : {}),
                ...(completion_tokens != null ? { completionTokens: Number(completion_tokens) } : {}),
                ...(total_tokens != null ? { totalTokens: Number(total_tokens) } : {}),
                ...(cache_read_tokens != null ? { cacheReadTokens: Number(cache_read_tokens) } : {}),
                ...(cache_creation_tokens != null ? { cacheCreationTokens: Number(cache_creation_tokens) } : {}),
                ...(first_token_ms != null ? { firstTokenMs: Number(first_token_ms) } : {}),
                ...(duration_ms != null ? { durationMs: Number(duration_ms) } : {}),
            };
        }
        return undefined;
    },
} as const;
