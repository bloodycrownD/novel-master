/**
 * OpenAI Chat Completions 请求体的出站形状：消息、消息里的文本段、工具调用。
 *
 * @module domain/model/llm/openai-chat-message
 */

/** 消息 `content` 里的一个零件：一段文本。 */
export class OpenaiTextPart {
    readonly type = "text" as const;
    readonly text: string;

    constructor(text: string) {
        this.text = text;
    }
}

/** 请求里声明的一个工具；`parameters` 是参数的 JSON Schema。 */
export class OpenaiToolDefinition {
    readonly type = "function" as const;
    readonly function: { readonly name: string; readonly description: string; readonly parameters: Record<string, unknown> };

    constructor(name: string, description: string, parameters: Record<string, unknown>) {
        this.function = { name, description, parameters };
    }
}

/** 消息 `content` 里的一个零件。文本之外的多模态零件（图片等）以后加在这个联合里。 */
export type OpenaiContentPart = OpenaiTextPart;

/** 一次工具调用；参数是一段 JSON 文本。 */
export class OpenaiToolCall {
    readonly id: string;
    readonly type = "function" as const;
    readonly function: { readonly name: string; readonly arguments: string };

    constructor(id: string, name: string, argumentsJson: string) {
        this.id = id;
        this.function = { name, arguments: argumentsJson };
    }
}

export class OpenaiSystemMessage {
    readonly role = "system" as const;
    readonly content: string;

    constructor(content: string) {
        this.content = content;
    }
}

/** `content` 为 `null` 表示这条消息没有正文。 */
export class OpenaiUserMessage {
    readonly role = "user" as const;
    readonly content: readonly OpenaiContentPart[] | null;

    constructor(content: readonly OpenaiContentPart[] | null) {
        this.content = content;
    }
}

export class OpenaiAssistantMessage {
    readonly role = "assistant" as const;
    readonly content: readonly OpenaiContentPart[] | null;
    readonly tool_calls?: readonly OpenaiToolCall[];
    /** 回传给厂商的思考内容（OpenAI 兼容生态的通用约定）。 */
    readonly reasoning_content?: string;

    constructor(content: readonly OpenaiContentPart[] | null, toolCalls?: readonly OpenaiToolCall[], reasoningContent?: string) {
        this.content = content;
        if (toolCalls != null) {
            this.tool_calls = toolCalls;
        }
        if (reasoningContent != null) {
            this.reasoning_content = reasoningContent;
        }
    }
}

/** 一条工具结果，对应 `tool_calls` 里的一次调用。 */
export class OpenaiToolMessage {
    readonly role = "tool" as const;
    readonly tool_call_id: string;
    readonly content: string;

    constructor(toolCallId: string, content: string) {
        this.tool_call_id = toolCallId;
        this.content = content;
    }
}

/** 请求里的一条消息，按角色分四种形状。 */
export type OpenaiChatMessage = OpenaiSystemMessage | OpenaiUserMessage | OpenaiAssistantMessage | OpenaiToolMessage;
