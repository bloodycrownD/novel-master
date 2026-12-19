/**
 * SQL template evaluator (phase 2): walks AST with a context stack.
 * Produces final SQL text and ordered parameters for prepared statements.
 */

import { Result } from "@/api/common/errors/result.js";
import { SqlTemplateContext, type ContextStack } from "./context.js";
import { SqlTemplateError } from "./errors.js";
import { SqlTemplateExpression } from "./expression.js";
import { SqlTemplateTrim } from "./tags/trim.js";
import { SqlTemplateWhere } from "./tags/where.js";
import type { AstNode } from "./types.js";

/** 求值累积槽：SQL 片段与绑定参数按树序累积。 */
export interface EvaluateState {
    parts: string[];
    parameters: unknown[];
}

/**
 * Evaluates an AST against runtime parameters.
 * AST 求值递归器：stack / state / placeholder 三态贯穿整棵树，入口装配由
 * SqlTemplateParser.parse 承担。
 */
export const SqlTemplateEvaluate = {
    // nm-style: keep-local — nodes 与自身递归（foreach/if/where/trim/choose 子树）共享 stack、state 累积槽与 placeholder，内联会把树遍历状态机拆散进每个 case。
    nodes(nodes: AstNode[], stack: ContextStack, state: EvaluateState, placeholder: string): Result<null, SqlTemplateError> {
        for (const node of nodes) {
            switch (node.type) {
                case "text":
                    state.parts.push(node.value);
                    break;
                case "bind": {
                    const value = SqlTemplateContext.resolvePath(stack, node.path);
                    if (node.kind === "hash") {
                        state.parts.push(placeholder);
                        state.parameters.push(value);
                    } else {
                        state.parts.push(value === null || value === undefined ? "" : String(value));
                    }
                    break;
                }
                case "if": {
                    const test = SqlTemplateExpression.evaluateTest(node.test, stack, { offset: node.testOffset });
                    if (!test.ok) return Result.err(test.error);
                    if (test.value) {
                        const children = SqlTemplateEvaluate.nodes(node.children, stack, state, placeholder);
                        if (!children.ok) return Result.err(children.error);
                    }
                    break;
                }
                case "where": {
                    const innerState: EvaluateState = { parts: [], parameters: [] };
                    const children = SqlTemplateEvaluate.nodes(node.children, stack, innerState, placeholder);
                    if (!children.ok) return Result.err(children.error);
                    state.parameters.push(...innerState.parameters);
                    const wrapped = SqlTemplateWhere.wrap(innerState.parts.join(""));
                    if (wrapped) state.parts.push(wrapped);
                    break;
                }
                case "foreach": {
                    const collection = SqlTemplateContext.resolvePath(stack, node.attrs.collection);
                    let items: unknown[];
                    if (collection === null || collection === undefined) items = [];
                    else if (Array.isArray(collection)) items = collection;
                    else if (typeof collection === "object") items = Object.values(collection as Record<string, unknown>);
                    else items = [];
                    if (items.length === 0) break;

                    if (node.attrs.in === "json") {
                        let fields: string[] = [];
                        if (node.attrs.fields !== undefined) {
                            fields = node.attrs.fields.split(",").map((field) => field.trim()).filter((field) => field.length > 0);
                        }
                        if (node.attrs.fields !== undefined && fields.some((field) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(field))) {
                            return Result.err(new SqlTemplateError("MALFORMED_TAG", `Invalid fields on json foreach: ${node.attrs.fields}`));
                        }
                        const projection = fields.length === 0 ? "value" : fields.map((field) => `json_extract(value, '$.${field}')`).join(", ");
                        state.parts.push(`(SELECT ${projection} FROM json_each(?))`);
                        state.parameters.push(JSON.stringify(items));
                        break;
                    }

                    const open = node.attrs.open ?? "";
                    const close = node.attrs.close ?? "";
                    const separator = node.attrs.separator ?? "";
                    const chunks: string[] = [];

                    // forEach 回调无法短路递归失败，改下标循环保持迭代顺序不变。
                    for (let index = 0; index < items.length; index++) {
                        const item = items[index];
                        const frame: Record<string, unknown> = {
                            [node.attrs.item]: item,
                        };
                        if (node.attrs.index) {
                            frame[node.attrs.index] = index;
                        }
                        const childStack = [...stack, frame];
                        const chunkState: EvaluateState = { parts: [], parameters: [] };
                        const chunk = SqlTemplateEvaluate.nodes(node.children, childStack, chunkState, placeholder);
                        if (!chunk.ok) return Result.err(chunk.error);
                        state.parameters.push(...chunkState.parameters);
                        chunks.push(chunkState.parts.join(""));
                    }

                    state.parts.push(open + chunks.join(separator) + close);
                    break;
                }
                case "trim": {
                    const innerState: EvaluateState = { parts: [], parameters: [] };
                    const children = SqlTemplateEvaluate.nodes(node.children, stack, innerState, placeholder);
                    if (!children.ok) return Result.err(children.error);
                    state.parameters.push(...innerState.parameters);
                    let content = innerState.parts.join("");
                    for (const token of SqlTemplateTrim.parseOverrides(node.attrs.prefixOverrides)) {
                        const re = new RegExp(`^\\s*${SqlTemplateTrim.escapeRegExp(token)}(?!\\w)\\s*`, "i");
                        if (re.test(content)) {
                            content = content.replace(re, "");
                        }
                    }
                    for (const token of SqlTemplateTrim.parseOverrides(node.attrs.suffixOverrides)) {
                        const re = new RegExp(`\\s*${SqlTemplateTrim.escapeRegExp(token)}(?!\\w)\\s*$`, "i");
                        if (re.test(content)) {
                            content = content.replace(re, "");
                        }
                    }
                    state.parts.push(`${node.attrs.prefix ?? ""}${content}${node.attrs.suffix ?? ""}`);
                    break;
                }
                case "choose": {
                    let matched = false;
                    for (const when of node.whens) {
                        const test = SqlTemplateExpression.evaluateTest(when.test, stack, { offset: when.testOffset });
                        if (!test.ok) return Result.err(test.error);
                        if (test.value) {
                            const children = SqlTemplateEvaluate.nodes(when.children, stack, state, placeholder);
                            if (!children.ok) return Result.err(children.error);
                            matched = true;
                            break;
                        }
                    }
                    if (!matched && node.otherwise) {
                        const children = SqlTemplateEvaluate.nodes(node.otherwise, stack, state, placeholder);
                        if (!children.ok) return Result.err(children.error);
                    }
                    break;
                }
                default: {
                    const _exhaustive: never = node;
                    return _exhaustive;
                }
            }
        }
        return Result.ok(null);
    },
} as const;
