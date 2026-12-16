import {  unwrap, unwrapErr, rejectsErr  } from "../helpers/result-unwrap.js";
import {  describe, it, mock  } from "node:test";
import assert from "node:assert/strict";
import {  randomUUID  } from "node:crypto";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteProviderRepository  } from "../../src/internal/domain/repository/provider/impl/sqlite-provider.repository.js";
import {  SqliteSavedModelRepository  } from "../../src/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  BUILTIN_PROVIDER_UUID_OPENAI, BUILTIN_PROVIDER_UUID_OPENCODE  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  SavedModel  } from "../../src/api/model/provider/saved-model.js";
import type { SecretStore } from "../../src/api/driver/sksp.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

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

describe("ProviderService", () => {
    it("lists opencode with apiKey set via builtin default", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const list = unwrap(await providers.list());
        const opencode = list.find((p) => p.id === BUILTIN_PROVIDER_UUID_OPENCODE);
        assert.ok(opencode);
        assert.equal(opencode.builtinKey, "opencode");
        assert.equal(opencode.apiKeyStatus, "set");
    });

    it("T-PI3：create 不传 id → UUID；缺/空白 displayName → 错误", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const created = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "自定义网关",
            apiKey: "k",
        }));
        assert.match(created.id, /^[0-9a-f-]{36}$/i);
        assert.equal(created.displayName, "自定义网关");
        assert.equal(created.builtinKey, null);

        await rejectsErr(
            () =>
                providers.create({
                    protocol: "openai",
                    baseUrl: "https://example.com/v1",
                    displayName: "   ",
                }),
            (e) => AppErrorOps.is(e, "PROVIDER_INVALID_ARGUMENT"),
        );
    });

    it("T-PI4：edit 清空 displayName → 错误；改名后模型主文案前缀更新", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const provider = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "旧名称",
            apiKey: "k",
        }));
        const saved = unwrap(await bundle.save(provider.id, "m1"));
        assert.equal(SavedModel.displayName(saved, provider.displayName), "旧名称/m1");

        await rejectsErr(
            () => providers.edit(provider.id, { displayName: "  " }),
            (e) => AppErrorOps.is(e, "PROVIDER_INVALID_ARGUMENT"),
        );

        const renamed = unwrap(await providers.edit(provider.id, {
            displayName: "新名称",
        }));
        assert.equal(
            SavedModel.displayName(saved, renamed.displayName),
            "新名称/m1",
        );
    });

    it("T-PI5：内置不可删、不可改 protocol", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        await rejectsErr(
            () =>
                providers.edit(BUILTIN_PROVIDER_UUID_OPENAI, {
                    protocol: "gemini",
                }),
            (e) => AppErrorOps.is(e, "PROVIDER_BUILTIN_PROVIDER"),
        );
        await rejectsErr(
            () => providers.delete(BUILTIN_PROVIDER_UUID_OPENAI),
            (e) => AppErrorOps.is(e, "PROVIDER_BUILTIN_PROVIDER"),
        );
    });

    it("model request fails when not saved", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        await rejectsErr(
            () =>
                modelRequests.request(
                    "00000000-0000-4000-8000-000000000000",
                    "hi",
                ),
            (e) => AppErrorOps.is(e, "PROVIDER_MODEL_NOT_SAVED"),
        );
    });

    it("delete custom provider removes secret ref", async () => {
        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const core = freshCore(ctx.conn);
        core.register("secretStore", secrets);
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const created = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "tmpgw",
            apiKey: "gw-secret",
        }));
        assert.equal(await secrets.has(`provider/${created.id}/apiKey`), true);
        unwrap(await providers.delete(created.id));
        assert.equal(await secrets.has(`provider/${created.id}/apiKey`), false);
    });

    it("delete provider 时其下被会话引用的 saved model 一并级联删除（静态门禁已拆）", async () => {
        // 原断言「被会话引用 ⇒ 拒绝删除（SAVED_MODEL_IN_USE）」已被静态门禁
        // 拆除取代：引用扫描门禁退役，引用了已删模型的位置在运行到要用它时
        // 报 PROVIDER_MODEL_UNAVAILABLE。本条改写为「删除成功、级联清干净」。
        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const core = freshCore(ctx.conn);
        core.register("secretStore", secrets);
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const created = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "guardgw" + testIsolationSuffix(),
            apiKey: "guard-secret",
        }));
        const saved = unwrap(await bundle.save(created.id, "guard-model"));
        const project = unwrap(await ctx.projects.create(`proj-guard-${Date.now()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.sessions.updateSessionAgentConfig(session.id, {
            agentId: `agent-guard-${randomUUID()}`,
            modelId: saved.id,
        }));

        unwrap(await providers.delete(created.id));
        // 级联：provider 删除后走 repo 层直查（savedList 会因 provider 不存在报 NOT_FOUND）。
        const still = unwrap(await new SqliteSavedModelRepository(ctx.conn).findById(saved.id));
        assert.equal(
            still,
            null,
            "删除后模型应被级联抹掉",
        );
        assert.equal(await secrets.has(`provider/${created.id}/apiKey`), false);
    });

    it("delete provider 仅被 currentModelId 引用时成功（软指针不阻断）", async () => {
        // currentModelId 是软指针，从来不是删除阻断条件（原「SAVED_MODEL_IN_USE
        // 过滤的另一半」正向断言，门禁拆除后行为不变）。
        // ⚠️ 契约另一半在调用方：cli / desktop / mobile 都在 delete **之前**判归属、
        // delete 成功**之后**才 resetCurrentModelId。服务层自己不清这条软指针。
        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const core = freshCore(ctx.conn);
        core.register("secretStore", secrets);
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const created = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "softgw" + testIsolationSuffix(),
            apiKey: "soft-secret",
        }));
        const saved = unwrap(await bundle.save(created.id, "soft-model"));
        await ctx.state.setCurrentModelId(saved.id);

        // 不抛 SAVED_MODEL_IN_USE —— 只有 currentModelId 引用
        unwrap(await providers.delete(created.id));

        const still = unwrap(await new SqliteSavedModelRepository(
            ctx.conn
        ).findById(saved.id));
        assert.equal(
            still,
            null,
            "放行后模型应被级联抹掉",
        );
        assert.equal(await secrets.has(`provider/${created.id}/apiKey`), false);
        // 服务层刻意不动软指针（清它的是三个调用方，见文件头契约注记）
        assert.equal(
            unwrap(await ctx.state.getCurrentModelId()),
            saved.id,
            "ProviderManager 不负责清 currentModelId 软指针",
        );
        await ctx.state.resetCurrentModelId();
    });

    it("delete removes secret at default ref when secretRef is null", async () => {
        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const core = freshCore(ctx.conn);
        core.register("secretStore", secrets);
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const displayName = "orphan" + testIsolationSuffix();
        const created = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName,
        }));
        await secrets.set(`provider/${created.id}/apiKey`, "orphan-secret");
        assert.equal(await secrets.has(`provider/${created.id}/apiKey`), true);
        unwrap(await providers.delete(created.id));
        assert.equal(await secrets.has(`provider/${created.id}/apiKey`), false);
    });

    it("edit with empty apiKey clears stored secret", async () => {
        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const core = freshCore(ctx.conn);
        core.register("secretStore", secrets);
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const created = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "clearkey" + testIsolationSuffix(),
            apiKey: "to-clear",
        }));
        assert.equal(await secrets.has(`provider/${created.id}/apiKey`), true);
        await providers.edit(created.id, { apiKey: "" });
        assert.equal(await secrets.has(`provider/${created.id}/apiKey`), false);
        const row = unwrap(await providers.get(created.id));
        assert.equal(row.secretRef, null);
    });

    // T-SC2（S-1 迁移）：create 的 secretStore.set → providers.insert 走 CoordinatedWrite 后，
    // providers.insert 抛错时必须逆序回滚——删掉刚写的 secret，不留半套凭据。
    it("T-SC2：create 写 secretStore 后 providers.insert 失败 → 不留半套凭据", async () => {
        const ctx = getNovelMasterTestContext();
        // 自建一个可枚举的 secretStore，方便断言“没有半套凭据残留”
        const secretMap = new Map<string, string>();
        const secrets: SecretStore = {
            async get(ref) {
                return secretMap.get(ref) ?? null;
            },
            async has(ref) {
                return secretMap.has(ref);
            },
            async set(ref, plain) {
                secretMap.set(ref, plain);
            },
            async delete(ref) {
                return secretMap.delete(ref);
            },
        };
        const core = freshCore(ctx.conn);
        // bundle 已不再出厂仓储（§4.1）；对象装配后 ProviderManager 依赖改类内取值
        // 属性（providers 仓储经内部行 repos 按类取、secretStore 是条目行），故障
        // 注入改成登记假 repos 行：只对 SqliteProviderRepository 吐「insert 抛错」
        // 的仓储，其余仓储透传真 repos 行（di 方案「测试」节：登记假件后取行）。
        const realProvidersRepo = new SqliteProviderRepository(ctx.conn);
        // 包一层让 insert 抛错，模拟中间步骤失败
        const failingProvidersRepo = Object.create(realProvidersRepo) as typeof realProvidersRepo;
        failingProvidersRepo.insert = async () => {
            throw new Error("insert boom");
        };
        const realRepos = getInternalRow("repos");
        registerInternalRow("repos", {
            get: (ctor, ...rest) =>
                (ctor === SqliteProviderRepository && rest.length === 0
                    ? failingProvidersRepo
                    : realRepos.get(ctor, ...rest)) as never,
        } as never);
        core.register("secretStore", secrets);
        const service = core.get("providerService");

        // error-matrix-final R1：CoordinatedWrite 未知异常转 INFRA_UNEXPECTED_ERROR（cause 透传）。
        const sc2 = unwrapErr(
            await service.create({
                protocol: "openai",
                baseUrl: "https://example.com/v1",
                displayName: "sc2gw",
                apiKey: "half-cred",
            }),
        );
        assert.equal(sc2.key, "INFRA_UNEXPECTED_ERROR");
        assert.match((sc2.cause as Error).message, /insert boom/);

        // 不留半套凭据：secretStore 里不应残留任何含 half-cred 的条目
        const leftoverValues = [...secretMap.values()].filter((v) =>
            v.includes("half-cred"),
        );
        assert.deepEqual(
            leftoverValues,
            [],
            "providers.insert 失败后 secretStore 不应残留刚写的 apiKey",
        );
        // providers 表也不应有半套行（displayName sc2gw）
        const listed = await realProvidersRepo.list();
        assert.ok(
            listed.ok && listed.value.every((p) => p.displayName !== "sc2gw"),
            "providers 表不应残留失败的半套行",
        );
    });

    it("delete provider clears nm-model-suggestions KKV after fetch", async () => {
        const fetchFn = mock.fn(async () => {
            return new Response(
                JSON.stringify({
                    data: [{ id: "gpt-4o" }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: async () => undefined });

        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const kkv = freshCore(ctx.conn).get("kkvService");
        const core = freshCore(ctx.conn);
        core.register("secretStore", secrets);
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const created = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "custom",
            apiKey: "sk-test",
        }));

        await bundle.fetch(created.id);
        const keysBefore = await kkv.listKeys("nm-model-suggestions");
        assert.ok(keysBefore.includes(created.id));

        unwrap(await providers.delete(created.id));
        const keysAfter = await kkv.listKeys("nm-model-suggestions");
        assert.ok(!keysAfter.includes(created.id));
        TransportRegistry.clear();
    });
});
