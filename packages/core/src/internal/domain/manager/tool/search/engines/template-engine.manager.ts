/**
 * 模板搜索执行器（SPEC web-search-curl v2 透传改造，全仓唯一的模板求值实现）。
 *
 * 流程：占位符替换（URL 仅 `{{query}}` 百分号编码；headers 原样内插；defaultBody 先
 * JSON.parse 再结构化遍历字符串值，整值 `"{{count}}"` 替换为 number，不做文本级
 * 替换——query 含引号/反斜杠天然安全）→ GET 用 URLSearchParams 合并 params
 * （追加/覆盖同名 query 参数）、POST 浅合并 `{ ...替换后 defaultBody, ...params }`
 * （同名以 params 为准；两者均空 → POST `{}`）→ fetch（统一 30s AbortController
 * 超时）→ 非 2xx 走 apiErrorMessage（body 前 300 字符 + redactSecret 脱敏）
 * → JSON parse → 递归提取**最长的对象数组**（全部元素为 object 的数组，平局取
 * 先出现；空数组 = 成功空结果）→ 50KB 预算内 JSON.stringify 截断为文本回流。
 *
 * 链降级判据（v2 §2 坍缩三条）：HTTP 非 2xx / 超时与网络错 / **响应无对象数组**。
 * 最后一条天然涵盖 bocha「HTTP 200 + body code 401」类业务码失败——失败响应里没有
 * 结果数组；抛错时错误文案附带整响应 JSON 的脱敏摘录（截断口径与 HTTP 错误一致），
 * 供 agent / 用户诊断引擎侧失败原因。2xx 且提取到数组 = 成功（数组短 / 空不降级，
 * agent 自己面对）。
 *
 * 错误通道（SPEC §4）：占位符替换这类纯转换返回 Result（`substitutePlaceholders`），
 * 由本适配器在 fetch 前统一 `if (!result.ok) throw result.error` 转进引擎错误通道；
 * 其余沿用四适配器先例 throw `failed`（TOOL_SEARCH_FAILED）/
 * `timeoutError`——search-tool 的 run 循环是 catch 边界（catch 收 failureLines
 * 进串行降级）。错误文案里的引擎标识统一用 `template.name` 显示名（不用裸 engine id；
 * 响应负载 `engine` 字段仍是 engine id）。模板校验错误码
 * TOOL_SEARCH_TEMPLATE_INVALID 属于保存路径，与本执行器无关。
 *
 * @module domain/manager/tool/search/engines/template-engine
 */

import { TransportRegistry } from "@/api/driver/transport.js";
import { Encoding } from "@/api/common/util/encoding.js";
import { Guards } from "@/api/common/util/guards.js";
import { TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SearchEngineValidator, SEARCH_TEMPLATE_PLACEHOLDER_PATTERN, type FetchFn, type ResolvedEngineConfig, type SearchResponse, type SearchToolOptions, type ToolParams } from "../../../../component/tool/search/search-engine.validator.js";
import type { SearchEngineTemplate } from "@/api/model/search/search-engine-template.js";

/** 占位符运行期取值：只有模板真的引用时才要求有值（未引用的可缺省）。 */
interface TemplatePlaceholderValues {
    readonly query: string;
    readonly count: number;
    readonly apiKey?: string;
    readonly baseUrl?: string;
}

/** 模板引擎统一超时（毫秒）：全部模板共用 30s（AbortController + setTimeout，RN/Hermes 兼容）。 */
const TEMPLATE_ENGINE_TIMEOUT_MS = 30_000;

/** 提取文本超预算时追加的截断标注（文本不再保证是合法 JSON，标注让 agent 知情）。 */
const TRUNCATION_MARKER = `\n…[结果超 ${TOOL_OUTPUT_MAX_BYTES} 字节预算已截断]`;

/** body 字符串值归一：整值 `"{{count}}"` 直取数值，其余走占位符替换（headers 内插口径；displayName 进错误文案）。 */
const bodyValue = (value: string, numResults: number, values: TemplatePlaceholderValues, displayName: string): Result<string | number, AppError> => {
    if (value === "{{count}}") { 
        return Result.ok(numResults);
    }
    return TemplateEngine.substitutePlaceholders(value, values, displayName, false);
};

/** {@link TemplateEngine.run} 入参：模板与链解析配置成对（template 恒等 resolved.template），query/options/params 为工具层求值输入。 */
type TemplateEngineRunParams = {
    /** 模板（由 resolveEngineChain 携带，链解析是全仓唯一查模板点）。 */
    readonly template: SearchEngineTemplate;
    /** 链解析结果：引擎 id、凭据（apiKey / baseUrl）与模板成对注入。 */
    readonly resolved: ResolvedEngineConfig;
    /** 搜索词：`{{query}}` 占位符取值，URL 透传时百分号编码。 */
    readonly query: string;
    /** 工具层选项（maxResults → 结果条数 clamp）。 */
    readonly options: SearchToolOptions;
    /** 工具层自由 JSON，原样透传引擎方言字段（GET 并入 query string、POST 浅合并覆盖 defaultBody）。 */
    readonly params: ToolParams;
    /** 回合取消信号：已 abort 不发起请求，在途请求同步 abort。 */
    readonly signal?: AbortSignal;
};

export const TemplateEngine = {
    /**
   * 网络传输取件：走已登记的网络传输驱动，未登记回落运行环境自带的全局
   * fetch（driver-system A.1 非流式兜底定式）。
   */
    get fetch(): FetchFn {
        return TransportRegistry.get()?.fetch ?? globalThis.fetch;
    },

    /**
   * 占位符内插：URL 传 encodeQuery（仅 `{{query}}` 百分号编码），headers/defaultBody 原样；
   * displayName（template.name）进错误文案。引用缺值或未知占位符返回 Result.err
   * （纯转换不 throw，调用方统一转进引擎错误通道）。
   */
    substitutePlaceholders(text: string, values: TemplatePlaceholderValues, displayName: string, encodeQuery: boolean): Result<string, AppError<"TOOL_SEARCH_FAILED">> {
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
    },

    /**
   * 按模板发起一次搜索（单引擎请求；串行降级 / 120s 预算 / 50KB 落盘在 search-tool）。
   *
   * `template` 恒等 `resolved.template`（模板由 resolveEngineChain 携带，链解析是全仓
   * 唯一查模板点），分开传只为调用点可读。params 是工具层自由 JSON，原样透传引擎方言
   * 字段（GET 并入 query string、POST 浅合并覆盖 defaultBody 同名键）。成功返回
   * `results` 为提取结果的 JSON 文本（最长对象数组；50KB 预算内截断）。
   *
   * 已知失败走返回值通道（四期门⑦）：引擎失败（含超时与 fetch 故障，
   * timeoutError 统一收 TOOL_SEARCH_FAILED）沿 `Result.err` 回来，
   * search-tool 逐引擎收编降级。
   */
    async run(p: TemplateEngineRunParams): Promise<Result<SearchResponse, AppError>> {
        const { template, resolved, query, options, params, signal } = p;
        // 父 signal 已 abort（取消先于请求）：直接取消、不发起请求——已 aborted 的
        // signal 再注册监听器不会补发回调（WHATWG 语义），不早退会空挂满 30s 超时
        //（照 curl-tool / tool-runner 的取消早退先例）。
        if (signal?.aborted === true) {
            return Result.err(new AppError("TOOL_CANCELLED", {toolName: template.name}));
        }
        const engine = resolved.engine;
        const numResults = SearchEngineValidator.normalizeMaxResults(options.maxResults);
        const values: TemplatePlaceholderValues = {
            query,
            count: numResults,
            apiKey: resolved.apiKey,
            baseUrl: resolved.baseUrl,
        };
        // 占位符替换 / body 字符串值归一：失败一律在 fetch 前收 Result.err（search-tool run 的降级判别收口）。
        const urlResult = TemplateEngine.substitutePlaceholders(template.url, values, template.name, true);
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
            const substituted = TemplateEngine.substitutePlaceholders(headerValue, values, template.name, false);
            if (!substituted.ok) {
                return Result.err(substituted.error);
            }
            headers[headerName] = substituted.value;
        }

        let bodyText: string | undefined;
        if (template.method === "POST") {
            let parsedDefaultBody: Record<string, unknown> = {};
            if (template.defaultBody != null) {
                let parsedBody: unknown;
                try {
                    parsedBody = JSON.parse(template.defaultBody);
                } catch {
                    return Result.err(SearchEngineValidator.failed(`${template.name} template defaultBody is not valid JSON`));
                }
                if (!Guards.isRecord(parsedBody)) {
                    return Result.err(SearchEngineValidator.failed(`${template.name} template defaultBody must be a JSON object`));
                }
                const pending: unknown[] = [parsedBody];
                while (pending.length > 0) {
                    const node = pending.pop();
                    if (Array.isArray(node)) {
                        for (let index = 0; index < node.length; index += 1) {
                            const value: unknown = node[index];
                            if (typeof value === "string") {
                                const substituted = bodyValue(value, numResults, values, template.name);
                                if (!substituted.ok) {
                                    return Result.err(substituted.error);
                                }
                                node[index] = substituted.value;
                            } else { 
                                pending.push(value);
                            }
                        }
                        continue;
                    }
                    if (!Guards.isRecord(node)) {
                        continue;
                    }
                    for (const [key, value] of Object.entries(node)) {
                        if (typeof value === "string") {
                            const substituted = bodyValue(value, numResults, values, template.name);
                            if (!substituted.ok) {
                                return Result.err(substituted.error);
                            }
                            node[key] = substituted.value;
                        } else { 
                            pending.push(value);
                        }
                    }
                }
                parsedDefaultBody = parsedBody;
            }
            bodyText = JSON.stringify({ ...parsedDefaultBody, ...params });
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TEMPLATE_ENGINE_TIMEOUT_MS);
        // nm-style: keep-local — add/removeEventListener 必须同一 listener 引用（生命周期不变量），内联会丢移除句柄。
        // parentAborted 标志：函数顶部预检已把 signal?.aborted === true 收窄掉，
        // 在途取消判据改走监听器置位（let + 闭包写值不受属性收窄影响），且精确区分
        // 父级取消与 30s 计时器 abort。
        let parentAborted = false;
        // nm-style: keep-closure — add/removeEventListener 同引用不变量 + parentAborted 在途取消标志由监听器置位（let+闭包写值不受属性收窄影响），与 duckduckgo 同构。
        const onParentAbort = () => {
            parentAborted = true;
            controller.abort();
        };
        // 父级取消（用户点停止 / 回合中断）立即 aborts 在途请求，别让 fetch 挂满超时。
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
                // 父级取消 → TOOL_CANCELLED 控制流码；其余 aborted 是 30s 计时器触发，
                // timeoutError 保留超时失败语义（search-tool 的 catch 是降级边界，
                // 取消靠 search-tool 重判 signal 终止链降级）。
                if (parentAborted) {
                    return Result.err(new AppError("TOOL_CANCELLED", {toolName: template.name}));
                }
                // 超时 / fetch 故障统一收 Result.err（timeoutError 产 TOOL_SEARCH_FAILED，message 原文保留）。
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

            // 递归提取最长的「对象数组」（全部元素为 object 才算候选；空数组也算命中 =
            // 成功空结果）：显式栈做深度先序遍历（子节点倒序入栈，数组按元素序、对象按
            // 键插入序），长度严格更长才替换，平局保留先出现；string[] 等非对象数组不算。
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
            // 响应无对象数组：链降级失败（涵盖 bocha 业务码失败——失败响应里没有结果数组）。
            // 摘录整响应 JSON（脱敏后截 300 字符，口径同 HTTP 错误）供诊断引擎侧失败原因。
            if (items == null) {
                return Result.err(SearchEngineValidator.failed(`${template.name} API returned no results array: ${SearchEngineValidator.redactSecret(responseText, resolved.apiKey).slice(0, 300)}`));
            }
            // 提取文本按工具输出既有 50KB 字节预算截断：预算内原样透传；超预算逐码点累计
            //（不劈开多字节字符）切片，尾部追加截断标注（文本不再保证是合法 JSON，标注让 agent 知情）。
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
