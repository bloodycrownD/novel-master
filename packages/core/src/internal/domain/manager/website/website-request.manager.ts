/**
 * 网站请求管理器（登记行 `websiteRequestManager`）：按站点请求模板发一次 HTTP
 * 请求并回传响应正文；`duckduckgo` 站点转交 DuckDuckGo 管理器。
 *
 * 请求模板只替换鉴权占位符 `{{apiKey}}` / `{{accessToken}}`：GET 把工具入参
 * params 拼成查询串，POST 把 params 浅合并到默认请求体（默认体先递归替换字符串
 * 值里的占位符）。统一 30 秒超时，支持父级取消；非 2xx / 超时 / 网络错误返回
 * failed，错误文本里的密钥明文经 `redactSecret` 脱敏。
 *
 * @module domain/manager/website/website-request.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, type AbortReason, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { Guards } from "@/api/common/util/guards.js";
import { Result } from "@/api/common/errors/result.js";
import { DUCKDUCKGO_SITE_ID } from "@/api/model/website/website-site.js";
import type { WebsiteSiteDto } from "@/api/model/website/website-site.dto.js";
import { WebsiteSiteValidator, WEBSITE_REQUEST_PLACEHOLDER_PATTERN } from "@/internal/domain/component/website/website-site.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

const WEBSITE_REQUEST_TIMEOUT_MS = 30_000;

/** 模板可替换的鉴权取值。 */
interface PlaceholderValues {
    readonly apiKey?: string;
    readonly accessToken?: string;
}

/** 替换一段文本里的鉴权占位符；模板引用缺值或未知占位符返回站点失败。 */
function substitutePlaceholders(text: string, values: PlaceholderValues, label: string): Result<string, AppError> {
    const replacements: Record<string, string> = {};
    if (values.apiKey != null && values.apiKey.length > 0) replacements.apiKey = values.apiKey;
    if (values.accessToken != null && values.accessToken.length > 0) replacements.accessToken = values.accessToken;
    for (const match of text.matchAll(WEBSITE_REQUEST_PLACEHOLDER_PATTERN)) {
        const name = match[1] ?? "";
        if (replacements[name] != null) continue;
        if (name === "apiKey") {
            return Result.err(WebsiteSiteValidator.failed(`${label} template requires {{apiKey}} but no key is configured`));
        }
        if (name === "accessToken") {
            return Result.err(WebsiteSiteValidator.failed(`${label} template requires {{accessToken}} but no access token is available`));
        }
        return Result.err(WebsiteSiteValidator.failed(`${label} template contains unknown placeholder {{${name}}}`));
    }
    return Result.ok(text.replace(WEBSITE_REQUEST_PLACEHOLDER_PATTERN, (_token, placeholder: string) => replacements[placeholder] ?? ""));
}

/** 递归替换 JSON 值里字符串的占位符（默认请求体用；对象键校验期已拒绝占位符）。 */
function substituteBodyValue(node: unknown, values: PlaceholderValues, label: string): Result<void, AppError> {
    if (Array.isArray(node)) {
        for (let index = 0; index < node.length; index += 1) {
            const value: unknown = node[index];
            if (typeof value === "string") {
                const substituted = substitutePlaceholders(value, values, label);
                if (!substituted.ok) return Result.err(substituted.error);
                node[index] = substituted.value;
            } else {
                const nested = substituteBodyValue(value, values, label);
                if (!nested.ok) return nested;
            }
        }
        return Result.ok(undefined);
    }
    if (Guards.isRecord(node)) {
        for (const key of Object.keys(node)) {
            const value: unknown = node[key];
            if (typeof value === "string") {
                const substituted = substitutePlaceholders(value, values, label);
                if (!substituted.ok) return Result.err(substituted.error);
                node[key] = substituted.value;
            } else {
                const nested = substituteBodyValue(value, values, label);
                if (!nested.ok) return nested;
            }
        }
    }
    return Result.ok(undefined);
}

export class WebsiteRequestManager extends BaseManager {
    protected readonly row = "websiteRequestManager";

    private get websiteManager() { return this.container.get("websiteManager"); }
    private get oauthManager() { return this.container.get("oauthManager"); }
    private get secretManager() { return this.container.get("secretManager"); }
    private get duckduckgoManager() { return this.container.get("duckduckgoManager"); }

    /** 按站点解析鉴权取值（apiKey 读密钥表；oauth 取可用访问令牌）。 */
    private async resolvePlaceholderValues(site: WebsiteSiteDto): Promise<Result<PlaceholderValues, AppError>> {
        const label = site.displayName.length > 0 ? site.displayName : site.id;
        if (site.authType === "apiKey") {
            // nm-style: keep-branch — 三种鉴权方式各自的前置检查：错误提前返回，保持三条分支平铺。
            if (site.config.apiKeyRef == null) {
                return Result.err(WebsiteSiteValidator.failed(`${label} requires {{apiKey}} but no key is configured`));
            }
            const found = await this.secretManager.queryByRef(site.config.apiKeyRef);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                return Result.err(WebsiteSiteValidator.failed(`${label} requires {{apiKey}} but no key is configured`));
            }
            return Result.ok({ apiKey: found.value });
        }
        if (site.authType === "oauth") {
            const host = await this.websiteManager.oauthHost(site.id);
            if (!host.ok) {
                return Result.err(host.error);
            }
            const token = await this.oauthManager.accessToken(host.value);
            if (!token.ok) {
                return Result.err(token.error);
            }
            if (token.value == null) {
                return Result.err(WebsiteSiteValidator.failed(`${label} requires {{accessToken}} but no access token is available`));
            }
            return Result.ok({ accessToken: token.value });
        }
        return Result.ok({});
    }

    /** 发起一次站点请求；结果正文为响应文本（DuckDuckGo 为结果数组 JSON 文本）。 */
    run(site: WebsiteSiteDto, params: Readonly<Record<string, unknown>>, signal?: AbortSignal): InFlightRequest<string> {
        // nm-style: keep-branch — 分发：内置站点提前转交，模板请求的主流程不套一层缩进。
        if (site.id === DUCKDUCKGO_SITE_ID) {
            return this.duckduckgoManager.run(params, signal);
        }
        const controller = new AbortController();
        let cancelReason: AbortReason | null = null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const onParentAbort = (): void => {
            if (cancelReason == null) {
                cancelReason = "parent";
            }
            controller.abort();
        };
        if (signal?.aborted === true) {
            cancelReason = "parent";
            controller.abort();
        } else {
            signal?.addEventListener("abort", onParentAbort, { once: true });
        }

        const result = (async (): Promise<Outcome<string>> => {
            try {
                // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                if (cancelReason != null) {
                    return new Cancelled(cancelReason);
                }
                const label = site.displayName.length > 0 ? site.displayName : site.id;
                const request = site.request;
                const valuesResult = await this.resolvePlaceholderValues(site);
                if (!valuesResult.ok) {
                    return new Failed(valuesResult.error);
                }
                // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                if (cancelReason != null) {
                    return new Cancelled(cancelReason);
                }
                const values = valuesResult.value;
                const secret = values.apiKey ?? values.accessToken;
                const urlResult = substitutePlaceholders(request.url, values, label);
                if (!urlResult.ok) {
                    return new Failed(urlResult.error);
                }
                let requestUrl = urlResult.value;
                if (request.method === "GET") {
                    try {
                        const parsedUrl = new URL(requestUrl);
                        for (const [key, value] of Object.entries(params)) {
                            const text = typeof value === "string" ? value : JSON.stringify(value);
                            if (text != null) {
                                parsedUrl.searchParams.set(key, text);
                            }
                        }
                        requestUrl = parsedUrl.toString();
                    } catch (e) {
                        const detail = e instanceof Error ? e.message : String(e);
                        return new Failed(WebsiteSiteValidator.failed(`${label} template URL is invalid: ${WebsiteSiteValidator.redactSecret(detail, secret)}`));
                    }
                }

                const headers: Record<string, string> = {};
                for (const [headerName, headerValue] of Object.entries(request.headers)) {
                    const substituted = substitutePlaceholders(headerValue, values, label);
                    if (!substituted.ok) {
                        return new Failed(substituted.error);
                    }
                    headers[headerName] = substituted.value;
                }

                let bodyText: string | undefined;
                if (request.method === "POST") {
                    let parsedDefaultBody: Record<string, unknown> = {};
                    if (request.defaultBody != null) {
                        let rawBody: unknown;
                        try {
                            rawBody = JSON.parse(request.defaultBody);
                        } catch {
                            return new Failed(WebsiteSiteValidator.failed(`${label} template defaultBody is not valid JSON`));
                        }
                        if (!Guards.isRecord(rawBody)) {
                            return new Failed(WebsiteSiteValidator.failed(`${label} template defaultBody must be a JSON object`));
                        }
                        const substituted = substituteBodyValue(rawBody, values, label);
                        if (!substituted.ok) {
                            return new Failed(substituted.error);
                        }
                        parsedDefaultBody = rawBody;
                    }
                    bodyText = JSON.stringify({ ...parsedDefaultBody, ...params });
                }

                // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                if (cancelReason != null) {
                    return new Cancelled(cancelReason);
                }
                timer = setTimeout(() => controller.abort(), WEBSITE_REQUEST_TIMEOUT_MS);
                let response: Response;
                try {
                    const init: RequestInit = {
                        method: request.method,
                        headers,
                        signal: controller.signal,
                        ...(bodyText == null ? {} : { body: bodyText }),
                    };
                    response = await HttpUtil.fetchFn()(requestUrl, init);
                } catch (e) {
                    // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                    if (cancelReason != null) {
                        return new Cancelled(cancelReason);
                    }
                    return new Failed(WebsiteSiteValidator.timeoutError(e, controller.signal.aborted, label, WEBSITE_REQUEST_TIMEOUT_MS));
                }
                if (!response.ok) {
                    return new Failed(WebsiteSiteValidator.failed(WebsiteSiteValidator.apiErrorMessage(label, response.status, await response.text(), secret)));
                }
                return new Completed(await response.text());
            } catch (e) {
                // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                if (cancelReason != null) {
                    return new Cancelled(cancelReason);
                }
                if (e instanceof AppError) {
                    return new Failed(e);
                }
                return new Failed(WebsiteSiteValidator.failed(e instanceof Error ? e.message : String(e)));
            } finally {
                clearTimeout(timer);
                signal?.removeEventListener("abort", onParentAbort);
            }
        })();
        return {
            result,
            abort: () => {
                if (cancelReason == null) {
                    cancelReason = "user-stop";
                }
                controller.abort();
            },
        };
    }
}
