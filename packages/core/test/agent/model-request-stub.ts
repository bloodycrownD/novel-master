/**
 * 模型请求测试适配：把旧式「返回 Result 的 async 回调」收成新的在途请求契约
 * （`InFlightRequest<LlmChatResult>`），供 agent / service-agent 的调度测试复用。
 *
 * @module test/agent/model-request-stub
 */
import type { InFlightRequest } from "../../src/api/common/cancel/in-flight-request.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import { Completed, Failed } from "../../src/api/common/errors/outcome.js";
import type { Result } from "../../src/api/common/errors/result.js";
import type { LlmChatResult } from "../../src/api/model/llm/index.js";
import type { LlmChatRequest } from "../../src/internal/domain/model/llm/llm-chat-request.js";

/**
 * 模型请求假件契约：runner 经 `llmProtocolManager` 行发请求（model-request 中间层 /
 * `DefaultModelRequestService` 已退役），假件收 `LlmChatRequest`、回在途请求契约
 * `InFlightRequest<LlmChatResult>`。取代旧的 `Pick<DefaultModelRequestService, "request">`。
 */
export type ModelRequestStub = { request: (req: LlmChatRequest) => InFlightRequest<LlmChatResult> };

/** 在测试里按需把一次模型请求的 Result 回调包成带 abort 的在途请求。 */
export function modelRequest(run: () => Promise<Result<LlmChatResult, AppError>> | Result<LlmChatResult, AppError>, abort: () => void = () => {}): InFlightRequest<LlmChatResult> {
    let outcome: Promise<Result<LlmChatResult, AppError>>;
    try {
        outcome = Promise.resolve(run());
    } catch (error) {
        outcome = Promise.reject(error);
    }
    return {
        abort,
        result: outcome.then((r) => (r.ok ? new Completed(r.value) : new Failed(r.error))),
    };
}
