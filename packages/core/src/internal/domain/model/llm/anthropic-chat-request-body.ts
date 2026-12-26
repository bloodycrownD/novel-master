/**
 * Anthropic Messages API 请求体。
 *
 * @module domain/model/llm/anthropic-chat-request-body
 */

import { ANTHROPIC_SAMPLING_DEFAULTS } from "@/api/model/provider/protocol-sampling-defaults.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import { AnthropicToolDefinition } from "./anthropic-chat-message.js";
import type { AnthropicChatMessage, AnthropicToolNameWire } from "./anthropic-chat-message.js";

type AnthropicThinking = Extract<ModelThinkingParams, { protocol: "anthropic" }>["anthropic"];

/** 采样参数与用户额外字段按「已知字段 → 采样 → 思考 → 额外」的先后盖成出站请求体。 */
export class AnthropicChatRequestBody {
    readonly model: string;
    readonly max_tokens: number;
    readonly messages: readonly AnthropicChatMessage[];
    readonly stream: boolean;
    readonly system?: string;
    readonly tools?: readonly AnthropicToolDefinition[];
    readonly temperature?: number;
    readonly top_p?: number;
    readonly top_k?: number;
    readonly thinking?: AnthropicThinking;
    private readonly extra: Readonly<object>;

    /** `messages` 是已经转换好的 Anthropic 消息列表；工具名映射与请求上的其余字段都在这里取。 */
    constructor(req: LlmChatRequest, messages: readonly AnthropicChatMessage[], toolNames?: AnthropicToolNameWire) {
        this.model = req.vendorModelId;
        this.max_tokens = ANTHROPIC_SAMPLING_DEFAULTS.max_tokens;
        this.messages = messages;
        this.stream = req.stream === true;
        if (req.system != null && req.system !== "") {
            this.system = req.system;
        }
        if (req.tools != null && req.tools.length > 0) {
            this.tools = req.tools.map((t) => new AnthropicToolDefinition(toolNames?.toWire(t.name) ?? t.name, t.description, t.inputSchema));
        }
        if (req.sampling?.protocol === "anthropic") {
            const s = req.sampling.anthropic;
            if (s.temperature != null) {
                this.temperature = s.temperature;
            }
            if (s.top_p != null) {
                this.top_p = s.top_p;
            }
            if (s.top_k != null) {
                this.top_k = s.top_k;
            }
            if (s.max_tokens != null) {
                this.max_tokens = s.max_tokens;
            }
        }
        if (req.thinking?.protocol === "anthropic") {
            this.thinking = { type: req.thinking.anthropic.type, budget_tokens: req.thinking.anthropic.budget_tokens };
        }
        this.extra = req.extraBody ?? {};
    }

    toJSON(): Record<string, unknown> {
        return {
            model: this.model,
            max_tokens: this.max_tokens,
            messages: this.messages,
            stream: this.stream,
            ...(this.system != null ? { system: this.system } : {}),
            ...(this.tools != null ? { tools: this.tools } : {}),
            ...(this.temperature != null ? { temperature: this.temperature } : {}),
            ...(this.top_p != null ? { top_p: this.top_p } : {}),
            ...(this.top_k != null ? { top_k: this.top_k } : {}),
            ...(this.thinking != null ? { thinking: this.thinking } : {}),
            ...this.extra,
        };
    }
}
