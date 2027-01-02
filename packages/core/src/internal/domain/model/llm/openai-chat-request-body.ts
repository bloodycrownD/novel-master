/**
 * OpenAI Chat Completions 请求体。
 *
 * @module domain/model/llm/openai-chat-request-body
 */

import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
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

    /** 除已转换的消息列表外全部取自请求；工具为空、思考或采样参数不是 OpenAI 协议时，对应字段不发。`stream` 由入口定：`chat` 传 false，`streamChat` 传 true。 */
    constructor(req: LlmChatRequest, messages: readonly OpenaiChatMessage[], stream: boolean) {
        this.model = req.vendorModelId;
        this.messages = messages;
        this.stream = stream;
        if (this.stream) {
            this.stream_options = { include_usage: true };
        }
        if (req.tools != null && req.tools.length > 0) {
            this.tools = req.tools.map((t) => new OpenaiToolDefinition(t.name, t.description, t.inputSchema));
            this.tool_choice = "auto";
        }
        if (req.thinking?.protocol === "openai" && req.thinking.openai.reasoning_effort != null) {
            this.reasoning_effort = req.thinking.openai.reasoning_effort;
        }
        this.sampling = req.sampling?.protocol === "openai" ? req.sampling.openai : {};
        this.extra = req.extraBody ?? {};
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
