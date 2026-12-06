/**
 * Maps vendor model id substrings to tokenizer family (ST `getTokenizerModel` order).
 *
 * Unknown models intentionally return `heuristic` (not ST's default gpt-3.5-turbo).
 *
 * @module domain/component/tokenizer/resolve-tokenizer-family
 */

import type { TokenizerFamily } from "@/domain/model/tokenizer/tokenizer-family.js";
import type { TokenizerOverride } from "@/domain/model/tokenizer/tokenizer-override.js";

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

// nm-style note: namespace 不叫 TokenizerFamily——model/tokenizer 的 tokenizer-family.ts 已有同名类型，
// barrel 同名导出会撞，按内容主体加 Resolver 修饰。

export const TokenizerFamilyResolver = {
    /**
   * Resolves tokenizer family from vendor model id and optional user override.
   *
   * @param vendorModelId Provider model name (case-insensitive substring match).
   * @param override When not `auto`, skips substring table.
   */
    resolve(vendorModelId: string, override: TokenizerOverride = "auto"): TokenizerFamily {
        if (override === "heuristic") {
            return "heuristic";
        }
        if (override !== "auto") {
            return override;
        }

        const id = vendorModelId.toLowerCase();

        if (id === "o1" || id.includes("o1-preview") || id.includes("o1-mini") || id.includes("o3-mini")) {
            return "tiktoken";
        }
        if (id.includes("o3") || id.includes("o4-mini")) {
            return "tiktoken";
        }
        if (id.includes("gpt-5") || id.includes("gpt-6")) {
            return "tiktoken";
        }
        if (id.includes("gpt-4o") || id.includes("chatgpt-4o")) {
            return "tiktoken";
        }
        if (id.includes("gpt-4.1") || id.includes("gpt-4.5")) {
            return "tiktoken";
        }
        if (id.includes("gpt-4-32k")) {
            return "tiktoken";
        }
        if (id.includes("gpt-4")) {
            return "tiktoken";
        }
        if (id.includes("gpt-3.5-turbo-0301")) {
            return "tiktoken";
        }
        if (id.includes("gpt-3.5-turbo")) {
            return "tiktoken";
        }
        if ((TEXT_COMPLETION_MODELS as readonly string[]).includes(id)) {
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

    /** True when model id uses the 0301 per-message overhead variant. */
    isGpt0301TiktokenModel(tiktokenModel: string): boolean {
        return tiktokenModel === "gpt-3.5-turbo-0301";
    },
} as const;

/**
 * tiktoken 计数器内部细节（D3：gpt 系「用哪张编码表」的查表，调用方不可见）：
 * vendor 前缀 → tiktoken 模型名两跳的第一跳，仅 tiktoken 家族计数器实现消费
 * （驱动专用，经 `public/nmtp` 再导出；`public/tokenizer` 不再可见）。
 *
 * nm-style: keep-bare — spec 指定的文件内独立导出（从 TokenizerFamilyResolver 移出、
 * 仅供驱动经 nmtp 入口取用），单函数不分组。
 */
export function mapVendorModelIdToTiktokenModel(vendorModelId: string): string {
    const id = vendorModelId.toLowerCase();

    if (id.includes("gpt-3.5-turbo-0301")) {
        return "gpt-3.5-turbo-0301";
    }
    // js-tiktoken 直接认 gpt-5（官方映射 → o200k_base），直通；
    // gpt-6 / gpt-5.2 尚未收录，借道 o1（同为 o200k_base）。
    if (id.includes("gpt-6")) {
        return "o1";
    }
    if (id.includes("gpt-5")) {
        return "gpt-5";
    }
    if (id.includes("gpt-4o") || id.includes("chatgpt-4o")) {
        return "gpt-4o";
    }
    if (id.includes("gpt-4.1") || id.includes("gpt-4.5")) {
        return "gpt-4o";
    }
    if (id.includes("gpt-4-32k")) {
        return "gpt-4-32k";
    }
    if (id.includes("o1-preview") || id.includes("o1-mini") || id.includes("o3-mini") || id.includes("o4-mini")) {
        return "o1";
    }
    if (hasStandaloneToken(id, "o1") || hasStandaloneToken(id, "o3")) {
        return "o1";
    }
    if (id.includes("gpt-4")) {
        return "gpt-4";
    }
    if (id.includes("gpt-3.5-turbo")) {
        return "gpt-3.5-turbo";
    }

    return "gpt-3.5-turbo";
}

/** True when the standalone token appears with non-identifier boundaries（仅 mapVendorModelIdToTiktokenModel 消费）。 */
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
