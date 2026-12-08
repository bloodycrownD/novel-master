/**
 * token 用量读口服务实现（layer-exports-plan §4-90 H1）：方法体为 PromptTokenUsage /
 * PromptLlmInputCount / TokenizerTextCount / ChunkCount / OpenAiStyleMessageCount /
 * serializePromptLlmInput 六件消费成员的逐字转调（参数原样、返回原对象、
 * shouldBail 弃权 / Outcome 通道 / 取消哨兵语义不动）——端口协议边界，不是
 * 单行转手 wrapper。
 *
 * @module api/service/tokenizer/impl/default-prompt-usage
 */

import { PromptTokenUsage } from "./prompt-usage.service.js";
import { IncrementalTokenCounter } from "@/internal/infra/tokenizer/logic/incremental-token-counter.js";
import { type IncrementalTokenCounter as IncrementalTokenCounterContract, type IncrementalTokenCounterDeps } from "@/api/model/tokenizer/incremental-token-counter.js";
import { SlidingTokenRate } from "@/internal/domain/component/common/sliding-token-rate.js";
import { type TokenRateSampler } from "@/api/model/chat/token-rate-sampler.js";
import type { ResolvedPromptTokens, ResolveCurrentPromptTokensOptions } from "./prompt-usage.service.js";
import { PromptLlmInputCount } from "@/internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";
import { TokenizerTextCount } from "@/internal/infra/tokenizer/logic/count-text-with-tokenizer.js";
import { ChunkCount } from "@/internal/domain/component/tokenizer/chunk-count.js";
import type { ApproxEncoding, ChunkCountStats } from "@/internal/domain/component/tokenizer/chunk-count.js";
import { OpenAiStyleMessageCount } from "@/internal/domain/component/tokenizer/count-openai-style-message.js";
import type { TokenEncoder } from "@/internal/domain/component/tokenizer/count-openai-style-message.js";
import type { ChatTokenMessage } from "@/api/model/tokenizer/chat-token-message.js";
import { serializePromptLlmInput } from "@/internal/domain/manager/prompt/serialize-prompt-llm-input.manager.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { PromptAssemblyOptions } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { PromptTokenCountResult } from "@/internal/domain/repo/tokenizer/port/count-prompt-llm-input.port.js";

import type { CountPromptLlmInputParams } from "@/api/model/tokenizer/count-prompt-llm-input-params.js";
import type { TokenChunkCachePort } from "@/internal/domain/repo/tokenizer/port/token-chunk-cache.port.js";
import type { PromptUsageService as PromptUsageServicePort } from "../port/prompt-usage.port.js";

// nm-style: keep-public — PromptUsageService 端口实现单例：不直接被 import 消费，经 createPromptUsage() 工厂返回，两端 chat-prompt-tokens 与流式 token 估算经工厂取用。
export const DefaultPromptUsageService = {
    resolve(sessionId: string, params: CountPromptLlmInputParams, options?: ResolveCurrentPromptTokensOptions): Promise<Outcome<ResolvedPromptTokens>> {
        return PromptTokenUsage.resolve(sessionId, params, options);
    },

    countPromptLlmInput(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>> {
        return PromptLlmInputCount.count(params);
    },

    countApproximate(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>> {
        return PromptLlmInputCount.countApproximate(params);
    },

    countText(encode: (text: string) => number, text: string): number {
        return TokenizerTextCount.count(encode, text);
    },

    countChunksWithCache(text: string, chunks: TokenChunkCachePort | undefined, encodeText: (text: string) => number, stats?: ChunkCountStats): number {
        return ChunkCount.withCache(text, chunks, encodeText, stats);
    },

    countChunksApproximate(text: string, chunks: TokenChunkCachePort | undefined, encoding: ApproxEncoding | null, stats?: ChunkCountStats): number {
        return ChunkCount.approximate(text, chunks, encoding, stats);
    },

    countOpenAiStyle(encoding: TokenEncoder, messages: readonly ChatTokenMessage[], tiktokenModel: string): number {
        return OpenAiStyleMessageCount.count(encoding, messages, tiktokenModel);
    },

    wrapSerializedPromptAsSystemMessage(serialized: string): ChatTokenMessage {
        return OpenAiStyleMessageCount.wrapSerializedPromptAsSystemMessage(serialized);
    },

    serializeInput(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<string, AppError>> {
        return serializePromptLlmInput(layout, ctx, options);
    },

    createIncrementalTokenCounter(deps: IncrementalTokenCounterDeps): IncrementalTokenCounterContract {
        return IncrementalTokenCounter.create(deps);
    },

    createRateSampler(): TokenRateSampler {
        return SlidingTokenRate.createSampler();
    },
} as const satisfies PromptUsageServicePort;
