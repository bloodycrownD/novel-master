/**
 * Anthropic Messages API SSE parser.
 *
 * 只做解析、不持有状态：把一片数据里认出的内容列成片段交回调用方，写状态由调用方显式做。
 *
 * @module internal/domain/component/llm/anthropic/anthropic-sse-parser
 */

import { Guards } from "@/api/common/util/guards.js";
import { SseDataLine } from "@/api/common/net/sse-data-line.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { UsageParser } from "@/internal/domain/component/llm/usage.parser.js";
import type { AnthropicToolNameWire } from "@/internal/domain/model/llm/anthropic-chat-message.js";

/** `content_block_start` 认出的块；未识别的块不造实例，由 `AnthropicBlockStartPiece` 的 `block` 留空表达。 */
export class AnthropicTextBlockStart {
    readonly type = "text" as const;
}
export class AnthropicThinkingBlockStart {
    readonly type = "thinking" as const;
}
export class AnthropicRedactedThinkingBlockStart {
    readonly type = "redacted_thinking" as const;
    constructor(readonly data: string) {}
}
/** 一次工具调用的开头；`name` 已经转回规范名。 */
export class AnthropicToolUseBlockStart {
    readonly type = "tool_use" as const;
    constructor(readonly id: string, readonly name: string) {}
}
export type AnthropicContentBlockStart = AnthropicTextBlockStart | AnthropicThinkingBlockStart | AnthropicRedactedThinkingBlockStart | AnthropicToolUseBlockStart;

/** 解析器从一条 `data:` 事件里认出的一项内容。 */
export class AnthropicMalformedLinePiece {
    readonly kind = "malformed_line" as const;
    constructor(readonly payload: string) {}
}

export class AnthropicStartUsagePiece {
    readonly kind = "start_usage" as const;
    constructor(readonly usage: Record<string, unknown>) {}
}

export class AnthropicDeltaUsagePiece {
    readonly kind = "delta_usage" as const;
    constructor(readonly usage: Record<string, unknown>) {}
}

export class AnthropicFinishReasonPiece {
    readonly kind = "finish_reason" as const;
    constructor(readonly reason: string) {}
}

export class AnthropicStopSequencePiece {
    readonly kind = "stop_sequence" as const;
    constructor(readonly sequence: string) {}
}

export class AnthropicUsagePiece {
    readonly kind = "usage" as const;
    constructor(readonly usage: MessageUsage, readonly completionTokens: number) {}
}

/** 一个内容块开始；`block` 为 `undefined` 表示线上这一块认不出来（仍需触发收掉上一个活动块）。 */
export class AnthropicBlockStartPiece {
    readonly kind = "block_start" as const;
    constructor(readonly block: AnthropicContentBlockStart | undefined) {}
}

export class AnthropicTextPiece {
    readonly kind = "text" as const;
    constructor(readonly text: string) {}
}

export class AnthropicThinkingPiece {
    readonly kind = "thinking" as const;
    constructor(readonly text: string) {}
}

export class AnthropicSignaturePiece {
    readonly kind = "signature" as const;
    constructor(readonly signature: string) {}
}

export class AnthropicInputJsonPiece {
    readonly kind = "input_json" as const;
    constructor(readonly partialJson: string) {}
}

export class AnthropicBlockStopPiece {
    readonly kind = "block_stop" as const;
}

export type AnthropicStreamPiece = AnthropicMalformedLinePiece | AnthropicStartUsagePiece | AnthropicDeltaUsagePiece | AnthropicFinishReasonPiece | AnthropicStopSequencePiece | AnthropicUsagePiece | AnthropicBlockStartPiece | AnthropicTextPiece | AnthropicThinkingPiece | AnthropicSignaturePiece | AnthropicInputJsonPiece | AnthropicBlockStopPiece;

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
                    pieces.push(new AnthropicStartUsagePiece(startMessage.usage));
                }
            }
            if (type === "message_delta") {
                if (Guards.isRecord(event.usage)) {
                    pieces.push(new AnthropicDeltaUsagePiece(event.usage));
                }
                if (Guards.isRecord(event.delta)) {
                    if (typeof event.delta.stop_reason === "string") {
                        pieces.push(new AnthropicFinishReasonPiece(event.delta.stop_reason));
                    }
                    if (typeof event.delta.stop_sequence === "string") {
                        pieces.push(new AnthropicStopSequencePiece(event.delta.stop_sequence));
                    }
                }
                const usage = UsageParser.parse("anthropic", event);
                const completionTokens = usage?.completionTokens;
                if (usage != null && completionTokens != null) {
                    pieces.push(new AnthropicUsagePiece(usage, completionTokens));
                }
            }
            if (type === "content_block_start") {
                const block = event.content_block;
                if (!Guards.isRecord(block) || typeof block.type !== "string") {
                    pieces.push(new AnthropicBlockStartPiece(undefined));
                    continue;
                }
                if (block.type === "tool_use") {
                    const id = typeof block.id === "string" ? block.id : "";
                    const rawName = typeof block.name === "string" ? block.name : "";
                    pieces.push(new AnthropicBlockStartPiece(new AnthropicToolUseBlockStart(id, toolNames?.fromWire(rawName) ?? rawName)));
                } else if (block.type === "thinking") {
                    pieces.push(new AnthropicBlockStartPiece(new AnthropicThinkingBlockStart()));
                } else if (block.type === "redacted_thinking") {
                    pieces.push(new AnthropicBlockStartPiece(new AnthropicRedactedThinkingBlockStart(typeof block.data === "string" ? block.data : "")));
                } else if (block.type === "text") {
                    pieces.push(new AnthropicBlockStartPiece(new AnthropicTextBlockStart()));
                } else {
                    pieces.push(new AnthropicBlockStartPiece(undefined));
                }
            } else if (type === "content_block_delta") {
                const delta = event.delta;
                if (!Guards.isRecord(delta)) {
                    continue;
                }
                if (delta.type === "text_delta" && typeof delta.text === "string") {
                    pieces.push(new AnthropicTextPiece(delta.text));
                } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
                    pieces.push(new AnthropicThinkingPiece(delta.thinking));
                } else if (delta.type === "signature_delta" && typeof delta.signature === "string") {
                    pieces.push(new AnthropicSignaturePiece(delta.signature));
                } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
                    pieces.push(new AnthropicInputJsonPiece(delta.partial_json));
                }
            } else if (type === "content_block_stop") {
                pieces.push(new AnthropicBlockStopPiece());
            }
        }
        return { pieces, pendingLine: trailing };
    },
} as const;
