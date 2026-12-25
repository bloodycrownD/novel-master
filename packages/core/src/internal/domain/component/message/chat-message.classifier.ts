/**
 * 消息查询函数集合（ChatMessageClassifier）：从 NovelMasterChatMessage 的 content blocks 派生查询结果。
 *
 * @module domain/component/message/chat-message.classifier
 */

import type { NovelMasterChatMessage } from "@/api/model/message/message.js";

export const ChatMessageClassifier = {
    /** 消息是否含 `tool_result` 块。 */
    hasToolResult(message: NovelMasterChatMessage): boolean {
        return (message.content.blocks ?? []).some((block) => block.type === "tool_result");
    },

    /** 是否为用户在输入框里输入的消息（排除工具结果回传）。 */
    isUserInput(message: NovelMasterChatMessage): boolean {
        return message.role === "user" && !ChatMessageClassifier.hasToolResult(message);
    },

    /** 是否为 plain user 文本（含「只有批注、无正文」）。 */
    isPlainUserText(message: NovelMasterChatMessage): boolean {
        if (message.role === "user" && !ChatMessageClassifier.hasToolResult(message)) {
            const hasText = (message.content.blocks ?? []).some((block) => block.type === "text" && block.text.trim().length > 0);
            const hasAnnotate = (message.attachments ?? []).some((attachment) => attachment.action === "annotate");
            return hasText || hasAnnotate;
        }
        return false;
    },

    /** 提取可编辑正文（仅 text 块；多段以双换行拼接）。 */
    editableText(message: NovelMasterChatMessage): string | null {
        const parts: string[] = [];
        for (const block of message.content.blocks ?? []) {
            if (block.type !== "text") continue;
            const text = block.text.trim();
            if (text !== "") parts.push(text);
        }
        return parts.length > 0 ? parts.join("\n\n") : null;
    },

    /** 是否为 plain text user Undo Send 锚点。 */
    isUndoSendEligible(message: NovelMasterChatMessage): boolean {
        if (message.role === "user" && !ChatMessageClassifier.hasToolResult(message)) {
            const hasAnnotate = (message.attachments ?? []).some((attachment) => attachment.action === "annotate");
            return ChatMessageClassifier.editableText(message) != null || hasAnnotate;
        }
        return false;
    },

    /** 数 content blocks 里的 tool_use 块数。 */
    toolUseCount(message: NovelMasterChatMessage): number {
        let count = 0;
        for (const block of message.content.blocks) {
            if (block.type === "tool_use") count += 1;
        }
        return count;
    },
} as const;
