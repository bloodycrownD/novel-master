/**
 * token 计数 parity 契约的取值点：`serializePromptLlmInput` =
 * {@link PromptBuilder.cliText}（对象属性，`export…from` 转发不了，import 后显式转发）。
 *
 * 独立成文件是刻意的：public/tokenizer 入口与 domain/manager/tokenizer 两个
 * 消费方（count-prompt-llm-input / resolve-current-prompt-tokens）都引本模块——
 * 若manager 反向引入口文件，入口 ↔ manager 成环（jest 的 CJS 转换下入口
 * 半成品 exports 被读出 undefined）。本文件只向上够到 service/prompt，下游
 * 无人回引，环不存在。
 *
 * @module public/tokenizer-serializer
 */

import { PromptBuilder } from "@/service/prompt/render-prompt.js";

export const serializePromptLlmInput = PromptBuilder.cliText;
