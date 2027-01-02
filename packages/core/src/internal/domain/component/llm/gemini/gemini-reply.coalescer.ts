/**
 * Gemini 流式回复的累积器：无状态的一组函数，读写都经由入参里的 GeminiReplyStateTracker。
 *
 * @module internal/domain/component/llm/gemini/gemini-reply.coalescer
 */

import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { BlockEndStreamEvent, LlmChatResult, TextDeltaStreamEvent, ThinkingDeltaStreamEvent, UsageStreamEvent, type LlmStreamEvent } from "@/api/model/llm/index.js";
import { ToolUseBlock } from "@/api/model/message/content-block.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import { GeminiExtraMapper } from "./gemini-extra.mapper.js";
import { GeminiMapper } from "./gemini-content-mapper.js";
import { GeminiReplyStateTracker } from "./gemini-reply-state.tracker.js";
import { GeminiSseParser } from "./gemini-sse-parser.js";

type OnStream = ((event: LlmStreamEvent) => void) | undefined;

export const GeminiReplyCoalescer = {
    /**
     * 喂一片数据。解析器只认内容；把认出的内容写进状态、通知界面，都在这里显式做。
     */
    absorb(state: GeminiReplyStateTracker, chunk: string, onStream: OnStream): void {
        const fed = GeminiSseParser.feed(state.pendingLine, chunk);
        state.setPendingLine(fed.pendingLine);
        for (const piece of fed.pieces) {
            switch (piece.kind) {
                case "malformed_line": state.recordMalformedLine(piece.payload); break;
                case "usage": {
                    state.setUsage(piece.usage);
                    const completionTokens = piece.usage.completionTokens;
                    if (completionTokens != null && completionTokens !== state.lastEmittedCompletionTokens) {
                        state.setLastEmittedCompletionTokens(completionTokens);
                        onStream?.(new UsageStreamEvent(piece.usage));
                    }
                    break;
                }
                case "block_reason": state.setBlockReason(piece.reason); break;
                case "prompt_feedback_safety_ratings": state.setPromptFeedbackSafetyRatings(piece.ratings); break;
                case "thoughts_token_count": state.setThoughtsTokenCount(piece.count); break;
                case "last_parts": state.setLastParts(piece.parts); break;
                case "finish_reason": state.setFinishReason(piece.reason); break;
                case "finish_message": state.setFinishMessage(piece.message); break;
                case "candidate_safety_ratings": state.setCandidateSafetyRatings(piece.ratings); break;
                case "thinking": state.appendThinking(piece.text); onStream?.(new ThinkingDeltaStreamEvent(0, piece.text, state.thinking)); break;
                case "thought_signature": state.setSignature(piece.signature); break;
                case "text": state.appendText(piece.text); onStream?.(new TextDeltaStreamEvent(1, piece.text, state.text)); break;
                case "function_call": {
                    state.setFunctionCall(piece.key, piece.name, piece.argsJson, piece.signature);
                    const acc = state.functionCalls.get(piece.key);
                    if (acc != null && !state.emittedFunctionCallKeys.has(piece.key) && acc.name !== "" && acc.argsJson !== "") {
                        let input: Record<string, unknown> | null = null;
                        try {
                            input = JSON.parse(acc.argsJson) as Record<string, unknown>;
                        } catch {
                            input = null;
                        }
                        if (input != null) {
                            state.markFunctionCallEmitted(piece.key);
                            onStream?.(new BlockEndStreamEvent(2 + [...state.functionCalls.keys()].indexOf(piece.key), new ToolUseBlock(acc.id, acc.name, input)));
                        }
                    }
                    break;
                }
            }
        }
    },

    /**
     * 把状态连同已组好的正文 / 思考块组装成结果：补上函数调用块，正常结束严格解析参数、只给首个调用块带签名，
     * 没发过定型事件的调用补发；`partial` 为 true（用户主动停止）时宽松解析参数、全部通知界面。
     */
    toResult(state: GeminiReplyStateTracker, blocks: ContentBlock[], onStream: OnStream, partial: boolean): LlmChatResult {
        const extra = GeminiExtraMapper.build({
            finishReason: state.finishReason,
            finishMessage: state.finishMessage,
            blockReason: state.blockReason,
            candidateSafetyRatings: state.candidateSafetyRatings,
            promptFeedbackSafetyRatings: state.promptFeedbackSafetyRatings,
            thoughtsTokenCount: state.thoughtsTokenCount,
        });
        if (partial) {
            for (const [ordinal, acc] of [...state.functionCalls.values()].entries()) {
                let input: Record<string, unknown> = {};
                if (acc.argsJson !== "") {
                    try {
                        input = JSON.parse(acc.argsJson) as Record<string, unknown>;
                    } catch {
                        input = {};
                    }
                }
                const block = new ToolUseBlock({ id: acc.id, name: acc.name, input, signature: acc.signature });
                blocks.push(block);
                onStream?.(new BlockEndStreamEvent(2 + ordinal, block));
            }
            return new LlmChatResult({ blocks, usage: state.usage, extra });
        }
        let signatureEmitted = false;
        for (const [ordinal, acc] of [...state.functionCalls.values()].entries()) {
            let input: Record<string, unknown> = {};
            let invalidArguments: string | undefined;
            if (acc.argsJson !== "") {
                const parsed = ToolArguments.parse(acc.argsJson);
                if (parsed.ok) {
                    input = parsed.value;
                } else {
                    invalidArguments = acc.argsJson;
                }
            }
            const signature = !signatureEmitted && acc.signature != null ? acc.signature : undefined;
            if (signature != null) {
                signatureEmitted = true;
            }
            const block = new ToolUseBlock({ id: acc.id, name: acc.name, input, signature, invalidArguments });
            blocks.push(block);
            if (!state.emittedFunctionCallKeys.has(acc.id)) {
                state.markFunctionCallEmitted(acc.id);
                onStream?.(new BlockEndStreamEvent(2 + ordinal, block));
            }
        }
        if (blocks.length === 0 && state.lastParts != null) {
            return new LlmChatResult({ blocks: GeminiMapper.partsToBlocks(state.lastParts), usage: state.usage, extra });
        }
        return new LlmChatResult({ blocks, usage: state.usage, extra });
    },
} as const;
