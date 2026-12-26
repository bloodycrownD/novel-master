/**
 * Bidirectional mapping between NM content blocks and Anthropic API content arrays.
 *
 * @module internal/domain/component/llm/anthropic/anthropic-content-mapper
 */

import { Guards } from "@/api/common/util/guards.js";
import { ContentBlock, RedactedThinkingBlock, TextBlock, ThinkingBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import { ToolResultFormatter } from "@/internal/domain/component/tool/tool-result.formatter.js";
import { AnthropicAssistantMessage, AnthropicContent, AnthropicChatMessage, AnthropicRedactedThinkingContent, AnthropicTextContent, AnthropicThinkingContent, AnthropicToolResultContent, AnthropicToolUseContent, AnthropicUserMessage } from "@/internal/domain/model/llm/anthropic-chat-message.js";
import type { AnthropicToolNameWire } from "@/internal/domain/model/llm/anthropic-chat-message.js";

export const AnthropicMapper = {
    /** NM blocks → Anthropic message `content` array. */
    blocksToContent(blocks: readonly ContentBlock[], toolNames?: AnthropicToolNameWire): AnthropicContent[] {
        return blocks.map((block) => {
            switch (block.type) {
                case "text":
                    return new AnthropicTextContent(block.text);
                case "tool_use":
                    return new AnthropicToolUseContent(block.id, toolNames?.toWire(block.name) ?? block.name, block.input);
                case "tool_result":
                    return new AnthropicToolResultContent(block.toolUseId, ToolResultFormatter.forLlm(block));
                case "thinking":
                    return new AnthropicThinkingContent(block.text, block.signature);
                case "redacted_thinking":
                    return new AnthropicRedactedThinkingContent(block.data);
                default:
                    return new AnthropicTextContent("");
            }
        });
    },

    /**
     * Anthropic API `content[]` ??NM blocks (unknown types are skipped).
     */
    contentToBlocks(content: readonly unknown[], toolNames?: AnthropicToolNameWire): ContentBlock[] {
        const blocks: ContentBlock[] = [];
        for (const item of content) {
            if (!Guards.isRecord(item) || typeof item.type !== "string") {
                continue;
            }
            switch (item.type) {
                case "text": {
                    const text = typeof item.text === "string" ? item.text : "";
                    if (text !== "") {
                        blocks.push(new TextBlock(text));
                    }
                    break;
                }
                case "tool_use":
                    if (typeof item.id === "string" && typeof item.name === "string" && Guards.isRecord(item.input)) {
                        blocks.push(new ToolUseBlock(item.id, toolNames?.fromWire(item.name) ?? item.name, item.input));
                    }
                    break;
                case "thinking": {
                    let text = "";
                    if (typeof item.thinking === "string") {
                        text = item.thinking;
                    } else if (typeof item.text === "string") {
                        text = item.text;
                    }
                    const signature = typeof item.signature === "string" && item.signature !== "" ? item.signature : undefined;
                    if (text !== "" || signature != null) {
                        blocks.push(new ThinkingBlock(text, { signature }));
                    }
                    break;
                }
                case "redacted_thinking": {
                    const data = typeof item.data === "string" ? item.data : "";
                    if (data !== "") {
                        blocks.push(new RedactedThinkingBlock(data));
                    }
                    break;
                }
                default:
                    break;
            }
        }
        return blocks;
    },

    /** Session history ??Anthropic `messages[]` (tool_result ??user role). */
    chatMessagesTo(messages: readonly NovelMasterChatMessage[], toolNames?: AnthropicToolNameWire): AnthropicChatMessage[] {
        const out: AnthropicChatMessage[] = [];

        for (const msg of messages) {
            const toolResults = msg.content.filter((b) => b.type === "tool_result");
            const other = msg.content.filter((b) => b.type !== "tool_result");

            if (toolResults.length > 0) {
                out.push(new AnthropicUserMessage(AnthropicMapper.blocksToContent(toolResults, toolNames)));
            }
            if (other.length > 0) {
                const content = AnthropicMapper.blocksToContent(other, toolNames);
                if (msg.role === "assistant") {
                    out.push(new AnthropicAssistantMessage(content));
                } else {
                    out.push(new AnthropicUserMessage(content));
                }
            }
        }

        // 相邻 user 消息合并：content 按序拼接，tool_result 块前置（D2 规则，出站单向操作，不回写内部消息列表）。
        const merged: AnthropicChatMessage[] = [];
        for (const msg of out) {
            const last = merged[merged.length - 1];
            const lastContent = last?.role === "user" ? last.content : null;
            if (msg.role !== "user" || lastContent == null) {
                merged.push(msg);
                continue;
            }
            const toolResultFirst = [...lastContent, ...msg.content].filter((item) => item.type === "tool_result");
            const rest = [...lastContent, ...msg.content].filter((item) => item.type !== "tool_result");
            merged[merged.length - 1] = new AnthropicUserMessage([...toolResultFirst, ...rest]);
        }
        return merged;
    },
} as const;
