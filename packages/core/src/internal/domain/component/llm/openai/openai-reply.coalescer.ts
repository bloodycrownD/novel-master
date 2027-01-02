/**
 * OpenAI 流式回复的累积器：无状态的一组函数，读写都经由入参里的 OpenaiReplyStateTracker。
 *
 * @module internal/domain/component/llm/openai/openai-reply.coalescer
 */

import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import { BlockEndStreamEvent, LlmChatResult, TextDeltaStreamEvent, ThinkingDeltaStreamEvent, type LlmStreamEvent } from "@/api/model/llm/index.js";
import { ToolUseBlock } from "@/api/model/message/content-block.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import { MessageExtra } from "@/api/model/message/message-extra.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { OpenaiReplyStateTracker } from "./openai-reply-state.tracker.js";
import { OpenaiSseParser } from "./openai-sse-parser.js";

type OnStream = ((event: LlmStreamEvent) => void) | undefined;

export const OpenaiReplyCoalescer = {
    /**
     * 喂一片数据。解析器只认内容；把认出的内容写进状态、通知界面，都在这里显式做。
     */
    absorb(state: OpenaiReplyStateTracker, chunk: string, onStream: OnStream): void {
        const fed = OpenaiSseParser.feed(state.pendingLine, chunk);
        state.setPendingLine(fed.pendingLine);
        for (const piece of fed.pieces) {
            switch (piece.kind) {
                case "malformed_line": state.recordMalformedLine(piece.payload); break;
                case "usage": state.setUsage(piece.usage, piece.raw); break;
                case "finish_reason": state.setFinishReason(piece.reason); break;
                case "refusal": state.appendRefusal(piece.text); break;
                case "text": state.appendText(piece.text); onStream?.(new TextDeltaStreamEvent(1, piece.text, state.text)); break;
                case "thinking": state.appendThinking(piece.text); onStream?.(new ThinkingDeltaStreamEvent(0, piece.text, state.thinking)); break;
                case "tool_call": {
                    state.setToolCall(piece.index, piece.id, piece.name);
                    const ready = piece.arguments === "" ? undefined : state.appendToolArguments(piece.index, piece.arguments);
                    if (ready != null) {
                        onStream?.(new BlockEndStreamEvent(2 + piece.index, new ToolUseBlock(ready)));
                    }
                    break;
                }
            }
        }
    },

    /**
     * 把状态连同已组好的正文 / 思考块组装成结果：补上工具调用块，没发过定型的工具调用补发。
     * `partial` 为 true（用户主动停止）时，解析不出的工具参数不标 `invalidArguments`。
     */
    toResult(state: OpenaiReplyStateTracker, blocks: ContentBlock[], onStream: OnStream, partial: boolean): LlmChatResult {
        const indices = [...state.toolCalls.keys()].sort((a, b) => a - b);
        for (const index of indices) {
            const acc = state.toolCalls.get(index)!;
            const parsed = ToolArguments.parse(acc.argumentsJson);
            const input = parsed.ok ? parsed.value : {};
            let block: ToolUseBlock;
            if (partial) {
                block = new ToolUseBlock(acc.id, acc.name, input);
            } else {
                block = new ToolUseBlock(acc.id, acc.name, input, { invalidArguments: parsed.ok ? undefined : acc.argumentsJson });
            }
            blocks.push(block);
            if (!state.emittedToolIndices.has(index)) {
                state.emittedToolIndices.add(index);
                onStream?.(new BlockEndStreamEvent(2 + index, block));
            }
        }
        const refusal = state.refusalParts.join("");
        const usageRaw = state.usageRaw;
        const details = Guards.isRecord(usageRaw?.completion_tokens_details) ? usageRaw.completion_tokens_details : undefined;
        const extra = MessageExtra.builder()
            .stopSignal(state.finishReason)
            .stopRaw(state.finishReason)
            .reasoningTokens(Coerce.strictNonNegativeNumber(details?.reasoning_tokens))
            .cacheHitTokens(Coerce.strictNonNegativeNumber(usageRaw?.prompt_cache_hit_tokens))
            .cacheMissTokens(Coerce.strictNonNegativeNumber(usageRaw?.prompt_cache_miss_tokens));
        if (refusal !== "") {
            extra.refusal(refusal);
        }
        return new LlmChatResult({ blocks, usage: state.usage, extra: extra.buildOptional() });
    },
} as const;
