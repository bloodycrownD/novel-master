/**
 * 模型管理器行为测试（这一轮模型域重构后的新契约）：
 * - updateByParams 的改名 / 开关 / 改设置 / 恢复默认上下文窗口四种用法与报错；
 * - 同一服务商下模型重名（新增 + 改名）被拒，跨服务商同名与改回自身原名放行；
 * - queryValidModels 只收已启用模型、按「服务商展示名/模型名」排序；
 * - deleteById 删不存在的模型报 PROVIDER_NOT_FOUND；
 * - updateDefaultById 设为当前模型，关闭或不存在时拒绝。
 *
 * @module test/model/model-manager
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";
import { ModelSettings } from "../../src/api/model/provider/model-settings.js";
import type { ModelManager } from "../../src/internal/domain/manager/model/model.manager.js";
import type { ModelService } from "../../src/api/service/model/port/model.port.js";
import type { ProviderService } from "../../src/api/service/provider/port/provider.port.js";

novelMasterTestFixture();

let seq = 0;
function unique(label: string): string {
    seq += 1;
    return `${label}-${Date.now()}-${seq}`;
}

function setup(): {
    readonly ctx: ReturnType<typeof getNovelMasterTestContext>;
    readonly manager: ModelManager;
    readonly models: ModelService;
    readonly providers: ProviderService;
} {
    const ctx = getNovelMasterTestContext();
    const core = freshCore(ctx.conn);
    return {
        ctx,
        manager: getInternalRow("modelManager"),
        models: core.get("modelService"),
        providers: core.get("providerService"),
    };
}

async function createProvider(providers: ProviderService, displayName = unique("Provider")) {
    return unwrap(await providers.insert({
        protocol: "openai",
        baseUrl: "https://example.com/v1",
        displayName,
        apiKey: "sk-test",
    }));
}

async function createModel(manager: ModelManager, providerId: string, vendorModelId: string, modelName?: string) {
    return unwrap(await manager.insert({
        providerId,
        vendorModelId,
        ...(modelName === undefined ? {} : { modelName }),
    }));
}

describe("ModelManager updateByParams 四种用法", () => {
    it("改名：trim 后写入，未传字段保持不变（不传任何字段照旧返回原模型）", async () => {
        const { manager, providers } = setup();
        const provider = await createProvider(providers);
        const saved = await createModel(manager, provider.id, unique("vendor"), "Initial Name");

        const renamed = unwrap(await manager.updateByParams({
            savedModelId: saved.id,
            modelName: "  Renamed Name  ",
        }));
        assert.equal(renamed.modelName, "Renamed Name");
        assert.equal(renamed.enabled, true);
        assert.deepEqual(renamed.settings, saved.settings);

        const refetched = unwrap(await manager.queryById(saved.id));
        assert.equal(refetched?.modelName, "Renamed Name");
        assert.deepEqual(refetched?.settings, saved.settings);

        const unchanged = unwrap(await manager.updateByParams({ savedModelId: saved.id }));
        assert.equal(unchanged.modelName, "Renamed Name");
        assert.equal(unchanged.enabled, true);
        assert.deepEqual(unchanged.settings, saved.settings);
    });

    it("开关：enabled 开→关→开往返持久化", async () => {
        const { manager, providers } = setup();
        const provider = await createProvider(providers);
        const saved = await createModel(manager, provider.id, unique("vendor"), "Toggle Model");

        const off = unwrap(await manager.updateByParams({ savedModelId: saved.id, enabled: false }));
        assert.equal(off.enabled, false);
        assert.equal(off.modelName, "Toggle Model");
        assert.equal(unwrap(await manager.queryById(saved.id))?.enabled, false);

        const on = unwrap(await manager.updateByParams({ savedModelId: saved.id, enabled: true }));
        assert.equal(on.enabled, true);
        assert.equal(unwrap(await manager.queryById(saved.id))?.enabled, true);
    });

    it("改设置：settings patch 合并并持久化（窗口 / 计数模式 / 思考档位 / 采样）", async () => {
        const { manager, providers } = setup();
        const provider = await createProvider(providers);
        const saved = await createModel(manager, provider.id, unique("vendor"), "Settings Model");
        const sampling = {
            enabled: true,
            params: { protocol: "openai" as const, openai: { temperature: 0.2 } },
        };

        const updated = unwrap(await manager.updateByParams({
            savedModelId: saved.id,
            settings: {
                contextWindowTokens: 50_000,
                tokenCounterMode: "tiktoken",
                thinkingLevel: "low",
                sampling,
            },
        }));
        assert.equal(ModelSettings.contextWindowTokens(updated.settings), 50_000);
        assert.equal(ModelSettings.tokenCounterMode(updated.settings), "tiktoken");
        assert.equal(ModelSettings.thinkingLevel(updated.settings), "low");
        assert.deepEqual(ModelSettings.sampling(updated.settings), sampling);

        const refetched = unwrap(await manager.queryById(saved.id));
        assert.deepEqual(refetched?.settings, updated.settings);
    });

    it("恢复默认上下文窗口：resetContextWindow 按模型名取默认值，且优先于传入的窗口值", async () => {
        const { manager, providers } = setup();
        const provider = await createProvider(providers);
        const saved = await createModel(manager, provider.id, unique("claude-3-5-sonnet"), unique("claude"));
        unwrap(await manager.updateByParams({
            savedModelId: saved.id,
            settings: { contextWindowTokens: 12_345, thinkingLevel: "low" },
        }));

        const reset = unwrap(await manager.updateByParams({
            savedModelId: saved.id,
            resetContextWindow: true,
            settings: { contextWindowTokens: 1 },
        }));
        assert.equal(ModelSettings.contextWindowTokens(reset.settings), 200_000);
        assert.equal(ModelSettings.thinkingLevel(reset.settings), "low");
        assert.equal(
            ModelSettings.contextWindowTokens(unwrap(await manager.queryById(saved.id))!.settings),
            200_000,
        );
    });
});

describe("ModelManager updateByParams 报错", () => {
    it("模型不存在 → PROVIDER_NOT_FOUND", async () => {
        const { manager } = setup();
        const missing = "00000000-0000-4000-8000-000000000000";
        const error = unwrapErr(await manager.updateByParams({ savedModelId: missing, modelName: "Nope" }));
        assert.equal(error.key, "PROVIDER_NOT_FOUND");
        assert.equal(error.details?.modelId, missing);
    });

    it("空白 modelName → PROVIDER_INVALID_MODEL_NAME", async () => {
        const { manager, providers } = setup();
        const provider = await createProvider(providers);
        const saved = await createModel(manager, provider.id, unique("vendor"), "Blank Name");

        const error = unwrapErr(await manager.updateByParams({ savedModelId: saved.id, modelName: "   " }));
        assert.equal(error.key, "PROVIDER_INVALID_MODEL_NAME");
        assert.equal(error.details?.modelId, saved.id);
    });

    it("非法上下文窗口 / 计数模式 → PROVIDER_INVALID_ARGUMENT", async () => {
        const { manager, providers } = setup();
        const provider = await createProvider(providers);
        const saved = await createModel(manager, provider.id, unique("vendor"), "Invalid Settings");

        for (const contextWindowTokens of [0, -1, 1.5]) {
            const error = unwrapErr(await manager.updateByParams({
                savedModelId: saved.id,
                settings: { contextWindowTokens },
            }));
            assert.equal(error.key, "PROVIDER_INVALID_ARGUMENT");
            assert.equal(error.details?.modelId, saved.id);
            assert.equal(error.details?.providerId, provider.id);
        }

        const error = unwrapErr(await manager.updateByParams({
            savedModelId: saved.id,
            settings: { tokenCounterMode: "not-a-mode" as never },
        }));
        assert.equal(error.key, "PROVIDER_INVALID_ARGUMENT");
        assert.equal(error.details?.modelId, saved.id);
        assert.equal(error.details?.providerId, provider.id);

        // 失败不改已有行
        const refetched = unwrap(await manager.queryById(saved.id));
        assert.deepEqual(refetched?.settings, saved.settings);
    });

    it("改名撞同服务商下已有模型名 → PROVIDER_MODEL_NAME_DUPLICATE；改回自身原名放行", async () => {
        const { manager, providers } = setup();
        const provider = await createProvider(providers);
        const alpha = await createModel(manager, provider.id, unique("vendor-a"), "Alpha");
        const beta = await createModel(manager, provider.id, unique("vendor-b"), "Beta");

        const error = unwrapErr(await manager.updateByParams({
            savedModelId: beta.id,
            modelName: "  Alpha ",
        }));
        assert.equal(error.key, "PROVIDER_MODEL_NAME_DUPLICATE");
        assert.equal(error.details?.modelId, alpha.id);
        assert.equal(error.details?.providerId, provider.id);
        assert.equal(unwrap(await manager.queryById(beta.id))?.modelName, "Beta");

        const same = unwrap(await manager.updateByParams({ savedModelId: alpha.id, modelName: "Alpha" }));
        assert.equal(same.modelName, "Alpha");
    });
});

describe("ModelManager 同服务商下模型重名", () => {
    it("insert 同服务商同名被拒（默认名与显式名都算），不同服务商同名放行", async () => {
        const { manager, providers } = setup();
        const providerA = await createProvider(providers);
        const providerB = await createProvider(providers);
        const vendor = unique("shared-vendor");

        const first = await createModel(manager, providerA.id, vendor);
        const dupSameVendor = unwrapErr(await manager.insert({ providerId: providerA.id, vendorModelId: vendor }));
        assert.equal(dupSameVendor.key, "PROVIDER_MODEL_NAME_DUPLICATE");
        assert.equal(dupSameVendor.details?.modelId, first.id);
        assert.equal(dupSameVendor.details?.providerId, providerA.id);

        const dupExplicit = unwrapErr(await manager.insert({
            providerId: providerA.id,
            vendorModelId: unique("other-vendor"),
            modelName: first.modelName,
        }));
        assert.equal(dupExplicit.key, "PROVIDER_MODEL_NAME_DUPLICATE");
        assert.equal(dupExplicit.details?.modelId, first.id);

        const otherProvider = await createModel(manager, providerB.id, vendor, first.modelName);
        assert.notEqual(otherProvider.id, first.id);
        const underA = unwrap(await manager.queryByParams({ providerId: providerA.id }));
        assert.equal(underA.filter((model) => model.modelName === first.modelName).length, 1);
    });
});

describe("ModelManager queryValidModels", () => {
    it("只收已启用模型，行带 savedModelId 与「服务商展示名/模型名」，按显示名排序", async () => {
        const { manager, providers } = setup();
        const existing = unwrap(await manager.queryByParams({}));
        for (const model of existing) unwrap(await manager.deleteById(model.id));

        const tag = testIsolationSuffix();
        const nameA = `Alpha Provider ${tag}`;
        const nameB = `Beta Provider ${tag}`;
        const providerA = await createProvider(providers, nameA);
        const providerB = await createProvider(providers, nameB);

        const alpha = await createModel(manager, providerA.id, unique("alpha"), "alpha");
        const beta = await createModel(manager, providerA.id, unique("beta"), "beta");
        const hidden = await createModel(manager, providerA.id, unique("hidden"), "hidden");
        const gamma = await createModel(manager, providerB.id, unique("gamma"), "gamma");
        unwrap(await manager.updateByParams({ savedModelId: hidden.id, enabled: false }));

        const rows = unwrap(await manager.queryValidModels());
        assert.deepEqual(rows, [
            { savedModelId: alpha.id, label: `${nameA}/alpha` },
            { savedModelId: beta.id, label: `${nameA}/beta` },
            { savedModelId: gamma.id, label: `${nameB}/gamma` },
        ]);
    });
});

describe("ModelManager deleteById", () => {
    it("删不存在的模型报 PROVIDER_NOT_FOUND；删掉已有模型后再次删除同报", async () => {
        const { manager, providers } = setup();
        const missing = "00000000-0000-4000-8000-000000000000";
        const absent = unwrapErr(await manager.deleteById(missing));
        assert.equal(absent.key, "PROVIDER_NOT_FOUND");
        assert.equal(absent.details?.modelId, missing);

        const provider = await createProvider(providers);
        const saved = await createModel(manager, provider.id, unique("vendor"), "To Delete");
        unwrap(await manager.deleteById(saved.id));
        assert.equal(unwrap(await manager.queryById(saved.id)), null);

        const again = unwrapErr(await manager.deleteById(saved.id));
        assert.equal(again.key, "PROVIDER_NOT_FOUND");
        assert.equal(again.details?.modelId, saved.id);
    });
});

describe("ModelManager updateDefaultById", () => {
    it("启用模型设为当前模型，当前指针落库可读回", async () => {
        const { ctx, manager, providers } = setup();
        const provider = await createProvider(providers);
        const saved = await createModel(manager, provider.id, unique("vendor"), "Default Choice");
        unwrap(await ctx.state.resetCurrentModelId());

        unwrap(await manager.updateDefaultById(saved.id));
        assert.equal(unwrap(await ctx.state.getCurrentModelId()), saved.id);
        assert.equal(unwrap(await getInternalRow("persistentStateRepository").getCurrentModelId()), saved.id);
    });

    it("已关闭模型设为当前 → PROVIDER_MODEL_UNAVAILABLE，当前指针不变", async () => {
        const { ctx, manager, providers } = setup();
        const provider = await createProvider(providers);
        const saved = await createModel(manager, provider.id, unique("vendor"), "Closed Choice");
        unwrap(await manager.updateByParams({ savedModelId: saved.id, enabled: false }));
        unwrap(await ctx.state.resetCurrentModelId());

        const error = unwrapErr(await manager.updateDefaultById(saved.id));
        assert.equal(error.key, "PROVIDER_MODEL_UNAVAILABLE");
        assert.equal(error.details?.modelId, saved.id);
        assert.equal(error.details?.model_label, "Closed Choice");
        assert.equal(unwrap(await ctx.state.getCurrentModelId()), undefined);
    });

    it("不存在的模型设为当前 → PROVIDER_NOT_FOUND", async () => {
        const { ctx, manager } = setup();
        unwrap(await ctx.state.resetCurrentModelId());
        const missing = "00000000-0000-4000-8000-000000000000";

        const error = unwrapErr(await manager.updateDefaultById(missing));
        assert.equal(error.key, "PROVIDER_NOT_FOUND");
        assert.equal(error.details?.modelId, missing);
        assert.equal(unwrap(await ctx.state.getCurrentModelId()), undefined);
    });
});
