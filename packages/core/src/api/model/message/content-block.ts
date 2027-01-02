/**
 * 消息正文块模型（`content_json` 的唯一存储形状）。
 *
 * @module domain/model/message/content-block
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result, ResultWire } from "@/api/common/errors/result.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";

/**
 * 各类块都会带的厂商协议标记。
 *
 * 只有构造函数是入口：可选字段仅在传入时赋值，未传时对象上没有这个键，
 * 与 `JSON.parse` 读回的落库形状保持可比。字段按必填、可选、协议标记的顺序写入，
 * 与改成类之前的落库字节一致。
 */
export interface ContentBlockExtras {
    readonly protocol?: LlmProtocolKind;
}

/** 联合全部支持的块类型。 */
export type ContentBlock = TextBlock | ThinkingBlock | RedactedThinkingBlock | ToolUseBlock | ToolResultBlock;

export class TextBlock {
    readonly type = "text" as const;
    declare readonly protocol?: LlmProtocolKind;
    readonly text: string;

    /** 一段文本就是一个正文。 */
    static fromText(text: string): MessageContent {
        return [new TextBlock(text)];
    }

    constructor(text: string, extras?: ContentBlockExtras) {
        this.text = text;
        if (extras?.protocol != null) {
            this.protocol = extras.protocol;
        }
    }
}

export class ThinkingBlock {
    readonly type = "thinking" as const;
    declare readonly protocol?: LlmProtocolKind;
    readonly text: string;
    /** 原样带回给厂商的签名。 */
    declare readonly signature?: string;

    constructor(text: string, extras?: ContentBlockExtras & { readonly signature?: string }) {
        this.text = text;
        if (extras?.signature != null) {
            this.signature = extras.signature;
        }
        if (extras?.protocol != null) {
            this.protocol = extras.protocol;
        }
    }
}

export class RedactedThinkingBlock {
    readonly type = "redacted_thinking" as const;
    declare readonly protocol?: LlmProtocolKind;
    /** Anthropic redacted_thinking.data：不解读的密文，原样带回。 */
    readonly data: string;

    constructor(data: string, extras?: ContentBlockExtras) {
        this.data = data;
        if (extras?.protocol != null) {
            this.protocol = extras.protocol;
        }
    }
}

/** 一次工具调用的数据：`ToolUseBlock` 的全部字段，构造时可以整个传入。 */
export type ToolUseData = { readonly id: string; readonly name: string; readonly input: Record<string, unknown>; readonly protocol?: LlmProtocolKind; readonly signature?: string; readonly invalidArguments?: string };

export class ToolUseBlock {
    readonly type = "tool_use" as const;
    declare readonly protocol?: LlmProtocolKind;
    readonly id: string;
    readonly name: string;
    readonly input: Record<string, unknown>;
    /** 原样带回给厂商的签名（Gemini 函数调用的 thought_signature）。 */
    declare readonly signature?: string;
    /** 参数不是合法 JSON、解析不出来时的原文。有它表示 `input` 只是空占位，这次调用不执行。 */
    declare readonly invalidArguments?: string;

    /** 已有一份现成的工具调用数据时整个传入。 */
    constructor(data: ToolUseData);
    constructor(id: string, name: string, input: Record<string, unknown>, extras?: ContentBlockExtras & { readonly signature?: string; readonly invalidArguments?: string });
    constructor(idOrData: string | ToolUseData, name = "", input: Record<string, unknown> = {}, extras?: ContentBlockExtras & { readonly signature?: string; readonly invalidArguments?: string }) {
        const data = typeof idOrData === "string" ? { id: idOrData, name, input, ...extras } : idOrData;
        this.id = data.id;
        this.name = data.name;
        this.input = data.input;
        if (data.signature != null) {
            this.signature = data.signature;
        }
        if (data.invalidArguments != null) {
            this.invalidArguments = data.invalidArguments;
        }
        if (data.protocol != null) {
            this.protocol = data.protocol;
        }
    }
}

export class ToolResultBlock {
    readonly type = "tool_result" as const;
    readonly toolUseId: string;
    readonly tool: string;
    /** 工具 `run()` 返回的 Result，内存里是实例、读回来是线上形态。 */
    readonly result: Result<unknown, AppError> | ResultWire<unknown>;

    constructor(toolUseId: string, tool: string, result: Result<unknown, AppError> | ResultWire<unknown>) {
        this.toolUseId = toolUseId;
        this.tool = tool;
        this.result = result;
    }
}

/** 消息正文：一组内容块。落盘时外面包一层 `{ blocks }`，见仓储与 `fromRow`。 */
export type MessageContent = readonly ContentBlock[];
