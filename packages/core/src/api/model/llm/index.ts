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

export type LlmStreamEvent =
    | { readonly type: "CHAT:TEXT_DELTA"; readonly text: string }
    | { readonly type: "CHAT:THINKING_DELTA"; readonly text: string }
    | {
            /**
       * 流式对话中，当某次 tool call 的 input 对象已完整且 JSON 解析成功时 emit，
       * 每种协议每个 tool call 至多一次。Anthropic 在 content block 结束；
       * OpenAI/Gemini 在 arguments 字符串首次成为合法 JSON 时。
       * Stream 正常结束前可能已收到 `CHAT:TOOL_USE`；`CHAT:END` 事件仍携带完整 `blocks`。
       */
            readonly type: "CHAT:TOOL_USE";
            readonly id: string;
            readonly name: string;
            readonly input: Record<string, unknown>;
        }
    | {
            /**
       * 流中 token usage（本 step 请求口径的输出侧累计值）：anthropic 在
       * message_delta、gemini 在每个候选块到达且 `completionTokens` 累计值
       * 发生变化时 emit；openai 协议流中不 emit（仅 done 终值，由 runner
       * 在 step done 后补发事件）。消费侧取 `usage.completionTokens` 作
       * step 内累计，协议层不节流（上层合批/节流吸收）。
       */
            readonly type: "CHAT:USAGE";
            readonly usage: LlmTokenUsage;
        }
    | { readonly type: "CHAT:END"; readonly result: LlmChatResult };

/**
 * Normalized token usage from provider responses.
 *
 * 与 domain 层 `MessageUsage` 结构等价，复用同一类型定义，
 * 避免两侧各自维护导致字段漂移。
 */
import type { MessageUsage } from "@/internal/domain/model/message/message-usage.js";
export type LlmTokenUsage = MessageUsage;

/** 一次模型回复的结果：内容块、用量、厂商的非内容字段。 */
export class LlmChatResult {
    readonly blocks: readonly ContentBlock[];
    declare readonly usage?: LlmTokenUsage;
    /**
     * 厂商响应里跟着消息走的非内容字段（停止原因、拒绝说明、安全评分、用量细分）。
     */
    declare readonly extra?: MessageExtra;

    /** 直接收流式解析器的收尾结果（或同形状的对象）；`usage` / `extra` 没有就不带这个键。 */
    constructor(result: { blocks: readonly ContentBlock[]; usage?: LlmTokenUsage; extra?: MessageExtra }) {
        this.blocks = result.blocks;
        if (result.usage !== undefined) {
            this.usage = result.usage;
        }
        if (result.extra != null) {
            this.extra = result.extra;
        }
    }
}
