import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ThinkingLevelPresets } from "../../src/internal/domain/component/provider/thinking-level-presets.mapper.js";
import { ModelSettings } from "../../src/api/model/provider/model-settings.js";
import type { LlmProtocolKind } from "../../src/api/model/llm/index.js";
import type { ModelThinkingParams } from "../../src/internal/domain/model/provider/model-thinking-params.js";
import type { ThinkingLevel } from "../../src/api/model/provider/model-settings.js";

/** 按「档位 / 协议 / 模型 id」调用 ThinkingLevelPresets.toModelThinkingParams；采样与思考档位无关，给关。 */
const resolve = (level: ThinkingLevel, protocol: LlmProtocolKind, vendorModelId: string): ModelThinkingParams | undefined => ThinkingLevelPresets.toModelThinkingParams({ vendorModelId, settings: new ModelSettings(0, { enabled: false }, level) }, { protocol });

describe("档位 → 协议参数", () => {
    it("off：三家都不带思考参数", () => {
        assert.equal(resolve("off", "openai", "gpt-5.5"), undefined);
        assert.equal(resolve("off", "anthropic", "claude-opus-5-6"), undefined);
        assert.equal(resolve("off", "gemini", "gemini-4-hydrogen"), undefined);
    });

    it("Claude：一律 output_config.effort（手动 budget_tokens 已弃用，新款直接 400；认它的旧型号已停服）", () => {
        for (const id of ["claude-opus-4-7", "claude-opus-5-6", "claude-sonnet-5", "claude-haiku-5-5", "claude-fable-5-2", "claude-mythos-preview"]) {
            assert.deepEqual(resolve("high", "anthropic", id), { protocol: "anthropic", anthropic: { effort: "high" } }, id);
        }
    });

    it("Gemini：一律 thinkingLevel（thinkingBudget 在 Gemini Argon 及之后直接 400；认它的 2.5 已停服）", () => {
        for (const id of ["gemini-4-hydrogen", "gemini-3.1-pro-preview", "gemini-2.5-flash"]) {
            assert.deepEqual(resolve("medium", "gemini", id), { protocol: "gemini", gemini: { thinkingConfig: { thinkingLevel: "medium" } } }, id);
        }
    });

    it("OpenAI：reasoning_effort 档位", () => {
        assert.deepEqual(resolve("medium", "openai", "gpt-5.5"), { protocol: "openai", openai: { reasoning_effort: "medium" } });
        assert.deepEqual(resolve("low", "openai", "gpt-4o"), { protocol: "openai", openai: { reasoning_effort: "low" } });
    });

    it("OpenAI GPT-5.6：带工具时不能传 reasoning_effort，改为不传（模型照常按默认档推理）", () => {
        assert.equal(resolve("high", "openai", "gpt-5.6"), undefined);
        assert.equal(resolve("medium", "openai", "gpt-5.6-sol"), undefined);
    });

    it("OpenAI GPT-6 的 sol / luna / 6.1-terra：带工具必须传 none，off 档也一样", () => {
        for (const id of ["gpt-6-sol", "gpt-6-luna", "gpt-6.1-terra"]) {
            assert.deepEqual(resolve("high", "openai", id), { protocol: "openai", openai: { reasoning_effort: "none" } }, id);
            assert.deepEqual(resolve("off", "openai", id), { protocol: "openai", openai: { reasoning_effort: "none" } }, id);
        }
    });

    it("OpenAI GPT-6 astra / 6.1-sol / 6.2：Chat Completions 不支持带工具，按原档位发、由服务商报错", () => {
        assert.deepEqual(resolve("high", "openai", "gpt-6-astra"), { protocol: "openai", openai: { reasoning_effort: "high" } });
        assert.deepEqual(resolve("high", "openai", "gpt-6.1-sol"), { protocol: "openai", openai: { reasoning_effort: "high" } });
        assert.deepEqual(resolve("high", "openai", "gpt-6.2-sol"), { protocol: "openai", openai: { reasoning_effort: "high" } });
    });
});
