/**
 * chat 展示服务端口（layer-exports-plan §4-32 H1）：`summarizeInput` 逐字转调零件本体。
 * `toolSummary` / `attachmentChip` / `rollbackConfirm` 纯零件成员已改直接导出——前两者走
 * `./model/chat/presentation/*` 通配（ToolSummary / AttachmentChip），
 * rollbackConfirm 走 `@novel-master/core/common`（RollbackConfirmView）；
 * mobile webview 渲染管线直连 model 3 桶通配（§3 尾例外）。展示函数本体不动。
 *
 * @module api/service/chat/port/presentation
 */

import type { ToolInput } from "@/api/model/chat/presentation/tool-summary-format.js";

/** chat 展示服务（工具入参摘要）。 */
export interface ChatPresentationService {
    /** 工具入参摘要（`ToolSummary.summarizeInput` 转调；desktop ToolCallCard 消费）。 */
    summarizeInput(name: string, input: ToolInput): string;
}
