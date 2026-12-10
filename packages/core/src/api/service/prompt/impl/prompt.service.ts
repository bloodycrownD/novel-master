/**
 * prompt 域服务实现（layer-exports-plan §3.2 prompt 行 H1 §4-70~75）：方法体为
 * PromptPreviewTurns 零件消费成员的逐字转调（参数原样、Result 通道与渲染顺序
 * 不变）——端口协议边界。applyThinkingContext / validateLayout / extractBodyText
 * 纯零件成员已改 `@novel-master/core/common` 直接导出（ThinkingContext 已按
 * §一表 17 收回 internal/domain/component/prompt/），不再占端口成员；
 * llmInput / previewTurns 端口成员已撤（零消费，编排链内部直接调 PromptBuilder）。
 * R6/R7 编排成员：previewRealTurns / buildSessionPromptInput 逐方法转调
 * internal/domain/manager/chat/ 的 PromptPreviewManager / SessionPromptInputManager
 * （裁决①：业务逻辑住管理器，服务逐方法转调）。
 *
 * @module api/service/prompt/impl/prompt
 */

import { PromptPreviewTurns } from "@/internal/domain/component/prompt/prompt-preview-turns.js";
import { PromptPreviewManager } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import { SessionPromptInputManager, type SessionPromptInputBundle } from "@/internal/domain/manager/chat/session-prompt-input.manager.js";
import { AssertionError } from "@/api/common/assert.js";

import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { PromptService as PromptServicePort } from "../port/prompt.port.js";

export class DefaultPromptService implements PromptServicePort {
    private previewManager: PromptPreviewManager | undefined;
    private sessionPromptInputManager: SessionPromptInputManager | undefined;

    formatToolUsePreviewJson(inputJson: string): string {
        return PromptPreviewTurns.formatToolUsePreviewJson(inputJson);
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

    /**
   * 装配期挂载 R6/R7 编排管理器（FamilyRegistryContainer 惯例）：manager 组装
   * （deps 收口与 new）在 factory/tokenizer 的 mountPromptOrchestration，本方法
   * 只收成品实例。重复调用覆盖（模块级单例的依赖只能装配期注入）。
   */
    // nm-style: keep-public — 装配接缝：唯一调用点在 factory/tokenizer 的 mountPromptOrchestration（经单例 PromptService 成员调用，检测器跨文件归因不到类成员）；本方法独占私有字段 previewManager/sessionPromptInputManager 的写入，承载 previewRealTurns/buildSessionPromptInput 的装配不变量。
    mountOrchestration(deps: { readonly preview: PromptPreviewManager; readonly sessionPromptInput: SessionPromptInputManager }): void {
        this.previewManager = deps.preview;
        this.sessionPromptInputManager = deps.sessionPromptInput;
    }
}

export const PromptService = new DefaultPromptService();
