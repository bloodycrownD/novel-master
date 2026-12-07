/**
 * Static vendor model id substring → context window (tokens).
 *
 * `o1` / `o3` 这类短代号用 `standalone` 段级匹配（按非字母数字切段后整段比对），
 * 避免裸子串误伤名字里恰好含 "o1"/"o3" 的第三方型号；其余规则仍是裸子串。
 *
 * @module domain/component/tokenizer/context-window-map
 */

/** Ordered substring rules (first match wins). */
export const CONTEXT_WINDOW_RULES: readonly {
    readonly substrings: readonly string[];
    readonly tokens: number;
    readonly standalone?: boolean;
}[] = [
    { substrings: ["gpt-5.2", "gpt-5.3", "gpt-5.4", "gpt-5.5", "gpt-5.6", "gpt-6"], tokens: 1_050_000 },
    { substrings: ["gpt-5"], tokens: 400_000 },
    { substrings: ["gpt-4-turbo", "gpt-4o"], tokens: 128_000 },
    { substrings: ["gpt-4.1"], tokens: 1_000_000 },
    { substrings: ["gpt-3.5"], tokens: 16_385 },
    { substrings: ["o4-mini"], tokens: 200_000 },
    { substrings: ["o1", "o3"], tokens: 200_000, standalone: true },
    // claude 4.x 官方 id 形如 claude-sonnet-4-5-…，版本段在尾部，"-4-x" 才匹配得到；
    // "claude-4.5" 覆盖代理服务的点分命名，"claude-3" 覆盖旧版（claude-3-5-sonnet…）。
    { substrings: ["claude-3", "claude-4.5", "-4-0", "-4-1", "-4-5"], tokens: 200_000 },
    { substrings: ["claude"], tokens: 1_000_000 },
    { substrings: ["gemini"], tokens: 1_048_576 },
    { substrings: ["glm-5"], tokens: 1_000_000 },
    { substrings: ["glm-4.5", "glm-4.6"], tokens: 200_000 },
    { substrings: ["glm"], tokens: 128_000 },
    { substrings: ["qwen4", "qwen3-max-next"], tokens: 1_000_000 },
    { substrings: ["qwen3"], tokens: 262_144 },
    { substrings: ["deepseek"], tokens: 1_000_000 },
    { substrings: ["kimi", "moonshot"], tokens: 256_000 },
    { substrings: ["minimax"], tokens: 1_000_000 },
];

/** Default when no rule matches and a numeric fallback is required. */
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 256_000;
