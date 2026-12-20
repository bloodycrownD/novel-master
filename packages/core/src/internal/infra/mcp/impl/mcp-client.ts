/**
 * MCP 客户端：自己走 Streamable HTTP 的 JSON-RPC 传输。
 * 握手（initialize + notifications/initialized，套握手预算）、JSON-RPC 请求体与按编号取对应响应、
 * 普通请求带会话与协商的协议版本、工具清单分页、断线重握手重试一次都在这里完成。
 * 发请求、超时、取消都用 HTTP 客户端的在途请求，这里只做编排。
 * 失败只交还带原始响应的 McpTransportError，归类由调用方做。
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
                const opened = await this.openSession(server, controller.signal).result;
                if (opened.kind !== "completed") {
                    return opened;
                }
                session = opened.value;
            }
            const tools: McpToolDefinition[] = [];
            let cursor: string | undefined;
            while (true) {
                const listed: Outcome<McpRpcReply> = await this.request(server, session, "tools/list", cursor === undefined ? undefined : { cursor }, controller.signal).result;
                if (listed.kind !== "completed") {
                    return listed;
                }
                session = { sessionId: listed.value.sessionId ?? session.sessionId, protocolVersion: listed.value.protocolVersion ?? session.protocolVersion };
                const result = listed.value.result;
                if (!Guards.isRecord(result) || !Array.isArray(result.tools)) {
                    const raw = listed.value.raw;
                    const error = new McpTransportError("MCP tools/list result has no tools array", { status: raw.status, contentType: raw.headers.get("content-type"), body: raw.bodyText }, raw.headers.get("www-authenticate"));
                    return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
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
                    const opened = await this.openSession(server, controller.signal).result;
                    if (opened.kind !== "completed") {
                        return opened;
                    }
                    session = opened.value;
                }
                const called: Outcome<McpRpcReply> = await this.request(server, session, "tools/call", { name: toolName, arguments: Guards.isRecord(args) ? args : {} }, controller.signal).result;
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
    private openSession(server: McpServerDto, signal: AbortSignal): InFlightRequest<McpSession> {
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
        const attempt = async (): Promise<Outcome<McpSession>> => {
            try {
                const initialized: Outcome<McpRpcReply> = await this.request(server, null, "initialize", { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO }, budget.signal).result;
                if (!signal.aborted && initialized.kind === "cancelled") {
                    const error = new McpTransportError(`连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求`);
                    return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                }
                if (initialized.kind !== "completed") {
                    return new Cancelled("user-stop");
                }
                if (initialized.kind !== "completed") {
                    return initialized;
                }
                const reply = initialized.value;
                const negotiated = Guards.isRecord(reply.result) ? reply.result : {};
                let protocolVersion = LATEST_PROTOCOL_VERSION;
                if (typeof negotiated.protocolVersion === "string" && negotiated.protocolVersion !== "") {
                    protocolVersion = negotiated.protocolVersion;
                } else if (reply.protocolVersion !== null) {
                    protocolVersion = reply.protocolVersion;
                }
                const session: McpSession = { sessionId: reply.sessionId, protocolVersion };
                const headers = McpRequestHeaders.build({ authToken: server.authToken, sessionId: session.sessionId, protocolVersion: session.protocolVersion });
                const notified = await this.http.fetchRaw({ url: server.url, headers, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), timeoutMs: server.settings.timeoutMs, signal: budget.signal }).result;
                if (!signal.aborted) {
                    if (expired) {
                        const error = new McpTransportError(`连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求`);
                        return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                    }
                    if (notified.kind !== "completed") {
                        const error = new McpTransportError(`MCP request ended without a response (${notified.kind})`);
                        return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                    }
                    if (!notified.value.ok) {
                        const error = new McpTransportError(`MCP request failed: ${notified.value.error.message}`);
                        return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                    }
                    const raw = notified.value.value;
                    if (raw.status < 200 || raw.status >= 300) {
                        const error = new McpTransportError(`MCP server returned HTTP ${raw.status}`, { status: raw.status, contentType: raw.headers.get("content-type"), body: raw.bodyText }, raw.headers.get("www-authenticate"));
                        return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                    }
                    return new Completed({ sessionId: raw.headers.get("Mcp-Session-Id") || session.sessionId, protocolVersion: raw.headers.get("MCP-Protocol-Version") || session.protocolVersion });
                }
                return new Cancelled("user-stop");
            } finally {
                clearTimeout(timer);
                signal.removeEventListener("abort", onAbort);
            }
        };
        return { result: attempt(), abort: () => budget.abort() };
    }

    /** 发一条 JSON-RPC 请求，取回与请求编号对应的那条响应。在途请求直接透传，终止把手就是这条 HTTP 请求的。 */
    private request(server: McpServerDto, session: McpSession | null, method: string, params: unknown, signal: AbortSignal): InFlightRequest<McpRpcReply> {
        const headers = McpRequestHeaders.build({ authToken: server.authToken, sessionId: session?.sessionId ?? null, protocolVersion: session?.protocolVersion ?? null });
        const body = JSON.stringify({ jsonrpc: "2.0", id: REQUEST_ID, method, ...(params === undefined ? {} : { params }) });
        const request = this.http.fetchRaw({ url: server.url, headers, body, timeoutMs: server.settings.timeoutMs, signal });
        return {
            result: request.result.then((fetched): Outcome<McpRpcReply> => {
                if (fetched.kind === "completed") {
                    if (!fetched.value.ok) {
                        const error = new McpTransportError(`MCP request failed: ${fetched.value.error.message}`);
                        return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                    }
                    const raw = fetched.value.value;
                    if (raw.status < 200 || raw.status >= 300) {
                        const error = new McpTransportError(`MCP server returned HTTP ${raw.status}`, { status: raw.status, contentType: raw.headers.get("content-type"), body: raw.bodyText }, raw.headers.get("www-authenticate"));
                        return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                    }
                    const contentType = raw.headers.get("content-type")?.toLowerCase() ?? "";
                    let candidates: readonly unknown[];
                    if (contentType.startsWith("text/event-stream")) {
                        candidates = ParseSseFrames.parse(raw.bodyText).messages;
                    } else if (contentType.startsWith("application/json")) {
                        try {
                            const parsed: unknown = JSON.parse(raw.bodyText);
                            candidates = Array.isArray(parsed) ? parsed : [parsed];
                        } catch {
                            const error = new McpTransportError("MCP response body is not valid JSON", { status: raw.status, contentType: raw.headers.get("content-type"), body: raw.bodyText }, raw.headers.get("www-authenticate"));
                            return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                        }
                    } else {
                        const error = new McpTransportError(`Unsupported MCP response content-type: ${raw.headers.get("content-type") ?? "(missing)"}`, { status: raw.status, contentType: raw.headers.get("content-type"), body: raw.bodyText }, raw.headers.get("www-authenticate"));
                        return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                    }
                    for (const message of candidates) {
                        if (Guards.isRecord(message) && message.id === REQUEST_ID && typeof message.method !== "string") {
                            if ("error" in message) {
                                const rpcError = Guards.isRecord(message.error) ? message.error : {};
                                const detail = typeof rpcError.message === "string" && rpcError.message !== "" ? rpcError.message : "MCP JSON-RPC error";
                                const error = new McpTransportError(`MCP JSON-RPC error: ${detail}`, { status: raw.status, contentType: raw.headers.get("content-type"), body: raw.bodyText }, raw.headers.get("www-authenticate"));
                                return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                            }
                            if ("result" in message) {
                                return new Completed({ result: message.result, raw, sessionId: raw.headers.get("Mcp-Session-Id") || null, protocolVersion: raw.headers.get("MCP-Protocol-Version") || null });
                            }
                        }
                    }
                    const error = new McpTransportError(`MCP ${contentType.startsWith("text/event-stream") ? "SSE" : "JSON"} response contained no matching JSON-RPC message`, { status: raw.status, contentType: raw.headers.get("content-type"), body: raw.bodyText }, raw.headers.get("www-authenticate"));
                    return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
                }
                return fetched;
            }),
            abort: request.abort,
        };
    }
}
