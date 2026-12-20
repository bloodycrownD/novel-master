/**
 * 网站站点定义校验：请求模板（method / url / headers / defaultBody / 占位符 /
 * 明文密钥检测）、站点编号、鉴权方式与改行校验。
 *
 * @module domain/component/website/website-site.validator
 */

import { Guards } from "@/api/common/util/guards.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CurlImportParser } from "./curl-import.parser.js";
import { WEBSITE_ID_PATTERN, type WebsiteAuthType, type WebsiteConfig } from "@/api/model/website/website-site.js";
import type { WebsiteRequest } from "@/api/model/website/website-request.js";
import type { WebsiteChanges, WebsiteSite } from "@/api/model/website/website-site.js";

const AUTH_TYPES: readonly WebsiteAuthType[] = ["none", "apiKey", "oauth"];
/** 模板里不许出现占位符：鉴权头由站点声明、发请求时加，参数经入参透传。 */
const PLACEHOLDER_PROBE = /\{\{[^{}]*\}\}/;
/** 头名字符集（RFC 7230 tchar，与 curl 导入 / 旧模板校验同口径）。 */
const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/;

/** 模板校验失败（`TOOL_WEBSITE_TEMPLATE_INVALID`，key `error.tool.website_template_invalid`）。 */
const invalidTemplate = (reason: string): Result<never, AppError> =>
    Result.err(new AppError("TOOL_WEBSITE_TEMPLATE_INVALID", { descriptor: { key: "error.tool.website_template_invalid", params: { reason } } }));

/** 明文密钥命中（`TOOL_WEBSITE_TEMPLATE_INVALID`，descriptor key `error.tool.website_secret_detected`）。 */
const secretDetected = (field: string): AppError =>
    new AppError("TOOL_WEBSITE_TEMPLATE_INVALID", { descriptor: { key: "error.tool.website_secret_detected", params: { field } } });

/** 站点参数不合法（`TOOL_WEBSITE_INVALID_ARGUMENT`，descriptor key `error.tool.website_invalid_argument`）。 */
const invalidArgument = (reason: string): AppError =>
    new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_invalid_argument", params: { reason } } });

export const WebsiteSiteValidator = {
    /** 站点不存在（`TOOL_WEBSITE_INVALID_ARGUMENT`，descriptor key `error.tool.website_site_not_found`）。 */
    siteNotFound(siteId: string): AppError {
        return new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_site_not_found", params: { site: siteId } } });
    },

    /** 对鉴权方式不是 API Key 的站点写 / 清密钥的报错。 */
    apiKeyNotApplicable(siteId: string): AppError {
        return new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_api_key_not_applicable", params: { site: siteId } } });
    },

    /** 按鉴权方式只留匹配的凭证：apiKeyRef 只在 apiKey 下保留，oauth 只在 oauth 下保留；apiKeyHeader 始终保留。 */
    configForAuth(authType: WebsiteAuthType, base: WebsiteConfig): WebsiteConfig {
        return {
            ...(base.apiKeyHeader != null ? { apiKeyHeader: base.apiKeyHeader } : {}),
            ...(authType === "apiKey" && base.apiKeyRef != null ? { apiKeyRef: base.apiKeyRef } : {}),
            ...(authType === "oauth" && base.oauth != null ? { oauth: base.oauth } : {}),
        };
    },

    /** API Key 请求头名：不传即用缺省的 Authorization；传了必须是合法的 HTTP 头名。 */
    validateApiKeyHeader(header: string | undefined): Result<void, AppError> {
        // nm-style: keep-branch — 没传就是缺省头，直接放行；校验主体放后面。
        if (header == null) return Result.ok(undefined);
        const trimmed = header.trim();
        if (trimmed.length === 0 || !HEADER_NAME_PATTERN.test(trimmed)) return Result.err(invalidArgument("API Key 请求头名必须是合法的 HTTP 头名"));
        return Result.ok(undefined);
    },

    /**
     * 校验并归一化请求模板：method ∈ GET/POST；url 为合法 http(s)；headers 头名合法且值为
     * 字符串；defaultBody 可选且须为合法 JSON 对象文本；三者都不许带占位符；GET 不得带
     * defaultBody；url / headers / defaultBody / paramHint 不得含明文密钥。返回新对象，不回填未知键。
     */
    validateRequest(raw: unknown): Result<WebsiteRequest, AppError> {
        if (!Guards.isRecord(raw)) return invalidTemplate("expected an object");

        const method = raw.method;
        if (method !== "GET" && method !== "POST") return invalidTemplate("method must be GET or POST");

        const url = typeof raw.url === "string" ? raw.url.trim() : "";
        if (url.length === 0) return invalidTemplate("url is required");
        if (PLACEHOLDER_PROBE.test(url)) return invalidTemplate("url must not contain placeholders");
        try {
            const probe = new URL(url);
            if (probe.protocol !== "http:" && probe.protocol !== "https:") return invalidTemplate("url must use http or https");
        } catch {
            return invalidTemplate("url must be a valid http(s) URL");
        }

        if (!Guards.isRecord(raw.headers)) return invalidTemplate("headers must be an object of string values");
        const headers: Record<string, string> = {};
        for (const [headerName, headerValue] of Object.entries(raw.headers)) {
            if (headerName.length === 0) return invalidTemplate("header name must not be empty");
            if (!HEADER_NAME_PATTERN.test(headerName)) return invalidTemplate(`header ${headerName} must be a valid HTTP token`);
            if (typeof headerValue !== "string") return invalidTemplate(`header ${headerName} must be a string`);
            if (PLACEHOLDER_PROBE.test(headerValue)) return invalidTemplate(`header ${headerName} must not contain placeholders`);
            headers[headerName] = headerValue;
        }

        let defaultBody: string | undefined;
        if (raw.defaultBody != null) {
            if (typeof raw.defaultBody !== "string") return invalidTemplate("defaultBody must be JSON text");
            const text = raw.defaultBody.trim();
            if (text.length > 0) {
                if (PLACEHOLDER_PROBE.test(text)) return invalidTemplate("defaultBody must not contain placeholders");
                let parsedBody: unknown;
                try {
                    parsedBody = JSON.parse(text);
                } catch {
                    return invalidTemplate("defaultBody must be valid JSON");
                }
                if (!Guards.isRecord(parsedBody)) return invalidTemplate("defaultBody must be a JSON object");
                const pending: unknown[] = [parsedBody];
                while (pending.length > 0) {
                    const node = pending.pop();
                    if (Array.isArray(node)) {
                        pending.push(...node);
                        continue;
                    }
                    if (Guards.isRecord(node)) {
                        for (const key of Object.keys(node)) {
                            if (PLACEHOLDER_PROBE.test(key)) return invalidTemplate(`defaultBody key ${key} must not contain a placeholder`);
                        }
                        pending.push(...Object.values(node));
                    }
                }
                defaultBody = text;
            }
        }
        if (method === "GET" && defaultBody != null) return invalidTemplate("defaultBody is not allowed for GET");

        if (typeof raw.paramHint !== "string") return invalidTemplate("paramHint must be a string");
        const paramHint = raw.paramHint.trim();

        const secretFields = [
            { field: "url", text: url },
            { field: "defaultBody", text: defaultBody ?? "" },
            { field: "paramHint", text: paramHint },
            ...Object.entries(headers).map(([headerName, headerValue]) => ({
                field: `headers.${headerName}`,
                text: `${headerName}: ${headerValue}`,
            })),
        ];
        for (const { field, text } of secretFields) {
            if (CurlImportParser.findPlaintextSecrets(text).length > 0) return Result.err(secretDetected(field));
        }

        return Result.ok({
            method,
            url,
            headers,
            ...(defaultBody == null ? {} : { defaultBody }),
            paramHint,
        });
    },

    /** 新建一行前的校验：编号规则 + 鉴权方式 + 请求模板。 */
    validateSite(site: WebsiteSite): Result<void, AppError> {
        if (!WEBSITE_ID_PATTERN.test(site.id.trim())) {
            return Result.err(invalidArgument("站点编号只能使用英文字母、数字和下划线，且不能以连续或首尾下划线分隔"));
        }
        if (!AUTH_TYPES.includes(site.authType)) {
            return Result.err(invalidArgument("鉴权方式必须是 none / apiKey / oauth"));
        }
        const request = WebsiteSiteValidator.validateRequest(site.request);
        if (!request.ok) {
            return Result.err(request.error);
        }
        const header = WebsiteSiteValidator.validateApiKeyHeader(site.config.apiKeyHeader);
        return header.ok ? Result.ok(undefined) : Result.err(header.error);
    },

    /** 改一行前的校验：只校验传了的鉴权方式与请求模板。 */
    validateChanges(changes: WebsiteChanges): Result<void, AppError> {
        if (changes.authType === undefined || AUTH_TYPES.includes(changes.authType)) {
            if (changes.request !== undefined) {
                const request = WebsiteSiteValidator.validateRequest(changes.request);
                if (!request.ok) {
                    return Result.err(request.error);
                }
            }
            const header = changes.config == null ? Result.ok(undefined) : WebsiteSiteValidator.validateApiKeyHeader(changes.config.apiKeyHeader);
            return header.ok ? Result.ok(undefined) : Result.err(header.error);
        }
        return Result.err(invalidArgument("鉴权方式必须是 none / apiKey / oauth"));
    },

    /** 把文本中的明文密钥替换为 `***`。 */
    redactSecret(text: string, secret?: string): string {
        if (secret == null || secret.length === 0) return text;
        return text.split(secret).join("***");
    },

    /** 统一站点 HTTP 错误范式：body 先脱敏再截断 300 字符。 */
    apiErrorMessage(site: string, status: number, body: string, secret?: string): string {
        return `${site} API error ${status}: ${WebsiteSiteValidator.redactSecret(body, secret).slice(0, 300)}`;
    },

    /** 站点执行失败的统一 AppError（`TOOL_WEBSITE_FAILED`）。 */
    failed(message: string): AppError {
        return new AppError("TOOL_WEBSITE_FAILED", { detail: message });
    },

    /** 站点执行超时 / 网络错误统一映射。 */
    timeoutError(e: unknown, aborted: boolean, site: string, timeoutMs: number): AppError {
        if (aborted) {
            return WebsiteSiteValidator.failed(`${site} website timed out after ${timeoutMs}ms`);
        }
        return WebsiteSiteValidator.failed(e instanceof Error ? e.message : String(e));
    },
} as const;
