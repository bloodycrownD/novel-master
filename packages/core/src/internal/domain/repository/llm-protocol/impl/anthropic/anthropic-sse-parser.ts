/**
 * Incremental Anthropic Messages API SSE parser.
 *
 * @module domain/repository/llm-protocol/impl/anthropic/anthropic-sse-parser
 */

import { Guards } from "@/api/common/util/guards.js";
import { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import type { DegradedToolCall, LlmStreamEvent, LlmTokenUsage } from "@/api/model/llm/index.js";
import { StreamPartialBlocksBuilder } from "../../../../component/llm/stream-partial-blocks.builder.js";
import { SseJsonEvents } from "../../../../component/llm/sse-json-events.parser.js";
import type { AnthropicToolNameWire } from "./anthropic-content-mapper.js";
import { SseLineBuffer } from "@/api/common/net/sse-line-buffer.js";
import { SseMalformedLineTracker, type SseFinishResult, type SseParseDiagnostics } from "../../../../component/llm/sse-malformed-line.tracker.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { ANTHROPIC_USAGE_FIELDS, UsageParser } from "../../../../component/llm/usage.parser.js";
import { AnthropicExtraMapper } from "./anthropic-extra.mapper.js";

type ToolUseAccumulator = {
    id: string;
    name: string;
    inputJson: string;
};

type ActiveBlock =
    | { type: "text"; parts: string[] }
    | { type: "thinking"; text: string[]; signature: string[] }
    | { type: "redacted_thinking"; data: string }
    | { type: "tool_use"; index: number };

/** 单条流的累加器（parser 实例持有；诊断字段与白盒测试可见）。 */
type AnthropicSseParserState = SseParseDiagnostics & {
    buffer: string;
    blocks: ContentBlock[];
    active: ActiveBlock | null;
    toolUses: ToolUseAccumulator[];
    /** 开始块里的用量（输入侧与缓存在这里）。 */
    startUsage: Record<string, unknown> | undefined;
    /** 结束块里的用量（累计输出侧在这里）。 */
    deltaUsage: Record<string, unknown> | undefined;
    /** 上一次 usage 事件 emit 的输出侧累计值（值不变不重发；undefined = 尚未 emit）。 */
    lastEmittedCompletionTokens: number | undefined;
    degradedToolCalls: DegradedToolCall[];
    stopReasonRaw: string | undefined;
    stopSequence: string | undefined;
};

export type AnthropicSseParserOptions = {
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly toolNames?: AnthropicToolNameWire;
};

export class AnthropicSseParser {
    readonly state: AnthropicSseParserState;
    private readonly onStream: ((event: LlmStreamEvent) => void) | undefined;
    private readonly toolNames: AnthropicToolNameWire | undefined;

    private constructor(options: AnthropicSseParserOptions) {
        this.onStream = options.onStream;
        this.toolNames = options.toolNames;
        this.state = {
            buffer: "",
            blocks: [],
            active: null,
            toolUses: [],
            startUsage: undefined,
            deltaUsage: undefined,
            lastEmittedCompletionTokens: undefined,
            malformedLineCount: 0,
            degradedToolCalls: [],
            stopReasonRaw: undefined,
            stopSequence: undefined,
        };
    }

    /** 创建一个单流 Anthropic SSE parser；`state` 持有本次流的全部累加器。 */
    static create(options: AnthropicSseParserOptions = {}): AnthropicSseParser {
        return new AnthropicSseParser(options);
    }

    flushActiveBlock(): void {
        const state = this.state;
        const active = state.active;
        if (active == null) {
            return;
        }

        switch (active.type) {
            case "text": {
                const text = active.parts.join("");
                if (text !== "") {
                    state.blocks.push({ type: "text", text });
                }
                break;
            }
            case "thinking": {
                const text = active.text.join("");
                const signature = active.signature.join("");
                if (text !== "" || signature !== "") {
                    state.blocks.push({
                        type: "thinking",
                        text,
                        ...(signature !== "" ? { signature } : {}),
                    });
                }
                break;
            }
            case "redacted_thinking": {
                state.blocks.push({ type: "redacted_thinking", data: active.data });
                break;
            }
            case "tool_use": {
                const tu = state.toolUses[active.index];
                if (tu != null) {
                    const parsed = ToolArguments.tryParseJson(tu.inputJson);
                    const name = this.toolNames?.fromWire(tu.name) ?? tu.name;
                    let input: Record<string, unknown>;
                    if (parsed.ok) {
                        input = parsed.value;
                    } else {
                        input = {};
                        state.degradedToolCalls.push({
                            id: tu.id,
                            name,
                            rawArguments: parsed.raw,
                            reason: "INVALID_TOOL_ARGUMENTS",
                        });
                    }
                    state.blocks.push({
                        type: "tool_use",
                        id: tu.id,
                        name,
                        input,
                    });
                    this.onStream?.({
                        type: "CHAT:TOOL_USE",
                        id: tu.id,
                        name,
                        input,
                    });
                }
                break;
            }
        }

        state.active = null;
    }

    ensureActiveThinking(): Extract<ActiveBlock, { type: "thinking" }> {
        const state = this.state;
        if (state.active?.type === "thinking") {
            return state.active;
        } else {
            this.flushActiveBlock();
            const active: Extract<ActiveBlock, { type: "thinking" }> = {
                type: "thinking",
                text: [],
                signature: [],
            };
            state.active = active;
            return active;
        }
    }

    /** 这次流的最终用量：开始块的输入侧（输入与缓存）加结束块的累计输出侧。 */
    mergeUsage(): LlmTokenUsage | undefined {
        const state = this.state;
        const usage: Record<string, unknown> = {};
        if (state.startUsage != null) {
            const inputSideKeys = [ANTHROPIC_USAGE_FIELDS.prompt, ANTHROPIC_USAGE_FIELDS.cacheRead, ANTHROPIC_USAGE_FIELDS.cacheCreationFlat, ANTHROPIC_USAGE_FIELDS.cacheCreationNested];
            for (const key of inputSideKeys) {
                if (state.startUsage[key] != null) {
                    usage[key] = state.startUsage[key];
                }
            }
        }
        if (state.deltaUsage?.output_tokens != null) {
            usage.output_tokens = state.deltaUsage.output_tokens;
        }
        return Object.keys(usage).length > 0 ? UsageParser.parse("anthropic", { usage }) : undefined;
    }

    feed(chunk: string): void {
        const state = this.state;
        SseJsonEvents.feed(state, chunk, (event) => {
            const type = event.type;
            if (type === "message_start") {
                const startMessage = Guards.isRecord(event.message) ? event.message : event;
                if (Guards.isRecord(startMessage.usage)) {
                    state.startUsage = startMessage.usage;
                }
            } else if (type === "message_delta") {
                if (Guards.isRecord(event.usage)) {
                    state.deltaUsage = event.usage;
                }
                if (Guards.isRecord(event.delta)) {
                    if (typeof event.delta.stop_reason === "string") {
                        state.stopReasonRaw = event.delta.stop_reason;
                    }
                    if (typeof event.delta.stop_sequence === "string") {
                        state.stopSequence = event.delta.stop_sequence;
                    }
                }
                const usage = UsageParser.parse("anthropic", event);
                const completionTokens = usage?.completionTokens;
                if (usage != null && completionTokens != null && completionTokens !== state.lastEmittedCompletionTokens) {
                    state.lastEmittedCompletionTokens = completionTokens;
                    this.onStream?.({ type: "CHAT:USAGE", usage });
                }
            }
            if (type === "content_block_start") {
                this.flushActiveBlock();
                const block = event.content_block;
                if (!Guards.isRecord(block) || typeof block.type !== "string") {
                    return;
                }
                if (block.type === "tool_use") {
                    state.toolUses.push({
                        id: typeof block.id === "string" ? block.id : "",
                        name: typeof block.name === "string" ? block.name : "",
                        inputJson: "",
                    });
                    state.active = { type: "tool_use", index: state.toolUses.length - 1 };
                } else if (block.type === "thinking") {
                    state.active = { type: "thinking", text: [], signature: [] };
                } else if (block.type === "redacted_thinking") {
                    const data = typeof block.data === "string" ? block.data : "";
                    state.active = { type: "redacted_thinking", data };
                } else if (block.type === "text") {
                    state.active = { type: "text", parts: [] };
                }
            } else if (type === "content_block_delta") {
                const delta = event.delta;
                if (!Guards.isRecord(delta)) {
                    return;
                }
                if (delta.type === "text_delta" && typeof delta.text === "string") {
                    let activeText = state.active;
                    if (activeText?.type !== "text") {
                        this.flushActiveBlock();
                        activeText = { type: "text", parts: [] };
                        state.active = activeText;
                    }
                    activeText.parts.push(delta.text);
                    this.onStream?.({ type: "CHAT:TEXT_DELTA", text: delta.text });
                } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
                    this.ensureActiveThinking().text.push(delta.thinking);
                    this.onStream?.({ type: "CHAT:THINKING_DELTA", text: delta.thinking });
                } else if (delta.type === "signature_delta" && typeof delta.signature === "string") {
                    this.ensureActiveThinking().signature.push(delta.signature);
                } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string" && state.active?.type === "tool_use") {
                    const tu = state.toolUses[state.active.index]!;
                    tu.inputJson += delta.partial_json;
                }
            } else if (type === "content_block_stop") {
                this.flushActiveBlock();
            }
        });
    }

    finish(): Result<SseFinishResult, AppError> {
        SseLineBuffer.drain(this.state, this.feed.bind(this));
        this.flushActiveBlock();
        const asserted = SseMalformedLineTracker.checkResult(this.state, this.state.blocks, "anthropic");
        if (!asserted.ok) {
            return Result.err(asserted.error);
        }
        const extra = AnthropicExtraMapper.build(this.state.stopReasonRaw, this.state.stopSequence);
        return Result.ok({
            blocks: this.state.blocks,
            usage: this.mergeUsage(),
            degradedToolCalls: this.state.degradedToolCalls,
            ...(extra != null ? { extra } : {}),
        });
    }

    finishPartial(): SseFinishResult {
        SseLineBuffer.drain(this.state, this.feed.bind(this));
        this.flushActiveBlock();

        const stateTextBlocks = this.state.blocks.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text");
        const text = stateTextBlocks.map((b) => b.text).join("");
        const stateThinkingBlocks = this.state.blocks.filter((b): b is Extract<ContentBlock, { type: "thinking" }> => b.type === "thinking");
        const thinking = stateThinkingBlocks.map((b) => b.text).join("");
        const signature = stateThinkingBlocks.reduce<string | undefined>((acc, b) => (b.signature != null ? b.signature : acc), undefined);
        const toolUses = this.state.blocks
            .filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use")
            .map((b) => ({
                id: b.id,
                name: b.name,
                input: b.input,
                ...(b.signature != null ? { signature: b.signature } : {}),
            }));
        const otherBlocks = this.state.blocks.filter((b) => b.type !== "text" && b.type !== "thinking" && b.type !== "tool_use");

        const blocks = StreamPartialBlocksBuilder.build({ text, thinking, signature, toolUses }, this.onStream);
        blocks.push(...otherBlocks);

        const extra = AnthropicExtraMapper.build(this.state.stopReasonRaw, this.state.stopSequence);
        return { blocks, usage: this.mergeUsage(), degradedToolCalls: [], ...(extra != null ? { extra } : {}) };
    }
}
