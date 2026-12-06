/**
 * Token counter port — plain text and chat message counting.
 *
 * @module domain/model/tokenizer/token-counter.port
 */

import type { ChatMessageData } from "@/domain/model/chat/message.js";

/** Supported tokenizer families plus heuristic fallback（2026-12 收窄：移除九个低频家族，见 resolve-tokenizer-family）. */
export type TokenizerFamily =
    | "heuristic"
    | "tiktoken"
    | "claude"
    | "gemma"
    | "qwen2"
    | "deepseek"
    | "glm";

/** Implementation kind for observability (CLI stderr, debug). */
export type TokenCounterKind = TokenizerFamily;

/** Counts tokens in text or visible chat messages (`MessageBodyText.fromBlocks` per message). */
export interface TokenCounter {
    readonly kind: TokenCounterKind;
    /** Plain text token count (raw encode or heuristic). */
    countText(text: string): number;
    /** Uses MessageBodyText.fromBlocks per message (legacy compaction estimate path). */
    countMessages(messages: readonly ChatMessageData[]): number;
}
