/**
 * token 用量读口服务端口（layer-exports-plan §4-90 H1）：方法为 PromptTokenUsage /
 * PromptLlmInputCount / TokenizerTextCount / serializePromptLlmInput 四件消费成员的
 * 逐字转调协议；shouldBail 弃权、Outcome 通道、TokenCountCancelledError 哨兵语义不动。
 * L2 块计数 / OpenAI 口径计数 / 增量计数器 / 速率滑窗纯零件已改
 * `@novel-master/core/common` 直接导出（ChunkCount / OpenAiStyleMessageCount /
 * IncrementalTokenCounter / SlidingTokenRate），不再占端口成员。
 * 计数契约与驱动注册走 `@novel-master/core/driver/nmtp`；数据契约走
 * `@novel-master/core/model/tokenizer`。实例经 `@novel-master/core/registry`
 * （createPromptUsage）装配。
 *
 * @module api/service/tokenizer/port/prompt-usage
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { ResolvedPromptTokens, ResolveCurrentPromptTokensOptions, EstimateSessionParams } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import type { SessionTokenStats } from "@/api/model/tokenizer/session-token-stats.js";
import type { PromptTokenCountResult } from "@/internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";

import type { CountPromptLlmInputParams } from "@/api/model/tokenizer/count-prompt-llm-input-params.js";
import type { ChatTokenMessage } from "@/api/model/tokenizer/chat-token-message.js";
import type { PromptAssemblyOptions } from "@/internal/domain/manager/prompt/render-prompt.manager.js";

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
    /** 串行 prompt 包装成 system 消息（`OpenAiStyleMessageCount.wrapSerializedPromptAsSystemMessage` 转调）。 */
    wrapSerializedPromptAsSystemMessage(serialized: string): ChatTokenMessage;
    /** 整串序列化（`serializePromptLlmInput` = PromptBuilder.cliText 转调；token 计数 parity 契约不变）。 */
    serializeInput(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<string, AppError>>;
    /** 会话 token 读口（R15；`PromptTokenUsage.estimateSession` 转调；弃权沿 null——裁决 A）。 */
    estimateSession(params: EstimateSessionParams): Promise<Result<SessionTokenStats | null, AppError>>;
    /** 会话兜底读口（R15；estimateSession 已知失败时 resilient 的回落通道：消息级近似序列化 + heuristic + 模型探测；弃权沿 null）。 */
    estimateSessionFallback(params: { projectId: string; sessionId: string }): Promise<Result<SessionTokenStats | null, AppError>>;
    /** 整段文本兜底计数（R15；吃掉两端对 `forFamily("heuristic")` 的直摸）。 */
    estimateText(text: string, savedModelId?: string): Promise<Result<number, AppError>>;
    /** 取消某会话在途的精确计数（R15；注册中心能力槽下发，desktop 缺省 no-op）。 */
    cancelSessionCounts(sessionId: string): void;
}
