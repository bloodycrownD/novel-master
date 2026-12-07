/**
 * Token counting 出口 —— 契约（model/tokenizer）、纯件（component/tokenizer）、
 * KKV 缓存读写（repo/tokenizer）、编排（manager/tokenizer）、用量读口
 * （service/tokenizer）、机制留任件（infra/tokenizer）。对外符号名保留
 * （C6）：CurrentPromptTokens 指向 service 位置；读口薄壳
 * PromptTokens 已退役（风格审查 r2：单行转手 + rawMessages 弃参），调用方直呼
 * CurrentPromptTokens.resolve。
 *
 * @module api/tokenizer
 */

export type {
    TokenizerFamily,
} from "../internal/domain/model/tokenizer/tokenizer-family.js";
export type { TokenCounter, TokenCountReading } from "../internal/domain/repo/tokenizer/port/token-counter.port.js";
export type { TokenizerFamilyRegistry } from "../internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
export { TokenCountCancelledError } from "../internal/domain/repo/tokenizer/port/token-cancel.port.js";
export type { TokenizerOverride } from "../internal/domain/model/tokenizer/tokenizer-override.js";
export {
    HeuristicTokenCounter,
    CHARACTERS_PER_TOKEN_RATIO,
} from "../internal/domain/component/tokenizer/heuristic-token-counter.js";
export {
    TokenizerFamilyResolver,
} from "../internal/domain/component/tokenizer/resolve-tokenizer-family.js";
export { TokenizerTextCount } from "../internal/infra/tokenizer/logic/count-text-with-tokenizer.js";
export {
    IncrementalTokenCounter,
} from "../internal/infra/tokenizer/logic/incremental-token-counter.js";
export { ContextWindow } from "../internal/domain/component/tokenizer/resolve-context-window.js";
export { PromptLlmInputCount } from "../internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";
// 计数契约类型本体在 repo port（随接口同居），barrel 直引 port、不经 manager 转手。
export type { CountPromptLlmInputParams } from "../internal/domain/repo/tokenizer/port/count-prompt-llm-input.port.js";
export {
    sessionApiPromptTokenCache,
} from "../internal/domain/repo/tokenizer/session-api-prompt-token-cache.js";
export {
    promptWholeCache,
} from "../internal/domain/repo/tokenizer/prompt-whole-cache.js";
export {
    tokenChunkCache,
    TokenChunkCache,
} from "../internal/domain/repo/tokenizer/token-chunk-cache.js";
// message-token-cache Step 3：双驱动块流程需要与 core 同源的确定性切分
// （golden 锁定行为），切分器本体不动、只接出导出面。
export { ChunkSplitter } from "../internal/infra/tokenizer/logic/chunk-splitter.js";
// L2 块平面计数件（双驱动共用：分块 → 逐块查端口 → miss 现算 → 写回 → 求和；
// 近似档编码表优先、折算兜底）。
export { ChunkCount } from "../internal/domain/component/tokenizer/chunk-count.js";
// 读口迁 service/tokenizer：CurrentPromptTokens 是对外保留名（C6），指向
// PromptTokenUsage 本体（压缩触发器与 agent-runner 改引新名）。
export {
    PromptTokenUsage as CurrentPromptTokens,
} from "./service/tokenizer/impl/prompt-usage.service.js";
// 跨包契约名（token 计数 parity）：driver / 三端 token 面共用；取值点
// （PromptBuilder.cliText）住 manager/prompt，与实现同居（R1-04 收口）。
export { serializePromptLlmInput } from "../internal/domain/manager/prompt/serialize-prompt-llm-input.manager.js";
export { TokenCountTools } from "../internal/domain/component/tokenizer/serialize-tools-for-token-count.js";
export {
    type ChatTokenMessage,
} from "../internal/domain/component/tokenizer/count-tokens.js";
export {
    OpenAiStyleMessageCount,
} from "../internal/domain/component/tokenizer/count-openai-style-message.js";
export {
    EncodingRegistry,
    type EncodingHandle,
} from "../internal/infra/tokenizer/encoding-registry.js";
