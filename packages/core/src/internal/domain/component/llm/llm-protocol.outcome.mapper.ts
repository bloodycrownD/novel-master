/**
 * 协议仓储共用：客户端在途结果映射，以及提前失败的在途请求。
 *
 * @module domain/component/llm/llm-protocol.outcome.mapper
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, Replaced, type AbortReason, type Outcome } from "@/api/common/errors/outcome.js";
import type { Result } from "@/api/common/errors/result.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { LlmChatResult } from "@/api/model/llm/index.js";
import type { SseFinishResult } from "./sse-malformed-line.tracker.js";

export const LlmProtocolOutcomeMapper = {
    failed<T>(error: AppError): InFlightRequest<T> {
        const result: Promise<Outcome<T>> = Promise.resolve(new Failed(error));
        return { result, abort: () => {} };
    },
    /**
     * 客户端请求 → 协议层结果。`onValue` 把请求带回的值转成结果：非流式拿的是响应体，流式只拿到
     * 「请求发出去了」、结果要从解析器里取。`onCancelled` 只有流式需要——被取消时把半截结果交给
     * 调用方；不传就按「已取消」处理。
     */
    fromClient<T, V>(request: InFlightRequest<Result<V, AppError>>, onValue: (value: V) => Result<T, AppError>, onCancelled?: (reason: AbortReason) => void): InFlightRequest<T> {
        return {
            result: request.result.then((outcome): Outcome<T> => {
                switch (outcome.kind) {
                    case "completed":
                        try {
                            const value = outcome.value;
                            if (!value.ok) {
                                return new Failed(value.error);
                            }
                            const mapped = onValue(value.value);
                            return mapped.ok ? new Completed(mapped.value) : new Failed(mapped.error);
                        } catch (error) {
                            return new Failed(AppErrorOps.fromUnknown(error));
                        }
                    case "cancelled":
                        try {
                            onCancelled?.(outcome.reason);
                        } catch (error) {
                            return new Failed(AppErrorOps.fromUnknown(error));
                        }
                        return new Cancelled(outcome.reason);
                    case "failed":
                        return new Failed(outcome.error);
                    case "replaced":
                        return new Replaced();
                }
            }),
            abort: () => request.abort(),
        };
    },
    chatResult(finish: SseFinishResult): LlmChatResult {
        const blocks = finish.blocks;
        return {
            blocks,
            usage: finish.usage,
            ...(finish.extra != null ? { extra: finish.extra } : {}),
            ...(finish.degradedToolCalls.length > 0 ? { degradedToolCalls: finish.degradedToolCalls } : {}),
        };
    },
} as const;
