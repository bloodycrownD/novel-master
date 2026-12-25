/**
 * OpenAI Chat Completions SSE parser.
 *
 * 只做解析、不持有状态：把一片数据里认出的内容列成片段交回调用方，写状态由调用方显式做。
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-sse-parser
 */

import { Guards } from "@/api/common/util/guards.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { SseDataLine } from "@/api/common/net/sse-data-line.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";

/** 解析器从一条 `data:` 事件里认出的一项内容。`tool_call` 的 `id` / `name` / `arguments` 缺省为空串。 */
export type OpenaiStreamPiece =
    | { kind: "malformed_line"; payload: string }
    | { kind: "usage"; usage: MessageUsage | undefined; raw: Record<string, unknown> }
    | { kind: "finish_reason"; reason: string }
    | { kind: "refusal"; text: string }
    | { kind: "text"; text: string }
    | { kind: "thinking"; text: string }
    | { kind: "tool_call"; index: number; id: string; name: string; arguments: string };

export const OpenaiSseParser = {
    /**
     * 喂入一个 UTF-8 chunk（可能切在行中间），返回其中所有完整 `data:` 行解析出的片段，以及留给下一片的半行。
     * 每条事件按「用量、结束原因、拒答、正文、思考、工具调用」的顺序拆成片段。
     * 非 `data:` 行与 `[DONE]` 跳过；JSON 解析失败的行以 `malformed_line` 片段交回。
     */
    feed(pendingLine: string, chunk: string): { pieces: OpenaiStreamPiece[]; pendingLine: string } {
        const lines = (pendingLine + chunk).split("\n");
        const trailing = lines.pop() ?? "";
        const pieces: OpenaiStreamPiece[] = [];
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
            // 一条事件按「用量、结束原因、拒答、正文、思考、工具调用」的顺序拆成片段
            if (Guards.isRecord(event.usage)) {
                pieces.push({ kind: "usage", usage: UsageParser.parse("openai", event), raw: event.usage });
            }
            const choices = event.choices;
            if (Array.isArray(choices) && Guards.isRecord(choices[0])) {
                const first = choices[0];
                if (typeof first.finish_reason === "string") {
                    pieces.push({ kind: "finish_reason", reason: first.finish_reason });
                }
                const delta = first.delta;
                if (Guards.isRecord(delta)) {
                    if (typeof delta.refusal === "string" && delta.refusal !== "") {
                        pieces.push({ kind: "refusal", text: delta.refusal });
                    }
                    const content = delta.content;
                    if (typeof content === "string" && content !== "") {
                        pieces.push({ kind: "text", text: content });
                    } else if (Array.isArray(content)) {
                        for (const part of content) {
                            if (Guards.isRecord(part) && part.type === "text" && typeof part.text === "string" && part.text !== "") {
                                pieces.push({ kind: "text", text: part.text });
                            }
                        }
                    }
                    if (typeof delta.reasoning_content === "string" && delta.reasoning_content !== "") {
                        pieces.push({ kind: "thinking", text: delta.reasoning_content });
                    }
                    if (Array.isArray(delta.tool_calls)) {
                        for (const tc of delta.tool_calls) {
                            if (Guards.isRecord(tc)) {
                                const fn = Guards.isRecord(tc.function) ? tc.function : {};
                                pieces.push({ kind: "tool_call", index: typeof tc.index === "number" ? tc.index : 0, id: typeof tc.id === "string" ? tc.id : "", name: typeof fn.name === "string" ? fn.name : "", arguments: typeof fn.arguments === "string" ? fn.arguments : "" });
                            }
                        }
                    }
                }
            }
        }
        return { pieces, pendingLine: trailing };
    },
} as const;
