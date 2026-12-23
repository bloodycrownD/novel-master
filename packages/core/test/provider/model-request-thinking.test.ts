import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore, registerInternalRow  } from "../helpers/fresh-core.js";
import {  DefaultModelRequestService  } from "../../src/internal/domain/manager/model/model-request.manager.js";
import {  Model  } from "../../src/api/model/provider/model.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import {  ModelDefaultSettingsFactory  } from "../../src/internal/domain/component/model/model-default-settings.factory.js";
import type { ModelSettings, ThinkingLevel } from "../../src/api/model/provider/model-settings.js";
import type { ChatMessageData } from "../../src/api/model/message/message.js";
import type { LlmChatRequest, LlmChatResult, LlmProtocolKind } from "../../src/api/model/llm/index.js";
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import { Completed } from "../../src/api/common/errors/outcome.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  unwrap  } from "../helpers/result-unwrap.js";

function msg(text = "hello"): ChatMessageData {
    return {
        id: "m1",
        sessionId: "s1",
        seq: 0,
        role: "user",
        content: { blocks: [{ type: "text", text }] },
        provider: null,
        raw: null,
        createdAtMs: 0,
        hidden: false,
    };
}

const completedResult: InFlightRequest<LlmChatResult> = {
    result: Promise.resolve(new Completed({ assistantText: "ok", blocks: [{ type: "text", text: "ok" }] })),
    abort: () => {},
};

function buildSettings(vendorModelId: string, thinkingLevel: ThinkingLevel): ModelSettings {
    const base = ModelDefaultSettingsFactory.of(vendorModelId);
    return {
        ...base,
        generation: {
            sampling: { enabled: false },
            thinkingLevel,
        },
    };
}

function setup(settings: ModelSettings, protocol: LlmProtocolKind, vendorModelId = "test-model") {
    freshCore({} as TdbcConnection);
    const provider = new LlmProvider(protocol, "https://api.example.com/v1", protocol, {}, {});
    const model = new Model("m1", provider.id, vendorModelId, vendorModelId, settings, true, 0, 0);
    let captured: LlmChatRequest | undefined;
    registerInternalRow("modelManager", {
        queryById: async (id: string) => Result.ok(id === model.id ? model : null),
    } as never);
    registerInternalRow("providerRepository", {
        queryById: async () => Result.ok(provider),
    } as never);
    registerInternalRow("providerManager", {
        queryApiKeyByProvider: async () => Result.ok("key"),
    } as never);
    registerInternalRow("llmProtocolManager", {
        chat: (_kind: string, req: LlmChatRequest) => {
            captured = req;
            return completedResult;
        },
    } as never);
    return {
        service: new DefaultModelRequestService(),
        model,
        get captured() {
            return captured;
        },
    };
}

async function send(service: DefaultModelRequestService, modelId: string) {
    unwrap(await service.request({
        savedModelId: modelId,
        messages: [msg()],
    }).result);
}

describe("DefaultModelRequestService thinking", () => {
    it("thinkingLevel 为 off 时不向 adapter 传 thinking", async () => {
        const harness = setup(buildSettings("gpt-4o", "off"), "openai", "gpt-4o");
        await send(harness.service, harness.model.id);
        assert.equal(harness.captured?.thinking, undefined);
    });

    it("新建默认 thinkingLevel 为 high 时解析并传给 adapter", async () => {
        const settings = ModelDefaultSettingsFactory.of("gpt-4o");
        const harness = setup(settings, "openai", "gpt-4o");
        await send(harness.service, harness.model.id);
        assert.deepEqual(harness.captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "high" },
        });
    });

    it("thinkingLevel medium 时解析并传给 adapter", async () => {
        const harness = setup(buildSettings("gpt-4o", "medium"), "openai", "gpt-4o");
        await send(harness.service, harness.model.id);
        assert.deepEqual(harness.captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "medium" },
        });
    });

    it("GLM vendorModelId 与 gpt-* 解析结果一致", async () => {
        const harness = setup(buildSettings("glm-4.7", "medium"), "openai", "glm-4.7");
        await send(harness.service, harness.model.id);
        assert.equal(harness.captured?.vendorModelId, "glm-4.7");
        assert.deepEqual(harness.captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "medium" },
        });
    });

    it("GLM vendorModelId 档位为 off 时不向 adapter 传 thinking", async () => {
        const harness = setup(buildSettings("glm-4.7", "off"), "openai", "glm-4.7");
        await send(harness.service, harness.model.id);
        assert.equal(harness.captured?.thinking, undefined);
    });

    it("thinking 只来自已保存设置：thinkingLevel 为 low 时按低档下发", async () => {
        const harness = setup(buildSettings("gpt-4o", "low"), "openai", "gpt-4o");
        await send(harness.service, harness.model.id);
        assert.deepEqual(harness.captured?.thinking, {
            protocol: "openai",
            openai: { reasoning_effort: "low" },
        });
    });
});
