/**
 * 一条 OpenAI 流式回复的累积状态：解析器认出的内容由调用方显式写进来，收尾时组装成结果。
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-reply-state
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LlmChatResult, type LlmStreamEvent } from "@/api/model/llm/index.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { ToolUseBlock } from "@/api/model/message/content-block.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import { StreamPartialBlocksBuilder } from "../../../../component/llm/stream-partial-blocks.builder.js";
import { SseMalformedLineTracker, type SseParseDiagnostics } from "../../../../component/llm/sse-malformed-line.tracker.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { OpenaiContentMapper } from "./openai-content-mapper.js";
import { OpenaiExtraMapper } from "./openai-extra.mapper.js";

type ToolCallAccumulator = { id: string; name: string; argumentsJson: string };

/** 工具调用的参数首次拼成合法 JSON 时，随 `appendToolArguments` 交回、供调用方发 `CHAT:TOOL_USE`。 */
export type ToolCallReady = { id: string; name: string; input: Record<string, unknown> };

export class OpenaiReplyState {
    private readonly diagnostics: SseParseDiagnostics = { malformedLineCount: 0 };
    private pendingLine = "";
    private readonly textParts: string[] = [];
    private readonly thinkingParts: string[] = [];
    private readonly toolCalls = new Map<number, ToolCallAccumulator>();
    private readonly emittedToolIndices = new Set<number>();
    private usage: MessageUsage | undefined;
    private usageRaw: Record<string, unknown> | undefined;
    private finishReason: string | undefined;
    private readonly refusalParts: string[] = [];

    getPendingLine(): string {
        return this.pendingLine;
    }

    hasPendingLine(): boolean {
        return this.pendingLine !== "";
    }

    setPendingLine(line: string): void {
        this.pendingLine = line;
    }

    recordMalformedLine(payload: string): void {
        SseMalformedLineTracker.recordMalformedLine(this.diagnostics, payload);
    }

    setUsage(usage: MessageUsage | undefined, raw: Record<string, unknown>): void {
        this.usage = usage;
        this.usageRaw = raw;
    }

    setFinishReason(reason: string): void {
        this.finishReason = reason;
    }

    appendText(text: string): void {
        this.textParts.push(text);
    }

    appendThinking(text: string): void {
        this.thinkingParts.push(text);
    }

    appendRefusal(text: string): void {
        this.refusalParts.push(text);
    }

    /** 记下某个序号上的工具调用；`id` / `name` 为空串表示这一片没带，保留已累积的值。 */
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

    /** 严格收尾：没发过 `CHAT:TOOL_USE` 的工具调用补发；参数不是合法 JSON 时标记 `invalidArguments`。 */
    finish(onStream?: (event: LlmStreamEvent) => void): Result<LlmChatResult, AppError> {
        const blocks = OpenaiContentMapper.blocksFromReplyStrings(this.textParts.join(""), this.thinkingParts.join(""));
        const asserted = SseMalformedLineTracker.checkResult(this.diagnostics, blocks, "openai");
        if (!asserted.ok) {
            return Result.err(asserted.error);
        }
        return Result.ok(this.toResult(blocks, onStream, false));
    }

    /** Abort 快照：宽松解析已累积参数、不 assert。 */
    finishPartial(onStream?: (event: LlmStreamEvent) => void): LlmChatResult {
        return this.toResult(StreamPartialBlocksBuilder.build({ text: this.textParts.join(""), thinking: this.thinkingParts.join("") }, onStream), onStream, true);
    }

    private toResult(blocks: ContentBlock[], onStream: ((event: LlmStreamEvent) => void) | undefined, partial: boolean): LlmChatResult {
        const indices = [...this.toolCalls.keys()].sort((a, b) => a - b);
        for (const index of indices) {
            const acc = this.toolCalls.get(index)!;
            const parsed = ToolArguments.parse(acc.argumentsJson);
            const input = parsed.ok ? parsed.value : {};
            if (partial) {
                blocks.push(new ToolUseBlock(acc.id, acc.name, input));
            } else {
                blocks.push(new ToolUseBlock(acc.id, acc.name, input, { invalidArguments: parsed.ok ? undefined : acc.argumentsJson }));
            }
            if (!this.emittedToolIndices.has(index)) {
                this.emittedToolIndices.add(index);
                onStream?.({ type: "CHAT:TOOL_USE", id: acc.id, name: acc.name, input });
            }
        }
        const refusal = this.refusalParts.join("");
        const extra = OpenaiExtraMapper.build(this.finishReason, refusal !== "" ? refusal : undefined, this.usageRaw);
        return new LlmChatResult({ blocks, usage: this.usage, extra });
    }
}
