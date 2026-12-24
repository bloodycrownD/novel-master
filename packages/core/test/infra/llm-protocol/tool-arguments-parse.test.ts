import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  ToolArguments  } from "../../../src/api/common/net/tool-arguments.js";

describe("tool-arguments-parse", () => {
    it("空字符串当作没给参数，返回空对象", () => {
        const parsed = ToolArguments.parse("");
        assert.ok(parsed.ok);
        assert.deepEqual(parsed.value, {});
    });

    it("合法的 JSON 对象原样返回", () => {
        const parsed = ToolArguments.parse('{"path":"/tmp/a.txt"}');
        assert.ok(parsed.ok);
        assert.deepEqual(parsed.value, { path: "/tmp/a.txt" });
    });

    it("不是合法 JSON 时返回失败，不抛错", () => {
        const parsed = ToolArguments.parse("{not-json");
        assert.ok(!parsed.ok);
        assert.equal(parsed.error.code, 105013);
    });

    it("是合法 JSON 但不是对象（数字、数组、null）时也返回失败", () => {
        for (const raw of ["5", "[1,2]", "null"]) {
            assert.ok(!ToolArguments.parse(raw).ok, raw);
        }
    });
});
