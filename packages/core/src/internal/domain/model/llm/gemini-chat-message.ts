/**
 * Gemini generateContent 请求体的出站形状：一轮对话（content）、content 里的一个零件（part）、工具声明、系统指令。
 *
 * @module domain/model/llm/gemini-chat-message
 */

import type { LlmToolDefinition } from "@/api/model/llm/index.js";

export class GeminiTextPart {
    readonly text: string;

    constructor(text: string) {
        this.text = text;
    }
}

/** 一段思考；`signature` 只在带 thought_signature 时发。 */
export class GeminiThoughtPart {
    readonly text: string;
    readonly thought = true as const;
    readonly thought_signature?: string;

    constructor(text: string, signature?: string) {
        this.text = text;
        if (signature != null) {
            this.thought_signature = signature;
        }
    }
}

/** 一次函数调用；`args` 是参数对象，`id` 对应之后回传的 functionResponse。 */
export class GeminiFunctionCallPart {
    readonly functionCall: { readonly name: string; readonly args: Record<string, unknown>; readonly id: string };
    readonly thought_signature?: string;

    constructor(name: string, args: Record<string, unknown>, id: string, signature?: string) {
        this.functionCall = { name, args, id };
        if (signature != null) {
            this.thought_signature = signature;
        }
    }
}

/** 一条函数结果；`output` 是给模型看的正文。 */
export class GeminiFunctionResponsePart {
    readonly functionResponse: { readonly name: string; readonly response: { readonly output: string }; readonly id: string };

    constructor(name: string, output: string, id: string) {
        this.functionResponse = { name, response: { output }, id };
    }
}

export type GeminiPart = GeminiTextPart | GeminiThoughtPart | GeminiFunctionCallPart | GeminiFunctionResponsePart;

/** 一轮对话；模型一侧的角色在线上叫 `model`。 */
export class GeminiContent {
    readonly role: "user" | "model";
    readonly parts: readonly GeminiPart[];

    constructor(role: "user" | "model", parts: readonly GeminiPart[]) {
        this.role = role;
        this.parts = parts;
    }
}

/** 系统指令，单独于 `contents` 发。 */
export class GeminiSystemInstruction {
    readonly parts: readonly GeminiTextPart[];

    constructor(text: string) {
        this.parts = [new GeminiTextPart(text)];
    }
}

/** 请求里声明的一个函数；`parameters` 是参数的 JSON Schema。 */
export class GeminiFunctionDeclaration {
    readonly name: string;
    readonly description: string;
    readonly parameters: Record<string, unknown>;

    constructor(name: string, description: string, parameters: Record<string, unknown>) {
        this.name = name;
        this.description = description;
        this.parameters = parameters;
    }
}

/** `tools` 数组里的一项，把全部函数声明收在 `functionDeclarations` 下。 */
export class GeminiFunctionDeclarations {
    readonly functionDeclarations: readonly GeminiFunctionDeclaration[];

    constructor(tools: readonly LlmToolDefinition[]) {
        this.functionDeclarations = tools.map((t) => new GeminiFunctionDeclaration(t.name, t.description, t.inputSchema));
    }
}
