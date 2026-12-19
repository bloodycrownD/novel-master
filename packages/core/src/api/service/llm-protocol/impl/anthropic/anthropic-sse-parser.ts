// 来源：internal/domain/repository/llm/anthropic-sse-parser.ts 逐字搬迁（driver-system 整改）。
/**
 * Incremental Anthropic Messages API SSE parser.
 *
 * Shared by the desktop fetch / mobile transport implementations' chunk delivery; abort partial uses {@link StreamPartialBlocks.build}.
 * State 收在 {@link AnthropicSseParser.create} 闭包里，同名动词归位到对象方法。
 *
 * @module api/service/llm-protocol/impl/anthropic/anthropic-sse-parser
 */

import { Guards } from "@/api/common/util/guards.js";
import type { ContentBlock } from "@/api/model/chat/content-block.js";
import type { DegradedToolCall, LlmStreamEvent, LlmTokenUsage } from "@/api/model/llm/index.js";
import type { AnthropicToolNameWire } from "./anthropic-tool-names.js";
import { StreamPartialBlocks } from "@/api/service/llm-protocol/impl/stream-partial-blocks.js";
import { SseJsonEvents } from "@/api/service/llm-protocol/impl/sse-json-events.js";
import { SseLineBuffer } from "@/api/common/net/sse-line-buffer.js";
import { SseParseErrors, type SseFinishResult, type SseParseDiagnostics } from "@/api/service/llm-protocol/impl/sse-parse-errors.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { ANTHROPIC_USAGE_FIELDS, UsageParser } from "@/api/service/llm-protocol/impl/usage-parser.js";

type ToolUseAccumulator = {
    id: string;
    name: string;
    inputJson: string;
};

type ActiveBlock =
    | { type: "text"; parts: string[] }
    | { type: "thinking"; text: string[]; signature: string[] }
    | { type: "redacted_thinking"; data: string; signature?: string }
    | { type: "tool_use"; index: number };

/** 单条流的累加器（工厂闭包持有；诊断字段与白盒测试可见）。 */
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
};

export type AnthropicSseParserOptions = {
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly toolNames?: AnthropicToolNameWire;
};

type AnthropicSseParserHandle = {
    readonly state: AnthropicSseParserState;
    readonly feed: (chunk: string) => void;
    readonly finish: () => SseFinishResult;
    readonly finishPartial: () => SseFinishResult;
};

export const AnthropicSseParser = {
    flushActiveBlock(state: AnthropicSseParserState, onStream?: (event: LlmStreamEvent) => void, toolNames?: AnthropicToolNameWire): void {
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
                        ...(signature !== "" ? { thinkingSignature: signature } : {}),
                    });
                }
                break;
            }
            case "redacted_thinking": {
                state.blocks.push({
                    type: "redacted_thinking",
                    data: active.data,
                    ...(active.signature != null ? { thinkingSignature: active.signature } : {}),
                });
                break;
            }
            case "tool_use": {
                const tu = state.toolUses[active.index];
                if (tu != null) {
                    const parsed = ToolArguments.tryParseJson(tu.inputJson);
                    const name = toolNames?.fromWire(tu.name) ?? tu.name;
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
                    onStream?.({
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
    },

    ensureActiveThinking(state: AnthropicSseParserState): Extract<ActiveBlock, { type: "thinking" }> {
        if (state.active?.type === "thinking") {
            return state.active;
        }
        AnthropicSseParser.flushActiveBlock(state);
        const active: Extract<ActiveBlock, { type: "thinking" }> = {
            type: "thinking",
            text: [],
            signature: [],
        };
        state.active = active;
        return active;
    },

    /**
     * 这次流的最终用量：开始块的输入侧（输入与缓存）加结束块的累计输出侧。
     * 两块都没带来用量时返回 undefined。
     */
    mergeUsage(state: AnthropicSseParserState): LlmTokenUsage | undefined {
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
    },

    /** 创建一个单流 Anthropic SSE parser；`state` 持有本次流的全部累加器。 */
    create(options: AnthropicSseParserOptions = {}): AnthropicSseParserHandle {
        const onStream = options.onStream;
        const toolNames = options.toolNames;
        const state: AnthropicSseParserState = {
            buffer: "",
            blocks: [],
            active: null,
            toolUses: [],
            startUsage: undefined,
            deltaUsage: undefined,
            lastEmittedCompletionTokens: undefined,
            malformedLineCount: 0,
            degradedToolCalls: [],
        };

        // nm-style: keep-closure — per-stream handle 动词（闭包生命周期=单条流），feed 还以值传给 SseLineBuffer.drain（API 契约要求闭包形态）；handle 形态是适配器与白盒测试的契约。
        const feed = (chunk: string): void => {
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
                    const usage = UsageParser.parse("anthropic", event);
                    const completionTokens = usage?.completionTokens;
                    if (usage != null && completionTokens != null && completionTokens !== state.lastEmittedCompletionTokens) {
                        state.lastEmittedCompletionTokens = completionTokens;
                        onStream?.({ type: "CHAT:USAGE", usage });
                    }
                }
                if (type === "content_block_start") {
                    AnthropicSseParser.flushActiveBlock(state, onStream, toolNames);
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
                        const signature = typeof block.signature === "string" && block.signature !== "" ? block.signature : undefined;
                        state.active = { type: "redacted_thinking", data, signature };
                    } else if (block.type === "text") {
                        state.active = { type: "text", parts: [] };
                    }
                } else if (type === "content_block_delta") {
                    const delta = event.delta;
                    if (!Guards.isRecord(delta)) {
                        return;
                    }
                    if (delta.type === "text_delta" && typeof delta.text === "string") {
                        // 非 text active 先收尾，再切到新的 text 块。
                        let activeText = state.active;
                        if (activeText?.type !== "text") {
                            AnthropicSseParser.flushActiveBlock(state);
                            activeText = { type: "text", parts: [] };
                            state.active = activeText;
                        }
                        activeText.parts.push(delta.text);
                        onStream?.({ type: "CHAT:TEXT_DELTA", text: delta.text });
                    } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
                        AnthropicSseParser.ensureActiveThinking(state).text.push(delta.thinking);
                        onStream?.({ type: "CHAT:THINKING_DELTA", text: delta.thinking });
                    } else if (delta.type === "signature_delta" && typeof delta.signature === "string") {
                        // Claude 4+ streams opaque signature fragments before content_block_stop.
                        AnthropicSseParser.ensureActiveThinking(state).signature.push(delta.signature);
                    } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string" && state.active?.type === "tool_use") {
                        const tu = state.toolUses[state.active.index]!;
                        tu.inputJson += delta.partial_json;
                    }
                } else if (type === "content_block_stop") {
                    AnthropicSseParser.flushActiveBlock(state, onStream, toolNames);
                }
            });
        };

        // nm-style: keep-closure — 同族 handle 动词；抽取需自建 lambda 重建对 feed 的 drain 引用，零收益。
        const finish = (): SseFinishResult => {
            SseLineBuffer.drain(state, feed);
            AnthropicSseParser.flushActiveBlock(state, onStream, toolNames);
            // nm-throw: keep — 断言失败沿 parser 既有 throw 通道上行（transport catch → reject），不新增构造。
            const asserted = SseParseErrors.assertSucceededOrThrow(state, state.blocks, "anthropic");
            // nm-throw: keep — parser 既有 throw 通道上行（transport catch → reject）。
            if (!asserted.ok) throw asserted.error;
            return {
                blocks: state.blocks,
                usage: AnthropicSseParser.mergeUsage(state),
                degradedToolCalls: state.degradedToolCalls,
            };
        };

        // nm-style: keep-closure — 同族 handle 动词，捕获集与 finish 高度重叠（state,feed,onStream,toolNames）；要动必须三动词同族一次性同构抽取，不可单独动一个。
        const finishPartial = (): SseFinishResult => {
            SseLineBuffer.drain(state, feed);
            AnthropicSseParser.flushActiveBlock(state, onStream, toolNames);

            const stateTextBlocks = state.blocks.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text");
            const text = stateTextBlocks.map((b) => b.text).join("");
            const stateThinkingBlocks = state.blocks.filter((b): b is Extract<ContentBlock, { type: "thinking" }> => b.type === "thinking");
            const thinking = stateThinkingBlocks.map((b) => b.text).join("");
            // thinking 文本级签名：取**最后一个非空** thinkingSignature（与 gemini 的
            // `state.thinkingSignature`「后到覆盖」语义一致）。
            const thinkingSignature = stateThinkingBlocks.reduce<string | undefined>((acc, b) => (b.thinkingSignature != null ? b.thinkingSignature : acc), undefined);
            const toolUses = state.blocks
                .filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use")
                .map((b) => ({
                    id: b.id,
                    name: b.name,
                    input: b.input,
                    // 块上本就带签名，partial 侧必须透传（不传 ⇒ 中断收尾的 tool_use 比
                    // 正常收尾少签名，回传时 400）。
                    ...(b.thinkingSignature != null ? { thinkingSignature: b.thinkingSignature } : {}),
                }));
            const otherBlocks = state.blocks.filter((b) => b.type !== "text" && b.type !== "thinking" && b.type !== "tool_use");

            const blocks = StreamPartialBlocks.build({ text, thinking, thinkingSignature, toolUses }, onStream);
            blocks.push(...otherBlocks);

            return {
                blocks,
                usage: AnthropicSseParser.mergeUsage(state),
                degradedToolCalls: [],
            };
        };

        return { state, feed, finish, finishPartial };
    },
} as const;
