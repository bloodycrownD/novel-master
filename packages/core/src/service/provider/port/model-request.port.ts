/**
 * Model request service 端口契约本体（对外服务接口；请求选项类型在
 * `domain/model/provider/model-request-options`）。
 *
 * @module service/provider/port/model-request.port
 */

import type { LlmChatResult } from "@/domain/model/llm/llm-protocol-types.js";
import type { ModelRequestOptions } from "./model-request-options.js";
import type { AppError } from "@/errors/app-error.js";
import type { Result } from "@/errors/either.js";

/** 请求选项类型同目录同居（含 AbortScope 依赖，见 model-request-options 头注释）。 */
export type { ModelRequestOptions } from "./model-request-options.js";

/** Sends chat requests via protocol adapters. */
export interface ModelRequestService {
    /**
   * 已知失败走返回值（五期门⑦）：预检失败（模型未保存 / 服务商不存在 / API key
   * 未设 / retry policy 读取失败）收 `Result.err`；传输层错误与取消仍抛
   * （llm-protocol ProviderError 协议：retry 按 catch + code 分派）。
   */
    request(
        savedModelId: string,
        userContent: string,
        options?: ModelRequestOptions
    ): Promise<Result<LlmChatResult, AppError>>;
}
