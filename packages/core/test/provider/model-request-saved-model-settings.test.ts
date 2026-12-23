import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore, registerInternalRow  } from "../helpers/fresh-core.js";
import {  DefaultModelRequestService  } from "../../src/internal/domain/manager/model/model-request.manager.js";
import {  Model  } from "../../src/api/model/provider/model.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import {  ModelDefaultSettingsFactory  } from "../../src/internal/domain/component/model/model-default-settings.factory.js";
import type { ModelSettings } from "../../src/api/model/provider/model-settings.js";
import type { ChatMessageData } from "../../src/api/model/message/message.js";
import type { LlmChatRequest, LlmChatResult } from "../../src/api/model/llm/index.js";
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

function setup(settings: ModelSettings) {
    freshCore({} as TdbcConnection);
    const provider = new LlmProvider("openai", "https://api.example.com/v1", "test-provider", {}, {});
    const model = new Model("m1", provider.id, "gpt-4o", "gpt-4o", settings, true, 0, 0);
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
    const service = new DefaultModelRequestService();
    return {
        service,
        model,
        get captured() {
            return captured;
        },
    };
}

describe("ModelRequestService saved model sampling", () => {
    it("merges enabled settings.sampling when options.sampling omitted", async () => {
        const base = ModelDefaultSettingsFactory.of("gpt-4o");
        const settings: ModelSettings = {
            ...base,
            generation: {
                ...base.generation,
                sampling: {
                    enabled: true,
                    params: { protocol: "openai", openai: { temperature: 0.25 } },
                },
            },
        };
        const harness = setup(settings);

        unwrap(await harness.service.request({
            savedModelId: harness.model.id,
            messages: [msg()],
            system: "test",
        }).result);

        assert.deepEqual(harness.captured?.sampling, {
            protocol: "openai",
            openai: { temperature: 0.25 },
        });
    });

    it("disabled or absent sampling does not set sampling", async () => {
        const base = ModelDefaultSettingsFactory.of("gpt-4o");
        const settings: ModelSettings = {
            ...base,
            generation: {
                ...base.generation,
                sampling: { enabled: false, params: { protocol: "openai", openai: { temperature: 0.25 } } },
            },
        };
        const harness = setup(settings);

        unwrap(await harness.service.request({
            savedModelId: harness.model.id,
            messages: [msg()],
            system: "test",
        }).result);

        assert.equal(harness.captured?.sampling, undefined);
    });

    it("enabled sampling without params does not set sampling", async () => {
        const base = ModelDefaultSettingsFactory.of("gpt-4o");
        const settings: ModelSettings = {
            ...base,
            generation: {
                ...base.generation,
                sampling: { enabled: true },
            },
        };
        const harness = setup(settings);

        unwrap(await harness.service.request({
            savedModelId: harness.model.id,
            messages: [msg()],
        }).result);

        assert.equal(harness.captured?.sampling, undefined);
    });
});
