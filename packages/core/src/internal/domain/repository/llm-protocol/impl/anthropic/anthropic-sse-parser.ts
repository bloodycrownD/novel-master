/**
 * Anthropic Messages API SSE parser.
 *
 * 只做解析、不持有状态：把一片数据里认出的内容列成片段交回调用方，写状态由调用方显式做。
 *
 * @module domain/repository/llm-protocol/impl/anthropic/anthropic-sse-parser
 */

import { Guards } from "@/api/common/util/guards.js";
import { SseDataLine } from "@/api/common/net/sse-data-line.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";
import type { AnthropicToolNameWire } from "./anthropic-content-mapper.js";

/** `content_block_start` 里认出的块类型；未识别或缺少 `type` 时为 `undefined`（仍需触发收掉上一个活动块）。 */
export type AnthropicContentBlockStart =
    | { type: "text" }
    | { type: "thinking" }
    | { type: "redacted_thinking"; data: string }
    | { type: "tool_use"; id: string; name: string };

/** 解析器从一条 `data:` 事件里认出的一项内容。 */
export type AnthropicStreamPiece =
    | { kind: "malformed_line"; payload: string }
    | { kind: "start_usage"; usage: Record<string, unknown> }
    | { kind: "delta_usage"; usage: Record<string, unknown> }
    | { kind: "finish_reason"; reason: string }
    | { kind: "stop_sequence"; sequence: string }
    | { kind: "usage"; usage: MessageUsage; completionTokens: number }
    | { kind: "block_start"; block: AnthropicContentBlockStart | undefined }
    | { kind: "text"; text: string }
    | { kind: "thinking"; text: string }
    | { kind: "signature"; signature: string }
    | { kind: "input_json"; partialJson: string }
    | { kind: "block_stop" };

export const AnthropicSseParser = {
    /**
     * 喂入一个 UTF-8 chunk（可能切在行中间），返回其中所有完整 `data:` 行解析出的片段，以及留给下一片的半行。
     * 非 `data:` 行与 `[DONE]` 跳过；JSON 解析失败的行以 `malformed_line` 片段交回。
     * `toolNames` 是 `tool_use` 块线上名 → 规范名的配置，认出块时即转回规范名。
     */
    feed(pendingLine: string, chunk: string, toolNames?: AnthropicToolNameWire): { pieces: AnthropicStreamPiece[]; pendingLine: string } {
        const lines = (pendingLine + chunk).split("\n");
        const trailing = lines.pop() ?? "";
        const pieces: AnthropicStreamPiece[] = [];
        for (const line of lines) {
            const payload = SseDataLine.parse(line);
            if (payload == null || payload === "[DONE]") {
                continue;
            }
            let event: Record<string, unknown>;
            try {
                event = JSON.parse(payload) as Record<string, unknown>;
            } catch {
                pieces.push({ kind: "malformed_line", payload });
                continue;
            }
            const type = event.type;
            if (type === "message_start") {
                const startMessage = Guards.isRecord(event.message) ? event.message : event;
                if (Guards.isRecord(startMessage.usage)) {
                    pieces.push({ kind: "start_usage", usage: startMessage.usage });
                }
            }
            if (type === "message_delta") {
                if (Guards.isRecord(event.usage)) {
                    pieces.push({ kind: "delta_usage", usage: event.usage });
                }
                if (Guards.isRecord(event.delta)) {
                    if (typeof event.delta.stop_reason === "string") {
                        pieces.push({ kind: "finish_reason", reason: event.delta.stop_reason });
                    }
                    if (typeof event.delta.stop_sequence === "string") {
                        pieces.push({ kind: "stop_sequence", sequence: event.delta.stop_sequence });
                    }
                }
                const usage = UsageParser.parse("anthropic", event);
                const completionTokens = usage?.completionTokens;
                if (usage != null && completionTokens != null) {
                    pieces.push({ kind: "usage", usage, completionTokens });
                }
            }
            if (type === "content_block_start") {
                const block = event.content_block;
                if (!Guards.isRecord(block) || typeof block.type !== "string") {
                    pieces.push({ kind: "block_start", block: undefined });
                    continue;
                }
                if (block.type === "tool_use") {
                    const id = typeof block.id === "string" ? block.id : "";
                    const rawName = typeof block.name === "string" ? block.name : "";
                    pieces.push({ kind: "block_start", block: { type: "tool_use", id, name: toolNames?.fromWire(rawName) ?? rawName } });
                } else if (block.type === "thinking") {
                    pieces.push({ kind: "block_start", block: { type: "thinking" } });
                } else if (block.type === "redacted_thinking") {
                    pieces.push({ kind: "block_start", block: { type: "redacted_thinking", data: typeof block.data === "string" ? block.data : "" } });
                } else if (block.type === "text") {
                    pieces.push({ kind: "block_start", block: { type: "text" } });
                } else {
                    pieces.push({ kind: "block_start", block: undefined });
                }
            } else if (type === "content_block_delta") {
                const delta = event.delta;
                if (!Guards.isRecord(delta)) {
                    continue;
                }
                if (delta.type === "text_delta" && typeof delta.text === "string") {
                    pieces.push({ kind: "text", text: delta.text });
                } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
                    pieces.push({ kind: "thinking", text: delta.thinking });
                } else if (delta.type === "signature_delta" && typeof delta.signature === "string") {
                    pieces.push({ kind: "signature", signature: delta.signature });
                } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
                    pieces.push({ kind: "input_json", partialJson: delta.partial_json });
                }
            } else if (type === "content_block_stop") {
                pieces.push({ kind: "block_stop" });
            }
        }
        return { pieces, pendingLine: trailing };
    },
} as const;
