/**
 * Provider model 请求服务端口：agent 一轮对话的模型请求窄契约——实现类
 * `DefaultModelRequestService` 本体留在 manager 层（model-request.manager.ts）。
 *
 * `ModelRequestOptions` 的类型真源在 manager 侧，本端口 type-import 向下引用；
 * `LlmChatResult` / `Outcome` 同理（llm 协议模型层与错误控制流类型）。
 *
 * @module api/service/provider/port/model-request.port
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { LlmChatResult } from "@/api/model/llm/index.js";
import type { ModelRequestOptions } from "@/internal/domain/manager/provider/model-request.manager.js";

/** 请求选项类型随端口转出（消费方经 `@novel-master/core/service/provider` 取用）。 */
export type { ModelRequestOptions };

export interface ModelRequestService {
    /** 按已保存模型 id 发一轮 chat 请求；结果从返回值上等（成功、被中断、被替换、失败），终止也从返回值上发。 */
    request(savedModelId: string, userContent: string, options?: ModelRequestOptions): InFlightRequest<LlmChatResult>;
}
