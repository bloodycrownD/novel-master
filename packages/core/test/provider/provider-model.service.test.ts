import type { ZodType } from "zod";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";

/** decode 已改返回 Result（四期签名）：测试内统一解包——Ok 取 value，Err 抛 error。 */
function decode<T>(raw: unknown, schema: ZodType<T>): T {
    return unwrap(SerializationDecode.decode(raw, schema));
}
import {  describe, it, mock  } from "node:test";
import assert from "node:assert/strict";
import {  randomUUID  } from "node:crypto";
import {  SerializationDecode  } from "../../src/api/common/serialization/decode.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  agentDefinitionSchema  } from "../../src/internal/domain/model/agent/agent-definition.schema.js";
import {  SavedModelDisplayName  } from "../../src/api/model/provider/format-saved-model-display-name.js";
import {  SavedModel  } from "../../src/api/model/provider/saved-model.js";
import {  BUILTIN_PROVIDER_UUID_OPENAI  } from "../../src/internal/domain/model/provider/builtin-providers.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  SavedModelSettings  } from "../../src/api/model/provider/saved-model-settings.js";
import type { SecretStore } from "../../src/api/driver/sksp.js";
import {  TransportRegistry  } from "../../src/api/driver/transport.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import {  SqliteProjectRepository  } from "../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import {  projectAgentConfigSchema  } from "../../src/internal/domain/model/project/project-agent-config.schema.js";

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

describe("ProviderModelService fetch", () => {
    it("populates suggestions from listModels response", async () => {
        const fetchFn = mock.fn(async () => {
            return new Response(
                JSON.stringify({
                    data: [{ id: "gpt-4o" }, { id: "gpt-4o-mini" }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: async () => undefined });

        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const core = freshCore(ctx.conn);
        core.register("secretStore", secrets);
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        await secrets.set(`provider/${BUILTIN_PROVIDER_UUID_OPENAI}/apiKey`, "sk-test");

        unwrap(await bundle.fetch(BUILTIN_PROVIDER_UUID_OPENAI));
        const suggestions = unwrap(await bundle.suggestList(BUILTIN_PROVIDER_UUID_OPENAI));
        assert.equal(suggestions.length, 2);
        assert.ok(
            suggestions.some((s) => s.vendorModelId === "gpt-4o" && s.stale === false),
        );
        const saved = unwrap(await bundle.savedList(BUILTIN_PROVIDER_UUID_OPENAI));
        assert.equal(saved.length, 0);
        TransportRegistry.clear();
    });

    it("normalizes prefixed vendor ids when saving fetched models", async () => {
        const fetchFn = mock.fn(async () => {
            return new Response(
                JSON.stringify({
                    data: [{ id: "zhipu/glm-4-flash" }],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: async () => undefined });

        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const core = freshCore(ctx.conn);
        core.register("secretStore", secrets);
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const zhipu = unwrap(await providers.create({
            protocol: "openai",
            baseUrl: "https://example.com/v1",
            displayName: "智谱",
            apiKey: "sk-test",
        }));

        unwrap(await bundle.fetch(zhipu.id));
        const saved = unwrap(await bundle.save(
            zhipu.id,
            `${zhipu.id}/glm-4-flash`,
        ));
        const list = unwrap(await bundle.savedList(zhipu.id));
        assert.equal(list.length, 1);
        assert.equal(saved.vendorModelId, "glm-4-flash");
        assert.equal(saved.modelName, "glm-4-flash");
        assert.equal(
            SavedModel.displayName(saved, "智谱"),
            SavedModelDisplayName.format("智谱", "glm-4-flash"),
        );
        TransportRegistry.clear();
    });
});

describe("ProviderModelService settings", () => {
    it("save claude-3-5 gets contextWindowTokens 200_000", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(
            BUILTIN_PROVIDER_UUID_OPENAI,
            "claude-3-5-sonnet",
        ));
        assert.equal(SavedModelSettings.contextWindowTokens(saved.settings), 200_000);
    });

    it("save unknown model gets contextWindowTokens 256_000", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "unknown-model"));
        assert.equal(SavedModelSettings.contextWindowTokens(saved.settings), 256_000);
    });

    it("updateSettings rejects non-positive contextWindowTokens", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "manual-model"));
        await rejectsErr(
            () =>
                bundle.updateSettings(saved.id, {
                    contextWindowTokens: 0,
                }),
            (e) => assert.ok(AppErrorOps.is(e, "PROVIDER_INVALID_ARGUMENT")),
        );
    });

    it("new saved model defaults tokenCounterMode to auto", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        assert.equal(SavedModelSettings.tokenCounterMode(saved.settings), "auto");
    });

    it("new saved model defaults thinkingLevel to high", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        assert.equal(SavedModelSettings.thinkingLevel(saved.settings), "high");
    });

    it("updateSettings persists tokenCounterMode round-trip", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        const updated = unwrap(await bundle.updateSettings(saved.id, {
            tokenCounterMode: "gemma",
        }));
        assert.equal(SavedModelSettings.tokenCounterMode(updated.settings), "gemma");
        assert.equal(
            unwrap(await bundle.getTokenCounterMode(saved.id)),
            "gemma",
        );
    });

    it("getTokenCounterMode returns auto for unknown saved model id", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        assert.equal(
            unwrap(await bundle.getTokenCounterMode(
                "00000000-0000-4000-8000-000000000000",
            )),
            "auto",
        );
    });

    it("updateSettings rejects invalid tokenCounterMode", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        await rejectsErr(
            () =>
                bundle.updateSettings(saved.id, {
                    tokenCounterMode: "not-a-mode" as "auto",
                }),
            (e) => assert.ok(AppErrorOps.is(e, "PROVIDER_INVALID_ARGUMENT")),
        );
    });

    it("updateSettings 持久化 thinkingLevel 为 v2 JSON", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        const updated = unwrap(await bundle.updateSettings(saved.id, {
            thinkingLevel: "high",
        }));
        assert.equal(updated.settings.generation.thinkingLevel, "high");
        assert.equal(updated.settings.schemaVersion, 2);
        const refetched = unwrap(await bundle.getSavedById(saved.id));
        assert.ok(refetched != null);
        assert.equal(refetched.settings.generation.thinkingLevel, "high");
        assert.equal(refetched.settings.schemaVersion, 2);
    });
});

describe("ProviderModelService multi-preset（T-SM5/T-SM6）", () => {
    it("同 provider+vendor 可 insert 两行且 settings 独立", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const a = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o", "preset-a"));
        const b = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o", "preset-b"));
        assert.notEqual(a.id, b.id);
        assert.equal(a.vendorModelId, b.vendorModelId);
        unwrap(await bundle.updateSettings(a.id, { thinkingLevel: "low" }));
        unwrap(await bundle.updateSettings(b.id, { thinkingLevel: "high" }));
        const refA = unwrap(await bundle.getSavedById(a.id));
        const refB = unwrap(await bundle.getSavedById(b.id));
        assert.equal(refA?.settings.generation.thinkingLevel, "low");
        assert.equal(refB?.settings.generation.thinkingLevel, "high");
    });

    it("save 第二次同 vendor 新增行（非 upsert）", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const vendor = `gpt-4o-dup-${Date.now()}`;
        const before = (unwrap(await bundle.savedList(BUILTIN_PROVIDER_UUID_OPENAI))).length;
        const first = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, vendor));
        const second = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, vendor));
        assert.notEqual(first.id, second.id);
        const list = unwrap(await bundle.savedList(BUILTIN_PROVIDER_UUID_OPENAI));
        assert.equal(list.length, before + 2);
        assert.equal(list.filter((m) => m.vendorModelId === vendor).length, 2);
    });
});

describe("ProviderModelService editSaved（T-SM14/T-SM15）", () => {
    it("默认 modelName=vendor 时 displayName 等于 legacy path", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        assert.equal(saved.modelName, "gpt-4o");
        assert.equal(
            SavedModel.displayName(saved, "OpenAI"),
            SavedModelDisplayName.format("OpenAI", "gpt-4o"),
        );
    });

    it("省略 modelName 时不改名；空字符串拒绝", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const created = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "manual-model"));
        unwrap(await bundle.editSaved(created.id, "Label A"));
        const after = unwrap(await bundle.editSaved(created.id));
        assert.equal(after.modelName, "Label A");
        await rejectsErr(
            () => bundle.editSaved(created.id, ""),
            (e) => assert.ok(AppErrorOps.is(e, "PROVIDER_INVALID_MODEL_NAME")),
        );
    });
});

describe("ProviderModelService deleteSaved（T-SM8，静态引用扫描门禁已拆除）", () => {
    // 模型启用开关迭代拆掉 SavedModelReferences 静态门禁：删除不再被
    // currentModelId / agent pin / 项目会话配置拦——引用了已删模型的位置在
    // 运行到要用它时报 PROVIDER_MODEL_UNAVAILABLE；currentModelId 悬空
    // 不复位（占位展示 + 运行时报错兜底）。原四条「引用时拒绝删除」按
    // 新行为改写为「删除成功」。
    it("currentModelId 引用时直接删除成功（软指针悬空不复位）", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        const state = freshCore(ctx.conn).get("persistentStateService");
        await state.setCurrentModelId(saved.id);
        unwrap(await bundle.deleteSaved(saved.id));
        assert.equal(unwrap(await bundle.getSavedById(saved.id)), null);
        // 服务层不动软指针（复位是删服务商链路的调用方契约；删单个模型悬空不复位）。
        assert.equal(unwrap(await state.getCurrentModelId()), saved.id);
        await state.resetCurrentModelId();
    });

    it("agent_definition.model pin 引用时直接删除成功", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        const registry = freshCore(ctx.conn).get("agentRegistryManager");
        await registry.upsert(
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
        unwrap(await bundle.deleteSaved(saved.id));
        assert.equal(unwrap(await bundle.getSavedById(saved.id)), null);
    });

    it("chat_project.agent_config_json.model pin 引用时直接删除成功", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        const project = unwrap(await ctx.projects.create(`proj-pin-${Date.now()}`));
        // ProjectService.updateAgentConfig 服务形态已随死方法移除：setup 直写仓储 JSON
        //（与原服务写入 chat_project.agent_config_json 的 wire JSON 同形）。
        const configWire = unwrap(projectAgentConfigSchema.toWire({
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
        }));
        const wrote = await new SqliteProjectRepository(ctx.conn).updateAgentConfig(project.id, JSON.stringify(configWire), Date.now());
        assert.ok(wrote, "agent_config_json 直写应命中项目行");
        unwrap(await bundle.deleteSaved(saved.id));
        assert.equal(unwrap(await bundle.getSavedById(saved.id)), null);
    });

    it("chat_session.agent_config_json.modelId 引用时直接删除成功", async () => {
        // 会话级覆盖**只**存在 chat_session（该表没有 model_id 列），形态是
        // 顶层 `{agentId, modelId}`；pin 后删除照常成功，运行时检查接管。
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        const project = unwrap(await ctx.projects.create(`proj-sess-${Date.now()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.sessions.updateSessionAgentConfig(session.id, {
            agentId: `agent-sess-${randomUUID()}`,
            modelId: saved.id,
        }));
        unwrap(await bundle.deleteSaved(saved.id));
        assert.equal(unwrap(await bundle.getSavedById(saved.id)), null);
    });

    it("chat_session.agent_config_json 为脏 JSON 时仍能正常删除", async () => {
        // 原本锁「脏行不炸引用扫描守卫」；门禁拆除后本条退化为普通删除路径
        // 的回归（脏配置行不影响删除）。
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        const project = unwrap(await ctx.projects.create(`proj-dirty-${Date.now()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.conn.execute(`UPDATE chat_session SET agent_config_json = ? WHERE id = ?`, [
            "{坏 JSON",
            session.id,
        ]);

        unwrap(await bundle.deleteSaved(saved.id));
        assert.equal(unwrap(await bundle.getSavedById(saved.id)), null);
    });
});

describe("ProviderModelService enable toggle（模型启用开关）", () => {
    it("save() 新建模型 enabled === true（新建即启用）", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        assert.equal(saved.enabled, true);
    });

    it("setEnabled 开→关→开往返，读回一致", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        const off = unwrap(await bundle.setEnabled(saved.id, false));
        assert.equal(off.enabled, false);
        assert.equal(unwrap(await bundle.getSavedById(saved.id))?.enabled, false);
        const on = unwrap(await bundle.setEnabled(saved.id, true));
        assert.equal(on.enabled, true);
        assert.equal(unwrap(await bundle.getSavedById(saved.id))?.enabled, true);
    });

    it("selectableList 只含启用模型，savedList 含全部（含关闭）", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const a = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "toggle-a", "A"));
        const b = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "toggle-b", "B"));
        unwrap(await bundle.setEnabled(b.id, false));
        // 共享 fixture 库里该 provider 还有别的启用模型，断言用相对口径。
        const selectable = unwrap(await bundle.selectableList(BUILTIN_PROVIDER_UUID_OPENAI));
        assert.ok(selectable.some((m) => m.id === a.id), "启用的 a 在可选列表");
        assert.equal(selectable.some((m) => m.id === b.id), false, "关闭的 b 不在可选列表");
        const all = unwrap(await bundle.savedList(BUILTIN_PROVIDER_UUID_OPENAI));
        assert.ok(all.some((m) => m.id === a.id) && all.some((m) => m.id === b.id), "管理列表全量含 a 与关闭的 b");
        assert.equal(all.find((m) => m.id === b.id)?.enabled, false);
    });

    it("关闭后管理路径不被误伤：editSaved / updateSettings / setEnabled 仍可用", async () => {
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "gpt-4o"));
        unwrap(await bundle.setEnabled(saved.id, false));
        const renamed = unwrap(await bundle.editSaved(saved.id, "关闭后改名"));
        assert.equal(renamed.modelName, "关闭后改名");
        assert.equal(renamed.enabled, false, "读-改-写展开携带 enabled，不被打回");
        const settings = unwrap(await bundle.updateSettings(saved.id, { thinkingLevel: "low" }));
        assert.equal(settings.enabled, false);
        assert.equal(SavedModelSettings.thinkingLevel(settings.settings), "low");
        const reopened = unwrap(await bundle.setEnabled(saved.id, true));
        assert.equal(reopened.enabled, true);
    });

    it("request 入口错误码双轨：已关闭 → PROVIDER_MODEL_UNAVAILABLE（不存在维持 NOT_SAVED）", async () => {
        TransportRegistry.clear();
        const ctx = getNovelMasterTestContext();
        const secrets = memorySecretStore();
        const core = freshCore(ctx.conn);
        core.register("secretStore", secrets);
        const bundle = core.get("providerModelService");
            const providers = core.get("providerService");
            const modelRequests = core.get("modelRequestService");
        await secrets.set(`provider/${BUILTIN_PROVIDER_UUID_OPENAI}/apiKey`, "sk-test");
        const saved = unwrap(await bundle.save(BUILTIN_PROVIDER_UUID_OPENAI, "closed-model"));
        unwrap(await bundle.setEnabled(saved.id, false));
        await rejectsErr(
            () => modelRequests.request(saved.id, "hi"),
            (e) => {
                assert.ok(AppErrorOps.is(e, "PROVIDER_MODEL_UNAVAILABLE"));
                assert.equal(e.details?.modelId, saved.id);
                assert.equal(e.details?.model_label, saved.modelName);
                return true;
            },
        );
        // 不存在的 id 维持既有 PROVIDER_MODEL_NOT_SAVED（105009）。
        await rejectsErr(
            () => modelRequests.request("00000000-0000-4000-8000-000000000000", "hi"),
            (e) => assert.ok(AppErrorOps.is(e, "PROVIDER_MODEL_NOT_SAVED")),
        );
        TransportRegistry.clear();
    });
});
