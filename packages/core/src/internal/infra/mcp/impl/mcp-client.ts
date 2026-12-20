/**
 * MCP 客户端：自己走 Streamable HTTP 的 JSON-RPC 传输。
 * 握手（initialize + notifications/initialized，套握手预算）、普通请求带会话与协商的协议版本、
 * 响应按 content-type 解析 JSON 或 SSE 并按编号取对应消息、工具清单分页、
 * 单请求超时、调用方取消与断线重握手重试一次都在这里完成。
 * 失败只交还带原始响应的 McpTransportError，归类由调用方做。
 *
 * @module infra/mcp/impl/mcp-client
 */

import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Cancelled, Completed, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { HttpRawResponse } from "@/api/common/net/http-util.js";
import { Guards } from "@/api/common/util/guards.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import { McpRequestHeaders } from "@/internal/infra/mcp/logic/build-request-headers.js";
import { ParseSseFrames } from "@/internal/infra/mcp/logic/parse-sse-frames.js";
import type { McpClientPort } from "@/internal/infra/mcp/ports/mcp-client.port.js";

/** 一次会话：服务器下发的会话编号与握手协商出的协议版本。 */
interface McpSession {
    readonly sessionId: string | null;
    readonly protocolVersion: string;
}
import { McpTransportError } from "@/internal/infra/mcp/ports/mcp-transport.port.js";

/** 单台服务器握手这一段的预算上限。 */
const HANDSHAKE_BUDGET_MS = 8_000;

/** 握手时声明的客户端信息。 */
const CLIENT_INFO = { name: "novel-master", version: "0.0.0" } as const;

/** 每条 JSON-RPC 请求使用的编号（响应按它匹配）。 */
const REQUEST_ID = 1;

interface McpHandshakeParams {
    readonly http: LlmHttpClient;
    readonly server: McpServer;
    readonly authToken: string | null;
    readonly signal: AbortSignal;
}

interface McpPostParams {
    readonly http: LlmHttpClient;
    readonly server: McpServer;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly signal: AbortSignal;
}

interface McpRpcParams {
    readonly http: LlmHttpClient;
    readonly server: McpServer;
    readonly authToken: string | null;
    readonly session: McpSession | null;
    readonly id: number;
    readonly method: string;
    readonly params?: unknown;
    readonly signal: AbortSignal;
}

interface McpRpcReply {
    readonly result: unknown;
    readonly raw: HttpRawResponse;
    readonly sessionId: string | null;
    readonly protocolVersion: string | null;
}

/** 传输错误包成客户端失败：AppError 的 cause 保留 McpTransportError（含原始响应），归类留给上层。 */
function toFailure(error: McpTransportError): Failed {
    return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error.message }, { cause: error }));
}

/** 带原始响应的传输错误（非 2xx、解析失败与协议错误）。 */
function rawTransportError(message: string, raw: HttpRawResponse): McpTransportError {
    const rawResponse = { status: raw.status, contentType: raw.headers.get("content-type"), body: raw.bodyText };
    return new McpTransportError(message, rawResponse, raw.headers.get("www-authenticate"));
}

/** 取响应体里与请求 id 对应的 JSON-RPC 响应；不是对应响应返回 null。 */
function matchedResponse(message: unknown, requestId: number, raw: HttpRawResponse): Result<unknown, McpTransportError> | null {
    if (Guards.isRecord(message) && message.id === requestId && typeof message.method !== "string") {
        if ("error" in message) {
            let detail = "MCP JSON-RPC error";
            if (Guards.isRecord(message.error) && typeof message.error.message === "string" && message.error.message !== "") {
                detail = message.error.message;
            }
            return Result.err(rawTransportError(`MCP JSON-RPC error: ${detail}`, raw));
        } else if ("result" in message) {
            return Result.ok(message.result);
        } else {
            return null;
        }
    }
    return null;
}

/** 解析响应体里与请求 id 对应的 JSON-RPC 响应；SSE 只看 `data:` 帧，其余消息忽略。 */
// nm-style: keep-local — 响应解析独立段（JSON / SSE 按 content-type 与 id 匹配），与握手、普通请求并列；内联会把解析分支塞回请求发送函数。
function parseRpcResponse(raw: HttpRawResponse, requestId: number): Result<unknown, McpTransportError> {
    const contentType = (raw.headers.get("content-type") ?? "").toLowerCase();
    if (contentType.startsWith("text/event-stream")) {
        const parsed = ParseSseFrames.parse(raw.bodyText);
        for (const message of parsed.messages) {
            const result = matchedResponse(message, requestId, raw);
            if (result !== null) {
                return result;
            }
        }
        let message = "MCP SSE response contained no matching JSON-RPC message";
        if (parsed.messages.length === 0 && parsed.invalid.length > 0) {
            message = "MCP SSE response contained no valid JSON-RPC frame";
        }
        return Result.err(rawTransportError(message, raw));
    }
    if (contentType.startsWith("application/json")) {
        let parsed: unknown;
        try {
            parsed = JSON.parse(raw.bodyText);
        } catch {
            return Result.err(rawTransportError("MCP response body is not valid JSON", raw));
        }
        for (const candidate of Array.isArray(parsed) ? parsed : [parsed]) {
            const result = matchedResponse(candidate, requestId, raw);
            if (result !== null) {
                return result;
            }
        }
        return Result.err(rawTransportError("MCP JSON response contained no matching JSON-RPC message", raw));
    }
    const declared = raw.headers.get("content-type") ?? "(missing)";
    return Result.err(rawTransportError(`Unsupported MCP response content-type: ${declared}`, raw));
}

/** 发一条原始 POST：自己管单请求超时与调用方取消，非 2xx 带原文失败。 */
async function postJsonRpc(p: McpPostParams): Promise<Outcome<HttpRawResponse>> {
    if (p.signal.aborted) {
        return new Cancelled("user-stop");
    }
    const timeoutMs = p.server.settings.timeoutMs;
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = (): void => {
        controller.abort();
    };
    p.signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);
    try {
        let fetched: Result<HttpRawResponse, AppError>;
        try {
            fetched = await p.http.fetchRaw({ url: p.server.url, headers: p.headers, body: p.body, signal: controller.signal });
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            fetched = Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: error }));
        }
        if (p.signal.aborted) {
            return new Cancelled("user-stop");
        }
        if (timedOut) {
            return toFailure(new McpTransportError(`MCP request timed out after ${timeoutMs}ms`));
        }
        if (!fetched.ok) {
            return toFailure(new McpTransportError(`MCP request failed: ${fetched.error.message}`));
        }
        if (fetched.value.status < 200 || fetched.value.status >= 300) {
            return toFailure(rawTransportError(`MCP server returned HTTP ${fetched.value.status}`, fetched.value));
        }
        return new Completed(fetched.value);
    } finally {
        clearTimeout(timer);
        p.signal.removeEventListener("abort", onAbort);
    }
}

/** 发一条 JSON-RPC 请求并解析对应响应；更新响应头带回的会话与协议版本。 */
async function requestJsonRpc(p: McpRpcParams): Promise<Outcome<McpRpcReply>> {
    const headers = McpRequestHeaders.build({ authToken: p.authToken, sessionId: p.session?.sessionId ?? null, protocolVersion: p.session?.protocolVersion ?? null });
    const body = JSON.stringify({ jsonrpc: "2.0", id: p.id, method: p.method, ...(p.params === undefined ? {} : { params: p.params }) });
    const posted = await postJsonRpc({ http: p.http, server: p.server, headers, body, signal: p.signal });
    if (posted.kind === "completed") {
        const parsed = parseRpcResponse(posted.value, p.id);
        if (parsed.ok) {
            const sessionId = posted.value.headers.get("Mcp-Session-Id");
            const protocolVersion = posted.value.headers.get("MCP-Protocol-Version");
            return new Completed({ result: parsed.value, raw: posted.value, sessionId: sessionId || null, protocolVersion: protocolVersion || null });
        }
        return toFailure(parsed.error);
    }
    return posted;
}

/** 握手：在预算内发 initialize + initialized 通知，返回会话编号与协商的协议版本。 */
async function initializeSession(p: McpHandshakeParams): Promise<Outcome<McpSession>> {
    const budgetMs = Math.min(p.server.settings.timeoutMs, HANDSHAKE_BUDGET_MS);
    const budget = new AbortController();
    let expired = false;
    const onAbort = (): void => {
        budget.abort();
    };
    if (p.signal.aborted) {
        budget.abort();
    } else {
        p.signal.addEventListener("abort", onAbort, { once: true });
    }
    const timer = setTimeout(() => {
        expired = true;
        budget.abort();
    }, budgetMs);
    try {
        const initialized = await requestJsonRpc({
            http: p.http,
            server: p.server,
            authToken: p.authToken,
            session: null,
            id: REQUEST_ID,
            method: "initialize",
            params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
            signal: budget.signal,
        });
        if (initialized.kind === "cancelled") {
            if (p.signal.aborted) {
                return new Cancelled("user-stop");
            }
            if (expired) {
                return toFailure(new McpTransportError(`连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求`));
            }
            return initialized;
        }
        if (initialized.kind === "completed") {
            const result = Guards.isRecord(initialized.value.result) ? initialized.value.result : {};
            let protocolVersion = LATEST_PROTOCOL_VERSION;
            if (typeof result.protocolVersion === "string" && result.protocolVersion !== "") {
                protocolVersion = result.protocolVersion;
            } else if (initialized.value.protocolVersion !== null) {
                protocolVersion = initialized.value.protocolVersion;
            }
            const session: McpSession = { sessionId: initialized.value.sessionId, protocolVersion };
            const headers = McpRequestHeaders.build({ authToken: p.authToken, sessionId: session.sessionId, protocolVersion: session.protocolVersion });
            const notified = await postJsonRpc({ http: p.http, server: p.server, headers, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), signal: budget.signal });
            if (notified.kind === "cancelled") {
                if (p.signal.aborted) {
                    return new Cancelled("user-stop");
                }
                if (expired) {
                    return toFailure(new McpTransportError(`连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求`));
                }
                return notified;
            }
            if (notified.kind === "completed") {
                const sessionId = notified.value.headers.get("Mcp-Session-Id");
                const version = notified.value.headers.get("MCP-Protocol-Version");
                return new Completed({ sessionId: sessionId || session.sessionId, protocolVersion: version || session.protocolVersion });
            }
            return notified;
        }
        return initialized;
    } finally {
        clearTimeout(timer);
        p.signal.removeEventListener("abort", onAbort);
    }
}

/** 续用已有会话：协议版本只在握手时协商，库里没有存，续用时按最新版本发。 */
function resumeSession(sessionId: string): McpSession {
    return { sessionId, protocolVersion: LATEST_PROTOCOL_VERSION };
}

export class McpClient implements McpClientPort {
    constructor(private readonly http: LlmHttpClient) {}

    /** 拉工具清单：没有会话编号先握手，分页拉完，交还工具定义与新会话编号（有变化时）。 */
    async listTools(server: McpServer, authToken: string | null, sessionId: string | null, signal: AbortSignal): Promise<Outcome<Sessioned<readonly McpToolDefinition[]>>> {
        let activeSession = sessionId === null ? null : resumeSession(sessionId);
        if (activeSession === null) {
            const opened = await initializeSession({ http: this.http, server, authToken, signal });
            if (opened.kind !== "completed") {
                return opened;
            }
            activeSession = opened.value;
        }
        const tools: McpToolDefinition[] = [];
        let cursor: string | undefined;
        while (true) {
            const called = await requestJsonRpc({ http: this.http, server, authToken, session: activeSession, id: REQUEST_ID, method: "tools/list", ...(cursor === undefined ? {} : { params: { cursor } }), signal });
            if (called.kind !== "completed") {
                return called;
            }
            activeSession = { sessionId: called.value.sessionId ?? activeSession.sessionId, protocolVersion: called.value.protocolVersion ?? activeSession.protocolVersion };
            const result = called.value.result;
            if (!Guards.isRecord(result) || !Array.isArray(result.tools)) {
                return toFailure(rawTransportError("MCP tools/list result has no tools array", called.value.raw));
            }
            for (const tool of result.tools) {
                if (Guards.isRecord(tool) && typeof tool.name === "string") {
                    tools.push({ name: tool.name, ...(typeof tool.description === "string" ? { description: tool.description } : {}), ...(Guards.isRecord(tool.inputSchema) ? { inputSchema: tool.inputSchema } : {}) });
                }
            }
            const nextCursor = result.nextCursor;
            if (typeof nextCursor !== "string") {
                break;
            }
            cursor = nextCursor;
        }
        const finalSessionId = activeSession.sessionId;
        return new Completed({ value: tools, sessionId: finalSessionId === sessionId ? null : finalSessionId });
    }

    /** 调工具：没有会话编号先握手；连接断了（没有 HTTP 响应）重新握手再试一次。 */
    async callTool(server: McpServer, authToken: string | null, sessionId: string | null, toolName: string, args: unknown, signal: AbortSignal): Promise<Outcome<Sessioned<unknown>>> {
        let activeSession = sessionId === null ? null : resumeSession(sessionId);
        let retried = false;
        while (true) {
            if (activeSession === null) {
                const opened = await initializeSession({ http: this.http, server, authToken, signal });
                if (opened.kind !== "completed") {
                    return opened;
                }
                activeSession = opened.value;
            }
            const called = await requestJsonRpc({ http: this.http, server, authToken, session: activeSession, id: REQUEST_ID, method: "tools/call", params: { name: toolName, arguments: Guards.isRecord(args) ? args : {} }, signal });
            if (called.kind === "completed") {
                const finalSessionId = called.value.sessionId ?? activeSession.sessionId;
                return new Completed({ value: called.value.result, sessionId: finalSessionId === sessionId ? null : finalSessionId });
            }
            if (called.kind !== "failed") {
                return called;
            }
            const cause = called.error.cause;
            if (retried || !(cause instanceof McpTransportError) || cause.raw !== null) {
                return called;
            }
            retried = true;
            activeSession = null;
        }
    }

}
