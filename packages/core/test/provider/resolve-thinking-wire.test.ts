import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  ThinkingWire  } from "../../src/internal/domain/model/provider/resolve-thinking-wire.js";
import {  ThinkingLevelPresets  } from "../../src/internal/domain/model/provider/thinking-level-presets.js";

describe("resolve-thinking-wire", () => {
    it("resolveEffectiveMaxTokens 在无采样时使用协议默认", () => {
        // 无采样时与 UI 采样默认值同源（ANTHROPIC_SAMPLING_DEFAULTS.max_tokens，默认输出上限 16K→64K 后为 64_000）；
        // 更早之前这里硬写 4096，与 UI 那份各写一份、互不知情。
        assert.equal(ThinkingWire.resolveEffectiveMaxTokens({ enabled: false }, "anthropic"), 64_000);
    });

    it("off 档位返回 undefined", () => {
        assert.equal(ThinkingLevelPresets.toModelThinkingParams("off", "openai", "gpt-4o", { enabled: false }), undefined);
    });

    it("medium 档位 OpenAI 解析为 reasoning_effort medium", () => {
        assert.deepEqual(ThinkingLevelPresets.toModelThinkingParams("medium", "openai", "gpt-4o", { enabled: false }), { protocol: "openai", openai: { reasoning_effort: "medium" } });
    });

    it("Anthropic budget 小于 effective max_tokens", () => {
        const params = ThinkingLevelPresets.toModelThinkingParams("medium", "anthropic", "claude-3-5-sonnet", { enabled: false });
        const effective = ThinkingWire.resolveEffectiveMaxTokens({ enabled: false }, "anthropic");
        assert.equal(params?.protocol, "anthropic");
        if (params?.protocol === "anthropic") {
            assert.ok(params.anthropic.budget_tokens < effective);
        }
    });

    it("Gemini 2.5 medium 使用 thinkingBudget -1", () => {
        const params = ThinkingLevelPresets.toModelThinkingParams("medium", "gemini", "gemini-2.5-flash", { enabled: false });
        if (params?.protocol === "gemini") {
            assert.equal(params.gemini.thinkingConfig.thinkingBudget, -1);
        }
    });

    it("Gemini 3.x medium 使用 thinkingLevel medium", () => {
        const params = ThinkingLevelPresets.toModelThinkingParams("medium", "gemini", "gemini-3-pro", { enabled: false });
        if (params?.protocol === "gemini") {
            assert.equal(params.gemini.thinkingConfig.thinkingLevel, "medium");
        }
    });
});
