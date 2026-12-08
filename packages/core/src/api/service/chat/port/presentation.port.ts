/**
 * chat 展示服务端口（layer-exports-plan §4-32 H1）：`toolSummary` / `attachmentChip` /
 * `rollbackConfirm` 三方法逐字转调 presentation 零件本体——apps（message-blocks、
 * ConversationPanel 等）经本服务取展示函数；mobile webview 渲染管线直连
 * `./model/chat/presentation/*` 3 桶通配（attachment-chip / chip-keys /
 * tool-summary，§3 尾例外），不经本服务。展示函数本体不动。
 *
 * @module api/service/chat/port/presentation
 */

import type { AttachmentChipDescriptor, StatusChipLabelOptions } from "@/api/model/chat/presentation/attachment-chip.js";
import type { RollbackConfirmDescriptor, RollbackConfirmKind } from "@/internal/domain/component/chat/presentation/rollback-confirm.js";

import type { RollbackMode } from "@/api/model/chat/rollback-mode.js";
import type { ToolCallSummarySource, ToolInput } from "@/api/model/chat/presentation/tool-summary-format.js";
import type { ToolResultBlock as ChatToolResultBlock } from "@/api/model/chat/content-block.js";
import type { MessageAttachment } from "@/api/model/chat/message-attachment.schema.js";

/** chat 展示服务（工具卡片摘要 / 附件 chip 文案 / 回滚确认 descriptor）。 */
export interface ChatPresentationService {
    /** 工具调用入参的一行摘要（`ToolSummary.callSummary` 转调）。 */
    toolSummary(tool: ToolCallSummarySource): string;
    /** 工具入参摘要（`ToolSummary.summarizeInput` 转调；desktop ToolCallCard 消费）。 */
    summarizeInput(name: string, input: ToolInput): string;
    /** 附件 chip 文案 descriptor（`AttachmentChip.fromAttachment` 转调；无 chip 时 null）。 */
    attachmentChip(a: Pick<MessageAttachment, "action" | "path" | "name" | "source" | "content">, options?: StatusChipLabelOptions): AttachmentChipDescriptor | null;
    /** 回滚确认 Alert descriptor（`RollbackConfirmView.descriptor` 转调）。 */
    rollbackConfirm(mode: RollbackMode, kind: RollbackConfirmKind, ctx?: { missingPaths?: readonly string[] }): RollbackConfirmDescriptor;
    /** tool_result 块成败判定（`ToolResultBlock.resolveOk` 转调）：显式 `ok` 优先，legacy 块按 `Error:` 前缀推断。 */
    resolveOk(block: ChatToolResultBlock): boolean;
}
