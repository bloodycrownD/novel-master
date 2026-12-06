/**
 * 字符折算计数器（core 无驱动注册时的 approximation 兜底）——SillyTavern
 * CHARACTERS_PER_TOKEN_RATIO 口径。
 *
 * @module domain/component/tokenizer/heuristic-token-counter
 */

import type { TokenCountReading, TokenCounter } from "@/domain/repo/tokenizer/port/token-counter.port.js";

/**
 * Matches SillyTavern `CHARACTERS_PER_TOKEN_RATIO`.
 * Kotlin mirror: `tokenizer-driver-rn/.../TokenizerConstants.kt` (update both when changed).
 */
export const CHARACTERS_PER_TOKEN_RATIO = 3.35;

/** `Math.ceil(charLength / 3.35)`；读数恒估算档（estimated:true——它不是任何模型自身的真分词器）。 */
export class HeuristicTokenCounter implements TokenCounter {
    readonly family = "heuristic" as const;

    async countText(text: string): Promise<TokenCountReading> {
        return { tokenCount: Math.ceil(text.length / CHARACTERS_PER_TOKEN_RATIO), estimated: true };
    }
}
