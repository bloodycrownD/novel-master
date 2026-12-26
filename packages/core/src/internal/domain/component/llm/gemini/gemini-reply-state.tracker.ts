/**
 * 一条 Gemini 流式回复的累积状态：只存数据，不做加工。
 * 写入一律走这里的写口方法（解析器认出的内容由调用方显式写入）；读字段直接读。组装结果见 GeminiReplyCoalescer。
 *
 * @module internal/domain/component/llm/gemini/gemini-reply-state.tracker
 */

import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { SseMalformedLineTracker, type SseParseDiagnostics } from "@/internal/domain/component/llm/sse-malformed-line.tracker.js";

/** 按 key 累积中的一个函数调用。 */
type GeminiFunctionCallAccumulator = { id: string; name: string; argsJson: string; signature?: string };

export class GeminiReplyStateTracker {
    /** 上一片数据没切完的半行，留给下一片拼上。 */
    pendingLine = "";
    readonly diagnostics: SseParseDiagnostics = { malformedLineCount: 0 };
    readonly textParts: string[] = [];
    readonly thinkingParts: string[] = [];
    signature: string | undefined;
    readonly functionCalls = new Map<string, GeminiFunctionCallAccumulator>();
    /** 已经通知过界面 `CHAT:TOOL_USE` 的函数调用 key。 */
    readonly emittedFunctionCallKeys = new Set<string>();
    usage: MessageUsage | undefined;
    /** 最近一个数据块里的内容片段。 */
    lastParts: unknown[] | undefined;
    /** 上一次 usage 事件 emit 的输出侧累计值（值不变不重发；undefined = 尚未 emit）。 */
    lastEmittedCompletionTokens: number | undefined;
    finishReason: string | undefined;
    finishMessage: string | undefined;
    blockReason: string | undefined;
    candidateSafetyRatings: unknown;
    promptFeedbackSafetyRatings: unknown;
    thoughtsTokenCount: number | undefined;

    setPendingLine(line: string): void {
        this.pendingLine = line;
    }

    recordMalformedLine(payload: string): void {
        SseMalformedLineTracker.recordMalformedLine(this.diagnostics, payload);
    }

    appendText(text: string): void {
        this.textParts.push(text);
    }

    appendThinking(text: string): void {
        this.thinkingParts.push(text);
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setSignature(signature: string): void {
        this.signature = signature;
    }

    /** 记下某个 key 上的函数调用；`argsJson` / `signature` 为 undefined 表示这一片没带，保留已累积的值。 */
    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setFunctionCall(key: string, name: string, argsJson: string | undefined, signature: string | undefined): void {
        let acc = this.functionCalls.get(key);
        if (acc == null) {
            acc = { id: key, name, argsJson: "" };
            this.functionCalls.set(key, acc);
        }
        if (argsJson != null && argsJson !== acc.argsJson) {
            acc.argsJson = argsJson;
        }
        if (signature != null) {
            acc.signature = signature;
        }
    }

    markFunctionCallEmitted(key: string): void {
        this.emittedFunctionCallKeys.add(key);
    }

    setUsage(usage: MessageUsage): void {
        this.usage = usage;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setLastEmittedCompletionTokens(count: number): void {
        this.lastEmittedCompletionTokens = count;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setLastParts(parts: unknown[]): void {
        this.lastParts = parts;
    }

    setFinishReason(reason: string): void {
        this.finishReason = reason;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setFinishMessage(message: string): void {
        this.finishMessage = message;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setBlockReason(reason: string): void {
        this.blockReason = reason;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setCandidateSafetyRatings(ratings: unknown[]): void {
        this.candidateSafetyRatings = ratings;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setPromptFeedbackSafetyRatings(ratings: unknown[]): void {
        this.promptFeedbackSafetyRatings = ratings;
    }

    // nm-style: keep-public — 状态写口，absorb 循环里单点写入，状态类目标形状，不内联
    setThoughtsTokenCount(count: number): void {
        this.thoughtsTokenCount = count;
    }
}
