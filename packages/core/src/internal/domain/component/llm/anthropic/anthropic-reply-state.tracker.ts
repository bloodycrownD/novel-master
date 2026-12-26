/**
 * 一条 Anthropic 流式回复的累积状态：只存数据，不做加工。
 * 写入一律走这里的写口方法（解析器认出的内容由调用方显式写入）；读字段直接读。组装结果见 AnthropicReplyCoalescer。
 *
 * @module internal/domain/component/llm/anthropic/anthropic-reply-state.tracker
 */

import type { ContentBlock } from "@/api/model/message/content-block.js";
import { SseMalformedLineTracker, type SseParseDiagnostics } from "@/internal/domain/component/llm/sse-malformed-line.tracker.js";

/** 按序累积中的一个工具调用。 */
export type AnthropicToolUseAccumulator = { id: string; name: string; inputJson: string };

/** 当前还没收尾的内容块。 */
export type AnthropicActiveBlock =
    | { type: "text"; parts: string[] }
    | { type: "thinking"; text: string[]; signature: string[] }
    | { type: "redacted_thinking"; data: string }
    | { type: "tool_use"; index: number };

export class AnthropicReplyStateTracker {
    /** 上一片数据没切完的半行，留给下一片拼上。 */
    pendingLine = "";
    readonly diagnostics: SseParseDiagnostics = { malformedLineCount: 0 };
    readonly blocks: ContentBlock[] = [];
    active: AnthropicActiveBlock | null = null;
    readonly toolUses: AnthropicToolUseAccumulator[] = [];
    /** 开始块里的用量（输入侧与缓存在这里）。 */
    startUsage: Record<string, unknown> | undefined;
    /** 结束块里的用量（累计输出侧在这里）。 */
    deltaUsage: Record<string, unknown> | undefined;
    /** 上一次 usage 事件 emit 的输出侧累计值（值不变不重发；undefined = 尚未 emit）。 */
    lastEmittedCompletionTokens: number | undefined;
    stopReasonRaw: string | undefined;
    stopSequence: string | undefined;

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setPendingLine(line: string): void {
        this.pendingLine = line;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    recordMalformedLine(payload: string): void {
        SseMalformedLineTracker.recordMalformedLine(this.diagnostics, payload);
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendBlock(block: ContentBlock): void {
        this.blocks.push(block);
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setActive(active: AnthropicActiveBlock | null): void {
        this.active = active;
    }

    /** 记下一个工具调用，返回它在列表里的序号。 */
    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendToolUse(id: string, name: string): number {
        this.toolUses.push({ id, name, inputJson: "" });
        return this.toolUses.length - 1;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendActiveText(text: string): void {
        if (this.active?.type === "text") {
            this.active.parts.push(text);
        }
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendActiveThinking(text: string): void {
        if (this.active?.type === "thinking") {
            this.active.text.push(text);
        }
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendActiveSignature(signature: string): void {
        if (this.active?.type === "thinking") {
            this.active.signature.push(signature);
        }
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    appendActiveToolJson(partialJson: string): void {
        if (this.active?.type === "tool_use") {
            const acc = this.toolUses[this.active.index]!;
            acc.inputJson += partialJson;
        }
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setStartUsage(usage: Record<string, unknown>): void {
        this.startUsage = usage;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setDeltaUsage(usage: Record<string, unknown>): void {
        this.deltaUsage = usage;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setLastEmittedCompletionTokens(completionTokens: number): void {
        this.lastEmittedCompletionTokens = completionTokens;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setStopReason(reason: string): void {
        this.stopReasonRaw = reason;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setStopSequence(sequence: string): void {
        this.stopSequence = sequence;
    }
}
