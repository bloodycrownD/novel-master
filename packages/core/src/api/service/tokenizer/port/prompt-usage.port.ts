/**
 * token 用量读口服务端口（layer-exports-plan §4-90 H1）：方法为 PromptTokenUsage /
 * PromptLlmInputCount / TokenizerTextCount / ChunkCount / OpenAiStyleMessageCount /
 * serializePromptLlmInput 六件消费成员的逐字转调协议；shouldBail 弃权、Outcome
 * 通道、TokenCountCancelledError 哨兵语义不动。计数契约与驱动注册走
 * `@novel-master/core/driver/nmtp`；数据契约走 `@novel-master/core/model/tokenizer`。
 * 实例经 `@novel-master/core/factory`（createPromptUsage）装配。
 *
 * @module api/service/tokenizer/port/prompt-usage
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { ResolvedPromptTokens, ResolveCurrentPromptTokensOptions } from "../impl/prompt-usage.service.js";
import type { PromptTokenCountResult } from "@/internal/domain/repo/tokenizer/port/count-prompt-llm-input.port.js";

import type { CountPromptLlmInputParams } from "@/api/model/tokenizer/count-prompt-llm-input-params.js";
import type { TokenChunkCachePort } from "@/internal/domain/repo/tokenizer/port/token-chunk-cache.port.js";
import type { ApproxEncoding, ChunkCountStats } from "@/internal/domain/component/tokenizer/chunk-count.js";
import type { ChatTokenMessage } from "@/api/model/tokenizer/chat-token-message.js";
import type { TokenEncoder } from "@/internal/domain/component/tokenizer/count-openai-style-message.js";
import type { PromptAssemblyOptions } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import type { TokenRateSampler } from "@/api/model/chat/token-rate-sampler.js";
import type { IncrementalTokenCounter, IncrementalTokenCounterDeps } from "@/api/model/tokenizer/incremental-token-counter.js";

/** token 用量读口服务（apps 的 chat-prompt-tokens 与两个 tokenizer 驱动共用）。 */
export interface PromptUsageService {
    /** 用量读口（`PromptTokenUsage.resolve` 转调；Outcome 通道与 shouldBail 弃权点不动）。 */
    resolve(sessionId: string, params: CountPromptLlmInputParams, options?: ResolveCurrentPromptTokensOptions): Promise<Outcome<ResolvedPromptTokens>>;
    /** 精确计数编排（`PromptLlmInputCount.count` 转调；取消哨兵原样上抛）。 */
    countPromptLlmInput(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>>;
    /** 近似计数编排（`PromptLlmInputCount.countApproximate` 转调）。 */
    countApproximate(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>>;
    /** 整段文本真分词计数（`TokenizerTextCount.count` 转调；失败 1:1 兜底语义不变）。 */
    countText(encode: (text: string) => number, text: string): number;
    /** L2 块平面精确计数（`ChunkCount.withCache` 转调；端口在场按块查/写）。 */
    countChunksWithCache(text: string, chunks: TokenChunkCachePort | undefined, encodeText: (text: string) => number, stats?: ChunkCountStats): number;
    /** L2 块平面近似计数（`ChunkCount.approximate` 转调；编码表优先、折算兜底）。 */
    countChunksApproximate(text: string, chunks: TokenChunkCachePort | undefined, encoding: ApproxEncoding | null, stats?: ChunkCountStats): number;
    /** OpenAI 口径消息计数（`OpenAiStyleMessageCount.count` 转调；per-message overhead 公式不动）。 */
    countOpenAiStyle(encoding: TokenEncoder, messages: readonly ChatTokenMessage[], tiktokenModel: string): number;
    /** 串行 prompt 包装成 system 消息（`OpenAiStyleMessageCount.wrapSerializedPromptAsSystemMessage` 转调）。 */
    wrapSerializedPromptAsSystemMessage(serialized: string): ChatTokenMessage;
    /** 整串序列化（`serializePromptLlmInput` = PromptBuilder.cliText 转调；token 计数 parity 契约不变）。 */
    serializeInput(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<string, AppError>>;
    /** 尾窗增量计数器构造（`IncrementalTokenCounter.create` 逐字转调；encode 由宿主绑定，实例由应用自持）。 */
    createIncrementalTokenCounter(deps: IncrementalTokenCounterDeps): IncrementalTokenCounter;
    /** 流式速率滑窗采样器构造（原 factory 的 createSlidingTokenRate 归位；`SlidingTokenRate.createSampler` 逐字转调，同刻去重/时钟回拨丢弃/校正点重 seed 语义全在零件本体不动）。 */
    createRateSampler(): TokenRateSampler;
}
