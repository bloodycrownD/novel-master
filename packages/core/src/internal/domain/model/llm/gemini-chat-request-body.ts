/**
 * Gemini generateContent 请求体。
 *
 * @module domain/model/llm/gemini-chat-request-body
 */

import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import { GeminiContent, GeminiFunctionDeclarations, GeminiSystemInstruction } from "./gemini-chat-message.js";

/** 采样参数、思考配置与用户额外字段按「采样 → 思考 → 额外」的先后盖在已知字段上。 */
export class GeminiChatRequestBody {
    readonly contents: readonly GeminiContent[];
    readonly systemInstruction?: GeminiSystemInstruction;
    readonly tools?: readonly GeminiFunctionDeclarations[];
    readonly generationConfig?: Readonly<Record<string, unknown>>;
    private readonly extra: Readonly<object>;

    /** 除已转换的内容列表外全部取自请求；系统指令为空、工具为空、思考或采样参数不是 Gemini 协议时，对应字段不发。 */
    constructor(req: LlmChatRequest, contents: readonly GeminiContent[]) {
        this.contents = contents;
        if (req.system != null && req.system !== "") {
            this.systemInstruction = new GeminiSystemInstruction(req.system);
        }
        if (req.tools != null && req.tools.length > 0) {
            this.tools = [new GeminiFunctionDeclarations(req.tools)];
        }
        if (req.sampling?.protocol === "gemini") {
            this.generationConfig = { ...req.sampling.gemini };
        }
        if (req.thinking?.protocol === "gemini") {
            const existing = this.generationConfig ?? {};
            this.generationConfig = { ...existing, thinkingConfig: { ...req.thinking.gemini.thinkingConfig } };
        }
        this.extra = req.extraBody ?? {};
    }

    // nm-style: keep-public — JSON.stringify 经 toJSON 取请求体，不按方法调用计数
    toJSON(): Record<string, unknown> {
        const body: Record<string, unknown> = { contents: this.contents };
        if (this.systemInstruction != null) {
            body.systemInstruction = this.systemInstruction;
        }
        if (this.tools != null) {
            body.tools = this.tools;
        }
        if (this.generationConfig != null) {
            body.generationConfig = this.generationConfig;
        }
        return Object.assign(body, this.extra);
    }
}
