/**
 * MCP 客户端：自己走 Streamable HTTP 的 JSON-RPC 传输。
 * 握手（initialize + notifications/initialized，套握手预算）、普通请求带会话与协商的协议版本、
 * 响应按 content-type 解析 JSON 或 SSE 并按编号取对应消息、工具清单分页、
 * 单请求超时、调用方取消与断线重握手重试一次都在这里完成。
 * 对外与 HTTP 客户端同形：返回在途请求。失败只交还带原始响应的 McpTransportError，归类由调用方做。
 *
 * @module infra/mcp/impl/mcp-client
 */

import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Cancelled, Completed, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { HttpRawResponse } from "@/api/common/net/http-util.js";
import { Guards } from "@/api/common/util/guards.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import type { McpServerDto } from "@/api/model/mcp/mcp-server.dto.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import { McpRequestHeaders } from "@/internal/infra/mcp/logic/build-request-headers.js";
import { ParseSseFrames } from "@/internal/infra/mcp/logic/parse-sse-frames.js";
import type { McpClientPort } from "@/internal/infra/mcp/ports/mcp-client.port.js";
import { McpTransportError } from "@/internal/infra/mcp/ports/mcp-transport.port.js";

/** 单台服务器握手这一段的预算上限。 */
const HANDSHAKE_BUDGET_MS = 8_000;

/** 握手时声明的客户端信息。 */
const CLIENT_INFO = { name: "novel-master", version: "0.0.0" } as const;

/** 每条 JSON-RPC 请求使用的编号（响应按它匹配）。 */
const REQUEST_ID = 1;

/** 一次会话：服务器下发的会话编号与握手协商出的协议版本。 */
interface McpSession {
    readonly sessionId: string | null;
    readonly protocolVersion: string;
}

/** 一条 JSON-RPC 请求的结果：对应编号的 result、原始响应，以及响应头里更新的会话与协议版本。 */
interface McpRpcReply {
    readonly result: unknown;
    readonly raw: HttpRawResponse;
    readonly sessionId: string | null;
    readonly protocolVersion: string | null;
}

export class McpClient implements McpClientPort {
    constructor(private readonly http: LlmHttpClient) {}

    /** 拉工具清单：没有会话编号先握手，分页拉完，交还工具定义与新会话编号（有变化时）。 */
    listTools(server: McpServerDto): InFlightRequest<Sessioned<readonly McpToolDefinition[]>> {
        const controller = new AbortController();
        const attempt = async (): Promise<Outcome<Sessioned<readonly McpToolDefinition[]>>> => {
            let session: McpSession | null = server.sessionId == null ? null : { sessionId: server.sessionId, protocolVersion: LATEST_PROTOCOL_VERSION };
            if (session === null) {
                const opened = await this.openSession(server, controller.signal);
                if (opened.kind !== "completed") {
                    return opened;
                }
                session = opened.value;
            }
            const tools: McpToolDefinition[] = [];
            let cursor: string | undefined;
            while (true) {
                const listed = await this.request(server, session, "tools/list", cursor === undefined ? undefined : { cursor }, controller.signal);
                if (listed.kind !== "completed") {
                    return listed;
                }
                session = { sessionId: listed.value.sessionId ?? session.sessionId, protocolVersion: listed.value.protocolVersion ?? session.protocolVersion };
                const result = listed.value.result;
                if (!Guards.isRecord(result) || !Array.isArray(result.tools)) {
                    return this.failure(this.rawError("MCP tools/list result has no tools array", listed.value.raw));
                }
                for (const tool of result.tools) {
                    if (Guards.isRecord(tool) && typeof tool.name === "string") {
                        tools.push({ name: tool.name, ...(typeof tool.description === "string" ? { description: tool.description } : {}), ...(Guards.isRecord(tool.inputSchema) ? { inputSchema: tool.inputSchema } : {}) });
                    }
                }
                if (typeof result.nextCursor === "string") {
                    cursor = result.nextCursor;
                    continue;
                }
                break;
            }
            const finalSessionId = session.sessionId;
            return new Completed({ value: tools, sessionId: finalSessionId === server.sessionId ? null : finalSessionId });
        };
        return { result: attempt(), abort: () => controller.abort() };
    }

    /** 调工具：没有会话编号先握手；连接断了（没有 HTTP 响应）重新握手再试一次。 */
    callTool(server: McpServerDto, toolName: string, args: unknown): InFlightRequest<Sessioned<unknown>> {
        const controller = new AbortController();
        const attempt = async (): Promise<Outcome<Sessioned<unknown>>> => {
            let session: McpSession | null = server.sessionId == null ? null : { sessionId: server.sessionId, protocolVersion: LATEST_PROTOCOL_VERSION };
            let retried = false;
            while (true) {
                if (session === null) {
                    const opened = await this.openSession(server, controller.signal);
                    if (opened.kind !== "completed") {
                        return opened;
                    }
                    session = opened.value;
                }
                const called = await this.request(server, session, "tools/call", { name: toolName, arguments: Guards.isRecord(args) ? args : {} }, controller.signal);
                if (called.kind === "completed") {
                    const finalSessionId = called.value.sessionId ?? session.sessionId;
                    return new Completed({ value: called.value.result, sessionId: finalSessionId === server.sessionId ? null : finalSessionId });
                }
                const cause = called.kind === "failed" ? called.error.cause : null;
                if (retried || !(cause instanceof McpTransportError) || cause.raw !== null) {
                    return called;
                }
                retried = true;
                session = null;
            }
        };
        return { result: attempt(), abort: () => controller.abort() };
    }

    /** 握手建会话：在预算内发 initialize 与 initialized 通知，交还会话编号与协商的协议版本。 */
    private async openSession(server: McpServerDto, signal: AbortSignal): Promise<Outcome<McpSession>> {
        const budgetMs = Math.min(server.settings.timeoutMs, HANDSHAKE_BUDGET_MS);
        const budget = new AbortController();
        let expired = false;
        const onAbort = (): void => {
            budget.abort();
        };
        if (signal.aborted) {
            budget.abort();
        } else {
            signal.addEventListener("abort", onAbort, { once: true });
        }
        const timer = setTimeout(() => {
            expired = true;
            budget.abort();
        }, budgetMs);
        try {
            const initialized = await this.request(server, null, "initialize", { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO }, budget.signal);
            if (initialized.kind === "cancelled" && signal.aborted) {
                return new Cancelled("user-stop");
            }
            if (initialized.kind !== "completed") {
                return expired ? this.failure(new McpTransportError(`连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求`)) : initialized;
            }
            const result = Guards.isRecord(initialized.value.result) ? initialized.value.result : {};
            let protocolVersion = LATEST_PROTOCOL_VERSION;
            if (typeof result.protocolVersion === "string" && result.protocolVersion !== "") {
                protocolVersion = result.protocolVersion;
            } else if (initialized.value.protocolVersion !== null) {
                protocolVersion = initialized.value.protocolVersion;
            }
            const session: McpSession = { sessionId: initialized.value.sessionId, protocolVersion };
            const headers = McpRequestHeaders.build({ authToken: server.authToken, sessionId: session.sessionId, protocolVersion: session.protocolVersion });
            const notified = await this.post(server, headers, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), budget.signal);
            if (notified.kind === "cancelled" && signal.aborted) {
                return new Cancelled("user-stop");
            }
            if (notified.kind !== "completed") {
                return expired ? this.failure(new McpTransportError(`连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求`)) : notified;
            }
            return new Completed({ sessionId: notified.value.headers.get("Mcp-Session-Id") || session.sessionId, protocolVersion: notified.value.headers.get("MCP-Protocol-Version") || session.protocolVersion });
        } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
        }
    }

    /** 发一条 JSON-RPC 请求并取回与请求编号对应的那条响应。 */
    private async request(server: McpServerDto, session: McpSession | null, method: string, params: unknown, signal: AbortSignal): Promise<Outcome<McpRpcReply>> {
        const headers = McpRequestHeaders.build({ authToken: server.authToken, sessionId: session?.sessionId ?? null, protocolVersion: session?.protocolVersion ?? null });
        const body = JSON.stringify({ jsonrpc: "2.0", id: REQUEST_ID, method, ...(params === undefined ? {} : { params }) });
        const posted = await this.post(server, headers, body, signal);
        if (posted.kind === "completed") {
            const raw = posted.value;
            const contentType = (raw.headers.get("content-type") ?? "").toLowerCase();
            let candidates: readonly unknown[];
            if (contentType.startsWith("text/event-stream")) {
                candidates = ParseSseFrames.parse(raw.bodyText).messages;
            } else if (contentType.startsWith("application/json")) {
                try {
                    const parsed: unknown = JSON.parse(raw.bodyText);
                    candidates = Array.isArray(parsed) ? parsed : [parsed];
                } catch {
                    return this.failure(this.rawError("MCP response body is not valid JSON", raw));
                }
            } else {
                return this.failure(this.rawError(`Unsupported MCP response content-type: ${raw.headers.get("content-type") ?? "(missing)"}`, raw));
            }
            for (const message of candidates) {
                if (Guards.isRecord(message) && message.id === REQUEST_ID && typeof message.method !== "string") {
                    if ("error" in message) {
                        const error = Guards.isRecord(message.error) ? message.error : {};
                        const detail = typeof error.message === "string" && error.message !== "" ? error.message : "MCP JSON-RPC error";
                        return this.failure(this.rawError(`MCP JSON-RPC error: ${detail}`, raw));
                    }
                    if ("result" in message) {
                        return new Completed({ result: message.result, raw, sessionId: raw.headers.get("Mcp-Session-Id") || null, protocolVersion: raw.headers.get("MCP-Protocol-Version") || null });
                    }
                }
            }
            return this.failure(this.rawError(`MCP ${contentType.startsWith("text/event-stream") ? "SSE" : "JSON"} response contained no matching JSON-RPC message`, raw));
        }
        return posted;
    }

    /** 发一条原始 POST：自己管单请求超时与调用方取消，非 2xx 带原文失败。 */
    private async post(server: McpServerDto, headers: Readonly<Record<string, string>>, body: string, signal: AbortSignal): Promise<Outcome<HttpRawResponse>> {
        if (signal.aborted) {
            return new Cancelled("user-stop");
        }
        const timeoutMs = server.settings.timeoutMs;
        const request = this.http.fetchRaw({ url: server.url, headers, body });
        let timedOut = false;
        const onAbort = (): void => {
            request.abort();
        };
        signal.addEventListener("abort", onAbort, { once: true });
        const timer = setTimeout(() => {
            timedOut = true;
            request.abort();
        }, timeoutMs);
        try {
            const fetched = await request.result;
            if (signal.aborted) {
                return new Cancelled("user-stop");
            }
            if (timedOut) {
                return this.failure(new McpTransportError(`MCP request timed out after ${timeoutMs}ms`));
            }
            if (fetched.kind !== "completed") {
                return this.failure(new McpTransportError(`MCP request ended without a response (${fetched.kind})`));
            }
            if (!fetched.value.ok) {
                return this.failure(new McpTransportError(`MCP request failed: ${fetched.value.error.message}`));
            }
            const raw = fetched.value.value;
            if (raw.status < 200 || raw.status >= 300) {
                return this.failure(this.rawError(`MCP server returned HTTP ${raw.status}`, raw));
            }
            return new Completed(raw);
        } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
        }
    }

    /** 带原始响应（状态码 / content-type / 响应体原文 / www-authenticate）的传输错误。 */
    private rawError(message: string, raw: HttpRawResponse): McpTransportError {
        return new McpTransportError(message, { status: raw.status, contentType: raw.headers.get("content-type"), body: raw.bodyText }, raw.headers.get("www-authenticate"));
    }

    /** 传输错误包成客户端失败：AppError 的 cause 保留 McpTransportError，归类留给上层。 */
    private failure(error: McpTransportError): Failed {
        return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
    }
}
