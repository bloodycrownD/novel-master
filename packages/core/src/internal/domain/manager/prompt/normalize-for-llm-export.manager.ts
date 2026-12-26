/**
 * LLM export 区内 merge：persist / chat / dynamic 各区内合并连续纯文本，跨区永不 merge。
 *
 * @module domain/manager/prompt/normalize-for-llm-export
 */

import { MessageBodyText } from "@/internal/domain/component/message/message-body-text-formatter.js";
import { TextBlocks } from "@/api/model/message/text-blocks.js";
import type { StoredNovelMasterChatMessage } from "@/api/model/message/message.js";

/** 组装三区边界（相对 `PromptBuilder.llmInput` 的 messages 数组）。 */
export interface LlmExportZones {
    /** persist 区消息数（数组前缀）。 */
    readonly persistCount: number;
    /** dynamic 区消息数（数组后缀）。 */
    readonly dynamicCount: number;
}

type LlmExportZone = "persist" | "chat" | "dynamic";

/**
 * LLM export 区内 merge（原 LlmExport 对象字面量补成类，登记内部行 llmExport）：
 * 无依赖、无内存状态，方法体逐字保留（成员互调从对象名改 this），与原单例
 * 语义一致。
 */
export class LlmExport {
    resolveZone(index: number, total: number, zones: LlmExportZones | undefined): LlmExportZone {
        if (zones == null) {
            return "chat";
        }
        if (index < zones.persistCount) {
            return "persist";
        }
        if (index >= total - zones.dynamicCount) {
            return "dynamic";
        }
        return "chat";
    }

    /** 消息是否仅含 text 块（无 tool / thinking）。 */
    isPlainTextOnly(message: StoredNovelMasterChatMessage): boolean {
        const blocks = message.content ?? [];
        return blocks.every((b) => b.type === "text");
    }

    /** 带非空 attachments 的 user：禁与相邻 plain chat merge（同 VFS semantic）。 */
    hasNonEmptyAttachments(message: StoredNovelMasterChatMessage): boolean {
        return (message.attachments?.length ?? 0) > 0;
    }

    /**
   * 在 zone 内 merge 连续同 role 纯文本；跨区、带 attachments、含 tool 块均不 merge。
   * **保持 sync**：不在此做 async hydrate（须由上游 `prepareUserMessagesForPrompt` 先 wrap）。
   *
   * @param messages 通常为已 wrap 的内存 messages（`prepareUserMessagesForPrompt` 输出）
   * @param zones 三区边界；缺省时整段视为 chat 区
   */
    normalize(messages: readonly StoredNovelMasterChatMessage[], zones?: LlmExportZones): StoredNovelMasterChatMessage[] {
        const merged: StoredNovelMasterChatMessage[] = [];
        if (messages.length > 0) {
            let buffer = messages[0]!;
            let bufferZone = this.resolveZone(0, messages.length, zones);
            for (let i = 1; i < messages.length; i++) {
                const current = messages[i]!;
                const currentZone = this.resolveZone(i, messages.length, zones);
                const canMerge = bufferZone === currentZone && buffer.role === current.role && this.isPlainTextOnly(buffer) && this.isPlainTextOnly(current) && !this.hasNonEmptyAttachments(buffer) && !this.hasNonEmptyAttachments(current);
                if (canMerge) {
                    const leftText = MessageBodyText.fromBlocks(buffer.content);
                    const rightText = MessageBodyText.fromBlocks(current.content);
                    let combined = leftText;
                    if (rightText !== "") {
                        combined = combined === "" ? rightText : `${combined}\n\n${rightText}`;
                    }
                    buffer = { ...buffer, content: TextBlocks.fromText(combined) };
                    continue;
                }
                merged.push(buffer);
                buffer = current;
                bufferZone = currentZone;
            }
            merged.push(buffer);
        }
        return merged;
    }
}
