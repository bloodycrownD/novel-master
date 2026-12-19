import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  DEFAULT_LLM_PROTOCOL, type LlmProtocolKind  } from "../../src/api/model/llm/index.js";
import {  BUILTIN_KEY_TO_UUID, BUILTIN_PROVIDER_UUID_OPENAI  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("LlmProtocolManager.fromModelId", () => {
    const cases: Array<{ key: string; vendorModelId: string; expected: LlmProtocolKind }> = [
        { key: "openai", vendorModelId: "gpt-4o", expected: "openai" },
        { key: "anthropic", vendorModelId: "claude-3-5-sonnet-20241022", expected: "anthropic" },
        { key: "google", vendorModelId: "gemini-2.0-flash", expected: "gemini" },
        { key: "openrouter", vendorModelId: "meta-llama/llama-3-70b-instruct", expected: "openai" },
        { key: "opencode", vendorModelId: "big-pickle", expected: "openai" },
    ];

    for (const { key, vendorModelId, expected } of cases) {
        it(`uses provider row protocol for builtin ${key}/${vendorModelId} -> ${expected}`, async () => {
            const ctx = getNovelMasterTestContext();
            const core = freshCore(ctx.conn);
            const models = core.get("modelService");
            const providerId = BUILTIN_KEY_TO_UUID[key]!;
            const saved = unwrap(await models.insert({ providerId, vendorModelId }));
            assert.equal(await core.get("llmProtocolManager").fromModelId(saved.id), expected);
        });
    }

    it("uses custom provider row protocol instead of vendor-model-name inference", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const models = core.get("modelService");
        const providers = core.get("providerService");
        const created = unwrap(await providers.insert({
            protocol: "gemini",
            baseUrl: "https://example.com/v1",
            displayName: `custom-gateway-${testIsolationSuffix()}`,
            apiKey: "k",
        }));
        // 名字看着像 OpenAI 模型，但协议只认服务商行上登记的 gemini。
        const saved = unwrap(await models.insert({
            providerId: created.id,
            vendorModelId: `gpt-4o-${testIsolationSuffix()}`,
        }));
        assert.equal(await core.get("llmProtocolManager").fromModelId(saved.id), "gemini");
    });

    it("falls back to DEFAULT_LLM_PROTOCOL when model or provider is missing", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        assert.equal(
            await core.get("llmProtocolManager").fromModelId("00000000-0000-4000-8000-000000000000"),
            DEFAULT_LLM_PROTOCOL,
        );
        assert.equal(DEFAULT_LLM_PROTOCOL, "openai");

        const models = core.get("modelService");
        const providers = core.get("providerService");
        const created = unwrap(await providers.insert({
            protocol: "anthropic",
            baseUrl: "https://example.com/v1",
            displayName: `gone-${testIsolationSuffix()}`,
            apiKey: "k",
        }));
        const saved = unwrap(await models.insert({ providerId: created.id, vendorModelId: "some-model" }));
        unwrap(await providers.deleteById(created.id));
        assert.equal(await core.get("llmProtocolManager").fromModelId(saved.id), DEFAULT_LLM_PROTOCOL);
    });

    it("builtin openai provider id resolves to its registered protocol", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const models = core.get("modelService");
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: `gpt-4o-${testIsolationSuffix()}`,
        }));
        assert.equal(await core.get("llmProtocolManager").fromModelId(saved.id), "openai");
    });
});
