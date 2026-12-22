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

    /** 发请求并读出原始响应：状态码、响应头（按名取值不区分大小写）、完整响应体文本（不判 2xx）。 */
    // nm-style: keep-public — HttpUtil 是通用 HTTP 门面，fetchRaw 与 fetchJson / assertOk 同族供传输层复用；内联到调用方会让原始响应读取散落。
    async fetchRaw(url: string, init: RequestInit): Promise<HttpRawResponse> {
        const response = await HttpUtil.fetchFn()(url, init);
        return { status: response.status, headers: response.headers, bodyText: await response.text() };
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

    /** JSON fetch with error handling. */
    async fetchJson(url: string, init: RequestInit, providerId?: string): Promise<Result<unknown, AppError>> {
        const response = await HttpUtil.fetchFn()(url, init);
        const checked = await HttpUtil.assertOk(response, providerId);
        if (!checked.ok) return checked;
        return Result.ok((await response.json()) as unknown);
    },
} as const;
