import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  TokenCounterMode  } from "../../src/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import type { ModelService } from "../../src/api/service/provider/port/model.port.js";
import {  unwrap  } from "../helpers/result-unwrap.js";

function stubModels(
    modes: Record<string, string>,
): Pick<ModelService, "getTokenCounterMode"> {
    return {
        // 错误通道迁移四期：getTokenCounterMode 走 Result 通道。
        async getTokenCounterMode(savedModelId: string) {
            const r: Awaited<ReturnType<ModelService["getTokenCounterMode"]>> =
                (modes[savedModelId] ?? "auto") as never;
            return r;
        },
    };
}

describe("resolveTokenCounterModeForModel", () => {
    it("returns auto for null or empty savedModelId", async () => {
        const models = stubModels({});
        assert.equal(unwrap(await TokenCounterMode.resolveForModel(models, null)), "auto");
        assert.equal(unwrap(await TokenCounterMode.resolveForModel(models, "")), "auto");
        assert.equal(
            unwrap(await TokenCounterMode.resolveForModel(models, undefined)),
            "auto",
        );
    });

    it("delegates to getTokenCounterMode for saved model", async () => {
        const models = stubModels({
            "00000000-0000-4000-8000-000000000010": "heuristic",
        });
        assert.equal(
            unwrap(await TokenCounterMode.resolveForModel(
                models,
                "00000000-0000-4000-8000-000000000010",
            )),
            "heuristic",
        );
    });
});
