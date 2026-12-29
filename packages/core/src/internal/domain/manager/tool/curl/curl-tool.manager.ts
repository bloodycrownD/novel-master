import { Completed } from "@/api/common/errors/outcome.js";
/**
 * `curl` 工具：对 http/https URL 发起 HTTP 请求（GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS），
 * 支持自定义请求头与请求体，返回状态码、内容类型与响应正文。
 *
 * 双端同一份实现，走 `globalThis.fetch`（可经 `ctx.fetchFn` 注入）；超时用 AbortController
 * 覆盖 fetch 与正文读取全程；非 2xx 也是有效响应；content-length 超 10MB 不读正文；
 * 正文超过 50KB 时先尝试落盘会话 workplace/tmp（失败降级为字节截断）。
 */
import { Encoding } from "@/api/common/util/encoding.js";
import { Text } from "@/api/common/util/text.js";
import type { JsonSchemaIssue } from "@/api/model/tool/json-schema-issue.js";
import type { CurlToolContext } from "@/internal/domain/model/tool/tool-context.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { TOOL_OUTPUT_MAX_BYTES } from "../../../model/tool/tool-output-limits.js";
import type { Tool, ToolDefinition, ToolSchema } from "@/internal/domain/model/tool/tool.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";

/** 支持的 HTTP 方法（method 入参枚举来源）。 */
export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

/** 默认超时（秒）。 */
const CURL_DEFAULT_TIMEOUT_SECONDS = 30;

/** 超时上限（秒）：入参 timeout 的硬顶。 */
const CURL_MAX_TIMEOUT_SECONDS = 120;

/** content-length 预检上限：响应头声明超过此值时不读 body。 */
const CURL_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/** 自定义请求头条数上限。 */
const CURL_MAX_HEADERS = 16;

/** header 名合法字符集：字母 / 数字 / 连字符 / 下划线，长度 1-64（挡住 CRLF 注入）。 */
const HEADER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** 单条 header 值的字节上限。 */
const CURL_MAX_HEADER_VALUE_BYTES = 8 * 1024;

/** 请求体入参的字节上限（入参校验拒绝，超限不发请求）。 */
const CURL_MAX_REQUEST_BODY_BYTES = 1024 * 1024;

/** `curl` 工具输入。 */
export interface CurlToolInput {
    /** 目标 URL，仅支持 http/https 协议（schema 层白名单校验）。 */
    readonly url: string;
    /** HTTP 方法，默认 GET。 */
    readonly method?: (typeof HTTP_METHODS)[number];
    /** 自定义请求头（最多 16 条；名称防 CRLF 注入；单条值上限 8KB）。 */
    readonly headers?: Readonly<Record<string, string>>;
    /** 请求体（上限 1MB；GET/HEAD 不携带请求体）。 */
    readonly body?: string;
    /** 超时秒数，默认 30，上限 120。 */
    readonly timeout?: number;
}

/** `curl` 工具输出。 */
export interface CurlToolOutput {
    /** 规范化后的请求 URL。 */
    readonly url: string;
    /** 重定向后的最终 URL（response.url）；与请求 URL 相同时仍回填。 */
    readonly finalUrl: string;
    /** 实际使用的 HTTP 方法（回显入参，缺省 GET）。 */
    readonly method: string;
    readonly status: number;
    /** response.headers.get("content-type") ?? ""；缺省按空串返回。 */
    readonly contentType: string;
    /** 截断后的正文文本；非文本 Content-Type 时为占位说明。 */
    readonly body: string;
    /** 正文是否被截断（字节预算或 content-length 预检触发）。 */
    readonly truncated: boolean;
    /** 原始正文字节数（文本路径为解码后 UTF-8 口径，预检与非文本路径回填 content-length）。 */
    readonly originalBytes: number;
    /** 超预算落盘路径（仅正文超 50KB 落盘成功时存在）。 */
    readonly savedPath?: string;
    /** 超预算落盘说明（与 savedPath 成对出现）。 */
    readonly message?: string;
}

/** 入参声明（模型看到的参数定义与运行器校验用的是同一份）；schema 表达不了的规则在 `run` 入口校验。 */
export const CURL_INPUT_SCHEMA: ToolSchema = {
    type: "object",
    properties: {
        url: { type: "string", minLength: 1, description: "目标 URL，仅支持 http/https 协议" },
        method: { type: "string", enum: HTTP_METHODS, description: "HTTP 方法，默认 GET" },
        headers: { type: "object", additionalProperties: { type: "string" }, description: "可选自定义请求头（最多 16 条，单条值上限 8KB）" },
        body: { type: "string", description: "可选请求体（上限 1MB；GET/HEAD 不携带请求体）" },
        timeout: { type: "integer", minimum: 1, maximum: CURL_MAX_TIMEOUT_SECONDS, description: "超时秒数，默认 30，上限 120" },
    },
    required: ["url"],
};

/** 出参声明。 */
const CURL_OUTPUT_SCHEMA: ToolSchema = {
    type: "object",
    properties: {
        url: { type: "string", description: "规范化后的请求 URL" },
        finalUrl: { type: "string", description: "重定向后最终 URL（与请求 URL 相同时仍回填）" },
        method: { type: "string", description: "实际使用的 HTTP 方法（缺省 GET）" },
        status: { type: "number", description: "HTTP 状态码（非 2xx 也照常返回）" },
        contentType: { type: "string", description: "响应 content-type，缺省为空串" },
        body: { type: "string", description: "截断后的正文文本；非文本类型为占位说明" },
        truncated: { type: "boolean", description: "正文是否被截断" },
        originalBytes: { type: "number", description: "原始正文字节数（文本路径为解码后 UTF-8 口径，预检与非文本路径回填 content-length）" },
        savedPath: { type: "string", description: "超预算落盘路径：正文超 50KB 时全文保存到会话工作区 tmp/ 目录后回填（完整绝对路径）" },
        message: { type: "string", description: "超预算落盘说明（与 savedPath 成对出现）" },
    },
    required: ["url", "finalUrl", "method", "status", "contentType", "body", "truncated", "originalBytes"],
};


/** 非 `text/` 主类型里按文本处理的 subtype 关键字（与工具描述同口径）。 */
const TEXTUAL_CONTENT_TYPE_HINTS = ["json", "xml", "javascript", "svg", "yaml", "urlencoded"];

/** {@link curlPhaseError} 入参：两阶段 catch 现场快照。 */
type CurlPhaseErrorParams = {
    /** catch 到的原始错误（非 abort 时作 TOOL_FAILED.cause 透传）。 */
    readonly e: unknown;
    /** 本请求的超时控制器（signal.aborted 区分取消/超时路径）。 */
    readonly controller: AbortController;
    /** 父级回合取消信号（aborted 即取消，优先于超时判定）。 */
    readonly parentSignal: AbortSignal | undefined;
    /** 超时时长（毫秒，进超时错误文案）。 */
    readonly timeoutMs: number;
    /** 归一化目标 URL（进超时错误文案）。 */
    readonly normalizedUrl: string;
};

/**
 * fetch / text() 两阶段的错误统一映射：父级取消走 TOOL_CANCELLED，超时保留 TOOL_FAILED，
 * 其余错误包 TOOL_FAILED 原样透传 cause 给模型看。
 */
function curlPhaseError(p: CurlPhaseErrorParams): Result<never, AppError> {
    if (!p.controller.signal.aborted) {
        return Result.err(new AppError("TOOL_FAILED", { toolName: "curl", cause: p.e, detail: `Tool failed: curl` }));
    }
    if (p.parentSignal?.aborted === true) {
        return Result.err(new AppError("TOOL_CANCELLED", { toolName: "curl" }));
    }
    return Result.err(new AppError("TOOL_FAILED", { toolName: "curl", cause: new Error(`Request timed out after ${p.timeoutMs}ms: ${p.normalizedUrl}`), detail: `Tool failed: curl` }));
}

export class CurlTool extends BaseManager implements Tool<CurlToolInput, CurlToolOutput, CurlToolContext> {
    protected readonly row = "curlTool";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get overflowSink(): CoreSet["overflowSink"] { return this.container.get("overflowSink"); }

    readonly definition: ToolDefinition<CurlToolContext> = {
        name: "curl",
        description: () => `对 http/https URL 发起 HTTP 请求（对齐 curl 定位），支持自定义方法、请求头与请求体，返回状态码、内容类型与响应正文。适用于获取或提交网页、接口文档与 API 内容。

    入参：
    - url：目标 URL，仅支持 http/https 协议（file://、ftp://、data: 等会被拒绝）
    - method：HTTP 方法 GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS，默认 GET
    - headers：可选自定义请求头，最多 16 条（名称仅限字母/数字/连字符/下划线，单条值上限 8KB）
    - body：可选请求体，上限 1MB；GET/HEAD 不携带请求体；有 body 且未显式给 content-type 时默认 application/json
    - timeout：超时秒数，默认 30，上限 120

    结果格式：可读文本，非 JSON——第一行为「curl METHOD url」请求行（发生重定向时附「→ 最终 URL」），第二行为 Status 状态行（含 content-type），空行后是正文文本；正文超过 50KB 时自动保存到会话工作区 tmp/ 目录（可用 read 读取），空行后显示落盘路径。
    - status：HTTP 状态码（非 2xx 也照常返回，不会当作工具错误）。
    - body：响应正文；超过 50KB 时全文自动保存到会话工作区 tmp/ 目录并置 truncated=true、附 savedPath 与 message（body 为空串占位，可用 read 读取全文）；非文本类型返回占位说明。
    - finalUrl：重定向后的最终 URL。

    注意：无鉴权管理（需要时经 headers 自行携带 token）；网络错误或超时会返回可读错误。`,
        inputSchema: CURL_INPUT_SCHEMA,
        outputSchema: CURL_OUTPUT_SCHEMA,
    };

    run(input: CurlToolInput, ctx: CurlToolContext) {
        // 本工具自己的在途请求：abort() 按下控制器，在途的请求带着这个信号停下。
        const controller = new AbortController();
        return { result: this.executeCurl(input, ctx, controller.signal).then((value) => new Completed(value)), abort: () => controller.abort() };
    }

    // nm-style: keep-public — 工具的执行体：run 只负责把它包成在途请求，两者是同一个工具的两半，不是可内联的转手。
    private async executeCurl(input: CurlToolInput, ctx: CurlToolContext, signal: AbortSignal): Promise<Result<CurlToolOutput, AppError>> {
        // schema 表达不了的入参规则在这里拦：协议白名单、请求头数量 / 命名 / 换行 / 字节上限、请求体上限、GET/HEAD 不带 body。
        const method = input.method ?? "GET";
        const issues: JsonSchemaIssue[] = [];
        let parsed: URL | undefined;
        try {
            parsed = new URL(input.url);
        } catch {
            issues.push({ path: "url", message: `无效的 URL: ${input.url}` });
        }
        if (parsed != null && parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            issues.push({ path: "url", message: `仅支持 http/https 协议，收到: ${parsed.protocol}` });
        }
        const headers = Object.entries(input.headers ?? {});
        if (headers.length > CURL_MAX_HEADERS) {
            issues.push({ path: "headers", message: `请求头最多 ${CURL_MAX_HEADERS} 条，收到 ${headers.length} 条` });
        }
        for (const [name, value] of headers) {
            if (!HEADER_NAME_PATTERN.test(name)) {
                issues.push({ path: "headers", message: `请求头名称不合法（仅限字母/数字/连字符/下划线，长度 1-64）: ${JSON.stringify(name)}` });
            } else if (value.includes("\r") || value.includes("\n")) {
                issues.push({ path: "headers", message: `请求头 ${name} 的值不允许包含换行符（CR/LF）` });
            } else if (Encoding.utf8ByteLength(value) > CURL_MAX_HEADER_VALUE_BYTES) {
                issues.push({ path: "headers", message: `请求头 ${name} 的值超过 ${CURL_MAX_HEADER_VALUE_BYTES} 字节上限` });
            }
        }
        if (input.body != null && Encoding.utf8ByteLength(input.body) > CURL_MAX_REQUEST_BODY_BYTES) {
            issues.push({ path: "body", message: `请求体超过 ${CURL_MAX_REQUEST_BODY_BYTES} 字节上限` });
        }
        if (input.body != null && (method === "GET" || method === "HEAD")) {
            issues.push({ path: "body", message: `method 为 ${method} 时不允许携带 body` });
        }
        if (issues.length > 0) {
            return Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: "curl", issues, detail: "Invalid input for tool: curl" }));
        }

        const doFetch = ctx.fetchFn ?? globalThis.fetch;
        const normalizedUrl = new URL(input.url).href;
        const timeoutMs = (input.timeout ?? CURL_DEFAULT_TIMEOUT_SECONDS) * 1000;

        const requestHeaders = new Headers();
        let hasExplicitContentType = false;
        for (const [name, value] of Object.entries(input.headers ?? {})) {
            if (name.toLowerCase() === "content-type") {
                hasExplicitContentType = true;
            }
            requestHeaders.set(name, value);
        }
        const hasBody = input.body != null && input.body.length > 0;
        if (hasBody && !hasExplicitContentType) {
            requestHeaders.set("content-type", "application/json");
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        // 调用方经在途请求的 abort() 按下 signal；超时走本地 controller，两者在 curlPhaseError 里按谁先到分流。
        const parentSignal: AbortSignal = signal;
        // nm-style: keep-closure — add/removeEventListener 同引用不变量（{once:true} 注册、finally 按同一引用移除），参数化后调用点仍需一层持引用闭包，纯搬家。
        const onParentAbort = () => {
            controller.abort(parentSignal?.reason);
        };
        parentSignal?.addEventListener("abort", onParentAbort, { once: true });
        try {
            let response: Response;
            try {
                const requestInit: RequestInit = {
                    method,
                    signal: controller.signal,
                    redirect: "follow",
                    headers: requestHeaders,
                    ...(hasBody ? { body: input.body } : {}),
                };
                response = await doFetch(normalizedUrl, requestInit);
            } catch (e) {
                return curlPhaseError({ e, controller, parentSignal, timeoutMs, normalizedUrl });
            }

            const contentType = response.headers.get("content-type") ?? "";
            const finalUrl = response.url.length > 0 ? response.url : normalizedUrl;

            const declaredValue = Number(response.headers.get("content-length") ?? NaN);
            const declaredLength = Number.isFinite(declaredValue) && declaredValue >= 0 ? declaredValue : null;
            if (declaredLength != null && declaredLength > CURL_MAX_RESPONSE_BYTES) {
                return Result.ok({
                    url: normalizedUrl,
                    finalUrl,
                    method,
                    status: response.status,
                    contentType,
                    body: `[response too large, not downloaded]\n\nOutput truncated (original ${declaredLength} bytes).`,
                    truncated: true,
                    originalBytes: declaredLength,
                });
            }

            const lowerContentType = contentType.toLowerCase();
            const textualMain = contentType.length === 0 || lowerContentType.startsWith("text/");
            const textualSubtype = TEXTUAL_CONTENT_TYPE_HINTS.some((hint) => lowerContentType.includes(hint));
            if (!textualMain && !textualSubtype) {
                const binaryBytes = declaredLength;
                return Result.ok({
                    url: normalizedUrl,
                    finalUrl,
                    method,
                    status: response.status,
                    contentType,
                    body: binaryBytes != null ? `[binary content, ${binaryBytes} bytes, not shown]` : `[binary content, unknown size, not shown]`,
                    truncated: false,
                    originalBytes: binaryBytes ?? 0,
                });
            }

            let text: string;
            try {
                text = await response.text();
            } catch (e) {
                return curlPhaseError({ e, controller, parentSignal, timeoutMs, normalizedUrl });
            }

            const originalBytes = Encoding.utf8ByteLength(text);
            if (originalBytes > TOOL_OUTPUT_MAX_BYTES) {
                const sunk = await this.overflowSink.sink(ctx, { tool: "curl", content: text, contentType });
                if (sunk.ok) {
                    return Result.ok({
                        url: normalizedUrl,
                        finalUrl,
                        method,
                        status: response.status,
                        contentType,
                        body: "",
                        truncated: true,
                        originalBytes,
                        savedPath: sunk.value.savedPath,
                        message: sunk.value.message,
                    });
                }
                const kept = Text.sliceUtf8Bytes(text, TOOL_OUTPUT_MAX_BYTES);
                return Result.ok({
                    url: normalizedUrl,
                    finalUrl,
                    method,
                    status: response.status,
                    contentType,
                    body: `${kept}\n\nOutput truncated (original ${originalBytes} bytes).`,
                    truncated: true,
                    originalBytes,
                });
            }

            return Result.ok({
                url: normalizedUrl,
                finalUrl,
                method,
                status: response.status,
                contentType,
                body: text,
                truncated: false,
                originalBytes,
            });
        } finally {
            clearTimeout(timer);
            parentSignal?.removeEventListener("abort", onParentAbort);
        }
    }
}
