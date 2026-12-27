/**
 * tokenizer 服务出口（`@novel-master/core/service/tokenizer`）：token 用量
 * 读口 `PromptUsageService`（`PromptUsageManager.estimateSession` 的端口）。
 * 数据契约走 `@novel-master/core/model/tokenizer`。
 *
 * @module api/service/tokenizer
 */

export type { PromptUsageService } from "./port/prompt-usage.port.js";
