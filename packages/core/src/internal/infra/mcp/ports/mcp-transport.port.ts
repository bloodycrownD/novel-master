/**
 * MCP 传输层 port：请求 / 响应形状 + 传输错误。
 *
 * transport 自己经平台传输驱动取 fetch 发请求，并自己读 status / headers / bodyText——
 * 只有它能看到 raw body，「原文透出」才成立。不经过 `assertOk`、不复用 `SseTransport`。
 *
 * @module infra/mcp/ports/mcp-transport.port
 */

/** 单次 HTTP 请求描述（transport 构造后经 TransportRegistry fetch 发出）。 */
export interface McpHttpRequest {
    readonly url: string;
    readonly method: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly signal?: AbortSignal;
}

/** 规范化响应：status + 头表 + 完整响应体文本（原文透出用）。 */
export interface McpHttpResponse {
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly bodyText: string;
}

/** 规范化后的响应原样：`contentType` 从 headers["content-type"] 提取，进错误对象的 `raw`。 */
export interface RawMcpResponse {
    readonly status: number;
    readonly contentType: string | null;
    readonly body: string;
}

/**
 * 传输层错误：非 2xx、content-type 不支持、解析失败、网络失败 / 超时都走这里。
 *
 * `raw` 是「原文透出」的唯一前提——解析失败 / 非 2xx 时必须带上完整响应原文
 * （上层 `McpFailureClassifier.classify` 的入参就是 `raw` + `wwwAuthenticate`）；
 * 网络失败 / 超时没有响应可带，`raw` 为 null。
 * Promise 没有 Result 通道，属平台协议例外，此处允许 throw。
 */
export class McpTransportError extends Error {
    readonly raw: RawMcpResponse | null;
    readonly wwwAuthenticate: string | null;

    constructor(message: string, raw: RawMcpResponse | null = null, wwwAuthenticate: string | null = null) {
        super(message);
        this.name = "McpTransportError";
        this.raw = raw;
        this.wwwAuthenticate = wwwAuthenticate;
    }
}
