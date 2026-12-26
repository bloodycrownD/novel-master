/**
 * Anthropic Messages API 请求体的出站形状：消息、消息 `content` 里的一段、工具声明。
 *
 * @module domain/model/llm/anthropic-chat-message
 */

/** 工具名在线路上来回转换：发请求时转成网关能接受的名字，收响应时转回规范名。 */
export interface AnthropicToolNameWire {
    readonly toWire: (canonical: string) => string;
    readonly fromWire: (wire: string) => string;
}

export class AnthropicTextContent {
    readonly type = "text" as const;
    readonly text: string;

    constructor(text: string) {
        this.text = text;
    }
}

/** 一次思考；`signature` 只在带签名时发。 */
export class AnthropicThinkingContent {
    readonly type = "thinking" as const;
    readonly thinking: string;
    readonly signature?: string;

    constructor(thinking: string, signature?: string) {
        this.thinking = thinking;
        if (signature != null) {
            this.signature = signature;
        }
    }
}

/** 加密的思考，原样回传。 */
export class AnthropicRedactedThinkingContent {
    readonly type = "redacted_thinking" as const;
    readonly data: string;

    constructor(data: string) {
        this.data = data;
    }
}

/** 一次工具调用；`input` 是参数对象。 */
export class AnthropicToolUseContent {
    readonly type = "tool_use" as const;
    readonly id: string;
    readonly name: string;
    readonly input: Record<string, unknown>;

    constructor(id: string, name: string, input: Record<string, unknown>) {
        this.id = id;
        this.name = name;
        this.input = input;
    }
}

/** 一条工具结果，对应一次 `tool_use`；`content` 是给模型看的正文。 */
export class AnthropicToolResultContent {
    readonly type = "tool_result" as const;
    readonly tool_use_id: string;
    readonly content: string;

    constructor(toolUseId: string, content: string) {
        this.tool_use_id = toolUseId;
        this.content = content;
    }
}

export type AnthropicContent = AnthropicTextContent | AnthropicThinkingContent | AnthropicRedactedThinkingContent | AnthropicToolUseContent | AnthropicToolResultContent;

export class AnthropicUserMessage {
    readonly role = "user" as const;
    readonly content: readonly AnthropicContent[];

    constructor(content: readonly AnthropicContent[]) {
        this.content = content;
    }
}

export class AnthropicAssistantMessage {
    readonly role = "assistant" as const;
    readonly content: readonly AnthropicContent[];

    constructor(content: readonly AnthropicContent[]) {
        this.content = content;
    }
}

/** 请求里的一条消息，按角色分两种形状。 */
export type AnthropicChatMessage = AnthropicUserMessage | AnthropicAssistantMessage;

/** 请求里声明的一个工具；`input_schema` 是参数的 JSON Schema。 */
export class AnthropicToolDefinition {
    readonly name: string;
    readonly description: string;
    readonly input_schema: Record<string, unknown>;

    constructor(name: string, description: string, inputSchema: Record<string, unknown>) {
        this.name = name;
        this.description = description;
        this.input_schema = inputSchema;
    }
}
