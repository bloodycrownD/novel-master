/**
 * JsonSchemaValidator.validate（internal/domain/component/tool/json-schema-validator）单测：工具入参 / 出参声明用的 JSON Schema 子集。
 * 覆盖：类型（含 type 数组）、必填、枚举 / 常量、数值与长度边界、数组元素、对象属性与
 * 额外属性、anyOf / oneOf / allOf、不认识的关键字放行、一次收齐全部问题。
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JsonSchemaValidator } from "../../src/internal/domain/component/tool/json-schema-validator.js";
import { unwrapErr } from "../helpers/result-unwrap.js";

describe("validateJsonSchema", () => {
    it("通过的值原样返回（不做类型转换、不填默认值）", () => {
        const value = { a: 1, b: "x" };
        const out = JsonSchemaValidator.validate({ type: "object", properties: { a: { type: "integer" }, b: { type: "string" }, c: { type: "boolean", default: true } }, required: ["a"] }, value);
        assert.ok(out.ok);
        assert.equal(out.value, value);
    });

    it("类型：type 数组、integer 拒绝小数与 NaN、object 拒绝数组与 null", () => {
        const nullable = { type: ["string", "null"] } as const;
        assert.ok(JsonSchemaValidator.validate(nullable, null).ok);
        assert.ok(JsonSchemaValidator.validate(nullable, "s").ok);
        assert.ok(!JsonSchemaValidator.validate(nullable, 1).ok);
        assert.ok(!JsonSchemaValidator.validate({ type: "integer" }, 1.5).ok);
        assert.ok(!JsonSchemaValidator.validate({ type: "number" }, Number.NaN).ok);
        assert.ok(!JsonSchemaValidator.validate({ type: "object" }, []).ok);
        assert.ok(!JsonSchemaValidator.validate({ type: "object" }, null).ok);
    });

    it("必填缺失与类型不符的问题都带属性路径", () => {
        const err = unwrapErr(JsonSchemaValidator.validate({ type: "object", properties: { a: { type: "integer", minimum: 1 } }, required: ["a", "b"] }, { a: 0 }));
        assert.deepEqual(err.map((issue) => issue.path).sort(), ["a", "b"]);
    });

    it("枚举 / 常量 / 数值与长度边界", () => {
        assert.ok(JsonSchemaValidator.validate({ type: "string", enum: ["GET", "POST"] }, "GET").ok);
        assert.ok(!JsonSchemaValidator.validate({ type: "string", enum: ["GET", "POST"] }, "PUT").ok);
        assert.ok(JsonSchemaValidator.validate({ const: true }, true).ok);
        assert.ok(!JsonSchemaValidator.validate({ const: true }, false).ok);
        assert.ok(JsonSchemaValidator.validate({ type: "integer", minimum: 1, maximum: 120 }, 120).ok);
        assert.ok(!JsonSchemaValidator.validate({ type: "integer", minimum: 1, maximum: 120 }, 121).ok);
        assert.ok(!JsonSchemaValidator.validate({ type: "integer", minimum: 1, maximum: 120 }, 0).ok);
        assert.ok(JsonSchemaValidator.validate({ type: "integer", minimum: 1, maximum: 5, exclusiveMaximum: true }, 1).ok);
        assert.ok(!JsonSchemaValidator.validate({ type: "integer", minimum: 1, maximum: 5, exclusiveMaximum: true }, 5).ok);
        assert.ok(!JsonSchemaValidator.validate({ type: "string", minLength: 1 }, "").ok);
        assert.ok(JsonSchemaValidator.validate({ type: "string", maxLength: 3 }, "abc").ok);
    });

    it("数组元素与长度、对象嵌套、额外属性", () => {
        const list = { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 } as const;
        assert.ok(JsonSchemaValidator.validate(list, ["a"]).ok);
        assert.ok(!JsonSchemaValidator.validate(list, []).ok);
        const err = unwrapErr(JsonSchemaValidator.validate(list, ["a", ""]));
        assert.equal(err[0]?.path, "1");
        assert.ok(JsonSchemaValidator.validate({ type: "object", properties: { o: { type: "object", properties: { n: { type: "integer" } }, required: ["n"] } }, required: ["o"] }, { o: { n: 1 } }).ok);
        assert.deepEqual(unwrapErr(JsonSchemaValidator.validate({ type: "object", properties: { o: { type: "object", properties: { n: { type: "integer" } }, required: ["n"] } }, required: ["o"] }, { o: {} })), [{ path: "o.n", message: "o.n：缺少必填属性" }]);
        assert.ok(!JsonSchemaValidator.validate({ type: "object", additionalProperties: false }, { x: 1 }).ok);
        const headers = { type: "object", additionalProperties: { type: "string" } } as const;
        assert.ok(JsonSchemaValidator.validate(headers, { a: "1" }).ok);
        assert.ok(!JsonSchemaValidator.validate(headers, { a: 1 }).ok);
    });

    it("anyOf / oneOf / allOf", () => {
        const branch = (type: string) => ({ type }) as const;
        assert.ok(JsonSchemaValidator.validate({ anyOf: [branch("string"), branch("number")] }, 1).ok);
        assert.ok(!JsonSchemaValidator.validate({ anyOf: [branch("string"), branch("number")] }, true).ok);
        assert.ok(JsonSchemaValidator.validate({ oneOf: [branch("string"), { type: "number", minimum: 2 }] }, 3).ok);
        assert.ok(!JsonSchemaValidator.validate({ oneOf: [branch("string"), { type: "number", minimum: 2 }] }, 1).ok);
        assert.ok(!JsonSchemaValidator.validate({ oneOf: [branch("number"), { type: "number", minimum: 2 }] }, 3).ok);
        assert.ok(JsonSchemaValidator.validate({ allOf: [branch("number"), { minimum: 2 }] }, 3).ok);
        assert.ok(!JsonSchemaValidator.validate({ allOf: [branch("number"), { minimum: 2 }] }, 1).ok);
    });

    it("不认识的关键字（$ref / format / description 等）一律放行，不拦也不报错", () => {
        assert.ok(JsonSchemaValidator.validate({ $ref: "#/definitions/X", type: "string", format: "email" }, "not-an-email").ok);
        assert.ok(JsonSchemaValidator.validate({ type: "object", properties: { a: { not: { type: "string" } } } }, { a: "x" }).ok);
    });
});
