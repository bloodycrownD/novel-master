/**
 * chat 展示服务实现（服务规则整改 §5.1 改类）：方法体为零件本体成员的
 * 逐字转调（参数原样、返回原对象）。`toolSummary` / `attachmentChip` /
 * `rollbackConfirm` 纯零件成员已改直接导出，不再占端口成员。
 *
 * @module api/service/chat/impl/presentation
 */

import { ToolSummary } from "@/api/model/chat/presentation/tool-summary.js";
import type { ToolInput } from "@/api/model/chat/presentation/tool-summary-format.js";
import type { ToolResultBlock as ChatToolResultBlock } from "@/api/model/chat/content-block.js";
import { ToolResultBlock } from "@/internal/domain/manager/tool/build-tool-result-block.manager.js";
import type { ChatPresentationService as ChatPresentationServicePort } from "../port/presentation.port.js";

/** 无状态展示单例（工具入参摘要 / tool_result 成败判定）。 */
export class DefaultChatPresentationService implements ChatPresentationServicePort {
    summarizeInput(name: string, input: ToolInput): string {
        return ToolSummary.summarizeInput(name, input);
    }

    resolveOk(block: ChatToolResultBlock): boolean {
        return ToolResultBlock.resolveOk(block);
    }
}

export const ChatPresentationService = new DefaultChatPresentationService();
