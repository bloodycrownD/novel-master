/**
 * prompt 域服务实现（layer-exports-plan §3.2 prompt 行 H1 §4-70~75）：方法体为
 * PromptBuilder / PromptPreviewTurns / PreviewThinkingContext 各零件消费成员的
 * 逐字转调（参数原样、Result 通道与渲染顺序不变）——端口协议边界。
 * applyThinkingContext / validateLayout / extractBodyText 纯零件成员已改
 * `@novel-master/core/common` 直接导出（ThinkingContext 已按 §一表 17 收回
 * internal/domain/component/prompt/），不再占端口成员。
 * R6/R7 编排成员：previewRealTurns / buildSessionPromptInput 逐方法转调
 * internal/domain/manager/chat/ 的 PromptPreviewManager / SessionPromptInputManager
 * （裁决①：业务逻辑住管理器，服务逐方法转调）——两管理器由装配面构造后经
 * {@link DefaultPromptService.mountOrchestration} 挂载（同 FamilyRegistryContainer
 * 的装配期注入惯例；模块级单例的依赖只能装配期注入）。
 *
 * @module api/service/prompt/impl/prompt
 */

import { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import { PromptPreviewTurns } from "@/internal/domain/component/prompt/prompt-preview-turns.js";
import { PreviewThinkingContext } from "@/internal/domain/component/prompt/resolve-preview-thinking-context.js";
import { PromptPreviewManager } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import { SessionPromptInputManager, type SessionPromptInputBundle } from "@/internal/domain/manager/chat/session-prompt-input.manager.js";
import { AssertionError } from "@/api/common/assert.js";
import type { PromptAssemblyOptions } from "@/internal/domain/manager/prompt/render-prompt.manager.js";

import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { PromptLlmInput, PromptRenderContext } from "@/api/model/prompt/prompt-render-context.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ResolvePreviewThinkingContextInput, ResolvedPreviewThinkingContext } from "@/internal/domain/component/prompt/resolve-preview-thinking-context.js";
import type { PromptService as PromptServicePort } from "../port/prompt.port.js";

/** R6/R7 编排管理器的装配期挂载入参（组合工厂构造后传入）。 */
export interface PromptServiceOrchestration {
    /** 真实提示词预览编排管理器（R6）。 */
    readonly preview: PromptPreviewManager;
    /** 会话提示词输入组装管理器（R7）。 */
    readonly sessionPromptInput: SessionPromptInputManager;
}

export class DefaultPromptService implements PromptServicePort {
    private previewManager: PromptPreviewManager | undefined;
    private sessionPromptInputManager: SessionPromptInputManager | undefined;

    /** 装配期挂载 R6/R7 编排管理器（成员调用前必须完成；重复挂载覆盖）。 */
    mountOrchestration(deps: PromptServiceOrchestration): void {
        this.previewManager = deps.preview;
        this.sessionPromptInputManager = deps.sessionPromptInput;
    }

    llmInput(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<PromptLlmInput, AppError>> {
        return PromptBuilder.llmInput(layout, ctx, options);
    }

    previewTurns(layout: AgentPromptLayout, ctx: PromptRenderContext, options?: PromptAssemblyOptions): Promise<Result<PromptPreviewTurn[], AppError>> {
        return PromptBuilder.previewTurns(layout, ctx, options);
    }

    formatToolUsePreviewJson(inputJson: string): string {
        return PromptPreviewTurns.formatToolUsePreviewJson(inputJson);
    }

    resolvePreviewThinkingContext(input: ResolvePreviewThinkingContextInput): Promise<Result<ResolvedPreviewThinkingContext, AppError>> {
        return PreviewThinkingContext.resolve(input);
    }

    /** 真实提示词预览九步链（R6）：逐方法转调 PromptPreviewManager.buildRealTurns。 */
    async previewRealTurns(params: { projectId: string; sessionId: string }): Promise<Result<readonly PromptPreviewTurn[], AppError>> {
        const manager = this.previewManager;
        // nm-throw: keep — 装配不变量破坏（本成员被调用前装配面必须 mountOrchestration；装配缺失是装配代码写错，静默只会掩盖根因），按总纲走 AssertionError，不占产品码，依赖方 IPC 兜底转码收口
        if (manager == null) throw new AssertionError("PromptService.previewRealTurns：预览编排管理器未挂载（装配缺失）");
        return manager.buildRealTurns(params);
    }

    /** 会话提示词输入组装（R7）：逐方法转调 SessionPromptInputManager.build；弃权沿 null 通道（裁决 A）。 */
    buildSessionPromptInput(params: { projectId: string; sessionId: string }): Promise<Result<SessionPromptInputBundle | null, AppError>> {
        const manager = this.sessionPromptInputManager;
        // nm-throw: keep — 装配不变量破坏（本成员被调用前装配面必须 mountOrchestration；装配缺失是装配代码写错，静默只会掩盖根因），按总纲走 AssertionError，不占产品码，依赖方 IPC 兜底转码收口
        if (manager == null) throw new AssertionError("PromptService.buildSessionPromptInput：会话提示词输入组装管理器未挂载（装配缺失）");
        return manager.build(params);
    }
}

export const PromptService = new DefaultPromptService();
