import type { ZodType } from "zod";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
function decode<T>(raw: unknown, schema: ZodType<T>): T {
    return unwrap(SerializationDecode.decode(raw, schema));
}
import {  describe, it, mock  } from "node:test";
import assert from "node:assert/strict";
import {  randomUUID  } from "node:crypto";
import {  SerializationDecode  } from "../../src/api/common/serialization/serialization-decode.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  agentDefinitionSchema  } from "../../src/internal/domain/model/agent/agent-definition.schema.js";
import {  ModelDisplayName  } from "../../src/api/model/provider/format-model-display-name.js";
import {  Model  } from "../../src/api/model/provider/model.js";
import {  BUILTIN_PROVIDER_UUID_OPENAI  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  ModelSettings  } from "../../src/api/model/provider/model-settings.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import {  SqliteProjectRepository  } from "../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";

novelMasterTestFixture();

let seq = 0;
function uniqueVendor(name: string): string {
    seq += 1;
    return `${name}-${Date.now()}-${seq}`;
}

function modelServiceOf() {
    const ctx = getNovelMasterTestContext();
    const core = freshCore(ctx.conn);
    return { ctx, core, models: core.get("modelService") };
}

describe("ModelService fetch", () => {
    it("fetchByProviderId returns models from listModels response without persisting", async () => {
        const fetchFn = mock.fn(async () => {
            return new Response(
                JSON.stringify({ data: [{ id: "gpt-4o" }, { id: "gpt-4o-mini" }] }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: async () => undefined });

        const { core, models } = modelServiceOf();
        unwrap(await core.get("providerService").update({ id: BUILTIN_PROVIDER_UUID_OPENAI, apiKey: "sk-test" }));
        const fetched = unwrap(await (await models.fetchByProviderId(BUILTIN_PROVIDER_UUID_OPENAI)).result);
        assert.equal(fetched.length, 2);
        assert.ok(fetched.some((m) => m.vendorModelId === "gpt-4o"));
        assert.ok(fetched.some((m) => m.vendorModelId === "gpt-4o-mini"));
        const saved = unwrap(await models.queryByParams({ providerId: BUILTIN_PROVIDER_UUID_OPENAI }));
        assert.equal(saved.length, 0);
        TransportRegistry.clear();
    });

    it("normalizes prefixed vendor ids when saving fetched models", async () => {
        const { core, models } = modelServiceOf();
        const providers = core.get("providerService");
        const zhipu = unwrap(await providers.insert({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: `智谱-${Date.now()}`,
            apiKey: "sk-test",
        }));
        const fetchFn = mock.fn(async () => {
            return new Response(
                JSON.stringify({ data: [{ id: `${zhipu.id}/glm-4-flash` }] }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: async () => undefined });

        const fetched = unwrap(await (await models.fetchByProviderId(zhipu.id)).result);
        const saved = unwrap(await models.insert({
            providerId: zhipu.id,
            vendorModelId: fetched[0]!.vendorModelId,
        }));
        const list = unwrap(await models.queryByParams({ providerId: zhipu.id }));
        assert.equal(list.length, 1);
        assert.equal(saved.vendorModelId, "glm-4-flash");
        assert.equal(saved.modelName, "glm-4-flash");
        assert.equal(
            Model.displayName(saved, zhipu.displayName),
            ModelDisplayName.format(zhipu.displayName, "glm-4-flash"),
        );
        TransportRegistry.clear();
    });
});

describe("ModelService settings", () => {
    it("insert claude-3-5 gets contextWindowTokens 200_000", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("claude-3-5-sonnet"),
        }));
        assert.equal(ModelSettings.contextWindowTokens(saved.settings), 200_000);
    });

    it("insert unknown model gets contextWindowTokens 256_000", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("unknown-model"),
        }));
        assert.equal(ModelSettings.contextWindowTokens(saved.settings), 256_000);
    });

    it("updateByParams rejects non-positive contextWindowTokens", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("manual-model"),
        }));
        await rejectsErr(
            () => models.updateByParams({ savedModelId: saved.id, settings: { contextWindowTokens: 0 } }),
            (e) => assert.ok(AppErrorOps.is(e, "PROVIDER_INVALID_ARGUMENT")),
        );
    });

    it("new saved model defaults tokenCounterMode to auto and thinkingLevel to high", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        assert.equal(ModelSettings.tokenCounterMode(saved.settings), "auto");
        assert.equal(ModelSettings.thinkingLevel(saved.settings), "high");
    });

    it("updateByParams persists tokenCounterMode round-trip", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        const updated = unwrap(await models.updateByParams({
            savedModelId: saved.id,
            settings: { tokenCounterMode: "tiktoken" },
        }));
        assert.equal(ModelSettings.tokenCounterMode(updated.settings), "tiktoken");
        const refetched = unwrap(await models.queryById(saved.id));
        assert.ok(refetched != null);
        assert.equal(ModelSettings.tokenCounterMode(refetched.settings), "tiktoken");
    });

    it("queryById returns null for unknown saved model id", async () => {
        const { models } = modelServiceOf();
        assert.equal(
            unwrap(await models.queryById("00000000-0000-4000-8000-000000000000")),
            null,
        );
    });

    it("updateByParams rejects invalid tokenCounterMode", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        await rejectsErr(
            () => models.updateByParams({
                savedModelId: saved.id,
                settings: { tokenCounterMode: "not-a-mode" as "auto" },
            }),
            (e) => assert.ok(AppErrorOps.is(e, "PROVIDER_INVALID_ARGUMENT")),
        );
    });

    it("updateByParams 持久化 thinkingLevel 为 v2 JSON", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        const updated = unwrap(await models.updateByParams({
            savedModelId: saved.id,
            settings: { thinkingLevel: "high" },
        }));
        assert.equal(updated.settings.generation.thinkingLevel, "high");
        assert.equal(updated.settings.schemaVersion, 2);
        const refetched = unwrap(await models.queryById(saved.id));
        assert.ok(refetched != null);
        assert.equal(refetched.settings.generation.thinkingLevel, "high");
        assert.equal(refetched.settings.schemaVersion, 2);
    });
});

describe("ModelService multi-preset（T-SM5/T-SM6）", () => {
    it("同 provider+vendor 可 insert 两行且 settings 独立", async () => {
        const { models } = modelServiceOf();
        const vendor = uniqueVendor("gpt-4o");
        const a = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: vendor,
            modelName: `preset-a-${Date.now()}`,
        }));
        const b = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: vendor,
            modelName: `preset-b-${Date.now()}`,
        }));
        assert.notEqual(a.id, b.id);
        assert.equal(a.vendorModelId, b.vendorModelId);
        unwrap(await models.updateByParams({ savedModelId: a.id, settings: { thinkingLevel: "low" } }));
        unwrap(await models.updateByParams({ savedModelId: b.id, settings: { thinkingLevel: "high" } }));
        const refA = unwrap(await models.queryById(a.id));
        const refB = unwrap(await models.queryById(b.id));
        assert.equal(refA?.settings.generation.thinkingLevel, "low");
        assert.equal(refB?.settings.generation.thinkingLevel, "high");
    });

    it("insert 第二次同 provider 同名被拒（PROVIDER_MODEL_NAME_DUPLICATE，非 upsert）", async () => {
        const { models } = modelServiceOf();
        const vendor = `gpt-4o-dup-${Date.now()}`;
        const before = (unwrap(await models.queryByParams({ providerId: BUILTIN_PROVIDER_UUID_OPENAI }))).length;
        const first = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: vendor,
        }));
        await rejectsErr(
            () => models.insert({
                providerId: BUILTIN_PROVIDER_UUID_OPENAI,
                vendorModelId: vendor,
            }),
            (e) => assert.ok(AppErrorOps.is(e, "PROVIDER_MODEL_NAME_DUPLICATE")),
        );
        const list = unwrap(await models.queryByParams({ providerId: BUILTIN_PROVIDER_UUID_OPENAI }));
        assert.equal(list.length, before + 1);
        assert.equal(list.find((m) => m.id === first.id)?.vendorModelId, vendor);
    });
});

describe("ModelService editName（T-SM14/T-SM15）", () => {
    it("默认 modelName=vendor 时 displayName 等于 legacy path", async () => {
        const { models } = modelServiceOf();
        const vendor = uniqueVendor("gpt-4o");
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: vendor,
        }));
        assert.equal(saved.modelName, vendor);
        assert.equal(
            Model.displayName(saved, "OpenAI"),
            ModelDisplayName.format("OpenAI", vendor),
        );
    });

    it("省略 modelName 时不改名；空字符串拒绝", async () => {
        const { models } = modelServiceOf();
        const created = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("manual-model"),
        }));
        unwrap(await models.updateByParams({ savedModelId: created.id, modelName: "Label A" }));
        const after = unwrap(await models.updateByParams({ savedModelId: created.id }));
        assert.equal(after.modelName, "Label A");
        await rejectsErr(
            () => models.updateByParams({ savedModelId: created.id, modelName: "" }),
            (e) => assert.ok(AppErrorOps.is(e, "PROVIDER_INVALID_MODEL_NAME")),
        );
    });
});

describe("ModelService delete（T-SM8，静态引用扫描门禁已拆除）", () => {
    it("currentModelId 引用时直接删除成功（软指针悬空不复位）", async () => {
        const { ctx, models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        await ctx.state.setCurrentModelId(saved.id);
        unwrap(await models.deleteById(saved.id));
        assert.equal(unwrap(await models.queryById(saved.id)), null);
        assert.equal(unwrap(await ctx.state.getCurrentModelId()), saved.id);
        await ctx.state.resetCurrentModelId();
    });

    it("agent_definition.model pin 引用时直接删除成功", async () => {
        const { ctx, models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        await ctx.agentRegistry.upsert(
            `agent-pin-${randomUUID()}`,
            decode(
                {
                    schemaVersion: 1,
                    name: `pin-agent-${Date.now()}`,
                    prompts: { persist: {}, dynamic: {} },
                    model: saved.id,
                },
                agentDefinitionSchema,
            ),
        );
        unwrap(await models.deleteById(saved.id));
        assert.equal(unwrap(await models.queryById(saved.id)), null);
    });

    it("chat_project.agent_config_json.model pin 引用时直接删除成功", async () => {
        const { ctx, models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        const project = unwrap(await ctx.projects.create(`proj-pin-${Date.now()}`));
        const configWire = {
            mode: "custom",
            definition: decode(
                {
                    schemaVersion: 1,
                    name: "project-pin",
                    prompts: { persist: {}, dynamic: {} },
                    model: saved.id,
                },
                agentDefinitionSchema,
            ),
        };
        const wrote = unwrap(
            await new SqliteProjectRepository(new TdbcTemplate(ctx.conn)).updateById(project.id, {
                agentConfigJson: JSON.stringify(configWire),
                updatedAtMs: Date.now(),
            }),
        );
        assert.ok(wrote, "agent_config_json 直写应命中项目行");
        unwrap(await models.deleteById(saved.id));
        assert.equal(unwrap(await models.queryById(saved.id)), null);
    });

    it("chat_session.agent_config_json.modelId 引用时直接删除成功", async () => {
        const { ctx, models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        const project = unwrap(await ctx.projects.create(`proj-sess-${Date.now()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.sessions.setSessionAgentConfig(session.id, {
            agentId: `agent-sess-${randomUUID()}`,
            modelId: saved.id,
        }));
        unwrap(await models.deleteById(saved.id));
        assert.equal(unwrap(await models.queryById(saved.id)), null);
    });

    it("chat_session.agent_config_json 为脏 JSON 时仍能正常删除", async () => {
        const { ctx, models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        const project = unwrap(await ctx.projects.create(`proj-dirty-${Date.now()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.conn.execute(`UPDATE chat_session SET agent_config_json = ? WHERE id = ?`, [
            "{坏 JSON",
            session.id,
        ]);

        unwrap(await models.deleteById(saved.id));
        assert.equal(unwrap(await models.queryById(saved.id)), null);
    });
});

describe("ModelService enable toggle（模型启用开关）", () => {
    it("insert 新建模型 enabled === true（新建即启用）", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        assert.equal(saved.enabled, true);
    });

    it("updateByParams enabled 开→关→开往返，读回一致", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        const off = unwrap(await models.updateByParams({ savedModelId: saved.id, enabled: false }));
        assert.equal(off.enabled, false);
        assert.equal(unwrap(await models.queryById(saved.id))?.enabled, false);
        const on = unwrap(await models.updateByParams({ savedModelId: saved.id, enabled: true }));
        assert.equal(on.enabled, true);
        assert.equal(unwrap(await models.queryById(saved.id))?.enabled, true);
    });

    it("queryByParams({ enabled: true }) 只含启用模型，queryByParams 含全部", async () => {
        const { models } = modelServiceOf();
        const a = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: `toggle-a-${Date.now()}`,
            modelName: `A-${Date.now()}`,
        }));
        const b = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: `toggle-b-${Date.now()}`,
            modelName: `B-${Date.now()}`,
        }));
        unwrap(await models.updateByParams({ savedModelId: b.id, enabled: false }));
        const selectable = unwrap(await models.queryByParams({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            enabled: true,
        }));
        assert.ok(selectable.some((m) => m.id === a.id), "启用的 a 在可选列表");
        assert.equal(selectable.some((m) => m.id === b.id), false, "关闭的 b 不在可选列表");
        const all = unwrap(await models.queryByParams({ providerId: BUILTIN_PROVIDER_UUID_OPENAI }));
        assert.ok(all.some((m) => m.id === a.id) && all.some((m) => m.id === b.id), "管理列表全量含 a 与关闭的 b");
        assert.equal(all.find((m) => m.id === b.id)?.enabled, false);
    });

    it("关闭后管理路径不被误伤：改名 / 改设置 / 重新启用仍可用", async () => {
        const { models } = modelServiceOf();
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("gpt-4o"),
        }));
        unwrap(await models.updateByParams({ savedModelId: saved.id, enabled: false }));
        const renamed = unwrap(await models.updateByParams({
            savedModelId: saved.id,
            modelName: "关闭后改名",
        }));
        assert.equal(renamed.modelName, "关闭后改名");
        assert.equal(renamed.enabled, false, "读-改-写展开携带 enabled，不被打回");
        const settings = unwrap(await models.updateByParams({
            savedModelId: saved.id,
            settings: { thinkingLevel: "low" },
        }));
        assert.equal(settings.enabled, false);
        assert.equal(ModelSettings.thinkingLevel(settings.settings), "low");
        const reopened = unwrap(await models.updateByParams({ savedModelId: saved.id, enabled: true }));
        assert.equal(reopened.enabled, true);
    });

    it("request 入口错误码双轨：已关闭 → PROVIDER_MODEL_UNAVAILABLE（不存在维持 NOT_SAVED）", async () => {
        TransportRegistry.clear();
        const { core, models } = modelServiceOf();
        const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await models.insert({
            providerId: BUILTIN_PROVIDER_UUID_OPENAI,
            vendorModelId: uniqueVendor("closed-model"),
        }));
        unwrap(await models.updateByParams({ savedModelId: saved.id, enabled: false }));

        const closed = await modelRequests.request({ savedModelId: saved.id, messages: [] }).result;
        assert.equal(closed.kind, "failed");
        if (closed.kind === "failed") {
            assert.ok(AppErrorOps.is(closed.error, "PROVIDER_MODEL_UNAVAILABLE"));
            assert.equal(closed.error.details?.modelId, saved.id);
            assert.equal(closed.error.details?.model_label, saved.modelName);
        }

        const missing = await modelRequests.request({
            savedModelId: "00000000-0000-4000-8000-000000000000",
            messages: [],
        }).result;
        assert.equal(missing.kind, "failed");
        if (missing.kind === "failed") {
            assert.ok(AppErrorOps.is(missing.error, "PROVIDER_MODEL_NOT_SAVED"));
        }
        TransportRegistry.clear();
    });
});
