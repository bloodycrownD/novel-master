/**
 * LLM 协议层数据形状契约：协议种类、工具定义、流事件、用量与结果。
 * 机制件（fetch 类型、adapter 端口、请求形态）分别在
 * `infra/llm-protocol/logic/http-util` 与 `domain/repo/llm/adapter.port`。
 *
 * @module domain/model/llm/adapter.port
 */

import type { ContentBlock } from "@/api/model/chat/content-block.js";

export type LlmProtocolKind = "openai" | "anthropic" | "gemini";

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
    | { readonly type: "text-delta"; readonly text: string }
    | { readonly type: "thinking-delta"; readonly text: string }
    | {
            /**
       * 流式对话中，当某次 tool call 的 input 对象已完整且 JSON 解析成功时 emit，
       * 每种协议每个 tool call 至多一次。Anthropic 在 content block 结束；
       * OpenAI/Gemini 在 arguments 字符串首次成为合法 JSON 时。
       * Stream 正常结束前可能已收到 `tool-use`；`done` 事件仍携带完整 `blocks`。
       */
            readonly type: "tool-use";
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
            readonly type: "usage";
            readonly usage: LlmTokenUsage;
        }
    | { readonly type: "done"; readonly result: LlmChatResult };

/**
 * Normalized token usage from provider responses.
 *
 * 与 domain 层 `MessageUsage` 结构等价，复用同一类型定义，
 * 避免两侧各自维护导致字段漂移。
 */
import type { MessageUsage } from "@/internal/domain/model/chat/message-usage.js";
export type LlmTokenUsage = MessageUsage;

/** finish 路径 arguments JSON 解析失败时收集的元数据；不进入 ToolRunner。 */
export interface DegradedToolCall {
    readonly id: string;
    readonly name: string;
    /** 原始 arguments 片段（截断），供 tool_result content / 调试。 */
    readonly rawArguments: string;
    /** 固定为 ProviderError code。 */
    readonly reason: "INVALID_TOOL_ARGUMENTS";
}

export interface LlmChatResult {
    readonly assistantText: string;
    readonly blocks: readonly ContentBlock[];
    readonly raw: unknown;
    readonly usage?: LlmTokenUsage;
    /** finish 降级项；与 blocks 中对应 tool_use（input={}）按 id 对齐。 */
    readonly degradedToolCalls?: readonly DegradedToolCall[];
}
