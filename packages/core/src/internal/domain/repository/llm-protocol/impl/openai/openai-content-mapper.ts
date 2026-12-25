/**
 * Bidirectional mapping between NM content blocks and OpenAI Chat Completions wire format.
 *
 * Pure serialization — no HTTP. Used by {@link OpenaiProtocolRepository} only.
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-content-mapper
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { TextBlock, ThinkingBlock } from "@/api/model/message/content-block.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import { ToolResultFormatter } from "@/internal/domain/component/tool/tool-result.formatter.js";
import { OpenaiAssistantMessage, OpenaiTextPart, OpenaiToolCall, OpenaiToolMessage, OpenaiUserMessage, type OpenaiChatMessage } from "./openai-chat-message.js";

export const OpenaiContentMapper = {
    /**
     * 由累加的正文 / 结构化 thinking 字符串组装 NM 块。
   * thinkingRaw → thinking 块，textRaw → text 块，互不改写（不做内嵌标签清洗）。
   * 与 {@link StreamPartialBlocksBuilder.build} 对齐：thinking 独立；省略空 text（content_json 拒绝 `text: ""`）。
   */
    blocksFromReplyStrings(textRaw: string, thinkingRaw: string): ContentBlock[] {
        const blocks: ContentBlock[] = [];
        if (thinkingRaw.trim() !== "") {
            blocks.push(new ThinkingBlock(thinkingRaw));
        }
        if (textRaw.trim() !== "") {
            blocks.push(new TextBlock(textRaw));
        }
        return blocks;
    },

    /**
   * NM blocks → OpenAI message `content` (string or multimodal parts array).
   * `tool_use` / `tool_result` are handled at the message level by {@link OpenaiContentMapper.chatMessagesTo}.
   *
   */
    blocksToMessageContent(blocks: readonly ContentBlock[]): Result<string | readonly OpenaiTextPart[] | null, AppError> {
        const parts: OpenaiTextPart[] = [];
        for (const block of blocks) {
            if (block.type === "text") {
                if (block.text !== "") {
                    parts.push(new OpenaiTextPart(block.text));
                }
            } else if (block.type === "thinking") {
                return Result.err(new AppError("PROVIDER_UNSUPPORTED_CONTENT", { detail: "OpenAI outbound messages must not include thinking blocks; strip them before mapping" }));
            }
        }
        if (parts.length === 0) {
            return Result.ok(null);
        }
        if (parts.length === 1) {
            return Result.ok(parts[0].text);
        }
        return Result.ok(parts);
    },

    /**
   * Session history → OpenAI `messages[]` (`tool_result` → `role: tool`; assistant `tool_use` → `tool_calls`).
   *
   * assistant 思考内容回传：thinking 块文本拼接为 `reasoning_content` 字段随 assistant
   * 消息回传（openai 兼容生态通用约定，DeepSeek 官方要求工具轮回传 CoT；上游
   * `applyThinkingContextForLlm` 已按容量 1 / 档位门完成取舍，此处原样透传）。
   * redacted_thinking 是 anthropic 加密负载，openai 无对应字段，丢弃。
   */
    chatMessagesTo(messages: readonly NovelMasterChatMessage[]): Result<OpenaiChatMessage[], AppError> {
        const out: OpenaiChatMessage[] = [];
        for (const msg of messages) {
            const isAssistant = msg.role === "assistant";
            const toolMessages: OpenaiChatMessage[] = [];
            const toolUses: Extract<ContentBlock, { type: "tool_use" }>[] = [];
            const thinkingParts: string[] = [];
            const others: ContentBlock[] = [];
            for (const block of msg.content.blocks) {
                if (block.type === "tool_result") {
                    toolMessages.push(new OpenaiToolMessage(block.toolUseId, ToolResultFormatter.forLlm(block)));
                } else if (block.type === "tool_use") {
                    toolUses.push(block);
                } else if (block.type === "thinking") {
                    if (isAssistant) {
                        thinkingParts.push(block.text);
                    }
                } else if (block.type !== "redacted_thinking") {
                    others.push(block);
                }
            }
            // 工具结果各自成一条消息，排在同一条消息的其余内容之前
            out.push(...toolMessages);

            const mapped = OpenaiContentMapper.blocksToMessageContent(others);
            if (!mapped.ok) {
                return Result.err(mapped.error);
            }
            const toolCalls = toolUses.map((block) => new OpenaiToolCall(block.id, block.name, JSON.stringify(block.input)));
            const reasoning = thinkingParts.length > 0 ? thinkingParts.join("") : undefined;
            // 无正文、无 tool_calls、无 reasoning_content 的消息不发：OpenAI 兼容网关会回 400
            if (mapped.value === null && toolCalls.length === 0 && reasoning === undefined) {
                continue;
            }
            if (isAssistant) {
                out.push(new OpenaiAssistantMessage(mapped.value, toolCalls.length > 0 ? toolCalls : undefined, reasoning));
            } else {
                out.push(new OpenaiUserMessage(mapped.value));
            }
        }

        return Result.ok(out);
    },
} as const;
