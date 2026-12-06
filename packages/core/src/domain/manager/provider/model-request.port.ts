/**
 * Model request service 端口契约本体（service/provider/model-request.port 只保留既有导入路径）。
 *
 * @module domain/manager/provider/model-request.port
 */

import type { ModelSamplingParams } from "@/domain/model/provider/model-sampling-params.js";
import type { ModelThinkingParams } from "@/domain/model/provider/model-thinking-params.js";
import type { AbortScope } from "@/domain/component/abort/abort-scope.js";
import type { AppError } from "@/errors/app-error.js";
import type { Result } from "@/errors/either.js";
import type { ChatMessageData } from "@/domain/model/chat/message.js";
import type {
    LlmChatResult,
    LlmStreamEvent,
    LlmToolDefinition,
} from "@/domain/model/llm/adapter.port.js";

export interface ModelRequestOptions {
    readonly history?: readonly ChatMessageData[];
    /** Full session messages (including hidden) for Gemini tool_use id → name resolution. */
    readonly toolUseLookupMessages?: readonly ChatMessageData[];
    readonly system?: string;
    readonly tools?: readonly LlmToolDefinition[];
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly sampling?: ModelSamplingParams;
    /** 覆盖已保存模型的思考参数。 */
    readonly thinking?: ModelThinkingParams;
    /** 取消作用域（必填）：传输层断流与重试退避都由它驱动。 */
    readonly scope: AbortScope;
}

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
