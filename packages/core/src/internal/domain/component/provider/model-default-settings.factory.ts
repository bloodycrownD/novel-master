/**
 * 模型的默认设置，以及它里面那项「上下文窗口」怎么从模型名查出来。
 *
 * 上下文窗口只在建新模型、把设置恢复默认时查一次并落库；运行时的进度条和压缩读的是库里存的设置，
 * 这张表不是运行时的兜底。
 *
 * @module domain/component/provider/model-default-settings.factory
 */

import type { ModelSettings } from "@/api/model/provider/model-settings.js";

/** 表里查不到时用的窗口大小。 */
const DEFAULT_CONTEXT_WINDOW_TOKENS = 256_000;

/** 按顺序匹配，先命中先得。 */
const CONTEXT_WINDOW_RULES: readonly { readonly substrings: readonly string[]; readonly tokens: number; readonly standalone?: boolean }[] = [
    // gpt-6.x Astra 与 gpt-5.2 以后的型号：1,050,000（输入 922K + 输出 128K）。
    { substrings: ["gpt-5.2", "gpt-5.3", "gpt-5.4", "gpt-5.5", "gpt-5.6", "gpt-6"], tokens: 1_050_000 },
    { substrings: ["gpt-5"], tokens: 400_000 },
    { substrings: ["gpt-4-turbo", "gpt-4o"], tokens: 128_000 },
    { substrings: ["gpt-4.1"], tokens: 1_000_000 },
    { substrings: ["gpt-3.5"], tokens: 16_385 },
    { substrings: ["o4-mini"], tokens: 200_000 },
    // o1 / o3 这类短代号按非字母数字切段后整段比对（"o3-mini" 含 "o3"、"proto1" 不含），防裸子串误伤。
    { substrings: ["o1", "o3"], tokens: 200_000, standalone: true },
    // claude 5.x（opus / sonnet / haiku 5.5、fable 5.2）默认就是 1M，不用加后缀开。
    // 这里按「型号段-5」匹配，不用 "-5-x"："-5-2" 会误中 4.x 名字尾部的日期段（…-4-5-20250929）。
    { substrings: ["claude-opus-5", "claude-sonnet-5", "claude-haiku-5", "claude-fable", "claude-5"], tokens: 1_000_000 },
    // claude 4.x 官方 id 形如 claude-sonnet-4-5-…，版本段在尾部，"-4-x" 才匹配得到；
    // "claude-4.5" 覆盖代理服务的点分命名，"claude-3" 覆盖旧版（claude-3-5-sonnet…）。
    { substrings: ["claude-3", "claude-4.5", "-4-0", "-4-1", "-4-5"], tokens: 200_000 },
    { substrings: ["claude"], tokens: 1_000_000 },
    { substrings: ["gemini"], tokens: 1_048_576 },
    // glm-5.x（含 5.4）都是 1M。
    { substrings: ["glm-5"], tokens: 1_000_000 },
    { substrings: ["glm-4.5", "glm-4.6"], tokens: 200_000 },
    { substrings: ["glm"], tokens: 128_000 },
    { substrings: ["qwen4", "qwen3.8", "qwen3-max-next"], tokens: 1_000_000 },
    { substrings: ["qwen3"], tokens: 262_144 },
    { substrings: ["deepseek"], tokens: 1_000_000 },
    // kimi-k2 及更早是 256K；kimi-k3 起（含 k3.1）是 1M。
    { substrings: ["kimi-k2", "kimi-k1"], tokens: 256_000 },
    { substrings: ["kimi", "moonshot"], tokens: 1_000_000 },
    { substrings: ["minimax"], tokens: 1_000_000 },
];

/** 新建模型、把设置恢复默认时用的默认设置；无依赖、无内存状态。 */
export const ModelDefaultSettingsFactory = {
    /** 按 vendor model id 生成默认设置；读盘缺 thinkingLevel 时仍由 schema 回填为 off。 */
    of(vendorModelId: string): ModelSettings {
        return {
            schemaVersion: 2,
            internal: {
                contextWindowTokens: this.contextWindowTokens(vendorModelId),
                tokenCounterMode: "auto",
            },
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "high",
            },
        };
    },

    /** 按模型名查上下文窗口；表里没有的用默认值 256,000。 */
    contextWindowTokens(vendorModelId: string): number {
        const id = vendorModelId.toLowerCase();
        for (const rule of CONTEXT_WINDOW_RULES) {
            if (rule.substrings.some((sub) => (rule.standalone === true ? id.split(/[^a-z0-9]+/).includes(sub) : id.includes(sub)))) {
                return rule.tokens;
            }
        }
        return DEFAULT_CONTEXT_WINDOW_TOKENS;
    },
} as const;
