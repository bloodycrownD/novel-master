// 来源：internal/domain/model/llm/llm-protocol-types.ts 逐字搬迁（driver-system 整改）。
/**
 * LLM 协议层数据形状契约：协议种类、工具定义、流事件、用量与结果。
 * 机制件（fetch 类型、adapter 端口、请求形态）分别在
 * `api/common/net/http-util` 与 `api/service/llm-protocol/port/llm-protocol.port`。
 *
 * @module api/model/llm
 */

import type { ContentBlock } from "@/api/model/message/content-block.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";

export type LlmProtocolKind = "openai" | "anthropic" | "gemini";
/** 查不到服务商时使用的协议。 */
export const DEFAULT_LLM_PROTOCOL: LlmProtocolKind = "openai";

export interface LlmListModelsResult {
    readonly models: ReadonlyArray<{
        readonly vendorModelId: string;
        readonly displayName?: string;
    }>;
}

export interface LlmToolDefinition {
    readonly name: string;
    readonly description: string;
    readonly inputSchema: Record<string, unknown>;
}

/**
 * 一次模型请求的内容：系统提示词、消息、工具定义。
 *
 * 发给服务商的请求由它加上地址、密钥、流式等传输字段构成；上下文估算（权重拟合、
 * 占用读数、压缩评估）直接读它，两边永远是同一个东西。
 */
export interface LlmRequestContent {
    readonly system?: string;
    readonly messages: readonly NovelMasterChatMessage[];
    readonly tools?: readonly LlmToolDefinition[];
}

/**
 * 流式正文增量：第 `index` 个内容块（它在最终 blocks 里的位置）长了一截；
 * `snapshot` 是这个块到目前为止的全文（文本只在协议层的跟踪器里累积一次）。
 */
export class TextDeltaStreamEvent {
    readonly type = "CHAT:TEXT_DELTA" as const;
    constructor(readonly index: number, readonly text: string, readonly snapshot: string) {}
}

/** 流式思考增量：语义同 {@link TextDeltaStreamEvent}。 */
export class ThinkingDeltaStreamEvent {
    readonly type = "CHAT:THINKING_DELTA" as const;
    constructor(readonly index: number, readonly text: string, readonly snapshot: string) {}
}

/**
 * 第 `index` 个内容块定型：带定型的块。思考块（带签名）、加密思考块、工具调用块都在这里交出；
 * 正文 / 思考块在协议层收尾时也会发一次，让流里的块与最终结果同源。
 */
export class BlockEndStreamEvent {
    readonly type = "CHAT:BLOCK_END" as const;
    constructor(readonly index: number, readonly block: ContentBlock) {}
}

/**
 * 流中 token usage（本 step 请求口径的输出侧累计值）：anthropic 在
 * message_delta、gemini 在每个候选块到达且 `completionTokens` 累计值
 * 发生变化时 emit；openai 协议流中不 emit（仅 done 终值，由 runner
 * 在 step done 后补发事件）。消费侧取 `usage.completionTokens` 作
 * step 内累计，协议层不节流（上层合批/节流吸收）。
 */
export class UsageStreamEvent {
    readonly type = "CHAT:USAGE" as const;
    constructor(readonly usage: MessageUsage) {}
}

/** 流结束：带着这一步完整的结果。 */
export class EndStreamEvent {
    readonly type = "CHAT:END" as const;
    constructor(readonly result: LlmChatResult) {}
}

/** 流式对话中协议层发给界面的五种事件：内容块的增量与定型、用量、结束，都是只有构造的数据类。 */
export type LlmStreamEvent = TextDeltaStreamEvent | ThinkingDeltaStreamEvent | BlockEndStreamEvent | UsageStreamEvent | EndStreamEvent;

/** 会改动内容块的三种流事件；流式行只收这三种。 */
export type LlmBlockStreamEvent = TextDeltaStreamEvent | ThinkingDeltaStreamEvent | BlockEndStreamEvent;

/** 一次模型回复的结果：内容块、用量、厂商的非内容字段。 */
export class LlmChatResult {
    readonly blocks: readonly ContentBlock[];
    declare readonly usage?: MessageUsage;
    /**
     * 厂商响应里跟着消息走的非内容字段（停止原因、拒绝说明、安全评分、用量细分）。
     */
    declare readonly extra?: MessageExtra;

    /** 直接收流式解析器的收尾结果（或同形状的对象）；`usage` / `extra` 没有就不带这个键。 */
    constructor(result: { blocks: readonly ContentBlock[]; usage?: MessageUsage; extra?: MessageExtra }) {
        this.blocks = result.blocks;
        if (result.usage !== undefined) {
            this.usage = result.usage;
        }
        if (result.extra != null) {
            this.extra = result.extra;
        }
    }
}
