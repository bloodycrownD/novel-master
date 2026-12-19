import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  ModelIdCodec  } from "../../src/internal/domain/component/model/model-id.codec.js";

describe("application model id", () => {
    it("splits on first slash only", () => {
        const parsed = ModelIdCodec.parse("openai/gpt-4o/mini");
        if (!parsed.ok) {
            assert.fail(parsed.error.message);
        }
        assert.equal(parsed.value.providerId, "openai");
        assert.equal(parsed.value.vendorModelId, "gpt-4o/mini");
        assert.equal(ModelIdCodec.format("openai", "gpt-4o/mini"), "openai/gpt-4o/mini");
    });

    it("rejects invalid ids", () => {
        const parsed = ModelIdCodec.parse("nope");
        assert.equal(parsed.ok, false);
        if (!parsed.ok) {
            assert.equal(parsed.error.key, "PROVIDER_INVALID_ARGUMENT");
            assert.deepEqual(parsed.error.details, { modelId: "nope", detail: "Invalid application model id: nope" });
        }
    });

    it("normalizes vendor ids from application ids and API paths", () => {
        assert.equal(ModelIdCodec.normalize("zhipu", "zhipu/glm-4-flash"), "glm-4-flash");
        assert.equal(ModelIdCodec.normalize("zhipu", "models/glm-4-flash"), "glm-4-flash");
        assert.equal(ModelIdCodec.normalize("openai", "gpt-4o/mini"), "gpt-4o/mini");
        assert.equal(ModelIdCodec.format("zhipu", "zhipu/glm-4-flash"), "zhipu/glm-4-flash");
    });
});
