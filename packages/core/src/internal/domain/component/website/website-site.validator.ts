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
import { WEBSITE_ID_PATTERN, type WebsiteAuthType } from "@/api/model/website/website-site.js";
import type { WebsiteRequest } from "@/api/model/website/website-request.js";
import type { WebsiteChanges, WebsiteSite } from "@/api/model/website/website-site.js";

const AUTH_TYPES: readonly WebsiteAuthType[] = ["none", "apiKey", "oauth"];
const TEMPLATE_PLACEHOLDERS: readonly string[] = ["apiKey", "accessToken"];
/** 占位符 token 扫描正则（带 g：只给 replace / matchAll 用；两者都会归零 lastIndex）。 */
export const WEBSITE_REQUEST_PLACEHOLDER_PATTERN = /\{\{([^{}]*)\}\}/g;
/** 占位符存在性判定（非全局变体，供 `test` 用）。 */
const TEMPLATE_PLACEHOLDER_PROBE = /\{\{[^{}]*\}\}/;
/** 头名字符集（RFC 7230 tchar，与 curl 导入 / 旧模板校验同口径）。 */
const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/;
/** URL 校验用占位符示例值（替换后才能对模板串做 `new URL()`）。 */
const PLACEHOLDER_EXAMPLES: Readonly<Record<string, string>> = {
    apiKey: "example-api-key",
    accessToken: "example-access-token",
};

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
    /** 返回文本里第一个不在白名单内的占位符名字（无则 null）。 */
    unknownPlaceholderIn(text: string): string | null {
        for (const match of text.matchAll(WEBSITE_REQUEST_PLACEHOLDER_PATTERN)) {
            const name = match[1] ?? "";
            if (!TEMPLATE_PLACEHOLDERS.includes(name)) return name;
        }
        return null;
    },

    /**
     * 校验并归一化请求模板：method ∈ GET/POST；url 为合法 http(s)（先替换占位符再试
     * `new URL()`）；headers 头名合法且值为字符串；defaultBody 可选且须为合法 JSON 对象
     * 文本（键不含占位符）；GET 不得带 defaultBody；url / headers / defaultBody / paramHint
     * 不得含明文密钥。返回新对象，不回填未知键。
     */
    validateRequest(raw: unknown): Result<WebsiteRequest, AppError> {
        if (!Guards.isRecord(raw)) return invalidTemplate("expected an object");

        const method = raw.method;
        if (method !== "GET" && method !== "POST") return invalidTemplate("method must be GET or POST");

        const url = typeof raw.url === "string" ? raw.url.trim() : "";
        if (url.length === 0) return invalidTemplate("url is required");
        const unknownUrlPlaceholder = WebsiteSiteValidator.unknownPlaceholderIn(url);
        if (unknownUrlPlaceholder != null) return invalidTemplate(`url contains unknown placeholder {{${unknownUrlPlaceholder}}}`);
        try {
            const probe = new URL(url.replace(WEBSITE_REQUEST_PLACEHOLDER_PATTERN, (token, placeholder: string) => PLACEHOLDER_EXAMPLES[placeholder] ?? token));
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
            const unknownHeaderPlaceholder = WebsiteSiteValidator.unknownPlaceholderIn(headerValue);
            if (unknownHeaderPlaceholder != null) return invalidTemplate(`header ${headerName} contains unknown placeholder {{${unknownHeaderPlaceholder}}}`);
            headers[headerName] = headerValue;
        }

        let defaultBody: string | undefined;
        if (raw.defaultBody != null) {
            if (typeof raw.defaultBody !== "string") return invalidTemplate("defaultBody must be JSON text");
            const text = raw.defaultBody.trim();
            if (text.length > 0) {
                const unknownBodyPlaceholder = WebsiteSiteValidator.unknownPlaceholderIn(text);
                if (unknownBodyPlaceholder != null) return invalidTemplate(`defaultBody contains unknown placeholder {{${unknownBodyPlaceholder}}}`);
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
                            if (TEMPLATE_PLACEHOLDER_PROBE.test(key)) return invalidTemplate(`defaultBody key ${key} must not contain a placeholder`);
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
        return Result.ok(undefined);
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
            return Result.ok(undefined);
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
