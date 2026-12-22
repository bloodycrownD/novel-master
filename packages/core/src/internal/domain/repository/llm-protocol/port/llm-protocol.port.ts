/**
 * 大模型协议仓储端口：一协议一实现，公共接口相同。
 *
 * @module domain/repository/llm-protocol/port/llm-protocol.port
 */

import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmChatResult, LlmListModelsResult, LlmProtocolKind } from "@/api/model/llm/index.js";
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
    chat(req: LlmChatRequest): InFlightRequest<LlmChatResult>;
}
