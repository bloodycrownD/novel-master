/**
 * OpenAI Chat Completions 请求体的出站形状：消息、消息里的文本段、工具调用。
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-chat-message
 */

/** 消息 `content` 里的一段文本；一条消息有多段文本时用数组形式发。 */
export type OpenaiTextPart = { readonly type: "text"; readonly text: string };

/** 一次工具调用；参数是一段 JSON 文本。 */
export type OpenaiToolCall = { readonly id: string; readonly type: "function"; readonly function: { readonly name: string; readonly arguments: string } };

/** 请求里的一条消息，按角色分四种形状。 */
export type OpenaiChatMessage =
    | { readonly role: "system"; readonly content: string }
    | { readonly role: "user"; readonly content: string | readonly OpenaiTextPart[] | null }
    | { readonly role: "assistant"; readonly content: string | readonly OpenaiTextPart[] | null; readonly tool_calls?: readonly OpenaiToolCall[]; readonly reasoning_content?: string }
    | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string };
