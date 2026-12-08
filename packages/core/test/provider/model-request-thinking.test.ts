import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  DefaultModelRequestService  } from "../../src/internal/domain/manager/provider/model-request.manager.js";
import type { LlmChatRequest, LlmProtocolAdapter } from "../../src/internal/domain/repo/llm/port/adapter.port.js";
import type { ProviderRepository } from "../../src/internal/domain/repo/provider/port/provider.port.js";
import type { SavedModelRepository } from "../../src/internal/domain/repo/provider/port/saved-model.port.js";
import type { SecretStore } from "../../src/internal/domain/model/sksp/secret-store.js";
import type { DefaultModelRetryPolicyService } from "../../src/internal/domain/manager/provider/model-retry-policy.manager.js";
import {  DefaultSavedModelSettings  } from "../../src/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import type { SavedModelSettings } from "@/api/model/provider/saved-model-settings.js";

const secretStore: SecretStore = {
    get: async () => "k",
    set: async () => undefined,
    delete: async () => undefined,
};

const noRetryPolicies: Pick<DefaultModelRetryPolicyService, "getPolicy"> = {
    getPolicy: async () => Result.ok(null),
};

const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-000000000099";

function createService(
    settings: SavedModelSettings,
    protocol: "openai" | "anthropic" | "gemini",
    onChat: (req: LlmChatRequest) => void,
    vendorModelId = "test-model",
) {
    const providerRepo: ProviderRepository = {
        list: async () => Result.ok([]),
        findById: async () => Result.ok({
            id: protocol,
            builtinKey: null,
            protocol,
            baseUrl: "https://api.example.com/v1",
            displayName: protocol,
            secretRef: null,
            headers: {},
            isBuiltin: false,
            createdAtMs: 0,
            updatedAtMs: 0,
        }),
        insert: async () => undefined,
        update: async () => undefined,
        delete: async () => false,
    };

    const savedModels: SavedModelRepository = {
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
        insert: async () => undefined,
        updateById: async () => undefined,
        deleteById: async () => false,
        deleteByProvider: async () => undefined,
    };

    const adapter: LlmProtocolAdapter = {
        kind: protocol,
        listModels: async () => ({ models: [] }),
        chat: async (req) => {
            onChat(req);
            return { assistantText: "ok", blocks: [{ type: "text", text: "ok" }], raw: {} };
        },
    };

    return new DefaultModelRequestService({
        providers: providerRepo,
        savedModels,
        secretStore,
        retryPolicies: noRetryPolicies,
        retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
        resolveAdapter: () => adapter,
    });
}

describe("DefaultModelRequestService thinking", () => {
    it("thinkingLevel 为 off 时不向 adapter 传 thinking", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...DefaultSavedModelSettings.of("gpt-4o"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "off",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        });

        await svc.request(TEST_SAVED_MODEL_ID, "hello");

        assert.equal(captured?.thinking, undefined);
    });

    it("新建默认 thinkingLevel 为 high 时解析并传给 adapter", async () => {
        let captured: LlmChatRequest | undefined;
        const settings = DefaultSavedModelSettings.of("gpt-4o");
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        });

        await svc.request(TEST_SAVED_MODEL_ID, "hello");

        assert.deepEqual(captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "high" },
        });
    });

    it("thinkingLevel medium 时解析并传给 adapter", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...DefaultSavedModelSettings.of("gpt-4o"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "medium",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        });

        await svc.request(TEST_SAVED_MODEL_ID, "hello");

        assert.deepEqual(captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "medium" },
        });
    });

    it("GLM vendorModelId 与 gpt-* 解析结果一致", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...DefaultSavedModelSettings.of("glm-4.7"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "medium",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        }, "glm-4.7");

        await svc.request(TEST_SAVED_MODEL_ID, "hello");

        assert.equal(captured?.vendorModelId, "glm-4.7");
        assert.deepEqual(captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "medium" },
        });
    });

    it("GLM vendorModelId 档位为 off 时不向 adapter 传 thinking", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...DefaultSavedModelSettings.of("glm-4.7"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "off",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        }, "glm-4.7");

        await svc.request(TEST_SAVED_MODEL_ID, "hello");

        assert.equal(captured?.thinking, undefined);
    });

    it("options.thinking 覆盖已保存设置", async () => {
        let captured: LlmChatRequest | undefined;
        const settings: SavedModelSettings = {
            ...DefaultSavedModelSettings.of("gpt-4o"),
            generation: {
                sampling: { enabled: false },
                thinkingLevel: "off",
            },
        };
        const svc = createService(settings, "openai", (req) => {
            captured = req;
        });

        await svc.request(TEST_SAVED_MODEL_ID, "hello", {
            thinking: { protocol: "openai", openai: { reasoning_effort: "high" } },
        });

        assert.deepEqual(captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "high" },
        });
    });
});
