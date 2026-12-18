/**
 * 来源：自 internal/infra/llm-protocol/logic/http-util.ts 逐字搬入（driver-system spec A.3，w1-transport）。
 * Shared HTTP helpers for LLM adapters.
 *
 * @module api/common/net/http-util
 */

import { Text } from "@/api/common/util/text.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** 平台 fetch 函数形态（传输机制契约；adapter 与 SSE 传输共用）。 */
export type FetchFn = typeof globalThis.fetch;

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
        return Result.err(new AppError("PROVIDER_HTTP_ERROR", { detail: `HTTP ${response.status}: ${snippet}`, providerId }));
    },

    /** JSON fetch with error handling. */
    async fetchJson(fetchFn: FetchFn, url: string, init: RequestInit, providerId?: string): Promise<Result<unknown, AppError>> {
        const response = await fetchFn(url, init);
        const checked = await HttpUtil.assertOk(response, providerId);
        if (!checked.ok) return checked;
        return Result.ok((await response.json()) as unknown);
    },
} as const;
