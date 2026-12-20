/**
 * 网站请求管理器（登记行 `websiteRequestManager`）：按站点请求模板发一次 HTTP
 * 请求并回传响应正文；`duckduckgo` 站点转交 DuckDuckGo 管理器。
 *
 * 请求模板里没有占位符：GET 把工具入参 params 拼成查询串，POST 把 params 浅合并到
 * 默认请求体。鉴权由站点自己声明，发请求前加上——apiKey 按站点声明的头名放
 * （缺省 `Authorization: Bearer`），oauth 固定 `Authorization: Bearer`。统一 30 秒超时，
 * 支持父级取消；非 2xx / 超时 / 网络错误返回 failed，错误文本里的密钥明文打码。
 *
 * @module domain/manager/website/website-request.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, type AbortReason, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { Guards } from "@/api/common/util/guards.js";
import { DUCKDUCKGO_SITE_ID } from "@/api/model/website/website-site.js";
import type { WebsiteSiteDto } from "@/api/model/website/website-site.dto.js";
import { WebsiteSiteValidator } from "@/internal/domain/component/website/website-site.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

const WEBSITE_REQUEST_TIMEOUT_MS = 30_000;

export class WebsiteRequestManager extends BaseManager {
    protected readonly row = "websiteRequestManager";

    private get websiteOauthManager() { return this.container.get("websiteOauthManager"); }
    private get oauthManager() { return this.container.get("oauthManager"); }
    private get secretManager() { return this.container.get("secretManager"); }
    private get duckduckgoManager() { return this.container.get("duckduckgoManager"); }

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

        const execute = async (): Promise<Outcome<string>> => {
            try {
                // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                if (cancelReason != null) {
                    return new Cancelled(cancelReason);
                }
                const label = site.displayName.length > 0 ? site.displayName : site.id;
                let authHeader: { readonly name: string; readonly value: string } | null = null;
                if (site.authType === "apiKey") {
                    // nm-style: keep-branch — 三种鉴权方式各自的前置检查：错误提前收尾，保持三条分支平铺。
                    if (!site.hasApiKey || site.config.apiKeyRef == null) {
                        return new Failed(WebsiteSiteValidator.failed(`${label} requires an API key but none is configured`));
                    }
                    const found = await this.secretManager.queryByRef(site.config.apiKeyRef);
                    if (!found.ok) {
                        return new Failed(found.error);
                    }
                    if (found.value == null) {
                        return new Failed(WebsiteSiteValidator.failed(`${label} requires an API key but none is configured`));
                    }
                    const authName = site.config.apiKeyHeader ?? "Authorization";
                    authHeader = { name: authName, value: authName === "Authorization" ? `Bearer ${found.value}` : found.value };
                } else if (site.authType === "oauth") {
                    const host = await this.websiteOauthManager.oauthHost(site.id);
                    if (!host.ok) {
                        return new Failed(host.error);
                    }
                    const token = await this.oauthManager.accessToken(host.value);
                    if (!token.ok) {
                        return new Failed(token.error);
                    }
                    if (token.value == null) {
                        return new Failed(WebsiteSiteValidator.failed(`${label} is not authorized yet`));
                    }
                    authHeader = { name: "Authorization", value: `Bearer ${token.value}` };
                }
                // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                if (cancelReason != null) {
                    return new Cancelled(cancelReason);
                }
                const secret = authHeader?.value;
                const request = site.request;
                let requestUrl = request.url;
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

                const headers: Record<string, string> = { ...request.headers };
                if (authHeader != null) {
                    headers[authHeader.name] = authHeader.value;
                }

                let bodyText: string | undefined;
                if (request.method === "POST") {
                    const merged: Record<string, unknown> = {};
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
                        Object.assign(merged, rawBody);
                    }
                    Object.assign(merged, params);
                    bodyText = JSON.stringify(merged);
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
        };
        const result = execute();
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
