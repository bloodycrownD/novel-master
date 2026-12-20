/**
 * MCP 请求的传输错误：没有拿到 HTTP 响应（网络失败 / 本地超时）时 `raw` 为 null；
 * 非 2xx、请求超时之外有响应的失败保留状态码、内容类型、响应体原文与
 * `WWW-Authenticate` 头，供失败分类器按原文归一。
 *
 * @module domain/model/mcp/mcp-transport-error
 */

interface RawMcpResponse {
    readonly status: number;
    readonly contentType: string | null;
    readonly body: string;
}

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
