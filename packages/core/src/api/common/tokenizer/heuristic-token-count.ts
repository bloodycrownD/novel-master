/**
 * 字符折算公式（core 无驱动注册时的 approximation 兜底）——SillyTavern
 * CHARACTERS_PER_TOKEN_RATIO 口径。
 *
 * @module api/common/tokenizer/heuristic-token-count
 */

/**
 * Matches SillyTavern `CHARACTERS_PER_TOKEN_RATIO`.
 * Kotlin mirror: `tokenizer-driver-rn/.../TokenizerConstants.kt` (update both when changed).
 */
export const CHARACTERS_PER_TOKEN_RATIO = 3.35;

/** 字符折算公式单源：`Math.ceil(charLength / 3.35)`（3.35 是英文口径，对中文正文系统性低估，仅作最后一级兜底）。 */
export const HeuristicTokenCount = {
    estimate(text: string): number {
        return Math.ceil(text.length / CHARACTERS_PER_TOKEN_RATIO);
    },
} as const;
