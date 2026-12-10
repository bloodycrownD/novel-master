/**
 * token 用量读口服务实现（layer-exports-plan §4-90 H1）：方法体为 PromptTokenUsage /
 * PromptLlmInputCount / TokenizerTextCount / serializePromptLlmInput 四件消费成员的
 * 逐字转调（参数原样、返回原对象、shouldBail 弃权 / Outcome 通道 / 取消哨兵
 * 语义不动）——端口协议边界，不是单行转手 wrapper。L2 块计数 / OpenAI 口径
 * 计数 / 增量计数器 / 速率滑窗纯零件已改 `@novel-master/core/common` 直接导出
 * （ChunkCount / OpenAiStyleMessageCount / IncrementalTokenCounter /
 * SlidingTokenRate），不再占端口成员。R15 扩员三成员
 * （estimateSession / estimateText / cancelSessionCounts）逐方法转调
 * PromptTokenUsage 单例。
 *
 * @module api/service/tokenizer/impl/default-prompt-usage
 */

import { PromptTokenUsage } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import type { ResolvedPromptTokens, ResolveCurrentPromptTokensOptions, EstimateSessionParams } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import { PromptLlmInputCount } from "@/internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";
import { TokenizerTextCount } from "@/api/common/tokenizer/count-text-with-tokenizer.js";
import { OpenAiStyleMessageCount } from "@/api/common/tokenizer/count-openai-style-message.js";
import type { ChatTokenMessage } from "@/api/model/tokenizer/chat-token-message.js";
import { serializePromptLlmInput } from "@/internal/domain/manager/prompt/serialize-prompt-llm-input.manager.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { PromptAssemblyOptions } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { PromptTokenCountResult } from "@/internal/domain/repo/tokenizer/port/count-prompt-llm-input.port.js";
import type { SessionTokenStats } from "@/api/model/tokenizer/session-token-stats.js";

import type { CountPromptLlmInputParams } from "@/api/model/tokenizer/count-prompt-llm-input-params.js";
import type { PromptUsageService as PromptUsageServicePort } from "../port/prompt-usage.port.js";

// nm-style: keep-public — PromptUsageService 端口实现单例：不直接被 import 消费，经 createPromptUsage() 工厂返回，两端 chat-prompt-tokens 与流式 token 估算经工厂取用。
export class DefaultPromptUsageService implements PromptUsageServicePort {
    resolve(sessionId: string, params: CountPromptLlmInputParams, options?: ResolveCurrentPromptTokensOptions): Promise<Outcome<ResolvedPromptTokens>> {
        return PromptTokenUsage.resolve(sessionId, params, options);
    }

    countPromptLlmInput(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>> {
        return PromptLlmInputCount.count(params);
    }

    countApproximate(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>> {
        return PromptLlmInputCount.countApproximate(params);
    }

    countText(encode: (text: string) => number, text: string): number {
        return TokenizerTextCount.count(encode, text);
    }

    wrapSerializedPromptAsSystemMessage(serialized: string): ChatTokenMessage {
        return OpenAiStyleMessageCount.wrapSerializedPromptAsSystemMessage(serialized);
    }

    serializeInput(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<string, AppError>> {
        return serializePromptLlmInput(layout, ctx, options);
    }

    /** 会话 token 读口（R15）：逐方法转调 PromptTokenUsage 单例。 */
    estimateSession(params: EstimateSessionParams): Promise<Result<SessionTokenStats | null, AppError>> {
        return PromptTokenUsage.estimateSession(params);
    }

    /** 会话兜底读口（R15）：逐方法转调 PromptTokenUsage 单例。 */
    // nm-style: keep-public — PromptUsageService 端口契约成员（R15 合并单源三件之一），mobile chat-prompt-tokens 经 promptUsageRepo（createPromptUsage 工厂直通本单例）消费，检测器隔着仓储行包装计数不到。
    estimateSessionFallback(params: { projectId: string; sessionId: string }): Promise<Result<SessionTokenStats | null, AppError>> {
        return PromptTokenUsage.estimateSessionFallback(params);
    }

    /** 整段文本兜底计数（R15）：逐方法转调 PromptTokenUsage 单例。 */
    estimateText(text: string, savedModelId?: string): Promise<Result<number, AppError>> {
        return PromptTokenUsage.estimateText(text, savedModelId);
    }

    /** 取消某会话在途的精确计数（R15）：逐方法转调 PromptTokenUsage 单例。 */
    cancelSessionCounts(sessionId: string): void {
        PromptTokenUsage.cancelSessionCounts(sessionId);
    }
}
