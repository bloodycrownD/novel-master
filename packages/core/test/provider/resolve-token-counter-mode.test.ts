import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  TokenCounterMode  } from "../../src/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  Model  } from "../../src/api/model/provider/model.js";
import {  ModelDefaultSettingsFactory  } from "../../src/internal/domain/component/model/model-default-settings.factory.js";
import type { ModelSettings } from "../../src/api/model/provider/model-settings.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";

function modelWithCounter(id: string, tokenCounterMode: ModelSettings["internal"]["tokenCounterMode"]): Model {
    const base = ModelDefaultSettingsFactory.of("gpt-4o");
    return new Model(id, "p1", "gpt-4o", "gpt-4o", { ...base, internal: { ...base.internal, tokenCounterMode } }, true, 0, 0);
}

function stubModels(models: Record<string, Model>): { queryById(id: string): Promise<Result<Model | null, AppError>> } {
    return {
        async queryById(savedModelId: string) {
            return Result.ok(models[savedModelId] ?? null);
        },
    };
}

describe("resolveTokenCounterModeForModel", () => {
    it("returns auto for null or empty savedModelId", async () => {
        const models = stubModels({});
        assert.equal(unwrap(await TokenCounterMode.resolveForModel(models, null)), "auto");
        assert.equal(unwrap(await TokenCounterMode.resolveForModel(models, "")), "auto");
        assert.equal(unwrap(await TokenCounterMode.resolveForModel(models, undefined)), "auto");
    });

    it("delegates to queryById for saved model", async () => {
        const models = stubModels({ "00000000-0000-4000-8000-000000000010": modelWithCounter("00000000-0000-4000-8000-000000000010", "tiktoken") });
        assert.equal(
            unwrap(await TokenCounterMode.resolveForModel(models, "00000000-0000-4000-8000-000000000010")),
            "tiktoken",
        );
    });

    it("returns auto when saved model is unknown", async () => {
        const models = stubModels({});
        assert.equal(
            unwrap(await TokenCounterMode.resolveForModel(models, "00000000-0000-4000-8000-000000000000")),
            "auto",
        );
    });
});
