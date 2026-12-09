/**
 * prompt 域服务端口（layer-exports-plan §3.2 prompt 行 H1 §4-70~75）：方法为
 * PromptBuilder / PromptPreviewTurns / PreviewThinkingContext 各零件消费成员的
 * 逐字转调协议；Result 通道与渲染顺序不动。applyThinkingContext /
 * validateLayout / extractBodyText 纯零件成员已改 `@novel-master/core/common`
 * 直接导出（ThinkingContext / AgentPromptLayoutValidate / MessageBodyText），
 * 不再占端口成员。数据契约走 `@novel-master/core/model/prompt`。
 *
 * @module api/service/prompt/port/prompt
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptAssemblyOptions } from "@/internal/domain/manager/prompt/render-prompt.manager.js";

import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import type { PromptLlmInput, PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { ResolvePreviewThinkingContextInput, ResolvedPreviewThinkingContext } from "../impl/resolve-preview-thinking-context.service.js";

/** prompt 域服务（LLM 输入构建 / 预览 / 预览思考上下文解析）。 */
export interface PromptService {
    /** 构建 LLM 输入（`PromptBuilder.llmInput` 转调；wire 形态，Result 通道不变）。 */
    llmInput(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<PromptLlmInput, AppError>>;
    /** 聚合预览轮（`PromptBuilder.previewTurns` 转调；渲染顺序不变）。 */
    previewTurns(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<PromptPreviewTurn[], AppError>>;
    /** 工具入参 JSON 的格子预览（`PromptPreviewTurns.formatToolUsePreviewJson` 转调）。 */
    formatToolUsePreviewJson(inputJson: string): string;
    /** 预览思考上下文解析（`PreviewThinkingContext.resolve` 转调；Result 通道不变）。 */
    resolvePreviewThinkingContext(input: ResolvePreviewThinkingContextInput): Promise<Result<ResolvedPreviewThinkingContext, AppError>>;
}
