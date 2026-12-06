/**
 * token 计数 parity 契约的取值点：`serializePromptLlmInput` =
 * {@link PromptBuilder.cliText}（对象属性，`export…from` 转发不了，import 后显式转发）。
 *
 * 取值点与 {@link PromptBuilder} 同居 manager/prompt（domain 侧）：manager/tokenizer
 * 的计数链（count-prompt-llm-input / resolve-current-prompt-tokens）直接引本模块，
 * 依赖闭包全在 domain 内（manager:tokenizer -> manager:prompt，R3 登记），
 * 不再经 service 层中转；外部驱动包仍经 `@novel-master/core/tokenizer` 入口取符号。
 *
 * @module domain/manager/prompt/serialize-prompt-llm-input
 */

import { PromptBuilder } from "./render-prompt.manager.js";

export const serializePromptLlmInput = PromptBuilder.cliText;
