import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Result  } from "../../src/api/common/errors/result.js";
// 编排体已随方向守卫修整迁 manager/chat/prompt-preview.manager（component 不向上引
// manager/repo）；被测集合同名迁址，用例与断言零改动。
import {  PreviewThinkingContext  } from "../../src/internal/domain/manager/chat/prompt-preview.manager.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import type { SavedModel } from "../../src/api/model/provider/saved-model.js";
import type { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { ThinkingLevel } from "../../src/api/model/provider/saved-model-settings.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { LlmProtocol } from "../../src/internal/domain/manager/provider/infer-llm-protocol-from-model-id.manager.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import {  SqliteSavedModelRepository  } from "../../src/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";

// di 测试改道（对象装配方案「测试」节）：PreviewThinkingContext 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const previewThinkingContext: PreviewThinkingContext = getInternalRow("previewThinkingContext");

/** di 测试改道：协议推断收进 llmProtocol 行（原 providers 注入端口随输入类型退役）——按用例 provider 的协议登记假行，并记录请求的模型 id（锁「协议按 pin 模型推断、不落会话覆盖」）。 */
function registerLlmProtocol(protocol: LlmProvider["protocol"], seenIds: string[]): void {
    registerInternalRow("llmProtocol", {
        fromSavedModelId: async (id: string) => {
            seenIds.push(id);
            return protocol;
        },
    } as unknown as LlmProtocol);
}

function makeSaved(id: string, thinkingLevel: ThinkingLevel): SavedModel {
    return {
        id,
        providerId: "provider-custom",
        vendorModelId: `vendor-${id}`,
        modelName: id,
        settings: {
            schemaVersion: 2,
            internal: { contextWindowTokens: 8192, tokenCounterMode: "auto" },
            generation: { sampling: { enabled: false }, thinkingLevel },
        },
        enabled: true,
        createdAtMs: 0,
        updatedAtMs: 0,
    };
}

/** 偏好端口 stub：本服务只读 getThinkingContextEnabled，其余成员给缺省假实现。 */
function makePreferences(thinkingContext: boolean): PersistentPreferences {
    return {
        getLlmStreamEnabled: async () => Result.ok(true),
        setLlmStreamEnabled: async () => Result.ok(undefined),
        getSubagentStreamEnabled: async () => Result.ok(true),
        setSubagentStreamEnabled: async () => Result.ok(undefined),
        getThinkingContextEnabled: async () => Result.ok(thinkingContext),
        setThinkingContextEnabled: async () => Result.ok(undefined),
        getUserVfsUnifiedToolTurn: async () => Result.ok(true),
        setUserVfsUnifiedToolTurn: async () => Result.ok(undefined),
        getPreference: async () => Result.ok(undefined),
        setPreference: async () => Result.ok(undefined),
        desktopUi: {
            get: async () => Result.ok(undefined),
            set: async () => Result.ok(undefined),
        },
    };
}

/** 依赖换装：偏好经行 persistentPreferences 取，savedModel 仓储经行 repositoryManager.get 按类拦（其余转投真行）。 */
function registerResolveDeps(preferences: PersistentPreferences, findById: (id: string) => Promise<Result<SavedModel | null, AppError>>): void {
    registerInternalRow("persistentPreferences", preferences);
    const realRepositoryManager = getInternalRow("repositoryManager");
    registerInternalRow("repositoryManager", {
        get: (ctor, ...rest) =>
            ctor === SqliteSavedModelRepository
                ? ({ findById } as unknown as SqliteSavedModelRepository)
                : realRepositoryManager.get(ctor, ...rest),
    } as typeof realRepositoryManager);
}

describe("resolvePreviewThinkingContext", () => {
    it("取不到模型时兜底：requestThinkingEnabled true + protocol anthropic", async () => {
        registerResolveDeps(makePreferences(true), async () => Result.ok(null));
        const result = unwrap(await previewThinkingContext.resolve({
            agentModelId: undefined,
            sessionModelId: undefined,
        }));
        assert.deepEqual(result, {
            enabled: true,
            requestThinkingEnabled: true,
            protocol: "anthropic",
        });
    });

    it("agent pin 优先于会话覆盖：档位按 pin 模型读取", async () => {
        const readIds: string[] = [];
        const protocolIds: string[] = [];
        registerLlmProtocol("openai", protocolIds);
        registerResolveDeps(makePreferences(false), async (id: string) => {
            readIds.push(id);
            return Result.ok(id === "m-agent" ? makeSaved("m-agent", "off") : null);
        });
        const result = unwrap(await previewThinkingContext.resolve({
            agentModelId: "m-agent",
            sessionModelId: "m-session",
        }));
        // 只读 pin 模型（档位与协议推断都不落会话覆盖），且 enabled 直通偏好值
        assert.ok(readIds.length > 0);
        assert.ok(readIds.every((id) => id === "m-agent"));
        assert.equal(result.enabled, false);
        assert.equal(result.requestThinkingEnabled, false);
        assert.equal(result.protocol, "openai");
        assert.deepEqual(protocolIds, ["m-agent"]);
    });

    it("档位 off → requestThinkingEnabled false（协议照常推断）", async () => {
        const protocolIds: string[] = [];
        registerLlmProtocol("gemini", protocolIds);
        registerResolveDeps(makePreferences(true), async () => Result.ok(makeSaved("m-off", "off")));
        const result = unwrap(await previewThinkingContext.resolve({
            agentModelId: "m-off",
        }));
        assert.equal(result.requestThinkingEnabled, false);
        assert.equal(result.protocol, "gemini");
        assert.deepEqual(protocolIds, ["m-off"]);
    });
});
