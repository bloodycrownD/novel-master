/**
 * 消息正文块模型（`content_json` 的唯一存储形状）。
 *
 * @module domain/model/message/content-block
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result, ResultWire } from "@/api/common/errors/result.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";

/** 产生该块的 LLM 协议。 */
export type LlmProtocol = LlmProtocolKind;

/** 联合全部支持的块类型。 */
export type ContentBlock = TextBlock | ThinkingBlock | RedactedThinkingBlock | ToolUseBlock | ToolResultBlock;

export interface TextBlock {
    readonly type: "text";
    readonly protocol?: LlmProtocol;
    readonly text: string;
}

export interface ThinkingBlock {
    readonly type: "thinking";
    readonly protocol?: LlmProtocol;
    readonly text: string;
    /** 原样带回给厂商的签名。 */
    readonly signature?: string;
}

export interface RedactedThinkingBlock {
    readonly type: "redacted_thinking";
    readonly protocol?: LlmProtocol;
    /** Anthropic redacted_thinking.data：不解读的密文，原样带回。 */
    readonly data: string;
}

export interface ToolUseBlock {
    readonly type: "tool_use";
    readonly protocol?: LlmProtocol;
    readonly id: string;
    readonly name: string;
    readonly input: Record<string, unknown>;
    /** 原样带回给厂商的签名（Gemini 函数调用的 thought_signature）。 */
    readonly signature?: string;
    /** 参数不是合法 JSON、解析不出来时的原文。有它表示 `input` 只是空占位，这次调用不执行。 */
    readonly invalidArguments?: string;
}

export interface ToolResultBlock {
    readonly type: "tool_result";
    readonly toolUseId: string;
    readonly tool: string;
    /** 工具 `run()` 返回的 Result，内存里是实例、读回来是线上形态。 */
    readonly result: Result<unknown, AppError> | ResultWire<unknown>;
}

/** 消息正文：只存 `{ blocks: ContentBlock[] }`。 */
export interface MessageContent {
    readonly blocks: readonly ContentBlock[];
}
