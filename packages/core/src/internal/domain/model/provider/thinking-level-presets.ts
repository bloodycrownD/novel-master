/**
 * 思考强度档位 → 协议级 {@link ModelThinkingParams} 的内部 preset 表。
 *
 * @module domain/model/provider/thinking-level-presets
 */

import type { LlmProtocolKind } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import type { SavedModelSamplingSettings } from "@/api/model/provider/saved-model-settings.js";
import type { ThinkingLevel } from "@/api/model/provider/saved-model-settings.js";
import { ThinkingWire } from "./resolve-thinking-wire.js";

/** Anthropic 各档位钳制前的 budget_tokens 常数。 */
const ANTHROPIC_PRESET_BUDGET: Record<Exclude<ThinkingLevel, "off">, number> = {
    low: 4096,
    medium: 8192,
    high: 16384,
};

/**
 * thinking budget 占 `max_tokens` 的上限比例。
 *
 * Anthropic 的 `max_tokens` **含 thinking 占用** ⇒ budget 必须是它的一个真子集，
 * 留 20% 给可见正文。旧形态用 `effectiveMax - 1`：在 max=4096 时三档 preset
 * （4096/8192/16384）全被钳成 4095 ⇒ 可见正文只剩 1 token 且三档无差别。
 * 默认 max=16000 时 high 档被钳到 12800；2026-12 默认提到 64000（上限 51200）
 * 后三档按 preset 原值 4096 / 8192 / 16384 输出，钳制只约束更小的显式 max。
 */
const ANTHROPIC_THINKING_BUDGET_RATIO = 0.8;

/** Gemini 2.5 各档位 thinkingBudget 常数。 */
const GEMINI_25_PRESET_BUDGET: Record<Exclude<ThinkingLevel, "off">, number> = {
    low: 4096,
    medium: -1,
    high: 16384,
};

export const ThinkingLevelPresets = {
    /**
   * 将持久化档位解析为与 provider 协议匹配的请求参数。
   *
   * @param level 已保存思考强度档位；`off` 时返回 `undefined`。
   * @param protocol Provider 协议。
   * @param vendorModelId 厂商模型 id（Gemini 启发式用）。
   * @param sampling 已保存采样小节（Anthropic budget 上限钳制用）。
   */
    toModelThinkingParams(level: ThinkingLevel, protocol: LlmProtocolKind, vendorModelId: string, sampling: SavedModelSamplingSettings): ModelThinkingParams | undefined {
        if (level === "off") {
            return undefined;
        }

        switch (protocol) {
            case "openai":
                return {
                    protocol: "openai",
                    openai: { reasoning_effort: level },
                };
            case "anthropic": {
                const effectiveMax = ThinkingWire.resolveEffectiveMaxTokens(sampling, "anthropic");
                const budget = Math.min(ANTHROPIC_PRESET_BUDGET[level], Math.max(1, Math.floor(effectiveMax * ANTHROPIC_THINKING_BUDGET_RATIO)));
                return {
                    protocol: "anthropic",
                    anthropic: { type: "enabled", budget_tokens: budget },
                };
            }
            case "gemini":
                if (vendorModelId.toLowerCase().includes("gemini-3")) {
                    return {
                        protocol: "gemini",
                        gemini: { thinkingConfig: { thinkingLevel: level } },
                    };
                }
                return {
                    protocol: "gemini",
                    gemini: {
                        thinkingConfig: { thinkingBudget: GEMINI_25_PRESET_BUDGET[level] },
                    },
                };
        }
    },
} as const;
