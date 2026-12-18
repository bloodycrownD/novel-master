// 来源：internal/domain/repository/llm/text-only-content.ts 逐字搬迁（driver-system 整改）。
/**
 * Text-only extraction for OpenAI/Gemini adapters (non-text blocks error).
 *
 * @module domain/repo/llm/text-only-content
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { ContentBlock } from "@/api/model/chat/content-block.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";

export const TextOnlyContent = {
    // nm-style note: 三个成员名剥 TextOnly 主体后不成词（blocksTo / chatMessagesTo / isHistory 丢语义），整体保留原名。

    /** Join text blocks; reject image/tool/thinking in outbound requests. */
    blocksToTextOnly(blocks: readonly ContentBlock[]): Result<string, AppError> {
        const parts: string[] = [];
        for (const block of blocks) {
            if (block.type === "text") {
                parts.push(block.text);
                continue;
            }
            return Result.err(new AppError("PROVIDER_UNSUPPORTED_CONTENT", { detail: `Provider does not support ${block.type} content blocks; use Anthropic or send text only` }));
        }
        return Result.ok(parts.join("\n\n"));
    },

    /**
     * True when every block in history is `text` (legacy `nm model request` shortcut).
     * nm-style: keep-public — openai legacy 单发捷径的守门判据（历史是否纯文本，非纯文本不走捷径）由本方法承载，与 chatMessagesToTextOnly 成对出现在唯一生产调用方 openai.adapter 的 legacy 分支。
     */
    isTextOnlyHistory(messages: readonly ChatMessageData[]): boolean {
        for (const msg of messages) {
            for (const block of msg.content.blocks) {
                if (block.type !== "text") {
                    return false;
                }
            }
        }
        return true;
    },

    /**
     * Flatten chat history to a single user string (text blocks only).
     * nm-style: keep-public — 纯文本历史折叠为单 user 串的捷径翻译（role 前缀 + blocksToTextOnly 逐条短路）由本方法承载，与 isTextOnlyHistory 成对；唯一生产调用方 openai.adapter 的 legacy 分支。
     */
    chatMessagesToTextOnly(messages: readonly ChatMessageData[]): Result<string, AppError> {
        const parts: string[] = [];
        for (const msg of messages) {
            const body = TextOnlyContent.blocksToTextOnly(msg.content.blocks);
            if (!body.ok) return body;
            if (body.value !== "") {
                parts.push(`${msg.role}: ${body.value}`);
            }
        }
        return Result.ok(parts.join("\n\n"));
    },
} as const;
