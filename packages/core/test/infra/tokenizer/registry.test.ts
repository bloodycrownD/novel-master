import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  DefaultTokenCounterRegistry, HeuristicTokenCounter, TokenizerFamilyResolver  } from "../../../src/infra/tokenizer/index.js";
import {  emptyRegistryDeps  } from "./registry-test-helpers.js";

describe("TokenCounterRegistry", () => {
    it("R1: unknown provider id still routes gpt-4o by model name", async () => {
        const registry = DefaultTokenCounterRegistry.create(emptyRegistryDeps());
        const counter = await registry.forSavedModel("missing/gpt-4o");
        assert.ok(counter instanceof HeuristicTokenCounter);
    });

    it("R2: gpt-4o → heuristic (precise counting via NMTP driver)", () => {
        const registry = DefaultTokenCounterRegistry.create(emptyRegistryDeps());
        const counter = registry.forVendorModel("gpt-4o");
        assert.ok(counter instanceof HeuristicTokenCounter);
    });

    it("R2b: forSavedModel openai/gpt-4o → heuristic", async () => {
        const registry = DefaultTokenCounterRegistry.create(emptyRegistryDeps());
        const counter = await registry.forSavedModel("openai/gpt-4o");
        assert.ok(counter instanceof HeuristicTokenCounter);
    });

    it("R3: claude model → heuristic registry", async () => {
        const registry = DefaultTokenCounterRegistry.create(emptyRegistryDeps());
        const counter = await registry.forSavedModel(
            "openai/claude-3-5-sonnet-20241022",
        );
        assert.ok(counter instanceof HeuristicTokenCounter);
    });

    it("gemini model → heuristic registry", async () => {
        const registry = DefaultTokenCounterRegistry.create(emptyRegistryDeps());
        const counter = await registry.forSavedModel("gemini/gemini-2.0-flash");
        assert.ok(counter instanceof HeuristicTokenCounter);
    });

    it("unsaved model still routes by vendor model id", async () => {
        const registry = DefaultTokenCounterRegistry.create(emptyRegistryDeps());
        const counter = await registry.forSavedModel("openai/gpt-4o");
        assert.ok(counter instanceof HeuristicTokenCounter);
    });

    it("heuristic override forces heuristic for gpt-4o", () => {
        const registry = DefaultTokenCounterRegistry.create(emptyRegistryDeps());
        const counter = registry.forVendorModel("gpt-4o", { override: "heuristic" });
        assert.ok(counter instanceof HeuristicTokenCounter);
    });
});

describe("resolveTokenizerFamily", () => {
    const cases: Array<[string, string]> = [
        ["openai/claude-3-5-sonnet", "claude"],
        ["gemini-2.0-flash", "gemma"],
        ["gpt-4o-mini", "tiktoken"],
        ["gpt-5.2", "tiktoken"],
        ["gpt-6", "tiktoken"],
        ["my-custom/foo", "heuristic"],
        ["anthropic/claude-3-opus", "claude"],
        // 2026-12 收窄：已移除家族的模型名落 heuristic（cl100k 近似）。
        ["meta-llama/Llama-3-70b", "heuristic"],
        ["mistral-large", "heuristic"],
        ["qwen2.5-72b", "qwen2"],
        ["command-r-plus", "heuristic"],
        ["glm-4.6", "glm"],
        ["deepseek-chat", "deepseek"],
    ];

    for (const [model, expected] of cases) {
        it(`F1: ${model} → ${expected}`, () => {
            assert.equal(TokenizerFamilyResolver.resolve(model), expected);
        });
    }
});
