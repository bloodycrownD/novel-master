/**
 * OpenAI Chat Completions SSE parser.
 *
 * 只做解析、不持有状态：把一片数据里认出的内容列成片段交回调用方，写状态由调用方显式做。
 *
 * @module internal/domain/component/llm/openai/openai-sse-parser
 */

import { Guards } from "@/api/common/util/guards.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { SseDataLine } from "@/api/common/net/sse-data-line.js";
import { UsageParser } from "@/internal/domain/component/llm/usage.parser.js";

/** 解析器从一条 `data:` 事件里认出的一项内容。 */
export class OpenaiMalformedLinePiece {
    readonly kind = "malformed_line" as const;
    constructor(readonly payload: string) {}
}

export class OpenaiUsagePiece {
    readonly kind = "usage" as const;
    constructor(readonly usage: MessageUsage | undefined, readonly raw: Record<string, unknown>) {}
}

export class OpenaiFinishReasonPiece {
    readonly kind = "finish_reason" as const;
    constructor(readonly reason: string) {}
}

export class OpenaiRefusalPiece {
    readonly kind = "refusal" as const;
    constructor(readonly text: string) {}
}

export class OpenaiTextPiece {
    readonly kind = "text" as const;
    constructor(readonly text: string) {}
}

export class OpenaiThinkingPiece {
    readonly kind = "thinking" as const;
    constructor(readonly text: string) {}
}

/** 一次工具调用增量。线上缺 `index` 记 0，缺 `id` / `name` / `arguments` 记空串。 */
export class OpenaiToolCallPiece {
    readonly kind = "tool_call" as const;
    readonly index: number;
    readonly id: string;
    readonly name: string;
    readonly arguments: string;

    constructor(tc: Record<string, unknown>) {
        const fn = Guards.isRecord(tc.function) ? tc.function : {};
        this.index = typeof tc.index === "number" ? tc.index : 0;
        this.id = typeof tc.id === "string" ? tc.id : "";
        this.name = typeof fn.name === "string" ? fn.name : "";
        this.arguments = typeof fn.arguments === "string" ? fn.arguments : "";
    }
}

export type OpenaiStreamPiece = OpenaiMalformedLinePiece | OpenaiUsagePiece | OpenaiFinishReasonPiece | OpenaiRefusalPiece | OpenaiTextPiece | OpenaiThinkingPiece | OpenaiToolCallPiece;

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
                pieces.push(new OpenaiMalformedLinePiece(payload));
                continue;
            }
            // 一条事件按「用量、结束原因、拒答、正文、思考、工具调用」的顺序拆成片段
            if (Guards.isRecord(event.usage)) {
                pieces.push(new OpenaiUsagePiece(UsageParser.parse("openai", event), event.usage));
            }
            const choices = event.choices;
            if (Array.isArray(choices) && Guards.isRecord(choices[0])) {
                const first = choices[0];
                if (typeof first.finish_reason === "string") {
                    pieces.push(new OpenaiFinishReasonPiece(first.finish_reason));
                }
                const delta = first.delta;
                if (Guards.isRecord(delta)) {
                    if (typeof delta.refusal === "string" && delta.refusal !== "") {
                        pieces.push(new OpenaiRefusalPiece(delta.refusal));
                    }
                    const content = delta.content;
                    if (typeof content === "string" && content !== "") {
                        pieces.push(new OpenaiTextPiece(content));
                    } else if (Array.isArray(content)) {
                        for (const part of content) {
                            if (Guards.isRecord(part) && part.type === "text" && typeof part.text === "string" && part.text !== "") {
                                pieces.push(new OpenaiTextPiece(part.text));
                            }
                        }
                    }
                    if (typeof delta.reasoning_content === "string" && delta.reasoning_content !== "") {
                        pieces.push(new OpenaiThinkingPiece(delta.reasoning_content));
                    }
                    if (Array.isArray(delta.tool_calls)) {
                        for (const tc of delta.tool_calls) {
                            if (Guards.isRecord(tc)) {
                                pieces.push(new OpenaiToolCallPiece(tc));
                            }
                        }
                    }
                }
            }
        }
        return { pieces, pendingLine: trailing };
    },
} as const;
