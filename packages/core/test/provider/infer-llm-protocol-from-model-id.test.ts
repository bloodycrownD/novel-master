import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  LlmProtocol  } from "../../src/internal/domain/manager/provider/infer-llm-protocol-from-model-id.manager.js";
import {  BUILTIN_KEY_TO_UUID, BUILTIN_PROVIDER_UUID_OPENAI  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  SqliteSavedModelRepository  } from "../../src/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import {  SqliteProviderRepository  } from "../../src/internal/domain/repo/provider/impl/sqlite-provider.repository.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";

function memorySecretStore(): SecretStore {
    const map = new Map<string, string>();
    return {
        async get(ref) {
            return map.get(ref) ?? null;
        },
        async has(ref) {
            return map.has(ref);
        },
        async set(ref, plain) {
            map.set(ref, plain);
        },
        async delete(ref) {
            return map.delete(ref);
        },
    };
}

novelMasterTestFixture();

describe("inferLlmProtocolFromSavedModelId", () => {
    const cases: Array<{ key: string; vendorModelId: string; expected: string }> = [
        { key: "openai", vendorModelId: "gpt-4o", expected: "openai" },
        {
            key: "anthropic",
            vendorModelId: "claude-3-5-sonnet-20241022",
            expected: "anthropic",
        },
        { key: "google", vendorModelId: "gemini-2.0-flash", expected: "gemini" },
        {
            key: "openrouter",
            vendorModelId: "meta-llama/llama-3-70b-instruct",
            expected: "openai",
        },
        { key: "opencode", vendorModelId: "big-pickle", expected: "openai" },
    ];

    for (const { key, vendorModelId, expected } of cases) {
        it(`maps builtin ${key}/${vendorModelId} -> ${expected}`, async () => {
            const ctx = getNovelMasterTestContext();
            const core = freshCore(ctx.conn);
            core.register("secretStore", memorySecretStore());
            const bundle = core.get("providerBundle");
            const providerId = BUILTIN_KEY_TO_UUID[key]!;
            const saved = unwrap(await bundle.providerModels.save(providerId, vendorModelId));
            // 仓储不再出厂（spec §4.1）：直连仓储喂给内部管理器的 Pick<…, "findById"> 形参。
            assert.equal(
                await LlmProtocol.fromSavedModelId(saved.id, new SqliteSavedModelRepository(ctx.conn)),
                expected,
            );
        });
    }

    it("T-PI5b：providerId 为固定内置 UUID 时仍解析到正确 protocol", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerBundle");
        const saved = unwrap(await bundle.providerModels.save(
            BUILTIN_PROVIDER_UUID_OPENAI,
            "gpt-4o",
        ));
        assert.equal(
            await LlmProtocol.fromSavedModelId(saved.id, new SqliteSavedModelRepository(ctx.conn)),
            "openai",
        );
    });

    it("自定义无 builtin_key 时须传入 providers 才走行上 protocol", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerBundle");
        const created = unwrap(await bundle.providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "custom-gateway",
            apiKey: "k",
        }));
        const saved = unwrap(await bundle.providerModels.save(created.id, "some-model"));
        assert.equal(
            await LlmProtocol.fromSavedModelId(saved.id, new SqliteSavedModelRepository(ctx.conn)),
            "anthropic",
        );
        assert.equal(
            await LlmProtocol.fromSavedModelId(
                saved.id,
                new SqliteSavedModelRepository(ctx.conn),
                new SqliteProviderRepository(ctx.conn),
            ),
            "openai",
        );
    });

    it("missing saved model id falls back to anthropic", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerBundle");
        assert.equal(
            await LlmProtocol.fromSavedModelId(
                "00000000-0000-4000-8000-000000000000",
                new SqliteSavedModelRepository(ctx.conn),
            ),
            "anthropic",
        );
    });
});
