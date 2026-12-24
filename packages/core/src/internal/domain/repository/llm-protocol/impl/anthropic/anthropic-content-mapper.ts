/**
 * Bidirectional mapping between NM content blocks and Anthropic API content arrays.
 *
 * @module domain/repository/llm-protocol/impl/anthropic/anthropic-content-mapper
 */

import { Guards } from "@/api/common/util/guards.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import type { ChatMessageData } from "@/api/model/message/message.js";
import { ToolResultFormatter } from "@/internal/domain/component/tool/tool-result.formatter.js";
type AnthropicContentItem = Record<string, unknown>;

/** 工具名在线路上的来回转换：发请求时转成网关能接受的名字，收响应时转回规范名。 */
export interface AnthropicToolNameWire {
    readonly toWire: (canonical: string) => string;
    readonly fromWire: (wire: string) => string;
}

export const AnthropicMapper = {
    /** 非流式响应体 → 内容块；没有 content 数组按空回复处理。 */
    responseToBlocks(raw: unknown, toolNames?: AnthropicToolNameWire): ContentBlock[] {
        return Guards.isRecord(raw) && Array.isArray(raw.content) ? AnthropicMapper.contentToBlocks(raw.content, toolNames) : [];
    },

    /** NM blocks ??Anthropic message `content` array. */
    blocksToContent(blocks: readonly ContentBlock[], toolNames?: AnthropicToolNameWire): AnthropicContentItem[] {
        return blocks.map((block) => {
            switch (block.type) {
                case "text":
                    return { type: "text", text: block.text };
                case "tool_use":
                    return {
                        type: "tool_use",
                        id: block.id,
                        name: toolNames?.toWire(block.name) ?? block.name,
                        input: block.input,
                    };
                case "tool_result":
                    return {
                        type: "tool_result",
                        tool_use_id: block.toolUseId,
                        content: ToolResultFormatter.forLlm(block),
                    };
                case "thinking": {
                    const item: AnthropicContentItem = {
                        type: "thinking",
                        thinking: block.text,
                    };
                    if (block.signature != null) {
                        item.signature = block.signature;
                    }
                    return item;
                }
                case "redacted_thinking":
                    return { type: "redacted_thinking", data: block.data };
                default:
                    return { type: "text", text: "" };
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
                        blocks.push({ type: "text", text });
                    }
                    break;
                }
                case "tool_use":
                    if (typeof item.id === "string" && typeof item.name === "string" && Guards.isRecord(item.input)) {
                        blocks.push({
                            type: "tool_use",
                            id: item.id,
                            name: toolNames?.fromWire(item.name) ?? item.name,
                            input: item.input,
                        });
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
                        blocks.push({
                            type: "thinking",
                            text,
                            ...(signature != null ? { signature } : {}),
                        });
                    }
                    break;
                }
                case "redacted_thinking": {
                    const data = typeof item.data === "string" ? item.data : "";
                    if (data !== "") {
                        blocks.push({ type: "redacted_thinking", data });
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
    chatMessagesTo(messages: readonly ChatMessageData[], toolNames?: AnthropicToolNameWire): Array<{ role: string; content: AnthropicContentItem[] }> {
        const out: Array<{ role: string; content: AnthropicContentItem[] }> = [];

        for (const msg of messages) {
            const toolResults = msg.content.blocks.filter((b) => b.type === "tool_result");
            const other = msg.content.blocks.filter((b) => b.type !== "tool_result");

            if (toolResults.length > 0) {
                out.push({
                    role: "user",
                    content: AnthropicMapper.blocksToContent(toolResults, toolNames),
                });
            }
            if (other.length > 0) {
                out.push({
                    role: msg.role === "assistant" ? "assistant" : "user",
                    content: AnthropicMapper.blocksToContent(other, toolNames),
                });
            }
        }

        // 相邻 user 消息合并：content 按序拼接，tool_result 块前置（D2 规则，出站单向操作，不回写内部消息列表）。
        const merged: Array<{ role: string; content: AnthropicContentItem[] }> = [];
        for (const msg of out) {
            const last = merged[merged.length - 1];
            if (msg.role !== "user" || last == null || last.role !== "user") {
                merged.push({ role: msg.role, content: [...msg.content] });
                continue;
            }
            const toolResultFirst = [...last.content.filter((item) => item.type === "tool_result"), ...msg.content.filter((item) => item.type === "tool_result")];
            const rest = [...last.content.filter((item) => item.type !== "tool_result"), ...msg.content.filter((item) => item.type !== "tool_result")];
            last.content = [...toolResultFirst, ...rest];
        }
        return merged;
    },
} as const;
