/**
 * prompt 域服务实现（layer-exports-plan §3.2 prompt 行 H1 §4-70~75）：方法体为
 * PromptBuilder / PromptPreviewTurns / PreviewThinkingContext 各零件消费成员的
 * 逐字转调（参数原样、Result 通道与渲染顺序不变）——端口协议边界。
 * applyThinkingContext / validateLayout / extractBodyText 纯零件成员已改
 * `@novel-master/core/common` 直接导出（ThinkingContext /
 * AgentPromptLayoutValidate / MessageBodyText），不再占端口成员。
 *
 * @module api/service/prompt/impl/prompt
 */

import { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import { PromptPreviewTurns } from "@/internal/domain/component/prompt/prompt-preview-turns.js";
import { PreviewThinkingContext } from "./resolve-preview-thinking-context.service.js";
import type { PromptAssemblyOptions } from "@/internal/domain/manager/prompt/render-prompt.manager.js";

import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptLlmInput, PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ResolvePreviewThinkingContextInput, ResolvedPreviewThinkingContext } from "./resolve-preview-thinking-context.service.js";
import type { PromptService as PromptServicePort } from "../port/prompt.port.js";

export const PromptService = {
    llmInput(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<PromptLlmInput, AppError>> {
        return PromptBuilder.llmInput(layout, ctx, options);
    },

    previewTurns(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<PromptPreviewTurn[], AppError>> {
        return PromptBuilder.previewTurns(layout, ctx, options);
    },

    formatToolUsePreviewJson(inputJson: string): string {
        return PromptPreviewTurns.formatToolUsePreviewJson(inputJson);
    },

    resolvePreviewThinkingContext(input: ResolvePreviewThinkingContextInput): Promise<Result<ResolvedPreviewThinkingContext, AppError>> {
        return PreviewThinkingContext.resolve(input);
    },
} as const satisfies PromptServicePort;
