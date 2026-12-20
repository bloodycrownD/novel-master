/**
 * 两端共享的 Streamable HTTP transport（POST-per-request、整包响应后解析）。
 *
 * 实现官方 `Transport` 接口（spec「三、HTTP transport」的 McpTransport 形状就是它的
 * 抄写版——官方 `Client.connect` 只认官方接口，`sessionId` 官方用 `string | undefined`
 * 而非 `string | null`，以官方为准）。不做 GET 推送流（spec：首版不需要），`start`
 * 是 no-op；`close` 不发 DELETE 终结会话，只触发 `onclose`。
 *
 * 每次请求的头表经 `McpRequestHeaders.build`（吸收到的 session 与协议版本自动带回；
 * 官方 Protocol 在 `initialize` 响应后调 `setProtocolVersion`）。请求经
 * TransportRegistry 登记的 fetch 发出（未登记回落全局 fetch）；单请求超时由本 transport
 * 自己用 AbortController + 定时器管辖，默认与上层传入的 requestSignal 联动。
 * 中止以 `AbortError` reject 透传；非 2xx / 解析失败抛 `McpTransportError`，`raw` 带完整
 * 响应原文、401 时附带 `wwwAuthenticate`。
 *
 * @module infra/mcp/impl/http-mcp-transport
 */

import { parseJSONRPCMessage, serializeMessage, type JSONRPCMessage, type MessageExtraInfo, type Transport, type TransportSendOptions } from "@modelcontextprotocol/client";
import { McpRequestHeaders } from "@/internal/infra/mcp/logic/build-request-headers.js";
import { ParseSseFrames } from "@/internal/infra/mcp/logic/parse-sse-frames.js";
import { McpTransportError, type McpHttpRequest, type McpHttpResponse, type RawMcpResponse } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { TransportRegistry } from "@/api/driver/transport.js";
import type { FetchFn } from "@/api/common/net/http-util.js";

/** 响应头里 transport 消费的四个头（键名小写）。 */
const RESPONSE_HEADERS = ["content-type", "mcp-session-id", "mcp-protocol-version", "www-authenticate"] as const;

/** HttpMcpTransport 的装配依赖：目标端点 + 可选认证、单请求超时、初始会话编号与自定义头。 */
export interface HttpMcpTransportDeps {
    readonly url: string;
    readonly authToken?: string | null;
    /** 单请求超时（毫秒）：transport 自己经取消信号执行。 */
    readonly timeoutMs: number;
    /** 已持久化的会话编号；传了就从它续用（首请求直接带 Mcp-Session-Id）。 */
    readonly sessionId?: string | null;
    readonly extraHeaders?: Readonly<Record<string, string>>;
}

export class HttpMcpTransport implements Transport {
    onclose?: (() => void) | undefined;
    onerror?: ((error: Error) => void) | undefined;
    onmessage?: (<T extends JSONRPCMessage>(message: T, extra?: MessageExtraInfo) => void) | undefined;
    private readonly deps: HttpMcpTransportDeps;
    private sessionIdValue: string | null;
    private protocolVersion: string | null = null;

    constructor(deps: HttpMcpTransportDeps) {
        this.deps = deps;
        this.sessionIdValue = deps.sessionId ?? null;
    }

    /** 官方 `Client.connect` 会在握手前隐式调用；POST-per-request 模型无需连接步骤。 */
    async start(): Promise<void> {}

    get sessionId(): string | undefined {
        return this.sessionIdValue ?? undefined;
    }

    /** nm-style: keep-public — 官方 Transport 接口实现；官方 Protocol 在 initialize 响应后回调，按名计数看不见运行时调用。 */
    setProtocolVersion(version: string): void {
        this.protocolVersion = version;
    }

    async close(): Promise<void> {
        this.sessionIdValue = null;
        this.protocolVersion = null;
        this.onclose?.();
    }

    // 本方法每一处 throw 都是同一契约：官方 SDK 的 Transport.send 只以 reject 报错（无 Result 通道），
    // 抛出的 McpTransportError 带原始响应（status / contentType / body / www-authenticate）供上层归一。
    async send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
        const headers = McpRequestHeaders.build({ authToken: this.deps.authToken, sessionId: this.sessionIdValue, protocolVersion: this.protocolVersion, extraHeaders: options?.headers === undefined ? this.deps.extraHeaders : { ...this.deps.extraHeaders, ...options.headers } });
        const request: McpHttpRequest = { url: this.deps.url, method: "POST", headers, body: serializeMessage(message), signal: options?.requestSignal };
        const upstream = options?.requestSignal;
        const controller = new AbortController();
        let timedOut = false;
        // nm-style: keep-closure — add/removeEventListener 同引用不变量，需要持引用闭包。
        const onAbort = (): void => {
            controller.abort();
        };
        if (upstream?.aborted) {
            controller.abort();
        } else {
            upstream?.addEventListener("abort", onAbort, { once: true });
        }
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, this.deps.timeoutMs);
        const fetchFn: FetchFn = TransportRegistry.get()?.fetch ?? globalThis.fetch;
        let response: McpHttpResponse;
        try {
            const fetched = await fetchFn(request.url, { method: request.method, headers: { ...request.headers }, body: request.body, signal: controller.signal });
            const responseHeaders: Record<string, string> = {};
            for (const name of RESPONSE_HEADERS) {
                const value = fetched.headers.get(name);
                if (value != null) {
                    responseHeaders[name] = value;
                }
            }
            response = { status: fetched.status, headers: responseHeaders, bodyText: await fetched.text() };
        } catch (cause) {
            // nm-throw: keep — 官方 SDK Transport.send 只以 reject 报错（无 Result 通道），超时转 McpTransportError 归 network/retry。
            if (timedOut) throw new McpTransportError(`MCP request timed out after ${this.deps.timeoutMs}ms`);
            // nm-throw: keep — 官方 SDK Transport.send 只以 reject 报错（无 Result 通道），abort-like / McpTransportError 原样透传。
            if (RequestAbort.isAbortLikeError(cause) || cause instanceof McpTransportError) throw cause;
            // nm-throw: keep — 官方 SDK Transport.send 只以 reject 报错（无 Result 通道），未知故障包 McpTransportError 上行。
            throw new McpTransportError(`MCP request failed: ${cause instanceof Error ? cause.message : String(cause)}`);
        } finally {
            clearTimeout(timer);
            upstream?.removeEventListener("abort", onAbort);
        }
        const session = McpRequestHeaders.pick(response.headers, "Mcp-Session-Id");
        if (session !== null) this.sessionIdValue = session;
        const headerVersion = McpRequestHeaders.pick(response.headers, "MCP-Protocol-Version");
        if (headerVersion !== null) this.protocolVersion = headerVersion;
        const raw: RawMcpResponse = { status: response.status, contentType: McpRequestHeaders.pick(response.headers, "content-type"), body: response.bodyText };
        if (response.status < 200 || response.status >= 300) {
            // nm-throw: keep — 官方 SDK Transport.send 只以 reject 报错（无 Result 通道），非 2xx 转 McpTransportError 带 raw。
            throw new McpTransportError(`MCP server returned HTTP ${response.status}`, raw, McpRequestHeaders.pick(response.headers, "www-authenticate"));
        }
        const contentType = (raw.contentType ?? "").toLowerCase();
        if (contentType.startsWith("text/event-stream")) {
            const outcome = ParseSseFrames.parse(raw.body);
            for (const incoming of outcome.messages) this.onmessage?.(incoming);
            for (const badFrame of outcome.invalid) this.onerror?.(new Error(`MCP SSE frame is not a valid JSON-RPC message (${badFrame.error}); raw: ${badFrame.data}`));
            if (outcome.messages.length === 0 && outcome.invalid.length > 0) {
                // nm-throw: keep — 官方 SDK Transport.send 只以 reject 报错（无 Result 通道），SSE 全坏帧转 McpTransportError 带 raw。
                throw new McpTransportError("MCP SSE response contained no valid JSON-RPC frame", raw);
            }
            return;
        }
        if (contentType.startsWith("application/json") && raw.body.trim() !== "") {
            let parsed: unknown;
            try {
                parsed = JSON.parse(raw.body) as unknown;
            } catch {
                // nm-throw: keep — 官方 SDK Transport.send 只以 reject 报错（无 Result 通道），body 非法 JSON 转 McpTransportError 带 raw。
                throw new McpTransportError("MCP response body is not valid JSON", raw);
            }
            let delivered = 0;
            let invalid = 0;
            for (const candidate of Array.isArray(parsed) ? parsed : [parsed]) {
                try {
                    this.onmessage?.(parseJSONRPCMessage(candidate));
                    delivered += 1;
                } catch (parseError) {
                    invalid += 1;
                    this.onerror?.(parseError instanceof Error ? parseError : new Error(String(parseError)));
                }
            }
            if (delivered === 0 && invalid > 0) {
                // nm-throw: keep — 官方 SDK Transport.send 只以 reject 报错（无 Result 通道），JSON 全坏帧转 McpTransportError 带 raw。
                throw new McpTransportError("MCP JSON response contained no valid JSON-RPC message", raw);
            }
            return;
        }
        // 202/204 的通知响应没有 content-type 也没有 body，正常结束。
        if (raw.contentType === null && raw.body.trim() === "") return;
        // nm-throw: keep — 官方 SDK Transport.send 只以 reject 报错（无 Result 通道），不支持的 content-type 转 McpTransportError 带 raw。
        throw new McpTransportError(`Unsupported MCP response content-type: ${raw.contentType ?? "(missing)"}`, raw);
    }
}
