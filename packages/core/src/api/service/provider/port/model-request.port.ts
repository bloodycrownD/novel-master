/**
 * Provider model 请求服务端口（§8.2 实现类引用清零 #7）：agent 一轮对话的
 * 模型请求窄契约——实现类 `DefaultModelRequestService` 本体留在 manager 层
 * （model-request.manager.ts），应用侧只认本端口。
 *
 * `ModelRequestOptions` 的类型真源在 manager 侧（含 AbortScope 这类 component
 * 类型，落 manager 而非 model——拆进 model 会造 model → component 向上违规），
 * 本端口 type-import 向下引用；`LlmChatResult` 同理（llm 协议模型层）。
 *
 * @module api/service/provider/port/model-request.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { LlmChatResult } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { ModelRequestOptions } from "@/internal/domain/manager/provider/model-request.manager.js";

/** 请求选项类型随端口转出（消费方经 `@novel-master/core/service/provider` 取用）。 */
export type { ModelRequestOptions };

export interface ModelRequestService {
    /** 按已保存模型 id 发送一轮 chat 请求；已知失败沿 `Result.err` 交回。 */
    request(savedModelId: string, userContent: string, options?: ModelRequestOptions): Promise<Result<LlmChatResult, AppError>>;
}
