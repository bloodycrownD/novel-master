/**
 * 协议仓储共用的 HTTP 客户端：每次调用返回一个在途请求，取消作用域在这里创建和持有。
 *
 * `result` 落定为 `Outcome<Result<...>>`：外层取消/中断分支表达终止，内层 `Result` 装正常
 * 往返的业务成功或失败。
 *
 * @module infra/http/llm-http-client
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { AbortScopeFactory } from "@/api/common/cancel/abort-scope-factory.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import type { HttpRawResponse } from "@/api/common/net/http-util.js";
import { Result } from "@/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "@/api/common/errors/outcome.js";
import { TransportRegistry } from "@/api/driver/transport.js";
import type { AbortReason } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";

/** 拉取模型列表的整调用超时（沿用既有拉取超时值）。 */
const GET_JSON_TIMEOUT_MS = 60_000;

export interface LlmHttpClient {
    getJson(p: { url: string; headers: Readonly<Record<string, string>> }): InFlightRequest<Result<unknown, AppError>>;
    postJson(p: { url: string; headers: Readonly<Record<string, string>>; body: string }): InFlightRequest<Result<unknown, AppError>>;
    postSse(p: { url: string; headers: Readonly<Record<string, string>>; body: string; onChunk: (chunk: string) => void; providerId: string }): InFlightRequest<Result<void, AppError>>;
    /** 发 POST 并返回原始响应（状态码、响应头、响应体原文，不判 2xx）。可选超时；可选上层信号，触发时终止这条请求。 */
    fetchRaw(p: { url: string; headers: Readonly<Record<string, string>>; body: string; timeoutMs?: number; signal?: AbortSignal }): InFlightRequest<Result<HttpRawResponse, AppError>>;
}

function toClientError(error: unknown): AppError {
    if (error instanceof AppError) {
        return error;
    } else {
        const detail = error instanceof Error ? error.message : String(error);
        return new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: error });
    }
}

function cancelledReason(error: unknown, reason: AbortReason | null): AbortReason | null {
    if (reason != null) {
        return reason;
    } else {
        return RequestAbort.isAborted(error) ? "user-stop" : null;
    }
}

/** 默认 HTTP 客户端：非流式走 HttpUtil（取登记的传输 fetch，未登记回落全局 fetch），流式走 postSse。 */
export class DefaultLlmHttpClient implements LlmHttpClient {
    getJson(p: { url: string; headers: Readonly<Record<string, string>> }): InFlightRequest<Result<unknown, AppError>> {
        const scope = AbortScopeFactory.create({ timeoutMs: GET_JSON_TIMEOUT_MS });
        const result = (async (): Promise<Outcome<Result<unknown, AppError>>> => {
            try {
                const fetched = await HttpUtil.fetchJson(p.url, { method: "GET", headers: p.headers, signal: scope.signal });
                return scope.reason != null ? new Cancelled(scope.reason) : new Completed(fetched);
            } catch (error) {
                const reason = cancelledReason(error, scope.reason);
                return reason != null ? new Cancelled(reason) : new Completed(Result.err(toClientError(error)));
            } finally {
                scope.dispose();
            }
        })();
        return { result, abort: () => scope.abort() };
    }

    postJson(p: { url: string; headers: Readonly<Record<string, string>>; body: string }): InFlightRequest<Result<unknown, AppError>> {
        const scope = AbortScopeFactory.create();
        const result = (async (): Promise<Outcome<Result<unknown, AppError>>> => {
            try {
                const fetched = await HttpUtil.fetchJson(p.url, { method: "POST", headers: p.headers, body: p.body, signal: scope.signal });
                return scope.reason != null ? new Cancelled(scope.reason) : new Completed(fetched);
            } catch (error) {
                const reason = cancelledReason(error, scope.reason);
                return reason != null ? new Cancelled(reason) : new Completed(Result.err(toClientError(error)));
            } finally {
                scope.dispose();
            }
        })();
        return { result, abort: () => scope.abort() };
    }

    postSse(p: { url: string; headers: Readonly<Record<string, string>>; body: string; onChunk: (chunk: string) => void; providerId: string }): InFlightRequest<Result<void, AppError>> {
        const scope = AbortScopeFactory.create();
        const result = (async (): Promise<Outcome<Result<void, AppError>>> => {
            try {
                const transport = TransportRegistry.get();
                if (transport == null) {
                    const failure = new Completed(Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "网络传输驱动没有登记" })));
                    return failure;
                }
                await transport.postSse({
                    url: p.url,
                    init: { method: "POST", headers: p.headers, body: p.body, signal: scope.signal },
                    onChunk: p.onChunk,
                    providerId: p.providerId === "" ? undefined : p.providerId,
                    signal: scope.signal,
                });
                return scope.reason != null ? new Cancelled(scope.reason) : new Completed(Result.ok(undefined));
            } catch (error) {
                const reason = cancelledReason(error, scope.reason);
                return reason != null ? new Cancelled(reason) : new Completed(Result.err(toClientError(error)));
            } finally {
                scope.dispose();
            }
        })();
        return { result, abort: () => scope.abort() };
    }

    fetchRaw(p: { url: string; headers: Readonly<Record<string, string>>; body: string; timeoutMs?: number; signal?: AbortSignal }): InFlightRequest<Result<HttpRawResponse, AppError>> {
        const scope = AbortScopeFactory.create();
        let timedOut = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        if (p.timeoutMs !== undefined) {
            timer = setTimeout(() => {
                timedOut = true;
                scope.abort();
            }, p.timeoutMs);
        }
        const onAbort = (): void => {
            scope.abort();
        };
        if (p.signal?.aborted) {
            scope.abort();
        } else {
            p.signal?.addEventListener("abort", onAbort, { once: true });
        }
        const result = (async (): Promise<Outcome<Result<HttpRawResponse, AppError>>> => {
            try {
                const fetched = await HttpUtil.fetchRaw(p.url, { method: "POST", headers: p.headers, body: p.body, signal: scope.signal });
                return scope.reason != null ? new Cancelled(scope.reason) : new Completed(Result.ok(fetched));
            } catch (error) {
                const cause = timedOut ? new Error(`请求超时（${p.timeoutMs}ms）`) : error;
                const reason = timedOut ? null : cancelledReason(cause, scope.reason);
                return reason != null ? new Cancelled(reason) : new Completed(Result.err(toClientError(cause)));
            } finally {
                clearTimeout(timer);
                p.signal?.removeEventListener("abort", onAbort);
                scope.dispose();
            }
        })();
        return { result, abort: () => scope.abort() };
    }
}
