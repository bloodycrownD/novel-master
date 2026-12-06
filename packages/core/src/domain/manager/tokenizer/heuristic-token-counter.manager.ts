/**
 * Heuristic token counter — SillyTavern CHARACTERS_PER_TOKEN_RATIO fallback.
 *
 * @module domain/manager/tokenizer/heuristic-token-counter
 */

import type { ChatMessageData } from "@/domain/model/chat/message.js";
import { MessageBodyText } from "@/domain/component/chat/content/message-body-text.js";
import type { TokenCounter } from "@/domain/repo/tokenizer/port/token-counter.port.js";

/**
 * Matches SillyTavern `CHARACTERS_PER_TOKEN_RATIO`.
 * Kotlin mirror: `tokenizer-driver-rn/.../TokenizerConstants.kt` (update both when changed).
 */
export const CHARACTERS_PER_TOKEN_RATIO = 3.35;

/** `Math.ceil(charLength / 3.35)` for text and message bodies. */
export class HeuristicTokenCounter implements TokenCounter {
    readonly kind = "heuristic" as const;

    countText(text: string): number {
        return Math.ceil(text.length / CHARACTERS_PER_TOKEN_RATIO);
    }

    /** nm-style: keep-public — TokenCounter 端口实现。 */
    countMessages(messages: readonly ChatMessageData[]): number {
        let chars = 0;
        for (const m of messages) {
            chars += MessageBodyText.fromBlocks(m.content.blocks).length;
        }
        return Math.ceil(chars / CHARACTERS_PER_TOKEN_RATIO);
    }
}
