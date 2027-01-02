/**
 * 大模型协议仓储端口：一协议一实现，公共接口相同。
 *
 * @module domain/repository/llm-protocol/port/llm-protocol.port
 */

import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmChatResult, LlmListModelsResult, LlmProtocolKind, LlmStreamRequest } from "@/api/model/llm/index.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";

/** 访问一个服务商接口需要的地址与凭据。 */
export interface LlmEndpoint {
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly extraHeaders?: Readonly<Record<string, string>>;
}

/** 一协议一实现，公共接口相同。 */
export interface LlmProtocolPort {
    readonly kind: LlmProtocolKind;
    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult>;
    /** 非流式：一个结果。请求体拼不出来时交回的在途请求直接落失败。 */
    chat(req: LlmChatRequest): InFlightRequest<LlmChatResult>;
    /** 流式：增量用 `next()` 逐个取，结果从 `result` 等。被按停时增量里已经交出过的块就是这一步吐出的全部内容。 */
    streamChat(req: LlmChatRequest): LlmStreamRequest;
}
