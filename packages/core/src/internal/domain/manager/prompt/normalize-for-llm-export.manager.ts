/**
 * LLM export 区内 merge：persist / chat / dynamic 各区内合并连续纯文本，跨区永不 merge。
 *
 * @module domain/manager/prompt/normalize-for-llm-export
 */

import { MessageBodyText } from "@/internal/domain/component/chat/message-body-text.js";
import { TextBlocks } from "@/api/model/chat/text-blocks.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import { MessageMetadata } from "@/internal/domain/component/chat/message-metadata.js";
import { VFS_SEMANTIC_KINDS } from "@/api/model/chat/message-metadata.js";
import type { LlmProtocolKind } from "@/internal/domain/model/llm/llm-protocol-types.js";

/** 组装三区边界（相对 `buildPromptLlmInputFromLayout` 的 messages 数组）。 */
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
    isPlainTextOnly(message: ChatMessageData): boolean {
        const blocks = message.content.blocks ?? [];
        return blocks.every((b) => b.type === "text");
    }

    /** VFS 语义段：不得与 plain chat 文本 merge。 */
    isVfsSemanticSegment(message: ChatMessageData): boolean {
        const kind = MessageMetadata.read(message.raw)?.kind;
        return kind != null && VFS_SEMANTIC_KINDS.has(kind);
    }

    /** 带非空 attachments 的 user：禁与相邻 plain chat merge（同 VFS semantic）。 */
    hasNonEmptyAttachments(message: ChatMessageData): boolean {
        return (message.attachments?.length ?? 0) > 0;
    }

    /**
   * 在 zone 内 merge 连续同 role 纯文本；跨区、VFS 段、带 attachments、含 tool 块均不 merge。
   * **保持 sync**：不在此做 async hydrate（须由上游 `prepareUserMessagesForPrompt` 先 wrap）。
   * 不拆分 VFS 语义段（各条不满足 merge 条件时原样保留）。
   *
   * @param messages 通常为已 wrap 的内存 messages（`prepareUserMessagesForPrompt` 输出）
   * @param provider LLM 协议种类（per-provider 后处理）
   * @param zones 三区边界；缺省时整段视为 chat 区
   */
    normalize(messages: readonly ChatMessageData[], provider: LlmProtocolKind, zones?: LlmExportZones): ChatMessageData[] {
        const merged: ChatMessageData[] = [];
        if (messages.length > 0) {
            let buffer = messages[0]!;
            let bufferZone = this.resolveZone(0, messages.length, zones);
            for (let i = 1; i < messages.length; i++) {
                const current = messages[i]!;
                const currentZone = this.resolveZone(i, messages.length, zones);
                const canMerge = bufferZone === currentZone && buffer.role === current.role && this.isPlainTextOnly(buffer) && this.isPlainTextOnly(current) && !this.isVfsSemanticSegment(buffer) && !this.isVfsSemanticSegment(current) && !this.hasNonEmptyAttachments(buffer) && !this.hasNonEmptyAttachments(current);
                if (canMerge) {
                    const leftText = MessageBodyText.fromBlocks(buffer.content.blocks);
                    const rightText = MessageBodyText.fromBlocks(current.content.blocks);
                    let combined = leftText;
                    if (rightText !== "") {
                        combined = combined === "" ? rightText : `${combined}\n\n${rightText}`;
                    }
                    buffer = { ...buffer, content: TextBlocks.of(combined) };
                    continue;
                }
                merged.push(buffer);
                buffer = current;
                bufferZone = currentZone;
            }
            merged.push(buffer);
        }
        // OpenAI：可剔除空内容的 tool_turn_bridge synthetic。
        if (provider !== "openai") {
            return [...merged];
        }
        return merged.filter((message) => {
            const kind = MessageMetadata.read(message.raw)?.kind;
            if (kind !== "tool_turn_bridge") {
                return true;
            }
            return !(this.isPlainTextOnly(message) && MessageBodyText.fromBlocks(message.content.blocks).trim() === "");
        });
    }
}
