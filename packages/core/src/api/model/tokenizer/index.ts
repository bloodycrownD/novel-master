/**
 * tokenizer 域数据契约出口（`@novel-master/core/model/tokenizer`）：会话读口
 * 统计与尾窗增量计数器的类型（layer-exports-plan §3.2 tokenizer 行 mdl 段）。
 * 用量读口走 `@novel-master/core/service/tokenizer`。
 *
 * @module api/model/tokenizer
 */

// R15 会话读口统计（null 通道类型，裁决 M 上桶清单）：PromptTokenUsage.estimateSession 的读数形状。
export type { SessionTokenStats } from "./session-token-stats.js";
// 尾窗增量计数器读口形状与依赖类型（H3 §4-91 类型随工厂同组归位）：构造经
// 增量计数器值构造走 @novel-master/core/common 的 IncrementalTokenCounter.create，类型随数据契约住本出口。
export type { IncrementalTokenCounter, IncrementalTokenCounterDeps } from "./incremental-token-counter.js";
