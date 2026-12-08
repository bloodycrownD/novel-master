/**
 * tokenizer 服务出口（`@novel-master/core/service/tokenizer`）：token 用量
 * 读口（layer-exports-plan §3.2 tokenizer 行 H1 §4-90 归位产物）。六读口零件
 * （PromptTokenUsage / PromptLlmInputCount / TokenizerTextCount / ChunkCount /
 * OpenAiStyleMessageCount / serializePromptLlmInput）不再从出口转出，apps 与
 * 两个驱动经 `PromptUsageService`（`@novel-master/core/factory` 的
 * createPromptUsage 装配）逐字转调；增量计数器走 factory 的
 * createIncrementalTokenCounter（H3 §4-91）。计数契约与驱动注册走
 * `@novel-master/core/driver/nmtp`；数据契约走 `@novel-master/core/model/tokenizer`。
 *
 * @module api/service/tokenizer
 */

export type { PromptUsageService } from "./port/prompt-usage.port.js";
