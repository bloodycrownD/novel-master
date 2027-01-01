/**
 * 来源：自 internal/infra/llm-protocol/logic/http-util.ts 逐字搬入（driver-system spec A.3，w1-transport）。
 * Shared HTTP helpers for LLM adapters.
 *
 * @module api/common/net/http-util
 */

import { Text } from "@/api/common/util/text.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { TransportRegistry } from "@/api/driver/transport.js";
import { AppErrorOps } from "@/api/common/errors/app-error.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { Cancelled, Completed, type AbortReason, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";

/** 平台 fetch 函数形态（传输机制契约；adapter 与 SSE 传输共用）。 */
export type FetchFn = typeof globalThis.fetch;

/** 响应头取件面：按名取值，不区分大小写（平台 fetch 的 Headers 与移动端适配层同形）。 */
export interface HttpResponseHeaders {
    get(name: string): string | null;
}

/** 原始 HTTP 响应：状态码、可按名取值的响应头与完整响应体文本。 */
export interface HttpRawResponse {
    readonly status: number;
    readonly headers: HttpResponseHeaders;
    readonly bodyText: string;
}

export const HttpUtil = {
    /** Trims trailing slashes from base URL. */
    normalizeBaseUrl(url: string): string {
        return url.replace(/\/+$/, "");
    },

    /** Joins base URL and path with a single slash. */
    joinUrl(baseUrl: string, path: string): string {
        const base = HttpUtil.normalizeBaseUrl(baseUrl);
        const p = path.startsWith("/") ? path : `/${path}`;
        return `${base}${p}`;
    },

    /** 当前登记的传输 fetch；未登记回落全局 fetch。 */
    fetchFn(): FetchFn {
        return TransportRegistry.get()?.fetch ?? globalThis.fetch;
    },

    /**
     * 发请求并读出原始响应，返回在途请求。超时与按停的落定规则同 `fetchJson`；
     * 网络/解析失败在 `Completed(Result.err(AppError))` 里，不判 2xx。
     */
    fetchRaw(url: string, init: RequestInit, timeoutMs?: number): InFlightRequest<Result<HttpRawResponse, AppError>> {
        const controller = new AbortController();
        let reason: AbortReason | null = null;
        const stop = (why: AbortReason): void => {
            if (reason == null) {
                reason = why;
                controller.abort();
            }
        };
        const timer = timeoutMs === undefined ? undefined : setTimeout(() => stop("timeout"), timeoutMs);
        const result: Promise<Outcome<Result<HttpRawResponse, AppError>>> = Promise.resolve().then(async () => {
            if (reason != null) return new Cancelled(reason);
            try {
                const response = await HttpUtil.fetchFn()(url, { ...init, signal: controller.signal });
                return new Completed(Result.ok({ status: response.status, headers: response.headers, bodyText: await response.text() }));
            } catch (error) {
                if (reason != null) return new Cancelled(reason);
                return RequestAbort.isAborted(error) ? new Cancelled("user-stop") : new Completed(Result.err(AppErrorOps.fromUnknown(error)));
            } finally {
                clearTimeout(timer);
            }
        });
        return { result, abort: () => stop("user-stop") };
    },

    /** 非 2xx 响应返回 `PROVIDER_HTTP_ERROR`（失败走返回值通道；名字保留自 throw 时代）。 */
    async assertOk(response: Response, providerId?: string): Promise<Result<void, AppError>> {
        if (response.ok) {
            return Result.ok(undefined);
        }
        let body = "";
        try {
            body = await response.text();
        } catch {
            body = "";
        }
        const snippet = Text.truncate(body, 500);
        return Result.err(new AppError("PROVIDER_HTTP_ERROR", { detail: `HTTP ${response.status}: ${snippet}`, status: response.status, providerId }));
    },

    /**
     * 发请求并解析 JSON，返回在途请求。可选超时：到点按停自己的控制器，落 `Cancelled("timeout")`；
     * 调用方 `abort()` 落 `Cancelled("user-stop")`。按停后 fetch 交还中断时结果才落定。
     * 非 2xx 与其它失败在 `Completed(Result.err(AppError))` 里。
     */
    fetchJson(url: string, init: RequestInit, timeoutMs?: number, providerId?: string): InFlightRequest<Result<unknown, AppError>> {
        const controller = new AbortController();
        let reason: AbortReason | null = null;
        const stop = (why: AbortReason): void => {
            if (reason == null) {
                reason = why;
                controller.abort();
            }
        };
        const timer = timeoutMs === undefined ? undefined : setTimeout(() => stop("timeout"), timeoutMs);
        const result: Promise<Outcome<Result<unknown, AppError>>> = Promise.resolve().then(async () => {
            if (reason != null) return new Cancelled(reason);
            try {
                const response = await HttpUtil.fetchFn()(url, { ...init, signal: controller.signal });
                const checked = await HttpUtil.assertOk(response, providerId);
                if (!checked.ok) return new Completed(checked);
                return new Completed(Result.ok((await response.json()) as unknown));
            } catch (error) {
                if (reason != null) return new Cancelled(reason);
                return RequestAbort.isAborted(error) ? new Cancelled("user-stop") : new Completed(Result.err(AppErrorOps.fromUnknown(error)));
            } finally {
                clearTimeout(timer);
            }
        });
        return { result, abort: () => stop("user-stop") };
    },
} as const;
