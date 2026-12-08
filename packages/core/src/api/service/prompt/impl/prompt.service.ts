/**
 * prompt 域服务实现（layer-exports-plan §3.2 prompt 行 H1 §4-70~75）：方法体为
 * PromptBuilder / PromptPreviewTurns / ThinkingContext / PreviewThinkingContext /
 * AgentPromptLayoutValidate / MessageBodyText 各零件消费成员的逐字转调（参数
 * 原样、Result 通道与渲染顺序不变）——端口协议边界，不是单行转手 wrapper。
 *
 * @module api/service/prompt/impl/prompt
 */

import { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import { PromptPreviewTurns } from "@/internal/domain/component/prompt/prompt-preview-turns.js";
import { ThinkingContext } from "@/internal/domain/manager/prompt/apply-thinking-context-for-llm.manager.js";
import { PreviewThinkingContext } from "./resolve-preview-thinking-context.service.js";
import { AgentPromptLayoutValidate } from "@/internal/domain/model/prompt/validate-agent-prompt-layout.js";
import { MessageBodyText } from "@/internal/domain/component/chat/content/message-body-text.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { ContentBlock } from "@/api/model/chat/content-block.js";
import type { PromptAssemblyOptions } from "@/internal/domain/manager/prompt/render-prompt.manager.js";

import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptLlmInput, PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { ThinkingContextOptions } from "@/internal/domain/manager/prompt/apply-thinking-context-for-llm.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { PromptLayoutError } from "@/internal/domain/model/prompt/validate-agent-prompt-layout.js";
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

    applyThinkingContext(messages: readonly ChatMessageData[], options: ThinkingContextOptions): ChatMessageData[] {
        return ThinkingContext.applyForLlm(messages, options);
    },

    resolvePreviewThinkingContext(input: ResolvePreviewThinkingContextInput): Promise<Result<ResolvedPreviewThinkingContext, AppError>> {
        return PreviewThinkingContext.resolve(input);
    },

    validateLayout(layout: AgentPromptLayout): Result<AgentPromptLayout, PromptLayoutError> {
        return AgentPromptLayoutValidate.validate(layout);
    },

    extractBodyText(blocks: readonly ContentBlock[]): string {
        return MessageBodyText.fromBlocks(blocks);
    },
} as const satisfies PromptServicePort;
