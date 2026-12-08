/**
 * Bidirectional mapping between NM content blocks and Anthropic API content arrays.
 *
 * @module domain/repo/llm/anthropic-content-mapper
 */

import { Guards } from "@/api/common/guards.js";
import type { ContentBlock } from "@/api/model/chat/content-block.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { AnthropicToolNameWire } from "@/internal/infra/llm-protocol/logic/anthropic-tool-names.js";

type AnthropicContentItem = Record<string, unknown>;

export const AnthropicMapper = {
    /** NM blocks ??Anthropic message `content` array. */
    blocksToContent(blocks: readonly ContentBlock[], toolNames?: AnthropicToolNameWire): AnthropicContentItem[] {
        return blocks.map((block) => {
            switch (block.type) {
                case "text":
                    return { type: "text", text: block.text };
                case "image":
                    if (block.source.kind === "url") {
                        return {
                            type: "image",
                            source: { type: "url", url: block.source.url },
                        };
                    }
                    return {
                        type: "image",
                        source: {
                            type: "base64",
                            media_type: block.source.mediaType,
                            data: block.source.data,
                        },
                    };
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
                        content: block.content,
                    };
                case "thinking": {
                    const item: AnthropicContentItem = {
                        type: "thinking",
                        thinking: block.text,
                    };
                    if (block.thinkingSignature != null) {
                        item.signature = block.thinkingSignature;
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
     * nm-style: keep-public — Anthropic wire content → 领域 blocks 的翻译表（text / thinking+signature / redacted_thinking / tool_use / tool_result 形态映射与未知类型跳过口径），与同对象 toWire 成对；唯一生产调用方 anthropic.adapter 的响应装配单点消费，测试直钉翻译语义。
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
                case "image": {
                    const source = item.source;
                    if (!Guards.isRecord(source)) {
                        break;
                    }
                    if (source.type === "url" && typeof source.url === "string") {
                        blocks.push({
                            type: "image",
                            source: { kind: "url", url: source.url },
                        });
                    } else if (source.type === "base64" && typeof source.media_type === "string" && typeof source.data === "string") {
                        blocks.push({
                            type: "image",
                            source: {
                                kind: "base64",
                                mediaType: source.media_type,
                                data: source.data,
                            },
                        });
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
                case "tool_result":
                    if (typeof item.tool_use_id === "string") {
                        blocks.push({
                            type: "tool_result",
                            toolUseId: item.tool_use_id,
                            content: typeof item.content === "string" ? item.content : "",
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
                            ...(signature != null ? { thinkingSignature: signature } : {}),
                        });
                    }
                    break;
                }
                case "redacted_thinking": {
                    const data = typeof item.data === "string" ? item.data : "";
                    const signature = typeof item.signature === "string" && item.signature !== "" ? item.signature : undefined;
                    if (data !== "") {
                        blocks.push({
                            type: "redacted_thinking",
                            data,
                            ...(signature != null ? { thinkingSignature: signature } : {}),
                        });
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
