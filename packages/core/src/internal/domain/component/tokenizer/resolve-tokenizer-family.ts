/**
 * vendor model id → 分词器家族 / tiktoken 编码表的解析（ST `getTokenizerModel` order）。
 *
 * Unknown models intentionally return `heuristic` (not ST's default gpt-3.5-turbo).
 *
 * @module domain/component/tokenizer/resolve-tokenizer-family
 */

import type { TokenizerFamily } from "@/internal/domain/model/tokenizer/tokenizer-family.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";

/** GPT instruct/completion models that map to tiktoken by exact id. */
const TEXT_COMPLETION_MODELS = [
    "gpt-3.5-turbo-instruct",
    "gpt-3.5-turbo-instruct-0914",
    "text-davinci-003",
    "text-davinci-002",
    "text-davinci-001",
    "text-curie-001",
    "text-babbage-001",
    "text-ada-001",
    "code-davinci-002",
    "code-davinci-001",
    "code-cushman-002",
    "code-cushman-001",
    "text-davinci-edit-001",
    "code-davinci-edit-001",
    "text-embedding-ada-002",
] as const;

/**
 * gpt / o 系「命中条件 → tiktoken 模型名」，家族判定与编码表选择共用这一张表：
 * 命中任意一行即 tiktoken 家族，行上的模型名是两跳解析的第一跳。顺序即优先级。
 */
const GPT_TOKENIZER_RULES: readonly (readonly [(id: string) => boolean, string])[] = [
    [(id) => id.includes("gpt-3.5-turbo-0301"), "gpt-3.5-turbo-0301"],
    [(id) => id.includes("gpt-6"), "o1"],
    [(id) => id.includes("gpt-5"), "gpt-5"],
    [(id) => id.includes("gpt-4o") || id.includes("chatgpt-4o"), "gpt-4o"],
    [(id) => id.includes("gpt-4.1") || id.includes("gpt-4.5"), "gpt-4o"],
    [(id) => id.includes("gpt-4-32k"), "gpt-4-32k"],
    [(id) => id.includes("o1-preview") || id.includes("o1-mini") || id.includes("o3-mini") || id.includes("o4-mini"), "o1"],
    [(id) => hasStandaloneToken(id, "o1") || hasStandaloneToken(id, "o3"), "o1"],
    [(id) => id.includes("gpt-4"), "gpt-4"],
    [(id) => id.includes("gpt-3.5-turbo"), "gpt-3.5-turbo"],
    [(id) => (TEXT_COMPLETION_MODELS as readonly string[]).includes(id), "gpt-3.5-turbo"],
];

/** True when the standalone token appears with non-identifier boundaries. */
function hasStandaloneToken(id: string, token: string): boolean {
    const idx = id.indexOf(token);
    if (idx < 0) {
        return false;
    }
    const before = idx === 0 ? "" : id[idx - 1]!;
    const after = id[idx + token.length] ?? "";
    const boundary = /[^a-z0-9-]/;
    const beforeOk = idx === 0 || boundary.test(before);
    const afterOk = after === "" || boundary.test(after);
    return beforeOk && afterOk;
}

/** 已小写的 model id 命中的 tiktoken 模型名；gpt / o 系都不认识返回 null。 */
function matchGptTokenizerModel(id: string): string | null {
    for (const [matches, tiktokenModel] of GPT_TOKENIZER_RULES) {
        if (matches(id)) {
            return tiktokenModel;
        }
    }
    return null;
}

// nm-style note: namespace 不叫 TokenizerFamily——model/tokenizer 的 tokenizer-family.ts 已有同名类型，
// barrel 同名导出会撞，按内容主体加 Resolver 修饰。

export const TokenizerFamilyResolver = {
    /** vendorModelId（大小写不敏感的子串匹配）+ 用户覆盖 → 分词器家族；override 非 `auto` 时跳过子串表。 */
    resolve(vendorModelId: string, override: TokenizerOverride = "auto"): TokenizerFamily {
        if (override === "heuristic") {
            return "heuristic";
        }
        if (override !== "auto") {
            return override;
        }

        const id = vendorModelId.toLowerCase();

        if (matchGptTokenizerModel(id) !== null) {
            return "tiktoken";
        }
        if (id.includes("claude")) {
            return "claude";
        }
        if (id.includes("deepseek")) {
            return "deepseek";
        }
        // 智谱 GLM 系列（glm-4 / glm-4-plus / glm-4-flash / glm-4-air / chatglm 等）。
        // GLM-4 使用 BPE，HuggingFace 上有官方 tokenizer.json。
        if (id.includes("glm") || id.includes("chatglm")) {
            return "glm";
        }
        // 月之暗面 Kimi / Moonshot 系列。
        // Moonshot 官方说 tokenizer 与 OpenAI tiktoken 兼容，直接复用 tiktoken。
        if (id.includes("moonshot") || id.includes("kimi")) {
            return "tiktoken";
        }
        if (id.includes("gemma") || id.includes("gemini") || id.includes("learnlm")) {
            return "gemma";
        }
        if (id.includes("qwen2") || id.includes("qwen")) {
            return "qwen2";
        }

        return "heuristic";
    },

    /**
     * gpt / o 系「用哪张编码表」：两跳解析（本表 → 官方映射）的第一跳，tiktoken 家族计数器内部细节。
     *
     * js-tiktoken 直接认 gpt-5（官方映射 → o200k_base），直通；gpt-6 / gpt-5.2 尚未收录，借道 o1（同为 o200k_base）。
     * 都不认识回落 gpt-3.5-turbo（cl100k）。
     */
    toTiktokenModel(vendorModelId: string): string {
        return matchGptTokenizerModel(vendorModelId.toLowerCase()) ?? "gpt-3.5-turbo";
    },

    /** True when model id uses the 0301 per-message overhead variant. */
    isGpt0301TiktokenModel(tiktokenModel: string): boolean {
        return tiktokenModel === "gpt-3.5-turbo-0301";
    },
} as const;
