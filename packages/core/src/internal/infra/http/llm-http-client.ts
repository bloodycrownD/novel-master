/**
 * 协议仓储共用的 HTTP 客户端：每次调用返回一个在途请求。非流式方法转交 `HttpUtil.fetchJson` / `fetchRaw`（控制器、超时都在那里）；流式的控制器在本文件创建和持有。
 *
 * `result` 落定为 `Outcome<Result<...>>`：外层取消/中断分支表达终止，内层 `Result` 装正常
 * 往返的业务成功或失败。
 *
 * @module infra/http/llm-http-client
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import type { HttpRequest } from "@/api/common/net/http-request.js";
import type { HttpRawResponse } from "@/api/common/net/http-util.js";
import { Result } from "@/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "@/api/common/errors/outcome.js";
import { TransportRegistry } from "@/api/driver/transport.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";

/** 拉取模型列表的整调用超时（沿用既有拉取超时值）。 */
const GET_JSON_TIMEOUT_MS = 60_000;

/** 协议适配用的 HTTP 客户端。方法名带 start：一调用请求就发出去了，返回的是在途句柄（结果与中止从句柄上取），不是等响应回来。 */
export interface LlmHttpClient {
    startGetJson(request: HttpRequest): InFlightRequest<Result<unknown, AppError>>;
    startPostJson(request: HttpRequest): InFlightRequest<Result<unknown, AppError>>;
    startPostSse(request: HttpRequest, onChunk: (chunk: string) => void): InFlightRequest<Result<void, AppError>>;
    /** 发 POST 并返回原始响应（状态码、响应头、响应体原文，不判 2xx）。可选超时：超时按失败交回（MCP 把超时当错误，不是用户按停），调用方按停落 `Cancelled("user-stop")`。 */
    startFetchRaw(request: HttpRequest, timeoutMs?: number): InFlightRequest<Result<HttpRawResponse, AppError>>;
}

/** 默认 HTTP 客户端：非流式走 HttpUtil（取登记的传输 fetch，未登记回落全局 fetch），流式走 postSse。 */
export class DefaultLlmHttpClient implements LlmHttpClient {
    startGetJson(request: HttpRequest): InFlightRequest<Result<unknown, AppError>> {
        return HttpUtil.fetchJson(request.url, { method: "GET", headers: request.headers }, GET_JSON_TIMEOUT_MS);
    }

    startPostJson(request: HttpRequest): InFlightRequest<Result<unknown, AppError>> {
        return HttpUtil.fetchJson(request.url, { method: "POST", headers: request.headers, body: request.body });
    }

    startPostSse(request: HttpRequest, onChunk: (chunk: string) => void): InFlightRequest<Result<void, AppError>> {
        const controller = new AbortController();
        const signal = controller.signal;
        const run = async (): Promise<Outcome<Result<void, AppError>>> => {
            try {
                const transport = TransportRegistry.get();
                if (transport == null) {
                    const failure = new Completed(Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "网络传输驱动没有登记" })));
                    return failure;
                }
                await transport.postSse({
                    url: request.url,
                    init: { method: "POST", headers: request.headers, body: request.body, signal },
                    onChunk,
                    signal,
                });
                return signal.aborted ? new Cancelled("user-stop") : new Completed(Result.ok(undefined));
            } catch (error) {
                return signal.aborted || RequestAbort.isAborted(error) ? new Cancelled("user-stop") : new Completed(Result.err(AppErrorOps.fromUnknown(error)));
            }
        };
        const result = run();
        return { result, abort: () => controller.abort() };
    }

    /** 发 POST 并返回原始响应（状态码、响应头、响应体原文，不判 2xx）。可选超时：超时按失败交回（MCP 把超时当错误，不是用户按停），调用方按停落 `Cancelled("user-stop")`。 */
    startFetchRaw(request: HttpRequest, timeoutMs?: number): InFlightRequest<Result<HttpRawResponse, AppError>> {
        const fetched = HttpUtil.fetchRaw(request.url, { method: "POST", headers: request.headers, body: request.body }, timeoutMs);
        const result = fetched.result.then((outcome): Outcome<Result<HttpRawResponse, AppError>> => {
            if (outcome.kind !== "cancelled" || outcome.reason !== "timeout") {
                return outcome;
            }
            return new Completed(Result.err(AppErrorOps.fromUnknown(new Error(`请求超时（${timeoutMs}ms）`))));
        });
        return { result, abort: () => fetched.abort() };
    }
}
