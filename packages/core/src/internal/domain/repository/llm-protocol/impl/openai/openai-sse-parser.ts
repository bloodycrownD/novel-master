/**
 * Incremental OpenAI Chat Completions SSE parser.
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-sse-parser
 */

import { Guards } from "@/api/common/util/guards.js";
import { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { LlmChatResult, type LlmStreamEvent } from "@/api/model/llm/index.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";
import { OpenaiExtraMapper } from "./openai-extra.mapper.js";
import { OpenaiContentMapper, type OpenaiStreamAccumulatorState } from "./openai-content-mapper.js";
import { SseJsonEvents } from "../../../../component/llm/sse-json-events.parser.js";
import { SseLineBuffer } from "@/api/common/net/sse-line-buffer.js";
import { SseMalformedLineTracker, type SseParseDiagnostics } from "../../../../component/llm/sse-malformed-line.tracker.js";

/** 单条流的累加器（parser 实例持有；诊断字段与白盒测试可见）；正文 / thinking / 工具调用的累积与映射函数共用一份。 */
type OpenAiSseParserState = SseParseDiagnostics & OpenaiStreamAccumulatorState & {
    buffer: string;
    usage: MessageUsage | undefined;
    usageRaw: Record<string, unknown> | undefined;
    finishReason: string | undefined;
    refusalParts: string[];
};

export type OpenAiSseParserOptions = {
    readonly onStream?: (event: LlmStreamEvent) => void;
};

export class OpenaiSseParser {
    readonly state: OpenAiSseParserState;
    private readonly onStream: ((event: LlmStreamEvent) => void) | undefined;

    constructor(options: OpenAiSseParserOptions = {}) {
        this.onStream = options.onStream;
        this.state = {
            buffer: "",
            textParts: [],
            thinkingParts: [],
            toolCalls: new Map(),
            emittedToolIndices: new Set(),
            usage: undefined,
            usageRaw: undefined,
            finishReason: undefined,
            refusalParts: [],
            malformedLineCount: 0,
        };
    }


    feed(chunk: string): void {
        const state = this.state;
        SseJsonEvents.feed(state, chunk, (event) => {
            if (Guards.isRecord(event.usage)) {
                state.usage = UsageParser.parse("openai", event);
                state.usageRaw = event.usage;
            }
            const choices = event.choices;
            if (!Array.isArray(choices) || choices.length === 0) {
                return;
            }
            const first = choices[0];
            if (!Guards.isRecord(first)) {
                return;
            }
            if (typeof first.finish_reason === "string") {
                state.finishReason = first.finish_reason;
            }
            const delta = first.delta;
            if (Guards.isRecord(delta) && typeof delta.refusal === "string" && delta.refusal !== "") {
                state.refusalParts.push(delta.refusal);
            }
            OpenaiContentMapper.streamDeltaToEvents(delta, state, this.onStream);
        });
    }

    finish(): Result<LlmChatResult, AppError> {
        SseLineBuffer.drain(this.state, this.feed.bind(this));
        const { blocks } = OpenaiContentMapper.streamAccumulatorsToBlocks(this.state, this.onStream);
        const asserted = SseMalformedLineTracker.checkResult(this.state, blocks, "openai");
        if (!asserted.ok) {
            return Result.err(asserted.error);
        }
        const refusal = this.state.refusalParts.join("");
        const extra = OpenaiExtraMapper.build(this.state.finishReason, refusal !== "" ? refusal : undefined, this.state.usageRaw);
        return Result.ok(new LlmChatResult({ blocks, usage: this.state.usage, extra }));
    }

    /** Abort 快照：宽松解析已累积参数、不 assert；先冲刷尾部残行。 */
    finishPartial(): LlmChatResult {
        SseLineBuffer.drain(this.state, this.feed.bind(this));
        const blocks = OpenaiContentMapper.streamAccumulatorsToPartialBlocks(this.state, this.onStream);
        const refusal = this.state.refusalParts.join("");
        const extra = OpenaiExtraMapper.build(this.state.finishReason, refusal !== "" ? refusal : undefined, this.state.usageRaw);
        return new LlmChatResult({ blocks, usage: this.state.usage, extra });
    }
}
