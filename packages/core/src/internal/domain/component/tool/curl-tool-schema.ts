/**
 * `curl` 工具的入参校验（schema 段）：协议白名单、header 防 CRLF 注入、
 * 字节预算与跨字段校验（GET/HEAD 不携带 body）。
 *
 * HTTP 执行段（fetch / 超时 / 落盘）在 `domain/manager/tool/curl-tool.manager`。
 *
 * @module domain/component/tool/curl-tool-schema
 */

import { z } from "zod";
import { Encoding } from "@/api/common/encoding.js";

/** 支持的 HTTP 方法（对齐 curl 常用子集，method 入参枚举来源）。 */
export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

/** 默认超时（秒）：入参 timeout 缺省值，到期 abort 返回可读 ToolError。 */
export const CURL_DEFAULT_TIMEOUT_SECONDS = 30;

/** 超时上限（秒）：入参 timeout 的 schema 层硬顶。 */
export const CURL_MAX_TIMEOUT_SECONDS = 120;

/** content-length 预检上限：响应头声明超过此值时不读 body。 */
export const CURL_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/** 自定义请求头条数上限。 */
export const CURL_MAX_HEADERS = 16;

/**
 * header 名合法字符集：字母 / 数字 / 连字符 / 下划线，长度 1-64。
 * 禁止空格、冒号、CR/LF 等字符——header 名或值一旦混入 CRLF，
 * 会被底层按行切割成新 header（CRLF 注入），这里在 schema 层拒绝。
 */
const HEADER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** 单条 header 值的字节上限。 */
const CURL_MAX_HEADER_VALUE_BYTES = 8 * 1024;

/** 请求体入参的字节上限（schema 层拒绝，超限不发请求）。 */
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
    /**
   * 原始正文字节数，三来源：
   * - 文本路径：读 body 后按块增量累计 UTF-8 字节数（解码后口径，
   *   非线上压缩传输字节数）；
   * - content-length 预检路径：不读 body，回填 content-length 头数值；
   * - 非文本路径：不下载正文，回填 content-length 头数值（缺失时为 0）。
   */
    readonly originalBytes: number;
    /** 超预算落盘路径（overflow-sink）：仅正文超 50KB 落盘成功时存在。 */
    readonly savedPath?: string;
    /** 超预算落盘说明（与 savedPath 成对出现）。 */
    readonly message?: string;
}

/** url 入参 schema：协议白名单校验在工具实例处的 superRefine（issue 文案贴使用点）。 */
const CURL_URL_SCHEMA = z.string().min(1).describe("目标 URL，仅支持 http/https 协议");
/** headers 入参 schema：数量 / 命名 / CR-LF / 字节预算校验在工具实例处的 superRefine。 */
const CURL_HEADERS_SCHEMA = z.record(z.string(), z.string()).describe("可选自定义请求头（最多 16 条，单条值上限 8KB）");
/** body 入参 schema：1MB 字节预算校验在工具实例处的 superRefine。 */
const CURL_BODY_SCHEMA = z.string().describe("可选请求体（上限 1MB；GET/HEAD 不携带请求体）");
/** 入参 schema 对象：逐字段校验见各 superRefine；跨字段校验（GET/HEAD 不携带 body）在工具实例处补 superRefine。 */
export const CURL_INPUT_SCHEMA = z.object({
    url: CURL_URL_SCHEMA.superRefine((value, ctx) => {
        // 协议白名单：不用 z.string().url()（它放行任意协议），
        // file://、ftp://、data: 等要在 schema 层即拒绝，
        // 经 ToolRunner 转成 INVALID_ARGUMENT 让模型收到可读 issue 文案。
        let parsed: URL;
        try {
            parsed = new URL(value);
        } catch {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `无效的 URL: ${value}`,
            });
            return;
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `仅支持 http/https 协议，收到: ${parsed.protocol}`,
            });
        }
    }),
    method: z.enum(HTTP_METHODS).default("GET").describe("HTTP 方法，默认 GET"),
    headers: CURL_HEADERS_SCHEMA.superRefine((value, ctx) => {
        const entries = Object.entries(value);
        if (entries.length > CURL_MAX_HEADERS) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `请求头最多 ${CURL_MAX_HEADERS} 条，收到 ${entries.length} 条`,
            });
            return;
        }
        for (const [name, headerValue] of entries) {
            // header 名正则白名单：混入空格/冒号/CR/LF 等字符时，底层
            // 可能按行切割出新 header（CRLF 注入），schema 层直接拒绝。
            if (!HEADER_NAME_PATTERN.test(name)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: `请求头名称不合法（仅限字母/数字/连字符/下划线，长度 1-64）: ${JSON.stringify(name)}`,
                });
                continue;
            }
            if (headerValue.includes("\r") || headerValue.includes("\n")) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: `请求头 ${name} 的值不允许包含换行符（CR/LF）`,
                });
                continue;
            }
            if (Encoding.utf8ByteLength(headerValue) > CURL_MAX_HEADER_VALUE_BYTES) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: `请求头 ${name} 的值超过 ${CURL_MAX_HEADER_VALUE_BYTES} 字节上限`,
                });
            }
        }
    }).optional(),
    body: CURL_BODY_SCHEMA.superRefine((value, ctx) => {
        if (Encoding.utf8ByteLength(value) > CURL_MAX_REQUEST_BODY_BYTES) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `请求体超过 ${CURL_MAX_REQUEST_BODY_BYTES} 字节上限`,
            });
        }
    }).optional(),
    timeout: z.number().int().min(1).max(CURL_MAX_TIMEOUT_SECONDS).default(CURL_DEFAULT_TIMEOUT_SECONDS).describe("超时秒数，默认 30，上限 120"),
});
