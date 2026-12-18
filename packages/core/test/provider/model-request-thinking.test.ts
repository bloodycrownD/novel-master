import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  DefaultModelRequestService  } from "../../src/internal/domain/manager/provider/model-request.manager.js";
import {  CoreServices  } from "@novel-master/core/registry";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteProviderRepository  } from "../../src/internal/domain/repository/provider/impl/sqlite-provider.repository.js";
import {  SqliteSavedModelRepository  } from "../../src/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import {  ProviderApiKey  } from "../../src/internal/domain/manager/provider/resolve-provider-api-key.manager.js";
import {  SavedModelUuid  } from "../../src/internal/domain/manager/provider/assert-saved-model-uuid.manager.js";
import type { LlmChatRequest, LlmProtocolService } from "../../src/api/service/llm-protocol/port/llm-protocol.port.js";
import type { ProviderPort } from "../../src/internal/domain/repository/provider/port/provider.port.js";
import type { SavedModelPort } from "../../src/internal/domain/repository/provider/port/saved-model.port.js";
import type { SecretStore } from "../../src/api/driver/sksp.js";
import {  DefaultModelRetryPolicyService  } from "../../src/internal/domain/manager/provider/model-retry-policy.manager.js";
import {  DefaultSavedModelSettings  } from "../../src/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import type { SavedModelSettings } from "../../src/api/model/provider/saved-model-settings.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";
import {  AbortScopeFactory  } from "../../src/internal/domain/component/abort/abort-scope-factory.js";

const secretStore: SecretStore = {
    get: async () => "k",
    set: async () => undefined,
    delete: async () => true,
    has: async () => true,
};

const noRetryPolicies: Pick<DefaultModelRetryPolicyService, "getPolicy"> = {
    getPolicy: async () => Result.ok(null),
};

const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-000000000099";

/** DefaultSavedModelSettings 已补成类登记内部行 defaultSavedModelSettings：静态调用改取行后调实例方法。 */
function defaultSavedModelSettings(): DefaultSavedModelSettings {
    return getInternalRow("defaultSavedModelSettings");
}

// di 测试改道（对象装配方案「测试」节）：DefaultModelRequestService 的依赖改类内取值属性经
// CoreContainer 取——providers / savedModels 假件经假 repos 行按仓储类拦截（其余转投真 repos），
// retryPolicies 走公开行条目、savedModel 断言与 apiKey 解析走内部行假件。
function wireRepos(providers: ProviderPort, savedModels: SavedModelPort): void {
    freshCore({} as TdbcConnection);
    registerInternalRow("compositeSecretStore", secretStore);
    CoreServices.register("modelRetryPolicyService", noRetryPolicies as unknown as DefaultModelRetryPolicyService);
    const realRepos = getInternalRow("repositoryManager");
    registerInternalRow("repositoryManager", {
        get: (ctor: abstract new (...args: never[]) => unknown, ...rest: never[]) => ctor === SqliteProviderRepository ? (providers as never) : ctor === SqliteSavedModelRepository ? (savedModels as never) : realRepos.get(ctor as never, ...rest),
        execute: (fn: never) => Transactional.execute(fn),
    } as typeof realRepos);
    registerInternalRow("savedModelUuid", { assert: () => savedModels.findById(TEST_SAVED_MODEL_ID) } as unknown as SavedModelUuid);
    registerInternalRow("providerApiKey", { resolve: async () => Result.ok("k") } as unknown as ProviderApiKey);
}

function createService(
    settings: SavedModelSettings,
    protocol: "openai" | "anthropic" | "gemini",
    onChat: (req: LlmChatRequest) => void,
    vendorModelId = "test-model",
) {
    const providerRepo: ProviderPort = {
        list: async () => Result.ok([]),
        findById: async () => Result.ok({
            id: protocol,
            builtinKey: null,
            protocol,
            baseUrl: "https://api.example.com/v1",
            displayName: protocol,
            secretRef: null,
            headers: {},
            bodyParams: {},
            isBuiltin: false,
            createdAtMs: 0,
            updatedAtMs: 0,
        }),
        insert: async () => Result.ok(undefined),
        update: async () => Result.ok(undefined),
        delete: async () => Result.ok(false),
    };

    const savedModels: SavedModelPort = {
        listByProvider: async () => Result.ok([]),
        findById: async () =>
            Result.ok({
                id: TEST_SAVED_MODEL_ID,
                providerId: protocol,
                vendorModelId,
                modelName: vendorModelId,
                settings,
                enabled: true,
                createdAtMs: 0,
                updatedAtMs: 0,
            }),
        insert: async () => Result.ok(undefined),
        updateById: async () => Result.ok(undefined),
        deleteById: async () => Result.ok(false),
        deleteByProvider: async () => Result.ok(undefined),
    };

    const adapter: LlmProtocolService = {
        kind: protocol,
        listModels: async () => ({ models: [] }),
        chat: async (req) => {
            onChat(req);
            return { assistantText: "ok", blocks: [{ type: "text", text: "ok" }], raw: {} };
        },
    };

    wireRepos(providerRepo, savedModels);
    return { service: new DefaultModelRequestService(), adapter };
}

describe("DefaultModelRequestService thinking", () => {
    it("thinkingLevel 为 off 时不向 adapter 传 thinking", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...defaultSavedModelSettings().of("gpt-4o"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "off",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        });

        await svc.service.request(TEST_SAVED_MODEL_ID, "hello", { resolveAdapter: () => svc.adapter, scope: AbortScopeFactory.create() });

        assert.equal(captured?.thinking, undefined);
    });

    it("新建默认 thinkingLevel 为 high 时解析并传给 adapter", async () => {
        let captured: LlmChatRequest | undefined;
        const settings = defaultSavedModelSettings().of("gpt-4o");
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        });

        await svc.service.request(TEST_SAVED_MODEL_ID, "hello", { resolveAdapter: () => svc.adapter, scope: AbortScopeFactory.create() });

        assert.deepEqual(captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "high" },
        });
    });

    it("thinkingLevel medium 时解析并传给 adapter", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...defaultSavedModelSettings().of("gpt-4o"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "medium",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        });

        await svc.service.request(TEST_SAVED_MODEL_ID, "hello", { resolveAdapter: () => svc.adapter, scope: AbortScopeFactory.create() });

        assert.deepEqual(captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "medium" },
        });
    });

    it("GLM vendorModelId 与 gpt-* 解析结果一致", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...defaultSavedModelSettings().of("glm-4.7"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "medium",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        }, "glm-4.7");

        await svc.service.request(TEST_SAVED_MODEL_ID, "hello", { resolveAdapter: () => svc.adapter, scope: AbortScopeFactory.create() });

        assert.equal(captured?.vendorModelId, "glm-4.7");
        assert.deepEqual(captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "medium" },
        });
    });

    it("GLM vendorModelId 档位为 off 时不向 adapter 传 thinking", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...defaultSavedModelSettings().of("glm-4.7"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "off",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        }, "glm-4.7");

        await svc.service.request(TEST_SAVED_MODEL_ID, "hello", { resolveAdapter: () => svc.adapter, scope: AbortScopeFactory.create() });

        assert.equal(captured?.thinking, undefined);
    });

    it("options.thinking 覆盖已保存设置", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...defaultSavedModelSettings().of("gpt-4o"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "off",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        });

        await svc.service.request(TEST_SAVED_MODEL_ID, "hello", { resolveAdapter: () => svc.adapter, scope: AbortScopeFactory.create(),
            thinking: { protocol: "openai", openai: { reasoning_effort: "high" } },
        });

        assert.deepEqual(captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "high" },
        });
    });
});
