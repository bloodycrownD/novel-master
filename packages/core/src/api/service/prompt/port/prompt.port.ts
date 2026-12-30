/**
 * prompt 域服务端口（layer-exports-plan §3.2 prompt 行 H1 §4-70~75）：方法为
 * PromptPreviewTurns 零件消费成员的逐字转调协议；Result 通道与渲染顺序不动。
 * applyThinkingContext / validateLayout / extractBodyText 纯零件成员已改
 * `@novel-master/core/common` 直接导出（ThinkingContextFilter 已按 §一表 17 收回
 * internal/domain/component/prompt/）；resolvePreviewThinkingContext 成员已
 * 撤——编排体随方向守卫修整迁 PromptPreviewManager（生产调用面只有预览链，
 * 端口不再转出「仓储切片穿签名」的成员）；llmInput / previewTurns 成员已撤
 * （零消费——编排链内部直接调 PromptBuilder，端口不再背假契约成员）。
 * R6/R7 编排成员（previewRealTurns / buildSessionPromptInput）逐方法转调
 * internal/domain/manager/chat/ 管理器。数据契约走 `@novel-master/core/model/prompt`。
 *
 * @module api/service/prompt/port/prompt
 */

import type { SessionScope } from "@/api/model/session/session-scope.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

import type { PromptPreviewTurn } from "@/api/model/prompt/prompt-preview.js";
import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";

/** prompt 域服务（预览 / R6·R7 会话编排）。 */
export interface PromptService {
    /** 工具入参 JSON 的格子预览（`PromptPreviewTurns.formatToolUsePreviewJson` 转调）。 */
    formatToolUsePreviewJson(inputJson: string): string;
    /** 真实提示词预览九步链（R6；`PromptPreviewManager.buildRealTurns` 转调；AssertionError 弃权通道住管理器）。 */
    previewRealTurns(params: SessionScope): Promise<Result<readonly PromptPreviewTurn[], AppError>>;
    /** 会话提示词输入组装（R7；`SessionPromptInputManager.build` 转调；弃权是空值不是异常——裁决 A）。 */
    buildSessionPromptInput(params: SessionScope): Promise<Result<SessionPromptInputBundle | null, AppError>>;
}
