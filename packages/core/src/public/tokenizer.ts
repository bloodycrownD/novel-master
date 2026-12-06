/**
 * Token counting 出口 —— 契约（model/tokenizer）、纯件（component/tokenizer）、
 * KKV 缓存读写（repo/tokenizer）、编排与 registry 实例（manager/tokenizer）、
 * 机制留任件（infra/tokenizer）。导出符号面与重构前逐一一致。
 *
 * @module public/tokenizer
 */

export type {
    TokenCounterKind,
    TokenizerFamily,
} from "../domain/model/tokenizer/tokenizer-family.js";
export type { TokenCounter } from "../domain/repo/tokenizer/port/token-counter.port.js";
export type { TokenizerOverride } from "../domain/model/tokenizer/tokenizer-override.js";
export type {
    TokenCounterRegistry,
    ForVendorModelOptions,
} from "../domain/repo/tokenizer/port/token-counter-registry.port.js";
export {
    HeuristicTokenCounter,
    CHARACTERS_PER_TOKEN_RATIO,
} from "../domain/manager/tokenizer/heuristic-token-counter.manager.js";
export {
    DefaultTokenCounterRegistry,
} from "../domain/manager/tokenizer/create-default-registry.manager.js";
export {
    TokenizerFamilyResolver,
} from "../domain/component/tokenizer/resolve-tokenizer-family.js";
export { TokenizerTextCount } from "../infra/tokenizer/logic/count-text-with-tokenizer.js";
export {
    IncrementalTokenCounter,
} from "../infra/tokenizer/logic/incremental-token-counter.js";
export { ContextWindow } from "../domain/component/tokenizer/resolve-context-window.js";
export { ContextWindowSeed } from "../domain/component/tokenizer/seed-context-window-tokens.js";
export {
    CONTEXT_WINDOW_RULES,
    DEFAULT_CONTEXT_WINDOW_TOKENS,
} from "../domain/component/tokenizer/context-window-map.js";
export {
    PromptLlmInputCount,
    type CountPromptLlmInputParams,
    type PromptTokenCountResult,
} from "../domain/manager/tokenizer/count-prompt-llm-input.manager.js";
export {
    sessionApiPromptTokenCache,
} from "../domain/repo/tokenizer/session-api-prompt-token-cache.js";
export { SessionApiPromptTokenEntry } from "../domain/repo/tokenizer/session-api-prompt-token-store.js";
export { LastPromptUsage } from "../domain/manager/tokenizer/pick-last-prompt-usage.manager.js";
export {
    promptWholeCache,
    type PromptWholeCacheEntry,
} from "../domain/repo/tokenizer/prompt-whole-cache.js";
export {
    tokenChunkCache,
    TokenChunkCache,
} from "../domain/repo/tokenizer/token-chunk-cache.js";
// message-token-cache Step 3：双驱动块流程需要与 core 同源的确定性切分
// （golden 锁定行为），切分器本体不动、只接出导出面。
export { ChunkSplitter } from "../infra/tokenizer/logic/chunk-splitter.js";
export {
    CurrentPromptTokens,
    type ResolvedPromptTokens,
    type ResolveCurrentPromptTokensOptions,
} from "../domain/manager/tokenizer/resolve-current-prompt-tokens.manager.js";
export { PromptTokens } from "../domain/manager/tokenizer/resolve-prompt-tokens-with-backfill.manager.js";
// 跨包契约名（token 计数 parity）：driver / 三端 token 面共用；取值点
// （PromptBuilder.cliText）住 manager/prompt，与实现同居（R1-04 收口）。
export { serializePromptLlmInput } from "../domain/manager/prompt/serialize-prompt-llm-input.manager.js";
export { TokenCountTools } from "../domain/component/tokenizer/serialize-tools-for-token-count.js";
export {
    ChatTokenCount,
    type ChatTokenEncoder,
    type ChatTokenMessage,
    type ChatTokenCountKind,
    type CountTokensOptions,
} from "../domain/component/tokenizer/count-tokens.js";
export {
    OpenAiStyleMessageCount,
    type OpenAiStyleMessage,
} from "../domain/component/tokenizer/count-openai-style-message.js";
export {
    EncodingRegistry,
    type EncodingHandle,
} from "../infra/tokenizer/encoding-registry.js";
export {
    TokenCounterModePref,
} from "../domain/model/tokenizer/read-token-counter-mode-pref.js";
export { TokenizerRegistry } from "../domain/manager/tokenizer/registry.manager.js";
export type { TokenizerDriver } from "../domain/repo/tokenizer/port/tokenizer-driver.port.js";
