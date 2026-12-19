/**
 * 模板搜索引擎执行器：按 `SearchEngineTemplate` 组装请求、解析响应并回流结果。
 *
 * 流程：占位符替换（URL 里的 {{query}} 百分号编码，headers 原样内插；defaultBody 先
 * JSON.parse 再结构化遍历字符串值，整值 "{{count}}" 替换为 number）→ GET 用
 * URLSearchParams 合并 params，POST 浅合并 `{ ...替换后 defaultBody, ...params }` →
 * fetch（统一 30s 超时，支持父级取消）→ 非 2xx / JSON 解析失败 / 超时 / 网络错误返回
 * Result.err → 递归提取最长的对象数组（元素全为对象；空数组也算成功）→ 超过 50KB 字节
 * 预算时按 UTF-8 字节截断并附截断标注。响应没有对象数组按引擎失败处理。
 */

import { TransportRegistry } from "@/api/driver/transport.js";
import { Encoding } from "@/api/common/util/encoding.js";
import { Guards } from "@/api/common/util/guards.js";
import { TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SearchEngineValidator, SEARCH_TEMPLATE_PLACEHOLDER_PATTERN, type FetchFn, type ResolvedEngineConfig, type SearchResponse, type SearchToolOptions, type ToolParams } from "../../../../component/tool/search/search-engine.validator.js";
import type { SearchEngineTemplate } from "@/api/model/search/search-engine-template.js";

/** 占位符运行期取值：只有模板真的引用时才要求有值。 */
interface TemplatePlaceholderValues {
    readonly query: string;
    readonly count: number;
    readonly apiKey?: string;
    readonly baseUrl?: string;
}

const TEMPLATE_ENGINE_TIMEOUT_MS = 30_000;
const TRUNCATION_MARKER = `\n…[结果超 ${TOOL_OUTPUT_MAX_BYTES} 字节预算已截断]`;

/** {@link TemplateEngine.run} 入参。 */
type TemplateEngineRunParams = {
    readonly template: SearchEngineTemplate;
    readonly resolved: ResolvedEngineConfig;
    readonly query: string;
    readonly options: SearchToolOptions;
    readonly params: ToolParams;
    readonly signal?: AbortSignal;
};

/** 占位符内插：URL 传 encodeQuery（只编码 {{query}}），headers/defaultBody 原样；引用缺值或未知占位符返回 Result.err。 */
function substitutePlaceholders(text: string, values: TemplatePlaceholderValues, displayName: string, encodeQuery: boolean): Result<string, AppError> {
    const replacements: Record<string, string> = {
        query: encodeQuery ? encodeURIComponent(values.query) : values.query,
        count: String(values.count),
    };
    if (values.apiKey != null && values.apiKey.length > 0) {
        replacements.apiKey = values.apiKey;
    }
    if (values.baseUrl != null && values.baseUrl.length > 0) {
        replacements.baseUrl = values.baseUrl;
    }
    for (const match of text.matchAll(SEARCH_TEMPLATE_PLACEHOLDER_PATTERN)) {
        const name = match[1] ?? "";
        if (replacements[name] != null) {
            continue;
        }
        if (name === "apiKey") {
            return Result.err(SearchEngineValidator.failed(`${displayName} template requires {{apiKey}} but no key is configured`));
        }
        if (name === "baseUrl") {
            return Result.err(SearchEngineValidator.failed(`${displayName} template requires {{baseUrl}} but no base URL is configured`));
        }
        return Result.err(SearchEngineValidator.failed(`${displayName} template contains unknown placeholder {{${name}}}`));
    }
    return Result.ok(text.replace(SEARCH_TEMPLATE_PLACEHOLDER_PATTERN, (_token, placeholder: string) => replacements[placeholder] ?? ""));
}

export const TemplateEngine = {
    /** 网络传输取件：走已登记的传输驱动，未登记回落全局 fetch。 */
    get fetch(): FetchFn {
        return TransportRegistry.get()?.fetch ?? globalThis.fetch;
    },

    /** 按模板发起一次搜索；失败沿 Result.err 返回供串行链降级。 */
    async run(p: TemplateEngineRunParams): Promise<Result<SearchResponse, AppError>> {
        const { template, resolved, query, options, params, signal } = p;
        if (signal?.aborted === true) {
            return Result.err(new AppError("TOOL_CANCELLED", { toolName: template.name }));
        }
        const engine = resolved.engine;
        const numResults = SearchEngineValidator.normalizeMaxResults(options.maxResults);
        const values: TemplatePlaceholderValues = {
            query,
            count: numResults,
            apiKey: resolved.apiKey,
            baseUrl: resolved.baseUrl,
        };
        const urlResult = substitutePlaceholders(template.url, values, template.name, true);
        if (!urlResult.ok) {
            return Result.err(urlResult.error);
        }
        let requestUrl = urlResult.value;
        if (template.method === "GET") {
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
                return Result.err(SearchEngineValidator.failed(`${template.name} template URL is invalid: ${SearchEngineValidator.redactSecret(detail, resolved.apiKey)}`));
            }
        }

        const headers: Record<string, string> = {};
        for (const [headerName, headerValue] of Object.entries(template.headers)) {
            const substituted = substitutePlaceholders(headerValue, values, template.name, false);
            if (!substituted.ok) {
                return Result.err(substituted.error);
            }
            headers[headerName] = substituted.value;
        }

        let bodyText: string | undefined;
        if (template.method === "POST") {
            let parsedDefaultBody: Record<string, unknown> = {};
            if (template.defaultBody != null) {
                let rawBody: unknown;
                try {
                    rawBody = JSON.parse(template.defaultBody);
                } catch {
                    return Result.err(SearchEngineValidator.failed(`${template.name} template defaultBody is not valid JSON`));
                }
                if (!Guards.isRecord(rawBody)) {
                    return Result.err(SearchEngineValidator.failed(`${template.name} template defaultBody must be a JSON object`));
                }
                const pending: unknown[] = [rawBody];
                while (pending.length > 0) {
                    const node = pending.pop();
                    if (Array.isArray(node)) {
                        for (let index = 0; index < node.length; index += 1) {
                            const value: unknown = node[index];
                            if (typeof value !== "string") {
                                pending.push(value);
                                continue;
                            }
                            if (value === "{{count}}") {
                                node[index] = numResults;
                                continue;
                            }
                            const substituted = substitutePlaceholders(value, values, template.name, false);
                            if (!substituted.ok) {
                                return Result.err(substituted.error);
                            }
                            node[index] = substituted.value;
                        }
                        continue;
                    }
                    if (!Guards.isRecord(node)) {
                        continue;
                    }
                    for (const [key, value] of Object.entries(node)) {
                        if (typeof value !== "string") {
                            pending.push(value);
                            continue;
                        }
                        if (value === "{{count}}") {
                            node[key] = numResults;
                            continue;
                        }
                        const substituted = substitutePlaceholders(value, values, template.name, false);
                        if (!substituted.ok) {
                            return Result.err(substituted.error);
                        }
                        node[key] = substituted.value;
                    }
                }
                parsedDefaultBody = rawBody;
            }
            bodyText = JSON.stringify({ ...parsedDefaultBody, ...params });
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TEMPLATE_ENGINE_TIMEOUT_MS);
        let parentAborted = false;
        const onParentAbort = () => {
            parentAborted = true;
            controller.abort();
        };
        signal?.addEventListener("abort", onParentAbort, { once: true });
        try {
            let response: Response;
            try {
                const init: RequestInit = {
                    method: template.method,
                    headers,
                    signal: controller.signal,
                    ...(bodyText == null ? {} : { body: bodyText }),
                };
                response = await TemplateEngine.fetch(requestUrl, init);
            } catch (e) {
                if (parentAborted) {
                    return Result.err(new AppError("TOOL_CANCELLED", { toolName: template.name }));
                }
                return Result.err(SearchEngineValidator.timeoutError(e, controller.signal.aborted, template.name, TEMPLATE_ENGINE_TIMEOUT_MS));
            }

            if (!response.ok) {
                return Result.err(SearchEngineValidator.failed(SearchEngineValidator.apiErrorMessage(template.name, response.status, await response.text(), resolved.apiKey)));
            }

            const responseText = await response.text();
            let raw: unknown;
            try {
                raw = JSON.parse(responseText);
            } catch (e) {
                const detail = e instanceof Error ? e.message : String(e);
                return Result.err(SearchEngineValidator.failed(`${template.name} API returned invalid JSON: ${SearchEngineValidator.redactSecret(detail, resolved.apiKey)}`));
            }

            // 深度优先找最长的对象数组（全部元素为 object 才算候选；空数组也算命中）；
            // 长度严格更长才替换，平局保留先出现的。
            let items: readonly unknown[] | undefined;
            const pending: unknown[] = [raw];
            while (pending.length > 0) {
                const node: unknown = pending.pop();
                if (Array.isArray(node)) {
                    if (node.every((item) => Guards.isRecord(item)) && (items == null || node.length > items.length)) {
                        items = node;
                    }
                    for (let index = node.length - 1; index >= 0; index -= 1) {
                        pending.push(node[index]);
                    }
                    continue;
                }
                if (Guards.isRecord(node)) {
                    const children = Object.values(node);
                    for (let index = children.length - 1; index >= 0; index -= 1) {
                        pending.push(children[index]);
                    }
                }
            }
            if (items == null) {
                return Result.err(SearchEngineValidator.failed(`${template.name} API returned no results array: ${SearchEngineValidator.redactSecret(responseText, resolved.apiKey).slice(0, 300)}`));
            }
            const fullText = JSON.stringify(items);
            if (Encoding.utf8ByteLength(fullText) <= TOOL_OUTPUT_MAX_BYTES) {
                return Result.ok({ engine, results: fullText });
            }
            let used = 0;
            let end = 0;
            for (const char of fullText) {
                const size = Encoding.utf8ByteLength(char);
                if (used + size > TOOL_OUTPUT_MAX_BYTES) {
                    break;
                }
                used += size;
                end += char.length;
            }
            return Result.ok({ engine, results: fullText.slice(0, end) + TRUNCATION_MARKER });
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener("abort", onParentAbort);
        }
    },
} as const;
