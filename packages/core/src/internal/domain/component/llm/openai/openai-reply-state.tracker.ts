/**
 * 一条 OpenAI 流式回复的累积状态：只存数据，不做加工。
 * 写入一律走这里的写口方法（解析器认出的内容由调用方显式写入）；读字段直接读。组装结果见 OpenaiReplyCoalescer。
 *
 * @module internal/domain/component/llm/openai/openai-reply-state.tracker
 */

import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { SseMalformedLineTracker, type SseParseDiagnostics } from "@/internal/domain/component/llm/sse-malformed-line.tracker.js";

/** 按序号累积中的一个工具调用。 */
export type ToolCallAccumulator = { id: string; name: string; argumentsJson: string };

/** 工具调用的参数首次拼成合法 JSON 时，随 `appendToolArguments` 交回、供调用方发 `CHAT:TOOL_USE`。 */
export type ToolCallReady = { id: string; name: string; input: Record<string, unknown> };

export class OpenaiReplyStateTracker {
    /** 上一片数据没切完的半行，留给下一片拼上。 */
    pendingLine = "";
    readonly diagnostics: SseParseDiagnostics = { malformedLineCount: 0 };
    readonly textParts: string[] = [];
    readonly thinkingParts: string[] = [];
    readonly toolCalls = new Map<number, ToolCallAccumulator>();
    /** 已经通知过界面 `CHAT:TOOL_USE` 的工具调用序号。 */
    readonly emittedToolIndices = new Set<number>();
    usage: MessageUsage | undefined;
    usageRaw: Record<string, unknown> | undefined;
    finishReason: string | undefined;
    readonly refusalParts: string[] = [];

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setPendingLine(line: string): void {
        this.pendingLine = line;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    recordMalformedLine(payload: string): void {
        SseMalformedLineTracker.recordMalformedLine(this.diagnostics, payload);
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setUsage(usage: MessageUsage | undefined, raw: Record<string, unknown>): void {
        this.usage = usage;
        this.usageRaw = raw;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setFinishReason(reason: string): void {
        this.finishReason = reason;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendText(text: string): void {
        this.textParts.push(text);
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendThinking(text: string): void {
        this.thinkingParts.push(text);
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendRefusal(text: string): void {
        this.refusalParts.push(text);
    }

    /** 记下某个序号上的工具调用；`id` / `name` 为空串表示这一片没带，保留已累积的值。 */
    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setToolCall(index: number, id: string, name: string): void {
        const acc = this.toolCalls.get(index) ?? { id: "", name: "", argumentsJson: "" };
        if (id !== "") {
            acc.id = id;
        }
        if (name !== "") {
            acc.name = name;
        }
        this.toolCalls.set(index, acc);
    }

    /** 给某个序号上的工具调用追加一段参数文本；参数首次拼成合法 JSON 时返回它，此后同一序号不再返回。 */
    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendToolArguments(index: number, argumentsDelta: string): ToolCallReady | undefined {
        const acc = this.toolCalls.get(index) ?? { id: "", name: "", argumentsJson: "" };
        acc.argumentsJson += argumentsDelta;
        this.toolCalls.set(index, acc);
        let ready: ToolCallReady | undefined;
        if (acc.name !== "" && !this.emittedToolIndices.has(index)) {
            try {
                const input = JSON.parse(acc.argumentsJson) as Record<string, unknown>;
                this.emittedToolIndices.add(index);
                ready = { id: acc.id, name: acc.name, input };
            } catch {
                // 参数还没拼成完整的 JSON，等下一片再试
            }
        }
        return ready;
    }
}
