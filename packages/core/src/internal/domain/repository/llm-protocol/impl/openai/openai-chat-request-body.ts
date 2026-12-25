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

    /** 只应由 {@link OpenaiChatRequestBody.builder} 造出的 Builder 调用。 */
    constructor(builder: OpenaiChatRequestBodyBuilder) {
        this.model = builder.model;
        this.messages = builder.messages;
        this.stream = builder.stream;
        if (builder.stream) {
            this.stream_options = { include_usage: true };
        }
        if (builder.fields.tools != null) {
            this.tools = builder.fields.tools;
            this.tool_choice = "auto";
        }
        if (builder.fields.reasoningEffort != null) {
            this.reasoning_effort = builder.fields.reasoningEffort;
        }
        this.sampling = builder.fields.sampling;
        this.extra = builder.fields.extra;
    }

    static builder(model: string, messages: readonly OpenaiChatMessage[], stream: boolean): OpenaiChatRequestBodyBuilder {
        return new OpenaiChatRequestBodyBuilder(model, messages, stream);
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

class OpenaiChatRequestBodyBuilder {
    readonly fields: {
        tools?: readonly OpenaiToolDefinition[];
        reasoningEffort?: OpenAiThinkingParams["reasoning_effort"];
        sampling: Readonly<object>;
        extra: Readonly<object>;
    } = { sampling: {}, extra: {} };

    constructor(
        readonly model: string,
        readonly messages: readonly OpenaiChatMessage[],
        readonly stream: boolean,
    ) {}

    /** 空数组不带：没有工具时 `tools` 与 `tool_choice` 都不发。 */
    tools(tools: readonly OpenaiToolDefinition[] | undefined): this {
        if (tools != null && tools.length > 0) {
            this.fields.tools = tools;
        }
        return this;
    }

    reasoningEffort(reasoningEffort: OpenAiThinkingParams["reasoning_effort"] | undefined): this {
        this.fields.reasoningEffort = reasoningEffort;
        return this;
    }

    sampling(sampling: Readonly<object> | undefined): this {
        this.fields.sampling = sampling ?? {};
        return this;
    }

    extraBody(extra: Readonly<object> | undefined): this {
        this.fields.extra = extra ?? {};
        return this;
    }

    build(): OpenaiChatRequestBody {
        return new OpenaiChatRequestBody(this);
    }
}
