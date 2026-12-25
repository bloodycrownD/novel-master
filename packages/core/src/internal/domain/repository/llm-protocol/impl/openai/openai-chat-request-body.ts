/**
 * OpenAI Chat Completions 请求体。
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-chat-request-body
 */

import type { LlmToolDefinition } from "@/api/model/llm/index.js";
import type { ModelSamplingParams } from "@/api/model/provider/model-sampling-params.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import { OpenaiToolDefinition } from "./openai-chat-message.js";
import type { OpenaiChatMessage } from "./openai-chat-message.js";

type ReasoningEffort = Extract<ModelThinkingParams, { protocol: "openai" }>["openai"]["reasoning_effort"];

/** 采样参数与用户额外字段是原样透传的开放字段，序列化时按「采样 → 思考 → 额外」的先后盖在已知字段上。 */
export class OpenaiChatRequestBody {
    readonly model: string;
    readonly messages: readonly OpenaiChatMessage[];
    readonly stream: boolean;
    readonly stream_options?: { readonly include_usage: true };
    readonly tools?: readonly OpenaiToolDefinition[];
    readonly tool_choice?: "auto";
    readonly reasoning_effort?: ReasoningEffort;
    private readonly sampling: Readonly<object>;
    private readonly extra: Readonly<object>;

    /** 后四个参数原样收请求上的同名字段；工具为空、思考或采样参数不是 OpenAI 协议时，对应字段不发。 */
    constructor(model: string, messages: readonly OpenaiChatMessage[], stream: boolean, tools?: readonly LlmToolDefinition[], thinking?: ModelThinkingParams, sampling?: ModelSamplingParams, extraBody?: Readonly<object>) {
        this.model = model;
        this.messages = messages;
        this.stream = stream;
        if (stream) {
            this.stream_options = { include_usage: true };
        }
        if (tools != null && tools.length > 0) {
            this.tools = tools.map((t) => new OpenaiToolDefinition(t.name, t.description, t.inputSchema));
            this.tool_choice = "auto";
        }
        if (thinking?.protocol === "openai" && thinking.openai.reasoning_effort != null) {
            this.reasoning_effort = thinking.openai.reasoning_effort;
        }
        this.sampling = sampling?.protocol === "openai" ? sampling.openai : {};
        this.extra = extraBody ?? {};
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
