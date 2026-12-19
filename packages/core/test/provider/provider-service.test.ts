import {  unwrap, unwrapErr, rejectsErr  } from "../helpers/result-unwrap.js";
import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  randomUUID  } from "node:crypto";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteModelRepository  } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import {  SqliteProviderRepository  } from "../../src/internal/domain/repository/provider/impl/sqlite-provider.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  AppError, AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  BUILTIN_PROVIDER_UUID_OPENAI, BUILTIN_PROVIDER_UUID_OPENCODE  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  Model  } from "../../src/api/model/provider/model.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("ProviderService", () => {
    it("lists opencode with apiKey set via builtin default", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const providers = core.get("providerService");
        const list = unwrap(await providers.queryAll());
        const opencode = list.find((p) => p.id === BUILTIN_PROVIDER_UUID_OPENCODE);
        assert.ok(opencode);
        assert.equal(opencode.builtinKey, "opencode");
        assert.equal(opencode.apiKeyStatus, "set");
    });

    it("T-PI3：insert 不传 id → UUID；缺/空白 displayName → 错误", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const providers = core.get("providerService");
        const created = unwrap(await providers.insert({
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
                providers.insert({
                    protocol: "openai",
                    baseUrl: "https://example.com/v1",
                    displayName: "   ",
                }),
            (e) => AppErrorOps.is(e, "PROVIDER_INVALID_ARGUMENT"),
        );
    });

    it("T-PI4：update 清空 displayName → 错误；改名后模型主文案前缀更新", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const models = core.get("modelService");
        const providers = core.get("providerService");
        const provider = unwrap(await providers.insert({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "旧名称",
            apiKey: "k",
        }));
        const saved = unwrap(await models.insert({ providerId: provider.id, vendorModelId: "m1" }));
        assert.equal(Model.displayName(saved, provider.displayName), "旧名称/m1");

        await rejectsErr(
            () => providers.update({ id: provider.id, displayName: "  " }),
            (e) => AppErrorOps.is(e, "PROVIDER_INVALID_ARGUMENT"),
        );

        unwrap(await providers.update({ id: provider.id, displayName: "新名称" }));
        const renamed = unwrap(await providers.queryById(provider.id));
        assert.equal(
            Model.displayName(saved, renamed.displayName),
            "新名称/m1",
        );
    });

    it("T-PI5：内置不可删、不可改 protocol", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const providers = core.get("providerService");
        await rejectsErr(
            () => providers.update({ id: BUILTIN_PROVIDER_UUID_OPENAI, protocol: "gemini" }),
            (e) => AppErrorOps.is(e, "PROVIDER_BUILTIN_PROVIDER"),
        );
        await rejectsErr(
            () => providers.deleteById(BUILTIN_PROVIDER_UUID_OPENAI),
            (e) => AppErrorOps.is(e, "PROVIDER_BUILTIN_PROVIDER"),
        );
    });

    it("model request fails when not saved", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const modelRequests = core.get("modelRequestService");
        const outcome = await modelRequests.request({
            savedModelId: "00000000-0000-4000-8000-000000000000",
            messages: [],
        }).result;
        assert.equal(outcome.kind, "failed");
        if (outcome.kind === "failed") {
            assert.ok(AppErrorOps.is(outcome.error, "PROVIDER_MODEL_NOT_SAVED"));
        }
    });

    it("delete custom provider removes stored secret", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const providers = core.get("providerService");
        const created = unwrap(await providers.insert({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: `tmpgw-${testIsolationSuffix()}`,
            apiKey: "gw-secret",
        }));
        const secretManager = getInternalRow("secretManager");
        assert.equal(unwrap(await secretManager.queryByRef(`provider/${created.id}/apiKey`)), "gw-secret");
        unwrap(await providers.deleteById(created.id));
        assert.equal(unwrap(await secretManager.queryByRef(`provider/${created.id}/apiKey`)), null);
    });

    it("delete provider 时其下被会话引用的 model 一并级联删除（静态门禁已拆）", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const models = core.get("modelService");
        const providers = core.get("providerService");
        const created = unwrap(await providers.insert({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: `guardgw-${testIsolationSuffix()}`,
            apiKey: "guard-secret",
        }));
        const saved = unwrap(await models.insert({ providerId: created.id, vendorModelId: "guard-model" }));
        const project = unwrap(await ctx.projects.create(`proj-guard-${Date.now()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.sessions.setSessionAgentConfig(session.id, {
            agentId: `agent-guard-${randomUUID()}`,
            modelId: saved.id,
        }));

        unwrap(await providers.deleteById(created.id));
        const still = unwrap(await new SqliteModelRepository(new TdbcTemplate(ctx.conn)).queryById({ id: saved.id }));
        assert.equal(still, null, "删除后模型应被级联抹掉");
        assert.equal(unwrap(await getInternalRow("secretManager").queryByRef(`provider/${created.id}/apiKey`)), null);
    });

    it("delete provider 仅被 currentModelId 引用时成功（软指针不阻断）", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const models = core.get("modelService");
        const providers = core.get("providerService");
        const created = unwrap(await providers.insert({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: `softgw-${testIsolationSuffix()}`,
            apiKey: "soft-secret",
        }));
        const saved = unwrap(await models.insert({ providerId: created.id, vendorModelId: "soft-model" }));
        await ctx.state.setCurrentModelId(saved.id);
        unwrap(await providers.deleteById(created.id));
        const still = unwrap(await new SqliteModelRepository(new TdbcTemplate(ctx.conn)).queryById({ id: saved.id }));
        assert.equal(still, null, "放行后模型应被级联抹掉");
        assert.equal(unwrap(await getInternalRow("secretManager").queryByRef(`provider/${created.id}/apiKey`)), null);
        assert.equal(
            unwrap(await ctx.state.getCurrentModelId()),
            saved.id,
            "ProviderManager 不负责清 currentModelId 软指针",
        );
        await ctx.state.resetCurrentModelId();
    });

    it("delete removes stored secret at default ref even when created without apiKey", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const providers = core.get("providerService");
        const created = unwrap(await providers.insert({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: `orphan-${testIsolationSuffix()}`,
        }));
        const secretManager = getInternalRow("secretManager");
        const ref = `provider/${created.id}/apiKey`;
        unwrap(await secretManager.insertByRef(ref, "orphan-secret"));
        assert.equal(unwrap(await secretManager.queryByRef(ref)), "orphan-secret");
        unwrap(await providers.deleteById(created.id));
        assert.equal(unwrap(await secretManager.queryByRef(ref)), null);
    });

    it("update with empty apiKey clears stored secret", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const providers = core.get("providerService");
        const created = unwrap(await providers.insert({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: `clearkey-${testIsolationSuffix()}`,
            apiKey: "to-clear",
        }));
        assert.equal(unwrap(await providers.queryApiKeyByProviderId(created.id)), "to-clear");
        unwrap(await providers.update({ id: created.id, apiKey: "" }));
        assert.equal(unwrap(await providers.queryApiKeyByProviderId(created.id)), null);
    });

    it("T-SC2：insert 写 secret 后 provider 写入失败 → 事务回滚不留半套凭据", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        const rowsBefore = await ctx.conn.query<{ ref: string }>("SELECT ref FROM secret WHERE ref LIKE 'provider/%' ORDER BY ref");
        const proto = SqliteProviderRepository.prototype;
        const originalInsert = proto.insert;
        proto.insert = async () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "insert boom" }));
        try {
            const service = core.get("providerService");
            const failed = await service.insert({
                protocol: "openai",
                baseUrl: "https://example.com/v1",
                displayName: "sc2gw",
                apiKey: "half-cred",
            });
            assert.equal(failed.ok, false);
            if (!failed.ok) {
                assert.equal(failed.error.key, "INFRA_UNEXPECTED_ERROR");
            }
        } finally {
            proto.insert = originalInsert;
        }
        const rowsAfter = await ctx.conn.query<{ ref: string }>("SELECT ref FROM secret WHERE ref LIKE 'provider/%' ORDER BY ref");
        assert.deepEqual(rowsAfter.map((r) => r.ref), rowsBefore.map((r) => r.ref), "insert 失败后 secret 表不应残留半套凭据");
    });
});
