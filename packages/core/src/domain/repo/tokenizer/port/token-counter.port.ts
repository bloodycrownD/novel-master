/**
 * Token counter port — plain text and chat message counting（分词计数器读写契约，
 * 家族纯类型在 `domain/model/tokenizer/tokenizer-family`）。
 *
 * @module domain/repo/tokenizer/port/token-counter.port
 */

import type { ChatMessageData } from "@/domain/model/chat/message.js";
import type { TokenCounterKind } from "@/domain/model/tokenizer/tokenizer-family.js";

/** Counts tokens in text or visible chat messages (`MessageBodyText.fromBlocks` per message). */
export interface TokenCounter {
    readonly kind: TokenCounterKind;
    /** Plain text token count (raw encode or heuristic). */
    countText(text: string): number;
    /** Uses MessageBodyText.fromBlocks per message (legacy compaction estimate path). */
    countMessages(messages: readonly ChatMessageData[]): number;
}
