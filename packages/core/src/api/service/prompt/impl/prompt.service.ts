/**
 * prompt 域服务实现（layer-exports-plan §3.2 prompt 行 H1 §4-70~75）：方法体为
 * PromptPreviewTurns 零件消费成员的逐字转调（参数原样、Result 通道与渲染顺序
 * 不变）——端口协议边界。applyThinkingContext / validateLayout / extractBodyText
 * 纯零件成员已改 `@novel-master/core/common` 直接导出（ThinkingContextFilter 已按
 * §一表 17 收回 internal/domain/component/prompt/），不再占端口成员；
 * llmInput / previewTurns 端口成员已撤（零消费，编排链内部直接调 PromptBuilder）。
 * R6/R7 编排成员：previewRealTurns / buildSessionPromptInput 逐方法转调
 * internal/domain/manager/chat/ 的 PromptPreviewManager / SessionPromptInputManager
 * （裁决①：业务逻辑住管理器，服务逐方法转调）。两管理器住内部行
 * （promptPreviewManager / sessionPromptInputManager，行缓存同代一份），依赖改类内
 * 取值属性直取（对象装配拍板②；服务层边界守卫④清偿：原 mountOrchestration 挂载
 * 接缝是服务调另一服务形态，随取件整改退役，2026-12-12）。
 *
 * @module api/service/prompt/impl/prompt
 */

import type { SessionScope } from "@/api/model/session/session-scope.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { PromptPreviewTurns } from "@/internal/domain/component/prompt/tool-args-preview-formatter.js";
import type { PromptPreviewManager } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";

import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { PromptService as PromptServicePort } from "../port/prompt.port.js";

export class DefaultPromptService implements PromptServicePort {
    /** R6 预览九步链管理器（内部行 promptPreviewManager，行缓存同代一份）。 */
    private get previewManager(): PromptPreviewManager { return CoreContainer.get("promptPreviewManager"); }

    /** R7 会话提示词输入组装管理器（内部行 sessionPromptInputManager）。 */
    private get sessionPromptInputManager() { return CoreContainer.get("sessionPromptInputManager"); }

    formatToolUsePreviewJson(inputJson: string): string {
        return PromptPreviewTurns.formatToolUsePreviewJson(inputJson);
    }

    /** 真实提示词预览九步链（R6）：逐方法转调 PromptPreviewManager.buildRealTurns。 */
    async previewRealTurns(params: SessionScope): Promise<Result<readonly PromptPreviewTurn[], AppError>> {
        return this.previewManager.buildRealTurns(params);
    }

    /** 会话提示词输入组装（R7）：逐方法转调 SessionPromptInputManager.build；弃权沿 null 通道（裁决 A）。 */
    buildSessionPromptInput(params: SessionScope): Promise<Result<SessionPromptInputBundle | null, AppError>> {
        return this.sessionPromptInputManager.build(params);
    }
}
