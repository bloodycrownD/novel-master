// 来源：internal/domain/repository/llm/port/adapter.port.ts 逐字搬迁；接口名 LlmProtocolAdapter → LlmProtocolService（driver-system 整改）。
/**
 * LLM protocol service port（服务实现履约的端口契约与请求形态）。
 * 纯数据类型（协议种类 / 流事件 / 结果）在 `api/model/llm`。
 *
 * @module api/service/llm-protocol/port/llm-protocol.port
 */

import type { ModelSamplingParams } from "@/api/model/provider/model-sampling-params.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { LlmChatResult, LlmListModelsResult, LlmProtocolKind, LlmStreamEvent, LlmToolDefinition } from "@/api/model/llm/index.js";

export interface LlmChatRequest {
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly vendorModelId: string;
    readonly userContent: string;
    readonly extraHeaders?: Readonly<Record<string, string>>;
    /** When set, used instead of a single user message built from `userContent`. */
    readonly history?: readonly ChatMessageData[];
    /** Full session messages (including hidden) for Gemini tool_use id → name resolution. */
    readonly toolUseLookupMessages?: readonly ChatMessageData[];
    readonly system?: string;
    readonly tools?: readonly LlmToolDefinition[];
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly sampling?: ModelSamplingParams;
    /** 协议级思考参数；关闭或未传时 adapter 不写 wire 字段。 */
    readonly thinking?: ModelThinkingParams;
    /** 自定义参数：请求体组装最后一步原样合并进顶层，覆盖同名字段（含标准字段）。 */
    readonly extraBody?: Readonly<Record<string, unknown>>;
    /**
   * 取消作用域（必填）：adapter 只消费 `scope.signal` 驱动 fetch / SSE 传输，
   * 不读 `scope.reason`（原因归上层判断）。`listModels` 同样把它透给网络请求。
   */
    readonly scope: AbortScope;
}

export interface LlmProtocolService {
    readonly kind: LlmProtocolKind;
    listModels(
        req: Omit<
            LlmChatRequest,
            | "vendorModelId"
            | "userContent"
            | "history"
            | "system"
            | "tools"
            | "stream"
            | "onStream"
        >
    ): Promise<LlmListModelsResult>;
    chat(req: LlmChatRequest): Promise<LlmChatResult>;
}
