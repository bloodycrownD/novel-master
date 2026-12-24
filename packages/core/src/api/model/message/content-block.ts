/**
 * 消息正文块模型（`content_json` 的唯一存储形状）。
 *
 * @module domain/model/message/content-block
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result, type ResultWire } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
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

export const MessageContent = {
    /** JSON 文本 → 正文；非合法 JSON 或缺少 blocks 数组归 `CHAT_MESSAGE_CORRUPT`。 */
    parse(json: string): Result<MessageContent, AppError> {
        const parsed = Json.parseText(json);
        if (!parsed.ok) {
            return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: "content_json 不是合法 JSON", field: "content_json" }));
        }
        if (!Guards.isRecord(parsed.value) || !Array.isArray(parsed.value.blocks)) {
            return Result.err(new AppError("CHAT_MESSAGE_CORRUPT", { detail: "content_json 缺少 blocks 数组", field: "content_json" }));
        }
        return Result.ok(parsed.value as unknown as MessageContent);
    },
} as const;
