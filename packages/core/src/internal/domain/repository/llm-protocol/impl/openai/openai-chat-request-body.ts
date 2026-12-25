/**
 * OpenAI Chat Completions 请求体。
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-chat-request-body
 */

import type { OpenAiThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import type { OpenaiChatMessage, OpenaiToolDefinition } from "./openai-chat-message.js";

/** 采样参数与用户额外字段是原样透传的开放字段，序列化时按「采样 → 思考 → 额外」的先后盖在已知字段上。 */
export class OpenaiChatRequestBody {
    readonly model: string;
    readonly messages: readonly OpenaiChatMessage[];
    readonly stream: boolean;
    readonly stream_options?: { readonly include_usage: true };
    readonly tools?: readonly OpenaiToolDefinition[];
    readonly tool_choice?: "auto";
    readonly reasoning_effort?: OpenAiThinkingParams["reasoning_effort"];
    private readonly sampling: Readonly<object>;
    private readonly extra: Readonly<object>;

    constructor(init: {
        model: string;
        messages: readonly OpenaiChatMessage[];
        stream: boolean;
        tools?: readonly OpenaiToolDefinition[];
        reasoningEffort?: OpenAiThinkingParams["reasoning_effort"];
        sampling?: Readonly<object>;
        extraBody?: Readonly<object>;
    }) {
        this.model = init.model;
        this.messages = init.messages;
        this.stream = init.stream;
        if (init.stream) {
            this.stream_options = { include_usage: true };
        }
        if (init.tools != null && init.tools.length > 0) {
            this.tools = init.tools;
            this.tool_choice = "auto";
        }
        if (init.reasoningEffort != null) {
            this.reasoning_effort = init.reasoningEffort;
        }
        this.sampling = init.sampling ?? {};
        this.extra = init.extraBody ?? {};
    }

    toJSON(): Record<string, unknown> {
        return {
            model: this.model,
            messages: this.messages,
            stream: this.stream,
            stream_options: this.stream_options,
            tools: this.tools,
            tool_choice: this.tool_choice,
            ...this.sampling,
            ...(this.reasoning_effort != null ? { reasoning_effort: this.reasoning_effort } : {}),
            ...this.extra,
        };
    }
}
