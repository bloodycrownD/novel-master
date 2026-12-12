import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Result  } from "../../src/api/common/errors/either.js";
// 编排体已随方向守卫修整迁 manager/chat/prompt-preview.manager（component 不向上引
// manager/repo）；被测集合同名迁址，用例与断言零改动。
import {  PreviewThinkingContext  } from "../../src/internal/domain/manager/chat/prompt-preview.manager.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import type { SavedModel } from "../../src/api/model/provider/saved-model.js";
import type { LlmProvider } from "../../src/api/model/provider/provider.js";
import type { ThinkingLevel } from "../../src/api/model/provider/saved-model-settings.js";
import type { PersistentPreferences } from "../../src/api/service/persistent-preferences/port/persistent-preferences.port.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：PreviewThinkingContext 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const previewThinkingContext: PreviewThinkingContext = getInternalRow("previewThinkingContext");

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

function makeProvider(protocol: LlmProvider["protocol"]): LlmProvider {
    return {
        id: "provider-custom",
        protocol,
        baseUrl: "https://example.invalid",
        displayName: "custom",
    } as unknown as LlmProvider;
}

/** 偏好端口 stub：本服务只读 getThinkingContextEnabled，其余成员给缺省假实现。 */
function makePreferences(thinkingContext: boolean): PersistentPreferences {
    return {
        getLlmStreamEnabled: async () => Result.ok(true),
        setLlmStreamEnabled: async () => {},
        getSubagentStreamEnabled: async () => Result.ok(true),
        setSubagentStreamEnabled: async () => {},
        getThinkingContextEnabled: async () => Result.ok(thinkingContext),
        setThinkingContextEnabled: async () => {},
        getUserVfsUnifiedToolTurn: async () => Result.ok(true),
        setUserVfsUnifiedToolTurn: async () => {},
        getPreference: async () => Result.ok(undefined),
        setPreference: async () => {},
    };
}

describe("resolvePreviewThinkingContext", () => {
    it("取不到模型时兜底：requestThinkingEnabled true + protocol anthropic", async () => {
        const result = unwrap(await previewThinkingContext.resolve({
            preferences: makePreferences(true),
            savedModels: { findById: async () => Result.ok(null) },
            providers: { findById: async () => Result.ok(null) },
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
        const result = unwrap(await previewThinkingContext.resolve({
            preferences: makePreferences(false),
            savedModels: {
                findById: async (id: string) => {
                    readIds.push(id);
                    return Result.ok(id === "m-agent" ? makeSaved("m-agent", "off") : null);
                },
            },
            providers: { findById: async () => Result.ok(makeProvider("openai")) },
            agentModelId: "m-agent",
            sessionModelId: "m-session",
        }));
        // 只读 pin 模型（档位与协议推断都不落会话覆盖），且 enabled 直通偏好值
        assert.ok(readIds.length > 0);
        assert.ok(readIds.every((id) => id === "m-agent"));
        assert.equal(result.enabled, false);
        assert.equal(result.requestThinkingEnabled, false);
        assert.equal(result.protocol, "openai");
    });

    it("档位 off → requestThinkingEnabled false（协议照常推断）", async () => {
        const result = unwrap(await previewThinkingContext.resolve({
            preferences: makePreferences(true),
            savedModels: {
                findById: async () => Result.ok(makeSaved("m-off", "off")),
            },
            providers: { findById: async () => Result.ok(makeProvider("gemini")) },
            agentModelId: "m-off",
        }));
        assert.equal(result.requestThinkingEnabled, false);
        assert.equal(result.protocol, "gemini");
    });
});
