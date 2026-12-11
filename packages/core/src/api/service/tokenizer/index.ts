/**
 * tokenizer 服务出口（`@novel-master/core/service/tokenizer`）：token 用量
 * 读口（layer-exports-plan §3.2 tokenizer 行 H1 §4-90 归位产物）。六读口零件
 * （PromptTokenUsage / PromptLlmInputCount / TokenizerTextCount / ChunkCount /
 * OpenAiStyleMessageCount / serializePromptLlmInput）不再从出口转出，apps 与
 * 两个驱动经 `PromptUsageService`（`@novel-master/core/registry` 的
 * createPromptUsage 装配）逐字转调；增量计数器构造走本读口的
 * 增量计数器与速率滑窗采样器已改 `@novel-master/core/common` 直接导出
 * （IncrementalTokenCounter / SlidingTokenRate），其契约类型随数据契约走
 * `@novel-master/core/model/tokenizer` / `@novel-master/core/model/chat`。
 * 计数契约与驱动注册走 `@novel-master/core/driver/nmtp`。
 *
 * @module api/service/tokenizer
 */

export type { PromptUsageService } from "./port/prompt-usage.port.js";
