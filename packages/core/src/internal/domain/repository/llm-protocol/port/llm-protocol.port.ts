/**
 * 大模型协议仓储端口：一协议一实现，公共接口相同。
 *
 * @module domain/repository/llm-protocol/port/llm-protocol.port
 */

import type { ModelSamplingParams } from "@/api/model/provider/model-sampling-params.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { LlmChatResult, LlmListModelsResult, LlmProtocolKind, LlmStreamEvent, LlmToolDefinition } from "@/api/model/llm/index.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";

/** 访问一个服务商接口需要的地址与凭据。 */
export interface LlmEndpoint {
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly extraHeaders?: Readonly<Record<string, string>>;
}

/** 大模型协议请求形状；取消由返回的在途请求驱动，不再放请求参数。 */
export interface LlmChatRequest extends LlmEndpoint {
    readonly vendorModelId: string;
    readonly userContent: string;
    /** When set, used instead of a single user message built from `userContent`. */
    readonly history?: readonly ChatMessageData[];
    /** Full session messages (including hidden) for Gemini tool_use id → name resolution. */
    readonly toolUseLookupMessages?: readonly ChatMessageData[];
    readonly system?: string;
    readonly tools?: readonly LlmToolDefinition[];
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly sampling?: ModelSamplingParams;
    /** 协议级思考参数；关闭或未传时实现不写 wire 字段。 */
    readonly thinking?: ModelThinkingParams;
    /** 自定义参数：请求体组装最后一步原样合并进顶层，覆盖同名字段（含标准字段）。 */
    readonly extraBody?: Readonly<Record<string, unknown>>;
}

/** 一协议一实现，公共接口相同。 */
export interface LlmProtocolPort {
    readonly kind: LlmProtocolKind;
    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult>;
    chat(req: LlmChatRequest): InFlightRequest<LlmChatResult>;
}
