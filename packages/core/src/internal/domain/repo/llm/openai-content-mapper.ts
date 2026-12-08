/**
 * Bidirectional mapping between NM content blocks and OpenAI Chat Completions wire format.
 *
 * Pure serialization — no HTTP. Used by {@link OpenAiProtocolAdapter} only.
 *
 * @module domain/repo/llm/openai-content-mapper
 */

import { Guards } from "@/api/common/guards.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { ContentBlock } from "@/api/model/chat/content-block.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { DegradedToolCall, LlmStreamEvent } from "@/internal/domain/model/llm/llm-protocol-types.js";
import { InlineThinkingParser } from "./inline-thinking-parser.js";
import { StreamPartialBlocks } from "./stream-partial-blocks.js";
import { ToolArguments } from "@/internal/infra/llm-protocol/logic/tool-arguments-parse.js";

type OpenAiChatMessage = Record<string, unknown>;

type OpenAiContentPart = Record<string, unknown>;

type ToolCallAccumulator = {
    id: string;
    name: string;
    argumentsJson: string;
};

/** OpenAI 流式累加器状态（parser state 的形状子集，映射函数共用）。 */
type OpenAiStreamAccumulatorState = {
    textParts: string[];
    thinkingParts: string[];
    toolCalls: Map<number, ToolCallAccumulator>;
    emittedToolIndices: Set<number>;
};

type OpenAiStreamBlocks = { blocks: ContentBlock[]; degradedToolCalls: DegradedToolCall[] };

export const OpenAiMapper = {
    /**
   * 由累加的正文 / 结构化 thinking 字符串组装 NM 块。
   * thinkingRaw → thinking 块，textRaw → text 块，互不改写（不做内嵌标签清洗）。
   * 与 {@link StreamPartialBlocks.build} 对齐：thinking 独立；省略空 text（content_json 拒绝 `text: ""`）。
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
   * `tool_use` / `tool_result` are handled at the message level by {@link OpenAiMapper.chatMessagesTo}.
   *
   * nm-style: keep-public — 领域 blocks → OpenAI outbound content 的翻译表（text/image_url 形态、thinking 拒绝口径）由本方法承载；唯一生产调用方 openai.adapter 的请求装配单点消费，测试直钉翻译语义。
   */
    blocksToMessageContent(blocks: readonly ContentBlock[]): Result<string | OpenAiContentPart[], AppError> {
        const contentBlocks = blocks.filter((b) => b.type !== "tool_use" && b.type !== "tool_result");
        if (contentBlocks.length === 0) {
            return Result.ok("");
        }

        const parts: OpenAiContentPart[] = [];
        for (const block of contentBlocks) {
            switch (block.type) {
                case "text":
                    if (block.text !== "") {
                        parts.push({ type: "text", text: block.text });
                    }
                    break;
                case "image":
                    parts.push({ type: "image_url", image_url: { url: block.source.kind === "url" ? block.source.url : `data:${block.source.mediaType};base64,${block.source.data}` } });
                    break;
                case "thinking":
                    return Result.err(new AppError("PROVIDER_UNSUPPORTED_CONTENT", { detail: "OpenAI outbound messages must not include thinking blocks; strip them before mapping" }));
                default:
                    break;
            }
        }

        if (parts.length === 0) {
            return Result.ok("");
        }
        if (parts.length === 1 && parts[0]!.type === "text") {
            return Result.ok((parts[0] as { text: string }).text);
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
    chatMessagesTo(messages: readonly ChatMessageData[]): Result<OpenAiChatMessage[], AppError> {
        const out: OpenAiChatMessage[] = [];

        for (const msg of messages) {
            const toolResults = msg.content.blocks.filter((b) => b.type === "tool_result");
            const toolUses = msg.content.blocks.filter((b) => b.type === "tool_use");
            const thinkingTexts = msg.content.blocks.filter((b) => b.type === "thinking").map((b) => b.text);
            const other = msg.content.blocks.filter((b) => b.type !== "tool_result" && b.type !== "tool_use" && b.type !== "thinking" && b.type !== "redacted_thinking");

            for (const tr of toolResults) {
                out.push({
                    role: "tool",
                    tool_call_id: tr.toolUseId,
                    content: tr.content,
                });
            }

            const hasReasoning = msg.role === "assistant" && thinkingTexts.length > 0;
            if (other.length > 0 || toolUses.length > 0 || hasReasoning) {
                const role = msg.role === "assistant" ? "assistant" : "user";
                const message: OpenAiChatMessage = { role };

                if (other.length > 0) {
                    const content = OpenAiMapper.blocksToMessageContent(other);
                    if (!content.ok) return Result.err(content.error);
                    if (content.value !== "") {
                        message.content = content.value;
                    }
                }

                if (toolUses.length > 0) {
                    message.tool_calls = toolUses.map((block) => ({ id: block.id, type: "function", function: { name: block.name, arguments: JSON.stringify(block.input) } }));
                }

                if (hasReasoning) {
                    message.reasoning_content = thinkingTexts.join("");
                }

                if (message.tool_calls != null || message.reasoning_content != null) {
                    // 有 tool_calls / reasoning_content 但无正文：content 显式 null
                    //（与纯工具轮既有行为一致，部分网关不接受 content 字段缺省）。
                    if (message.content == null) {
                        message.content = null;
                    }
                }

                // 无 content 且无 tool_calls 且无 reasoning_content → OpenAI 兼容网关会 400 invalid_request_error
                if (message.content == null && message.tool_calls == null && message.reasoning_content == null) {
                    continue;
                }

                out.push(message);
            }
        }

        return Result.ok(out);
    },

    /**
   * OpenAI `choices[0].message` (or equivalent) → NM {@link ContentBlock} array.
   */
    choiceToBlocks(message: unknown): ContentBlock[] {
        if (!Guards.isRecord(message)) {
            return [];
        }

        const textParts: string[] = [];
        const thinkingParts: string[] = [];
        const blocks: ContentBlock[] = [];

        const reasoning = message.reasoning_content;
        if (typeof reasoning === "string" && reasoning !== "") {
            thinkingParts.push(reasoning);
        }

        const content = message.content;
        if (typeof content === "string" && content !== "") {
            // 字符串 content 直接进 text，不做内嵌 thinking 清洗
            textParts.push(content);
        } else if (Array.isArray(content)) {
            for (const part of content) {
                if (!Guards.isRecord(part)) {
                    continue;
                }
                if (part.type === "text" && typeof part.text === "string" && part.text !== "") {
                    textParts.push(part.text);
                } else if (part.type === "image_url" && Guards.isRecord(part.image_url)) {
                    const url = part.image_url.url;
                    if (typeof url === "string" && url !== "") {
                        if (url.startsWith("data:")) {
                            const match = /^data:([^;]+);base64,(.+)$/.exec(url);
                            if (match) {
                                blocks.push({
                                    type: "image",
                                    source: {
                                        kind: "base64",
                                        mediaType: match[1]!,
                                        data: match[2]!,
                                    },
                                });
                            }
                        } else {
                            blocks.push({
                                type: "image",
                                source: { kind: "url", url },
                            });
                        }
                    }
                }
            }
        }

        blocks.unshift(...OpenAiMapper.blocksFromReplyStrings(textParts.join(""), thinkingParts.join("")));

        const toolCalls = message.tool_calls;
        if (Array.isArray(toolCalls)) {
            for (const tc of toolCalls) {
                if (!Guards.isRecord(tc) || tc.type !== "function") {
                    continue;
                }
                const fn = tc.function;
                if (!Guards.isRecord(fn) || typeof fn.name !== "string") {
                    continue;
                }
                const id = typeof tc.id === "string" ? tc.id : "";
                let input: Record<string, unknown> = {};
                if (typeof fn.arguments === "string" && fn.arguments !== "") {
                    try {
                        input = JSON.parse(fn.arguments) as Record<string, unknown>;
                    } catch {
                        input = {};
                    }
                }
                blocks.push({
                    type: "tool_use",
                    id,
                    name: fn.name,
                    input,
                });
            }
        }

        return blocks;
    },

    /**
   * Apply one OpenAI stream chunk; returns stream events and mutates accumulators.
   * @internal
   *
   * nm-style: keep-public — OpenAI 流块 → 累积状态的翻译（content/reasoning_content/tool_calls 三通道、InlineThinkingParser 直发文本增量）由本方法承载；唯一生产调用方 openai-sse-parser 的分片循环单点消费，测试直钉流翻译语义。
   */
    streamDeltaToEvents(delta: unknown, state: OpenAiStreamAccumulatorState, onStream?: (event: LlmStreamEvent) => void): void {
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
            onStream?.({ type: "thinking-delta", text: reasoning });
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
            // 参数齐了且同一 index 未 emit 过 → 发 tool-use 事件。
            if (!state.emittedToolIndices.has(index) && acc.name !== "" && acc.argumentsJson !== "") {
                let input: Record<string, unknown>;
                try {
                    input = JSON.parse(acc.argumentsJson) as Record<string, unknown>;
                } catch {
                    continue;
                }
                state.emittedToolIndices.add(index);
                onStream?.({ type: "tool-use", id: acc.id, name: acc.name, input });
            }
        }
    },

    /**
     * Build final blocks from stream accumulators and emit `tool-use` events.
     * nm-style: keep-public — 流累积 → 终态 blocks 的收口翻译（argumentsJson 解析失败降级 DegradedToolCall 的容错口径）由本方法承载；唯一生产调用方 openai-sse-parser 的 finalize 单点消费，测试直钉收口语义。
     */
    streamAccumulatorsToBlocks(state: OpenAiStreamAccumulatorState, onStream?: (event: LlmStreamEvent) => void): OpenAiStreamBlocks {
        const blocks = OpenAiMapper.blocksFromReplyStrings(state.textParts.join(""), state.thinkingParts.join(""));
        const degradedToolCalls: DegradedToolCall[] = [];

        const indices = [...state.toolCalls.keys()].sort((a, b) => a - b);
        for (const index of indices) {
            const acc = state.toolCalls.get(index)!;
            const parsed = ToolArguments.tryParseJson(acc.argumentsJson);
            let input: Record<string, unknown>;
            if (parsed.ok) {
                input = parsed.value;
            } else {
                input = {};
                degradedToolCalls.push({
                    id: acc.id,
                    name: acc.name,
                    rawArguments: parsed.raw,
                    reason: "INVALID_TOOL_ARGUMENTS",
                });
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
                    type: "tool-use",
                    id: acc.id,
                    name: acc.name,
                    input,
                });
            }
        }

        return { blocks, degradedToolCalls };
    },

    /**
     * Partial stream snapshot on user cancel (see {@link StreamPartialBlocks.build}).
     * nm-style: keep-public — 取消时刻的部分流快照翻译（已收文本/thinking + 可解析的 tool_use 半成品）由本方法承载；唯一生产调用方 openai-sse-parser 的取消分支单点消费，测试直钉快照语义。
     */
    streamAccumulatorsToPartialBlocks(state: OpenAiStreamAccumulatorState, onStream?: (event: LlmStreamEvent) => void): ContentBlock[] {
        const blocks = StreamPartialBlocks.build({ text: state.textParts.join(""), thinking: state.thinkingParts.join("") }, onStream);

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
                    type: "tool-use",
                    id: acc.id,
                    name: acc.name,
                    input,
                });
            }
        }
        return blocks;
    },
} as const;
