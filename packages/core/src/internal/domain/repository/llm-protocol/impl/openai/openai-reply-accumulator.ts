/**
 * OpenAI 流式回复的累积器：无状态的一组函数，读写都经由入参里的 OpenaiReplyState。
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-reply-accumulator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LlmChatResult, TextDeltaStreamEvent, ThinkingDeltaStreamEvent, ToolUseStreamEvent, type LlmStreamEvent } from "@/api/model/llm/index.js";
import { ToolUseBlock } from "@/api/model/message/content-block.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import { SseMalformedLineTracker } from "../../../../component/llm/sse-malformed-line.tracker.js";
import { StreamPartialBlocksBuilder } from "../../../../component/llm/stream-partial-blocks.builder.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { OpenaiContentMapper } from "./openai-content-mapper.js";
import { OpenaiExtraMapper } from "./openai-extra.mapper.js";
import { OpenaiReplyState } from "./openai-reply-state.js";
import { OpenaiSseParser } from "./openai-sse-parser.js";

type OnStream = ((event: LlmStreamEvent) => void) | undefined;

function toResult(state: OpenaiReplyState, blocks: ContentBlock[], onStream: OnStream, partial: boolean): LlmChatResult {
    const indices = [...state.toolCalls.keys()].sort((a, b) => a - b);
    for (const index of indices) {
        const acc = state.toolCalls.get(index)!;
        const parsed = ToolArguments.parse(acc.argumentsJson);
        const input = parsed.ok ? parsed.value : {};
        if (partial) {
            blocks.push(new ToolUseBlock(acc.id, acc.name, input));
        } else {
            blocks.push(new ToolUseBlock(acc.id, acc.name, input, { invalidArguments: parsed.ok ? undefined : acc.argumentsJson }));
        }
        if (!state.emittedToolIndices.has(index)) {
            state.emittedToolIndices.add(index);
            onStream?.(new ToolUseStreamEvent(acc.id, acc.name, input));
        }
    }
    const refusal = state.refusalParts.join("");
    const extra = OpenaiExtraMapper.build(state.finishReason, refusal !== "" ? refusal : undefined, state.usageRaw);
    return new LlmChatResult({ blocks, usage: state.usage, extra });
}

export const OpenaiReplyAccumulator = {
    /**
     * 喂一片数据。解析器只认内容；把认出的内容写进状态、通知界面，都在这里显式做。
     */
    absorb(state: OpenaiReplyState, chunk: string, onStream: OnStream): void {
        const fed = OpenaiSseParser.feed(state.pendingLine, chunk);
        state.setPendingLine(fed.pendingLine);
        for (const piece of fed.pieces) {
            switch (piece.kind) {
                case "malformed_line": state.recordMalformedLine(piece.payload); break;
                case "usage": state.setUsage(piece.usage, piece.raw); break;
                case "finish_reason": state.setFinishReason(piece.reason); break;
                case "refusal": state.appendRefusal(piece.text); break;
                case "text": state.appendText(piece.text); onStream?.(new TextDeltaStreamEvent(piece.text)); break;
                case "thinking": state.appendThinking(piece.text); onStream?.(new ThinkingDeltaStreamEvent(piece.text)); break;
                case "tool_call": {
                    state.setToolCall(piece.index, piece.id, piece.name);
                    const ready = piece.arguments === "" ? undefined : state.appendToolArguments(piece.index, piece.arguments);
                    if (ready != null) {
                        onStream?.(new ToolUseStreamEvent(ready.id, ready.name, ready.input));
                    }
                    break;
                }
            }
        }
    },

    /** 严格收尾：没发过 `CHAT:TOOL_USE` 的工具调用补发；参数不是合法 JSON 时标记 `invalidArguments`。 */
    finish(state: OpenaiReplyState, onStream: OnStream): Result<LlmChatResult, AppError> {
        const blocks = OpenaiContentMapper.blocksFromReplyStrings(state.textParts.join(""), state.thinkingParts.join(""));
        const asserted = SseMalformedLineTracker.checkResult(state.diagnostics, blocks, "openai");
        if (!asserted.ok) {
            return Result.err(asserted.error);
        }
        return Result.ok(toResult(state, blocks, onStream, false));
    },

    /** Abort 快照：宽松解析已累积参数、不 assert。 */
    finishPartial(state: OpenaiReplyState, onStream: OnStream): LlmChatResult {
        const blocks = StreamPartialBlocksBuilder.build({ text: state.textParts.join(""), thinking: state.thinkingParts.join("") }, onStream);
        return toResult(state, blocks, onStream, true);
    },
} as const;
