import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  LlmProtocol  } from "../../src/internal/domain/manager/provider/infer-llm-protocol-from-model-id.manager.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";

// di 测试改道（对象装配方案「测试」节）：LlmProtocol 补成类登记内部行 llmProtocol，静态调用改取行后调实例方法
//（仓储改经 repos 行自取，fromSavedModelId 只收 savedModelId 数据参数）；providerBundle 行已删，改取 providerModels 短名真行。
const llmProtocol: LlmProtocol = getInternalRow("llmProtocol");
import {  BUILTIN_KEY_TO_UUID, BUILTIN_PROVIDER_UUID_OPENAI  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  SqliteSavedModelRepository  } from "../../src/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import {  SqliteProviderRepository  } from "../../src/internal/domain/repository/provider/impl/sqlite-provider.repository.js";
import type { SecretStore } from "../../src/api/driver/sksp.js";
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
            const bundle = core.get("providerModelService");
            const providerId = BUILTIN_KEY_TO_UUID[key]!;
            const saved = unwrap(await bundle.save(providerId, vendorModelId));
            // 仓储不再出厂（spec §4.1）：直连仓储喂给内部管理器的 Pick<…, "findById"> 形参。
            assert.equal(
                await llmProtocol.fromSavedModelId(saved.id),
                expected,
            );
        });
    }

    it("T-PI5b：providerId 为固定内置 UUID 时仍解析到正确 protocol", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
        const saved = unwrap(await bundle.save(
            BUILTIN_PROVIDER_UUID_OPENAI,
            "gpt-4o",
        ));
        assert.equal(
            await llmProtocol.fromSavedModelId(saved.id),
            "openai",
        );
    });

    it("自定义无 builtin_key：行在走行上 protocol，行被删走 anthropic 兜底", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
        // 对象装配后服务的 providers 读口收进内部行（di 测试改道：经 getInternalRow 取行建/删自定义服务商）。
        const providers = getInternalRow("providerManager");
        const created = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "custom-gateway",
            apiKey: "k",
        }));
        const saved = unwrap(await bundle.save(created.id, "some-model"));
        // 自定义行存在：走行上 protocol（旧签名的 providers 参数已随对象装配改成
        // 类内取件，fromSavedModelId 只收 savedModelId，「不传 providers」的分支
        // 不复存在——它的兜底语义由本用例后半段「行被删」承接）。
        assert.equal(
            await llmProtocol.fromSavedModelId(saved.id),
            "openai",
        );
        // provider 行没了（自定义 providerId 查不到）：兜底 anthropic。
        const removed = await providers.delete(created.id);
        assert.ok(removed.ok, `providers.delete failed: ${removed.ok ? "" : removed.error.detail}`);
        assert.equal(
            await llmProtocol.fromSavedModelId(
                saved.id),
            "anthropic",
        );
    });

    it("missing saved model id falls back to anthropic", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
        assert.equal(
            await llmProtocol.fromSavedModelId(
                "00000000-0000-4000-8000-000000000000"),
            "anthropic",
        );
    });
});
