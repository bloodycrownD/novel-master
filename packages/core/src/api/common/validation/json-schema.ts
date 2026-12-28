/**
 * JSON Schema 子集校验（Either 风格）：工具的入参 / 出参声明都是 JSON Schema，
 * 运行器按声明校验入参 / 出参。只认这里列出的关键字，不认识的关键字一律忽略（MCP 这类
 * 外部声明可能带 `$ref` / `format` 等，校验不了就不拦）。不做类型转换、不填默认值。
 *
 * @module api/common/validation/json-schema
 */

import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";

/** 一条校验问题：`path` 是值所在的属性链（根为空串），`message` 带 `path` 前缀说哪里不对（直接可拼给模型看）。 */
export interface JsonSchemaIssue {
    readonly path: string;
    readonly message: string;
}

type Schema = Readonly<Record<string, unknown>>;

/** 子 schema 是对象形态；数组形态（JSON Schema 允许）按「任意一个通过」折成 anyOf。 */
function subSchema(branch: unknown): Schema | null {
    if (Array.isArray(branch)) {
        return { anyOf: branch };
    }
    return Guards.isRecord(branch) ? branch : null;
}

/** 追加一条问题；非根路径带在文案前。 */
function report(issues: JsonSchemaIssue[], path: string, message: string): void {
    issues.push({ path, message: path === "" ? message : `${path}：${message}` });
}

function joinPath(path: string, key: string | number): string {
    return path === "" ? String(key) : `${path}.${key}`;
}

/** 长度类关键字（minLength / maxLength / minItems / maxItems）的越界判定。 */
function outOfLength(length: number, min: unknown, max: unknown): boolean {
    return (typeof min === "number" && length < min) || (typeof max === "number" && length > max);
}

/** 递归校验：问题就地追加进 `issues`，不短路，一次把所有问题收齐。 */
// nm-style: keep-local — 递归 worker：按 schema 的嵌套结构自引用，内联不了。
function check(schema: Schema, value: unknown, path: string, issues: JsonSchemaIssue[]): void {
    const fail = (message: string): void => {
        report(issues, path, message);
    };

    for (const keyword of ["anyOf", "oneOf", "allOf"] as const) {
        const list = schema[keyword];
        if (!Array.isArray(list)) {
            continue;
        }
        let passing = 0;
        for (const branch of list) {
            const found: JsonSchemaIssue[] = [];
            const nested = subSchema(branch);
            if (nested == null || (check(nested, value, path, found), found.length === 0)) {
                passing += 1;
            }
        }
        let satisfied = passing === list.length;
        if (keyword === "anyOf") {
            satisfied = passing > 0;
        } else if (keyword === "oneOf") {
            satisfied = passing === 1;
        }
        if (!satisfied) {
            fail(`${keyword} 不满足（通过的分支数 ${passing} / ${list.length}）`);
        }
    }

    if (schema.type !== undefined) {
        const types: readonly unknown[] = Array.isArray(schema.type) ? schema.type : [schema.type];
        if (!types.some((type) => typeof type === "string" && Guards.isJsonType(type, value))) {
            fail(`类型应为 ${types.join(" | ")}，实际为 ${Guards.jsonTypeName(value)}`);
            return;
        }
    }
    if (Array.isArray(schema.enum) && !schema.enum.some((option: unknown) => JSON.stringify(option) === JSON.stringify(value))) {
        fail(`取值应为 [${schema.enum.map((option: unknown) => JSON.stringify(option)).join(", ")}] 之一`);
    }
    if (schema.const !== undefined && JSON.stringify(schema.const) !== JSON.stringify(value)) {
        fail(`取值应为 ${JSON.stringify(schema.const)}`);
    }

    if (typeof value === "number") {
        // `exclusiveMinimum` / `exclusiveMaximum` 为 true 时不含边界。
        const above = typeof schema.minimum !== "number" || (schema.exclusiveMinimum === true ? value > schema.minimum : value >= schema.minimum);
        const below = typeof schema.maximum !== "number" || (schema.exclusiveMaximum === true ? value < schema.maximum : value <= schema.maximum);
        if (!above || !below) {
            fail(`数值 ${value} 超出限定范围`);
        }
    }
    if (typeof value === "string") {
        if (outOfLength(value.length, schema.minLength, schema.maxLength)) {
            fail(`字符串长度 ${value.length} 超出限定范围`);
        }
        if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) {
            fail(`字符串不匹配模式 ${schema.pattern}`);
        }
    }
    if (Array.isArray(value)) {
        if (outOfLength(value.length, schema.minItems, schema.maxItems)) {
            fail(`数组长度 ${value.length} 超出限定范围`);
        }
        const items = subSchema(schema.items);
        if (items != null) {
            value.forEach((item, index) => check(items, item, joinPath(path, index), issues));
        }
    }
    if (Guards.isRecord(value)) {
        for (const key of Array.isArray(schema.required) ? schema.required : []) {
            if (typeof key === "string" && !(key in value)) {
                report(issues, joinPath(path, key), "缺少必填属性");
            }
        }
        const properties = Guards.isRecord(schema.properties) ? schema.properties : {};
        for (const [key, property] of Object.entries(properties)) {
            const nested = subSchema(property);
            if (nested != null && key in value) {
                check(nested, value[key], joinPath(path, key), issues);
            }
        }
        const patternProperties = Guards.isRecord(schema.patternProperties) ? Object.entries(schema.patternProperties) : [];
        for (const [key, item] of Object.entries(value)) {
            const matched = patternProperties.filter(([pattern]) => new RegExp(pattern).test(key)).map(([, property]) => subSchema(property));
            if (key in properties || matched.length > 0) {
                for (const nested of matched) {
                    if (nested != null) {
                        check(nested, item, joinPath(path, key), issues);
                    }
                }
                continue;
            }
            if (schema.additionalProperties === false) {
                report(issues, joinPath(path, key), "不允许的额外属性");
                continue;
            }
            const nested = subSchema(schema.additionalProperties);
            if (nested != null) {
                check(nested, item, joinPath(path, key), issues);
            }
        }
    }
}

/** 按声明校验值，通过时原值返回；失败时收齐全部问题作为错误侧。 */
// nm-style: keep-bare — 负责人拍板：本模块就是一个无状态纯函数，按 §9.7「只有一个函数 → 裸函数」写，不包对象壳。
export function validateJsonSchema(schema: Schema, value: unknown): Result<unknown, readonly JsonSchemaIssue[]> {
    const issues: JsonSchemaIssue[] = [];
    check(schema, value, "", issues);
    return issues.length === 0 ? Result.ok(value) : Result.err(issues);
}
