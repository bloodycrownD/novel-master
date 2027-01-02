/**
 * 思考强度档位 → 协议级 {@link ModelThinkingParams} 的内部 preset 表。
 *
 * 三家都已从「按 token 预算」改成「按档位」：Claude 用 `output_config.effort`、Gemini 用 `thinkingLevel`、
 * OpenAI 用 `reasoning_effort`。认预算的旧型号（Claude Opus 4.5 及更早、Gemini 2.5）已停服，不再适配。
 *
 * @module domain/component/provider/thinking-level-presets
 */

import type { LlmProvider } from "@/api/model/provider/provider.js";
import type { Model } from "@/api/model/provider/model.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";

export const ThinkingLevelPresets = {
    /**
     * 将模型上保存的思考档位解析为与 provider 协议匹配的请求参数；能关的协议在档位为 off 时返回 undefined。
     *
     * nm-style: keep-public — 档位→协议参数的 preset 映射表（Claude output_config.effort / Gemini thinkingLevel / OpenAI reasoning_effort 及其 GPT-5.6、GPT-6 的工具限制）由本方法承载，是该映射的唯一实现；唯一生产调用方 agent-turn。
     */
    toModelThinkingParams(model: Pick<Model, "vendorModelId" | "settings">, provider: Pick<LlmProvider, "protocol">): ModelThinkingParams | undefined {
        const level = model.settings.thinkingLevel;
        const id = model.vendorModelId.toLowerCase();
        const openai = provider.protocol === "openai";
        // Chat Completions 上「函数工具 + reasoning_effort」自 GPT-5.6 起受限，而本应用的请求始终带工具：
        // GPT-5.6 只能不传（模型照常按默认档推理）或传 none；GPT-6 的 sol / luna 与 6.1-terra 必须传 none（工具能用、但不推理），
        // off 档也一样；astra 与 6.1-sol、6.2 起不支持带工具走 Chat Completions（要改走 Responses，本应用没有），按原档位发、由服务商报错。
        if (openai && (/gpt-6-(sol|luna)\b/.test(id) || /gpt-6\.1-terra\b/.test(id))) {
            return { protocol: "openai", openai: { reasoning_effort: "none" } };
        }
        if (level === "off" || (openai && id.includes("gpt-5.6"))) {
            return undefined;
        }
        switch (provider.protocol) {
            case "openai":
                return { protocol: "openai", openai: { reasoning_effort: level } };
            // 手动 extended thinking（`thinking.enabled` + `budget_tokens`）已弃用、新款直接 400；新款思考常开，只调深浅，不带 thinking 字段。
            case "anthropic":
                return { protocol: "anthropic", anthropic: { effort: level } };
            // thinkingBudget 在 Gemini Argon（4 代）及之后直接 400；认它的 2.5 已停服。
            case "gemini":
                return { protocol: "gemini", gemini: { thinkingConfig: { thinkingLevel: level } } };
        }
    },
} as const;
