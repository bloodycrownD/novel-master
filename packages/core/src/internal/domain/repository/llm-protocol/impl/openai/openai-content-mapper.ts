/**
 * Bidirectional mapping between NM content blocks and OpenAI Chat Completions wire format.
 *
 * Pure serialization — no HTTP. Used by {@link OpenaiProtocolRepository} only.
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-content-mapper
 */

import { Guards } from "@/api/common/util/guards.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import type { ChatMessageData } from "@/api/model/message/message.js";
import type { LlmStreamEvent } from "@/api/model/llm/index.js";
import { InlineThinkingParser } from "../../../../component/llm/inline-thinking.parser.js";
import { StreamPartialBlocksBuilder } from "../../../../component/llm/stream-partial-blocks.builder.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { ToolResultFormatter } from "@/internal/domain/component/tool/tool-result.formatter.js";
import type { OpenaiChatMessage, OpenaiTextPart, OpenaiToolCall } from "./openai-chat-message.js";

export type ToolCallAccumulator = {
    id: string;
    name: string;
    argumentsJson: string;
};

/** OpenAI 流式累加器状态（parser state 的形状子集，映射函数共用）。 */
export type OpenaiStreamAccumulatorState = {
    textParts: string[];
    thinkingParts: string[];
    toolCalls: Map<number, ToolCallAccumulator>;
    emittedToolIndices: Set<number>;
};

type OpenaiStreamBlocks = { blocks: ContentBlock[] };

export const OpenaiContentMapper = {
    /**
     * 由累加的正文 / 结构化 thinking 字符串组装 NM 块。
   * thinkingRaw → thinking 块，textRaw → text 块，互不改写（不做内嵌标签清洗）。
   * 与 {@link StreamPartialBlocksBuilder.build} 对齐：thinking 独立；省略空 text（content_json 拒绝 `text: ""`）。
   */
    blocksFromReplyStrings(textRaw: string, thinkingRaw: string): ContentBlock[] {
        const blocks: ContentBlock[] = [];
        if (thinkingRaw.trim() !== "") {
            blocks.push({ type: "thinking", text: thinkingRaw });
        }
        if (textRaw.trim() !== "") {
            blocks.push({ type: "text", text: textRaw });
        }
        return blocks;
    },

    /**
   * NM blocks → OpenAI message `content` (string or multimodal parts array).
   * `tool_use` / `tool_result` are handled at the message level by {@link OpenaiContentMapper.chatMessagesTo}.
   *
   */
    blocksToMessageContent(blocks: readonly ContentBlock[]): Result<string | readonly OpenaiTextPart[], AppError> {
        const parts: OpenaiTextPart[] = [];
        for (const block of blocks) {
            if (block.type === "text") {
                if (block.text !== "") {
                    parts.push({ type: "text", text: block.text });
                }
            } else if (block.type === "thinking") {
                return Result.err(new AppError("PROVIDER_UNSUPPORTED_CONTENT", { detail: "OpenAI outbound messages must not include thinking blocks; strip them before mapping" }));
            }
        }
        if (parts.length === 0) {
            return Result.ok("");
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
    chatMessagesTo(messages: readonly ChatMessageData[]): Result<OpenaiChatMessage[], AppError> {
        const out: OpenaiChatMessage[] = [];
        for (const msg of messages) {
            const isAssistant = msg.role === "assistant";
            const toolMessages: OpenaiChatMessage[] = [];
            const toolUses: Extract<ContentBlock, { type: "tool_use" }>[] = [];
            const thinkingParts: string[] = [];
            const others: ContentBlock[] = [];
            for (const block of msg.content.blocks) {
                if (block.type === "tool_result") {
                    toolMessages.push({ role: "tool", tool_call_id: block.toolUseId, content: ToolResultFormatter.forLlm(block) });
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

            let content: string | readonly OpenaiTextPart[] = "";
            if (others.length > 0) {
                const mapped = OpenaiContentMapper.blocksToMessageContent(others);
                if (!mapped.ok) {
                    return Result.err(mapped.error);
                }
                content = mapped.value;
            }
            const toolCalls: OpenaiToolCall[] = toolUses.map((block) => ({ id: block.id, type: "function", function: { name: block.name, arguments: JSON.stringify(block.input) } }));
            const reasoning = thinkingParts.length > 0 ? thinkingParts.join("") : undefined;
            // 无正文、无 tool_calls、无 reasoning_content 的消息不发：OpenAI 兼容网关会回 400
            if (content === "" && toolCalls.length === 0 && reasoning === undefined) {
                continue;
            }
            if (isAssistant) {
                const rest = {
                    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
                    ...(reasoning !== undefined ? { reasoning_content: reasoning } : {}),
                };
                // 键的顺序是既有的出站形状（有逐字节对比测试守着）；无正文时 `content: null` 排在最后
                out.push(content === "" ? { role: "assistant", ...rest, content: null } : { role: "assistant", content, ...rest });
            } else {
                out.push({ role: "user", content: content === "" ? null : content });
            }
        }

        return Result.ok(out);
    },

    /**
   * Apply one OpenAI stream chunk; returns stream events and mutates accumulators.
   * @internal
   *
   */
    streamDeltaToEvents(delta: unknown, state: OpenaiStreamAccumulatorState, onStream?: (event: LlmStreamEvent) => void): void {
        if (!Guards.isRecord(delta)) {
            return;
        }

        const content = delta.content;
        if (typeof content === "string" && content !== "") {
            InlineThinkingParser.emitDirectTextDelta(state, content, onStream);
        } else if (Array.isArray(content)) {
            for (const part of content) {
                if (!Guards.isRecord(part)) {
                    continue;
                }
                if (part.type === "text" && typeof part.text === "string" && part.text !== "") {
                    InlineThinkingParser.emitDirectTextDelta(state, part.text, onStream);
                }
            }
        }

        const reasoning = delta.reasoning_content;
        if (typeof reasoning === "string" && reasoning !== "") {
            state.thinkingParts.push(reasoning);
            onStream?.({ type: "CHAT:THINKING_DELTA", text: reasoning });
        }

        const toolCallDeltas = delta.tool_calls;
        if (!Array.isArray(toolCallDeltas)) {
            return;
        }

        for (const tc of toolCallDeltas) {
            if (!Guards.isRecord(tc)) {
                continue;
            }
            const index = typeof tc.index === "number" ? tc.index : 0;
            let acc = state.toolCalls.get(index);
            if (acc == null) {
                acc = { id: "", name: "", argumentsJson: "" };
                state.toolCalls.set(index, acc);
            }
            if (typeof tc.id === "string" && tc.id !== "") {
                acc.id = tc.id;
            }
            const fn = tc.function;
            if (Guards.isRecord(fn)) {
                if (typeof fn.name === "string" && fn.name !== "") {
                    acc.name = fn.name;
                }
                if (typeof fn.arguments === "string" && fn.arguments !== "") {
                    acc.argumentsJson += fn.arguments;
                }
            }
            // 参数齐了且同一 index 未 emit 过 → 发 CHAT:TOOL_USE 事件。
            if (!state.emittedToolIndices.has(index) && acc.name !== "" && acc.argumentsJson !== "") {
                let input: Record<string, unknown>;
                try {
                    input = JSON.parse(acc.argumentsJson) as Record<string, unknown>;
                } catch {
                    continue;
                }
                state.emittedToolIndices.add(index);
                onStream?.({ type: "CHAT:TOOL_USE", id: acc.id, name: acc.name, input });
            }
        }
    },

    /**
     * Build final blocks from stream accumulators and emit `CHAT:TOOL_USE` events.
     */
    streamAccumulatorsToBlocks(state: OpenaiStreamAccumulatorState, onStream?: (event: LlmStreamEvent) => void): OpenaiStreamBlocks {
        const blocks = OpenaiContentMapper.blocksFromReplyStrings(state.textParts.join(""), state.thinkingParts.join(""));

        const indices = [...state.toolCalls.keys()].sort((a, b) => a - b);
        for (const index of indices) {
            const acc = state.toolCalls.get(index)!;
            const parsed = ToolArguments.parse(acc.argumentsJson);
            const input = parsed.ok ? parsed.value : {};
            blocks.push({
                type: "tool_use",
                id: acc.id,
                name: acc.name,
                input,
                ...(parsed.ok ? {} : { invalidArguments: acc.argumentsJson }),
            });
            if (!state.emittedToolIndices.has(index)) {
                state.emittedToolIndices.add(index);
                onStream?.({
                    type: "CHAT:TOOL_USE",
                    id: acc.id,
                    name: acc.name,
                    input,
                });
            }
        }

        return { blocks };
    },

    /**
     * Partial stream snapshot on user cancel (see {@link StreamPartialBlocksBuilder.build}).
     */
    streamAccumulatorsToPartialBlocks(state: OpenaiStreamAccumulatorState, onStream?: (event: LlmStreamEvent) => void): ContentBlock[] {
        const blocks = StreamPartialBlocksBuilder.build({ text: state.textParts.join(""), thinking: state.thinkingParts.join("") }, onStream);

        const indices = [...state.toolCalls.keys()].sort((a, b) => a - b);
        for (const index of indices) {
            const acc = state.toolCalls.get(index)!;
            let input: Record<string, unknown> = {};
            if (acc.argumentsJson !== "") {
                try {
                    input = JSON.parse(acc.argumentsJson) as Record<string, unknown>;
                } catch {
                    input = {};
                }
            }
            blocks.push({
                type: "tool_use",
                id: acc.id,
                name: acc.name,
                input,
            });
            if (!state.emittedToolIndices.has(index)) {
                state.emittedToolIndices.add(index);
                onStream?.({
                    type: "CHAT:TOOL_USE",
                    id: acc.id,
                    name: acc.name,
                    input,
                });
            }
        }
        return blocks;
    },
} as const;
