/**
 * tokenizer 域数据契约出口（`@novel-master/core/model/tokenizer`）：分词覆盖
 * 配置与计数入参的类型（layer-exports-plan §3.2 tokenizer 行 mdl 段）。
 * 计数驱动注册与计数契约走 `@novel-master/core/driver/nmtp`；用量读口走
 * `@novel-master/core/service/tokenizer`。
 *
 * @module api/model/tokenizer
 */

export type { TokenizerOverride } from "./tokenizer-override.js";
export type { ChatTokenMessage } from "./chat-token-message.js";
// R15 会话读口统计（null 通道类型，裁决 M 上桶清单）：PromptTokenUsage.estimateSession 的读数形状。
export type { SessionTokenStats } from "./session-token-stats.js";
// 计数契约类型本体在 repo port（随接口同居），barrel 直引 port、不经 manager 转手。
export type { CountPromptLlmInputParams } from "./count-prompt-llm-input-params.js";
// 尾窗增量计数器读口形状与依赖类型（H3 §4-91 类型随工厂同组归位）：构造经
// 增量计数器值构造走 @novel-master/core/common 的 IncrementalTokenCounter.create，类型随数据契约住本出口。
export type { IncrementalTokenCounter, IncrementalTokenCounterDeps } from "./incremental-token-counter.js";
