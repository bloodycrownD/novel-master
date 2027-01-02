/**
 * Anthropic 流式回复的累积器：无状态的一组操作，读写都经由入参里的 AnthropicReplyStateTracker。
 *
 * @module internal/domain/component/llm/anthropic/anthropic-reply.coalescer
 */

import { BlockEndStreamEvent, LlmChatResult, TextDeltaStreamEvent, ThinkingDeltaStreamEvent, UsageStreamEvent, type LlmStreamEvent } from "@/api/model/llm/index.js";
import { RedactedThinkingBlock, TextBlock, ThinkingBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import { MessageExtra } from "@/api/model/message/message-extra.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { StreamPartialBlocksBuilder } from "@/internal/domain/component/llm/stream-partial-blocks.builder.js";
import { ANTHROPIC_USAGE_FIELDS, UsageParser } from "@/internal/domain/component/llm/usage.parser.js";
import type { AnthropicToolNameWire } from "@/internal/domain/model/llm/anthropic-chat-message.js";
import { AnthropicReplyStateTracker } from "./anthropic-reply-state.tracker.js";
import { AnthropicSseParser } from "./anthropic-sse-parser.js";

type OnStream = ((event: LlmStreamEvent) => void) | undefined;

function flushActiveBlock(state: AnthropicReplyStateTracker, onStream: OnStream): void {
    const active = state.active;
    if (active == null) {
        return;
    }

    // 定型的块按它进入 blocks 的位置索引，同一个块实例交给流：流里的块与结果同源。
    let block: ContentBlock | undefined;
    switch (active.type) {
        case "text": {
            const text = active.parts.join("");
            if (text !== "") {
                block = new TextBlock(text);
            }
            break;
        }
        case "thinking": {
            const text = active.text.join("");
            const signature = active.signature.join("");
            if (text !== "" || signature !== "") {
                block = new ThinkingBlock(text, { signature: signature === "" ? undefined : signature });
            }
            break;
        }
        case "redacted_thinking": {
            block = new RedactedThinkingBlock(active.data);
            break;
        }
        case "tool_use": {
            const tu = state.toolUses[active.index];
            if (tu != null) {
                const parsed = ToolArguments.parse(tu.inputJson);
                const input = parsed.ok ? parsed.value : {};
                block = new ToolUseBlock({ id: tu.id, name: tu.name, input, invalidArguments: parsed.ok ? undefined : tu.inputJson });
            }
            break;
        }
    }
    if (block != null) {
        state.appendBlock(block);
        onStream?.(new BlockEndStreamEvent(state.blocks.length - 1, block));
    }

    state.setActive(null);
}

function ensureActiveThinking(state: AnthropicReplyStateTracker, onStream: OnStream): void {
    if (state.active?.type === "thinking") {
        return;
    }
    flushActiveBlock(state, onStream);
    state.setActive({ type: "thinking", text: [], signature: [] });
}

export const AnthropicReplyCoalescer = {
    /**
     * 喂一片数据。解析器只认内容；把认出的内容写进状态、通知界面，都在这里显式做。
     * `toolNames` 透传给解析器，用于把 `tool_use` 块线上名转回规范名。
     */
    absorb(state: AnthropicReplyStateTracker, chunk: string, onStream: OnStream, toolNames?: AnthropicToolNameWire): void {
        const fed = AnthropicSseParser.feed(state.pendingLine, chunk, toolNames);
        state.setPendingLine(fed.pendingLine);
        for (const piece of fed.pieces) {
            switch (piece.kind) {
                case "malformed_line": state.recordMalformedLine(piece.payload); break;
                case "start_usage": state.setStartUsage(piece.usage); break;
                case "delta_usage": state.setDeltaUsage(piece.usage); break;
                case "finish_reason": state.setStopReason(piece.reason); break;
                case "stop_sequence": state.setStopSequence(piece.sequence); break;
                case "usage": {
                    if (piece.completionTokens !== state.lastEmittedCompletionTokens) {
                        state.setLastEmittedCompletionTokens(piece.completionTokens);
                        onStream?.(new UsageStreamEvent(piece.usage));
                    }
                    break;
                }
                case "block_start": {
                    flushActiveBlock(state, onStream);
                    const block = piece.block;
                    if (block == null) {
                        break;
                    }
                    if (block.type === "tool_use") {
                        const index = state.appendToolUse(block.id, block.name);
                        state.setActive({ type: "tool_use", index });
                    } else if (block.type === "thinking") {
                        state.setActive({ type: "thinking", text: [], signature: [] });
                    } else if (block.type === "redacted_thinking") {
                        state.setActive({ type: "redacted_thinking", data: block.data });
                    } else if (block.type === "text") {
                        state.setActive({ type: "text", parts: [] });
                    }
                    break;
                }
                case "text": {
                    if (state.active?.type !== "text") {
                        flushActiveBlock(state, onStream);
                        state.setActive({ type: "text", parts: [] });
                    }
                    state.appendActiveText(piece.text);
                    const active = state.active;
                    onStream?.(new TextDeltaStreamEvent(state.blocks.length, piece.text, active?.type === "text" ? active.parts.join("") : ""));
                    break;
                }
                case "thinking": {
                    ensureActiveThinking(state, onStream);
                    state.appendActiveThinking(piece.text);
                    const active = state.active;
                    onStream?.(new ThinkingDeltaStreamEvent(state.blocks.length, piece.text, active?.type === "thinking" ? active.text.join("") : ""));
                    break;
                }
                case "signature": {
                    ensureActiveThinking(state, onStream);
                    state.appendActiveSignature(piece.signature);
                    break;
                }
                case "input_json": {
                    state.appendActiveToolJson(piece.partialJson);
                    break;
                }
                case "block_stop": {
                    flushActiveBlock(state, onStream);
                    break;
                }
            }
        }
    },

    flushActiveBlock,

    /**
     * 把状态里已组好的内容块连同用量、额外字段组装成结果。
     * `partial` 为 true（用户主动停止）时按旧规则用累积的内容块重建 partial 块并不再往流里发定型事件（工具调用在块刷新时已经交过）。
     */
    toResult(state: AnthropicReplyStateTracker, partial: boolean): LlmChatResult {
        const blocks = state.blocks;
        let resultBlocks = blocks;
        if (partial) {
            const stateTextBlocks = blocks.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text");
            const text = stateTextBlocks.map((b) => b.text).join("");
            const stateThinkingBlocks = blocks.filter((b): b is Extract<ContentBlock, { type: "thinking" }> => b.type === "thinking");
            const thinking = stateThinkingBlocks.map((b) => b.text).join("");
            const signature = stateThinkingBlocks.reduce<string | undefined>((acc, b) => (b.signature != null ? b.signature : acc), undefined);
            const toolUses = blocks
                .filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use")
                .map((b) => ({ id: b.id, name: b.name, input: b.input, ...(b.signature != null ? { signature: b.signature } : {}) }));
            const otherBlocks = blocks.filter((b) => b.type !== "text" && b.type !== "thinking" && b.type !== "tool_use");
            // 工具调用在块刷新时已经定型交给流（索引是真实块位），这里重建的扁块不再往流里发。
            resultBlocks = StreamPartialBlocksBuilder.build({ text, thinking, signature, toolUses });
            resultBlocks.push(...otherBlocks);
        }

        const usageRecord: Record<string, unknown> = {};
        if (state.startUsage != null) {
            const inputSideKeys = [ANTHROPIC_USAGE_FIELDS.prompt, ANTHROPIC_USAGE_FIELDS.cacheRead, ANTHROPIC_USAGE_FIELDS.cacheCreationFlat, ANTHROPIC_USAGE_FIELDS.cacheCreationNested];
            for (const key of inputSideKeys) {
                if (state.startUsage[key] != null) {
                    usageRecord[key] = state.startUsage[key];
                }
            }
        }
        if (state.deltaUsage?.output_tokens != null) {
            usageRecord.output_tokens = state.deltaUsage.output_tokens;
        }
        const usage = Object.keys(usageRecord).length > 0 ? UsageParser.parse("anthropic", { usage: usageRecord }) : undefined;
        let extra: MessageExtra | undefined;
        if (state.stopReasonRaw != null) {
            let stopRaw = state.stopReasonRaw;
            if (state.stopSequence != null) {
                stopRaw = `${state.stopReasonRaw} (stop_sequence: ${JSON.stringify(state.stopSequence)})`;
            }
            extra = MessageExtra.builder().stopSignal(state.stopReasonRaw).stopRaw(stopRaw).buildOptional();
        }
        return new LlmChatResult({ blocks: resultBlocks, usage, extra });
    },
} as const;
