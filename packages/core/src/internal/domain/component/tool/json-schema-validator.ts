/**
 * JSON Schema 子集校验（Either 风格）：工具的入参 / 出参声明都是 JSON Schema，
 * 运行器按声明校验入参 / 出参。只认这里列出的关键字，子 schema 只认对象形态，不认识的一律忽略（MCP 这类
 * 外部声明可能带 `$ref` / `format` 等，校验不了就不拦）。不做类型转换、不填默认值。
 *
 * 遍历用显式待办栈而不是递归：每轮从栈顶取一帧处理，处理时只往栈里压新的帧，不嵌套调用自己。
 *
 * @module internal/domain/component/tool/json-schema-validator
 */

import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";
import type { JsonSchemaIssue } from "@/api/model/tool/json-schema-issue.js";

type Schema = Readonly<Record<string, unknown>>;
type Issues = JsonSchemaIssue[];
type Combinator = "anyOf" | "oneOf" | "allOf";

/**
 * 待办帧。`check`：按一份 schema 查一个值，问题记进它自己的 `issues`。
 * `combine`：anyOf / oneOf / allOf 的分支计数；每验一个分支要重新入栈等结果，所以带着进度。
 */
type Frame =
    | { readonly kind: "check"; readonly schema: Schema; readonly value: unknown; readonly path: string; readonly issues: Issues }
    | { readonly kind: "combine"; readonly keyword: Combinator; readonly branches: readonly unknown[]; readonly value: unknown; readonly path: string; readonly issues: Issues; index: number; passing: number; sink: Issues | null };

const COMBINATORS: readonly Combinator[] = ["anyOf", "oneOf", "allOf"];

/** 按声明校验值，通过时原值返回；失败时收齐全部问题作为错误侧。 */
export const JsonSchemaValidator = {
    validate(schema: Schema, value: unknown): Result<unknown, readonly JsonSchemaIssue[]> {
        const issues: Issues = [];
        const stack: Frame[] = [{ kind: "check", schema, value, path: "", issues }];
        while (true) {
            const frame = stack.pop();
            if (frame == null) {
                break;
            }
            if (frame.kind === "combine") {
                // 分支帧：上一个分支验完了就结算，再派下一个分支（自己重新入栈等它跑完）；全验完按关键字判定。
                const { keyword, branches, path, issues: sinkTo } = frame;
                // 回到本帧时上一个分支已跑完：它没报问题就算通过。
                if (frame.sink != null && frame.sink.length === 0) {
                    frame.passing += 1;
                }
                const branch = branches[frame.index];
                if (branch === undefined) {
                    const passing = frame.passing;
                    let satisfied = passing === branches.length;
                    if (keyword === "anyOf") {
                        satisfied = passing > 0;
                    } else if (keyword === "oneOf") {
                        satisfied = passing === 1;
                    }
                    if (!satisfied) {
                        const message = `${keyword} 不满足（通过的分支数 ${passing} / ${branches.length}）`;
                        sinkTo.push({ path, message: path === "" ? message : `${path}：${message}` });
                    }
                    continue;
                }
                frame.index += 1;
                // 子 schema 只认对象形态；不是对象的分支没法校验，算通过。
                if (!Guards.isRecord(branch)) {
                    frame.passing += 1;
                    stack.push(frame);
                    continue;
                }
                frame.sink = [];
                stack.push(frame, { kind: "check", schema: branch, value: frame.value, path, issues: frame.sink });
                continue;
            }

            // 检查帧：本值的检查就地报告；要下钻的子项逆序入栈，才能按生成顺序处理（栈后进先出）。
            const { schema: current, value: item, path, issues: own } = frame;
            const fail = (message: string): void => {
                own.push({ path, message: path === "" ? message : `${path}：${message}` });
            };
            // 子项路径：根下的第一层不带前缀点。
            const at = (key: string | number): string => (path === "" ? String(key) : `${path}.${key}`);
            const failAt = (key: string, message: string): void => {
                const target = at(key);
                own.push({ path: target, message: `${target}：${message}` });
            };
            if (current.type !== undefined) {
                const types: readonly unknown[] = Array.isArray(current.type) ? current.type : [current.type];
                if (!types.some((type) => typeof type === "string" && Guards.isJsonType(type, item))) {
                    fail(`类型应为 ${types.join(" | ")}，实际为 ${Guards.jsonTypeName(item)}`);
                    continue;
                }
            }
            if (Array.isArray(current.enum) && !current.enum.some((option: unknown) => JSON.stringify(option) === JSON.stringify(item))) {
                fail(`取值应为 [${current.enum.map((option: unknown) => JSON.stringify(option)).join(", ")}] 之一`);
            }
            if (current.const !== undefined && JSON.stringify(current.const) !== JSON.stringify(item)) {
                fail(`取值应为 ${JSON.stringify(current.const)}`);
            }
            if (typeof item === "number") {
                // `exclusiveMinimum` / `exclusiveMaximum` 为 true 时不含边界。
                const above = typeof current.minimum !== "number" || (current.exclusiveMinimum === true ? item > current.minimum : item >= current.minimum);
                const below = typeof current.maximum !== "number" || (current.exclusiveMaximum === true ? item < current.maximum : item <= current.maximum);
                if (!above || !below) {
                    fail(`数值 ${item} 超出限定范围`);
                }
            }
            if (typeof item === "string") {
                if ((typeof current.minLength === "number" && item.length < current.minLength) || (typeof current.maxLength === "number" && item.length > current.maxLength)) {
                    fail(`字符串长度 ${item.length} 超出限定范围`);
                }
                if (typeof current.pattern === "string" && !new RegExp(current.pattern).test(item)) {
                    fail(`字符串不匹配模式 ${current.pattern}`);
                }
            }
            const children: Frame[] = [];
            for (const keyword of COMBINATORS) {
                const list = current[keyword];
                if (Array.isArray(list)) {
                    children.push({ kind: "combine", keyword, branches: list, value: item, path, issues: own, index: 0, passing: 0, sink: null });
                }
            }
            if (Array.isArray(item)) {
                if ((typeof current.minItems === "number" && item.length < current.minItems) || (typeof current.maxItems === "number" && item.length > current.maxItems)) {
                    fail(`数组长度 ${item.length} 超出限定范围`);
                }
                const items = current.items;
                if (Guards.isRecord(items)) {
                    item.forEach((element, index) => children.push({ kind: "check", schema: items, value: element, path: at(index), issues: own }));
                }
            }
            if (Guards.isRecord(item)) {
                for (const key of Array.isArray(current.required) ? current.required : []) {
                    if (typeof key === "string" && !(key in item)) {
                        failAt(key, "缺少必填属性");
                    }
                }
                const properties = Guards.isRecord(current.properties) ? current.properties : {};
                for (const [key, property] of Object.entries(properties)) {
                    if (Guards.isRecord(property) && key in item) {
                        children.push({ kind: "check", schema: property, value: item[key], path: at(key), issues: own });
                    }
                }
                const patternProperties = Guards.isRecord(current.patternProperties) ? Object.entries(current.patternProperties) : [];
                for (const [key, element] of Object.entries(item)) {
                    const matched = patternProperties.filter(([pattern]) => new RegExp(pattern).test(key)).map(([, property]) => property).filter((property) => Guards.isRecord(property));
                    if (key in properties || matched.length > 0) {
                        for (const nested of matched) {
                            children.push({ kind: "check", schema: nested, value: element, path: at(key), issues: own });
                        }
                        continue;
                    }
                    if (current.additionalProperties === false) {
                        failAt(key, "不允许的额外属性");
                        continue;
                    }
                    if (Guards.isRecord(current.additionalProperties)) {
                        children.push({ kind: "check", schema: current.additionalProperties, value: element, path: at(key), issues: own });
                    }
                }
            }
            for (let index = children.length - 1; index >= 0; index -= 1) {
                stack.push(children[index]);
            }
        }
        return issues.length === 0 ? Result.ok(value) : Result.err(issues);
    },
};
