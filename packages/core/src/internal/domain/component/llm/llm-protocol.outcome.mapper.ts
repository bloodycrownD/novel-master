/**
 * 协议仓储共用：客户端在途结果映射，以及提前失败的在途请求。
 *
 * @module domain/component/llm/llm-protocol.outcome.mapper
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, Replaced, type AbortReason, type Outcome } from "@/api/common/errors/outcome.js";
import type { Result } from "@/api/common/errors/result.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { LlmChatResult } from "@/api/model/llm/index.js";
import { MessageBodyText } from "@/internal/domain/component/message/message-body-text-formatter.js";
import type { SseFinishResult } from "./sse-malformed-line.tracker.js";

function toAppError(error: unknown): AppError {
    if (error instanceof AppError) {
        return error;
    } else {
        const detail = error instanceof Error ? error.message : String(error);
        return new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: error });
    }
}

export const LlmProtocolOutcomeMapper = {
    failed<T>(error: AppError): InFlightRequest<T> {
        const result: Promise<Outcome<T>> = Promise.resolve(new Failed(error));
        return { result, abort: () => {} };
    },
    fromClientResult<T>(request: InFlightRequest<Result<unknown, AppError>>, onValue: (value: unknown) => T): InFlightRequest<T> {
        return {
            result: request.result.then((outcome): Outcome<T> => {
                switch (outcome.kind) {
                    case "completed":
                        try {
                            return outcome.value.ok ? new Completed(onValue(outcome.value.value)) : new Failed(outcome.value.error);
                        } catch (error) {
                            return new Failed(toAppError(error));
                        }
                    case "cancelled":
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
    fromClientOutcome<T>(request: InFlightRequest<Result<void, AppError>>, onResult: (result: Result<void, AppError>) => Outcome<T>, onCancelled: (reason: AbortReason) => Outcome<T>): InFlightRequest<T> {
        return {
            result: request.result.then((outcome): Outcome<T> => {
                switch (outcome.kind) {
                    case "completed":
                        try {
                            return onResult(outcome.value);
                        } catch (error) {
                            return new Failed(toAppError(error));
                        }
                    case "cancelled":
                        try {
                            return onCancelled(outcome.reason);
                        } catch (error) {
                            return new Failed(toAppError(error));
                        }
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
            assistantText: MessageBodyText.fromBlocks(blocks),
            blocks,
            usage: finish.usage,
            ...(finish.extra != null ? { extra: finish.extra } : {}),
            ...(finish.degradedToolCalls.length > 0 ? { degradedToolCalls: finish.degradedToolCalls } : {}),
        };
    },
} as const;
