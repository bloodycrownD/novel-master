/**
 * Tokenizer 家族与计数器种类纯类型（接口在 repo/tokenizer/port/token-counter.port）。
 *
 * @module domain/model/tokenizer/tokenizer-family
 */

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
