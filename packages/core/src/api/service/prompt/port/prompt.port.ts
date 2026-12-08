/**
 * prompt 域服务端口（layer-exports-plan §3.2 prompt 行 H1 §4-70~75）：方法为
 * PromptBuilder / PromptPreviewTurns / ThinkingContext / PreviewThinkingContext /
 * AgentPromptLayoutValidate / MessageBodyText 各零件消费成员的逐字转调协议；
 * Result 通道与渲染顺序不动。数据契约走 `@novel-master/core/model/prompt`。
 *
 * @module api/service/prompt/port/prompt
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { ContentBlock } from "@/api/model/chat/content-block.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptAssemblyOptions } from "@/internal/domain/manager/prompt/render-prompt.manager.js";

import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import type { PromptLayoutError } from "@/internal/domain/model/prompt/validate-agent-prompt-layout.js";
import type { PromptLlmInput, PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { ThinkingContextOptions } from "@/internal/domain/manager/prompt/apply-thinking-context-for-llm.manager.js";
import type { ResolvePreviewThinkingContextInput, ResolvedPreviewThinkingContext } from "../impl/resolve-preview-thinking-context.service.js";

/** prompt 域服务（LLM 输入构建 / 预览 / 思考上下文 / 布局校验 / 正文提取）。 */
export interface PromptService {
    /** 构建 LLM 输入（`PromptBuilder.llmInput` 转调；wire 形态，Result 通道不变）。 */
    llmInput(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<PromptLlmInput, AppError>>;
    /** 聚合预览轮（`PromptBuilder.previewTurns` 转调；渲染顺序不变）。 */
    previewTurns(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<PromptPreviewTurn[], AppError>>;
    /** 工具入参 JSON 的格子预览（`PromptPreviewTurns.formatToolUsePreviewJson` 转调）。 */
    formatToolUsePreviewJson(inputJson: string): string;
    /** 思考上下文预过滤（`ThinkingContext.applyForLlm` 转调）。 */
    applyThinkingContext(messages: readonly ChatMessageData[], options: ThinkingContextOptions): ChatMessageData[];
    /** 预览思考上下文解析（`PreviewThinkingContext.resolve` 转调；Result 通道不变）。 */
    resolvePreviewThinkingContext(input: ResolvePreviewThinkingContextInput): Promise<Result<ResolvedPreviewThinkingContext, AppError>>;
    /** agent 提示词布局校验（`AgentPromptLayoutValidate.validate` 转调；错误码不变）。 */
    validateLayout(layout: AgentPromptLayout): Result<AgentPromptLayout, PromptLayoutError>;
    /** 从内容块提取正文（`MessageBodyText.fromBlocks` 转调；提取规则不变）。 */
    extractBodyText(blocks: readonly ContentBlock[]): string;
}
