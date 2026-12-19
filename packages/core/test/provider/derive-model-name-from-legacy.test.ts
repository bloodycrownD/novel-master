import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  ModelDisplayName  } from "../../src/api/model/provider/format-model-display-name.js";

describe("formatModelDisplayName", () => {
    it("默认 modelName=vendor 时等于 legacy application path", () => {
        assert.equal(
            ModelDisplayName.format("openai", "gpt-4o"),
            "openai/gpt-4o",
        );
    });
});
