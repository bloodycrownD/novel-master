/**
 * tokenizer 装配出口（`@novel-master/core/factory` 经 tokenizer 段）：token
 * 用量读口的装配入口（layer-exports-plan §3.2 tokenizer 行 H1 §4-90）。用量读口
 * 经 createPromptUsage 取服务单例，契约走 `@novel-master/core/service/tokenizer`。
 * 尾窗增量计数器（H3 §4-91）不再从 factory 转出：构造走 PromptUsageService 的
 * 增量计数器构造走 @novel-master/core/common 的 IncrementalTokenCounter.create，类型随数据契约走
 * `@novel-master/core/model/tokenizer`。
 *
 * @module api/factory/tokenizer/create-prompt-usage-service
 */

import { DefaultPromptUsageService } from "@/api/service/tokenizer/impl/default-prompt-usage.service.js";
import type { PromptUsageService } from "@/api/service/tokenizer/port/prompt-usage.port.js";

/** token 用量读口装配入口（§4-90 H1）：无状态服务实例，apps 与两个驱动共用。 */
// nm-style: keep-bare: §4-90 指定的 createPromptUsage() 装配入口（apps 业务 service 调用点按 createPromptUsage() 机械替换）。
export function createPromptUsage(): PromptUsageService {
    return new DefaultPromptUsageService();
}
