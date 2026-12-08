/**
 * chat 展示服务实现（layer-exports-plan §4-32 H1）：方法体为 presentation 零件
 * 本体成员的逐字转调（参数原样、返回原 descriptor、文案与 i18n key 不动）——
 * 端口协议边界，不是单行转手 wrapper。
 *
 * @module api/service/chat/impl/presentation
 */

import { AttachmentChip } from "@/internal/domain/component/chat/presentation/attachment-chip.js";
import type { AttachmentChipDescriptor, StatusChipLabelOptions } from "@/internal/domain/component/chat/presentation/attachment-chip.js";
import { RollbackConfirmView } from "@/internal/domain/component/chat/presentation/rollback-confirm.js";
import type { RollbackConfirmDescriptor, RollbackConfirmKind, RollbackMode } from "@/internal/domain/component/chat/presentation/rollback-confirm.js";
import { ToolSummary } from "@/internal/domain/component/chat/presentation/tool-summary.js";
import type { ToolCallSummarySource, ToolInput } from "@/internal/domain/component/chat/presentation/tool-summary.js";
import type { ToolResultBlock as ChatToolResultBlock } from "@/internal/domain/model/chat/content-block.js";
import type { MessageAttachment } from "@/internal/domain/model/chat/message-attachment.schema.js";
import { ToolResultBlock } from "@/internal/domain/manager/tool/build-tool-result-block.manager.js";
import type { ChatPresentationService as ChatPresentationServicePort } from "../port/presentation.port.js";

export const ChatPresentationService = {
    toolSummary(tool: ToolCallSummarySource): string {
        return ToolSummary.callSummary(tool);
    },

    summarizeInput(name: string, input: ToolInput): string {
        return ToolSummary.summarizeInput(name, input);
    },

    attachmentChip(a: Pick<MessageAttachment, "action" | "path" | "name" | "source" | "content">, options?: StatusChipLabelOptions): AttachmentChipDescriptor | null {
        return AttachmentChip.fromAttachment(a, options);
    },

    rollbackConfirm(mode: RollbackMode, kind: RollbackConfirmKind, ctx?: { missingPaths?: readonly string[] }): RollbackConfirmDescriptor {
        return RollbackConfirmView.descriptor(mode, kind, ctx);
    },

    resolveOk(block: ChatToolResultBlock): boolean {
        return ToolResultBlock.resolveOk(block);
    },
} as const satisfies ChatPresentationServicePort;
