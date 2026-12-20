/**
 * MCP 协议仓储：工具清单拉取 / 工具调用的网络层与 OAuth 纯网络步骤。
 * 工具请求直接用 HTTP 客户端发 JSON-RPC：握手（initialize + initialized 通知）、
 * 普通请求带会话与协议版本、响应按 content-type 解析 JSON 或 SSE 并按 id 取对应消息；
 * 失败原文交给失败分类器。不读表、不读密钥，地址 / 令牌 / 会话编号 / 超时都由调用方传入。
 *
 * @module domain/repository/mcp/impl/mcp-protocol.repository
 */

import { discoverAuthorizationServerMetadata, discoverOAuthProtectedResourceMetadata, discoverOAuthServerInfo, exchangeAuthorization, refreshAuthorization, registerClient, startAuthorization } from "@modelcontextprotocol/client";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/client";
import type { OAuthDiscoveryState, StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Cancelled, Completed, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import type { HttpRawResponse } from "@/api/common/net/http-util.js";
import { Guards } from "@/api/common/util/guards.js";
import { McpFailureClassifier } from "@/internal/domain/component/mcp/mcp-failure-classifier.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import type { McpFailure } from "@/internal/domain/model/mcp/mcp-failure.js";
import { McpTransportError } from "@/internal/domain/model/mcp/mcp-transport-error.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import { McpRequestHeaders } from "@/internal/infra/mcp/logic/build-request-headers.js";
import { ParseSseFrames } from "@/internal/infra/mcp/logic/parse-sse-frames.js";
import type { McpOAuthAuthorization, McpOAuthAuthorizeParams, McpOAuthExchangeParams, McpOAuthRefreshParams, McpOAuthRegisterParams, McpProtocolPort } from "@/internal/domain/repository/mcp/port/mcp-protocol.port.js";

/** 单台服务器握手这一段的预算上限。 */
const HANDSHAKE_BUDGET_MS = 8_000;

/** 握手时声明的客户端信息。 */
const CLIENT_INFO = { name: "novel-master", version: "0.0.0" } as const;

/** 每条 JSON-RPC 请求使用的编号（响应按它匹配）。 */
const REQUEST_ID = 1;

interface McpSessionState {
    readonly sessionId: string | null;
    readonly protocolVersion: string;
}

interface McpSessionParams {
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
    readonly session: McpSessionState | null;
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

/** 失败统一转成结果：被取消算取消，其余按服务器配置归类后挂到错误上。 */
function toFailure(server: McpServer, error: unknown, cancelled: boolean): Failed | Cancelled {
    if (!cancelled) {
        const failure = McpFailureClassifier.classifyError(server, error);
        return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: failure.detail }, { cause: failure }));
    }
    return new Cancelled("user-stop");
}

/** 带原始响应的传输错误（非 2xx 与解析失败）。 */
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
            return toFailure(p.server, new McpTransportError(`MCP request timed out after ${timeoutMs}ms`), false);
        }
        if (!fetched.ok) {
            return toFailure(p.server, new McpTransportError(`MCP request failed: ${fetched.error.message}`), false);
        }
        if (fetched.value.status < 200 || fetched.value.status >= 300) {
            return toFailure(p.server, rawTransportError(`MCP server returned HTTP ${fetched.value.status}`, fetched.value), false);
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
        return toFailure(p.server, parsed.error, false);
    }
    return posted;
}

/** 握手：在预算内发 initialize + initialized 通知，返回会话编号与协商的协议版本。 */
async function initializeSession(p: McpSessionParams): Promise<Outcome<McpSessionState>> {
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
                return toFailure(p.server, new McpTransportError(`连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求`), false);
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
            const session: McpSessionState = { sessionId: initialized.value.sessionId, protocolVersion };
            const headers = McpRequestHeaders.build({ authToken: p.authToken, sessionId: session.sessionId, protocolVersion: session.protocolVersion });
            const notified = await postJsonRpc({ http: p.http, server: p.server, headers, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), signal: budget.signal });
            if (notified.kind === "cancelled") {
                if (p.signal.aborted) {
                    return new Cancelled("user-stop");
                }
                if (expired) {
                    return toFailure(p.server, new McpTransportError(`连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求`), false);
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

export class McpProtocolRepository implements McpProtocolPort {
    constructor(private readonly http: LlmHttpClient) {}

    /** 拉工具清单：有会话编号直接请求，没有就先握手；分页拉完拼成一份。返回新会话编号（有变化时）与工具定义。 */
    listTools(server: McpServer, authToken: string | null, sessionId: string | null): InFlightRequest<Sessioned<readonly McpToolDefinition[]>> {
        const controller = new AbortController();
        const initialSessionId = sessionId != null && sessionId !== "" ? sessionId : null;
        const attempt = async (): Promise<Outcome<Sessioned<readonly McpToolDefinition[]>>> => {
            let session: McpSessionState | null = initialSessionId === null ? null : { sessionId: initialSessionId, protocolVersion: LATEST_PROTOCOL_VERSION };
            if (session === null) {
                const opened = await initializeSession({ http: this.http, server, authToken, signal: controller.signal });
                if (opened.kind !== "completed") {
                    return opened;
                }
                session = opened.value;
            }
            const tools: McpToolDefinition[] = [];
            let cursor: string | undefined;
            while (true) {
                const called = await requestJsonRpc({ http: this.http, server, authToken, session, id: REQUEST_ID, method: "tools/list", ...(cursor === undefined ? {} : { params: { cursor } }), signal: controller.signal });
                if (called.kind !== "completed") {
                    return called;
                }
                session = { sessionId: called.value.sessionId ?? session.sessionId, protocolVersion: called.value.protocolVersion ?? session.protocolVersion };
                const result = called.value.result;
                if (!Guards.isRecord(result) || !Array.isArray(result.tools)) {
                    return toFailure(server, rawTransportError("MCP tools/list result has no tools array", called.value.raw), false);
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
            return new Completed({ value: tools, sessionId: session.sessionId === initialSessionId ? null : session.sessionId });
        };
        return { result: attempt(), abort: () => controller.abort() };
    }

    /** 调用 MCP 工具：没有会话编号先握手；连接断了就重新握手再试一次；会话失效的失败交还调用方处理。 */
    callTool(server: McpServer, authToken: string | null, sessionId: string | null, toolName: string, args: unknown): InFlightRequest<Sessioned<unknown>> {
        const controller = new AbortController();
        const initialSessionId = sessionId != null && sessionId !== "" ? sessionId : null;
        const attempt = async (): Promise<Outcome<Sessioned<unknown>>> => {
            if (server.enabled === false) {
                const detail = `MCP 服务器 ${server.id} 已停用`;
                return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: { kind: "server", action: "fix-config", detail } }));
            }
            let session: McpSessionState | null = initialSessionId === null ? null : { sessionId: initialSessionId, protocolVersion: LATEST_PROTOCOL_VERSION };
            let retried = false;
            while (true) {
                if (session === null) {
                    const opened = await initializeSession({ http: this.http, server, authToken, signal: controller.signal });
                    if (opened.kind !== "completed") {
                        return opened;
                    }
                    session = opened.value;
                }
                const called = await requestJsonRpc({ http: this.http, server, authToken, session, id: REQUEST_ID, method: "tools/call", params: { name: toolName, arguments: Guards.isRecord(args) ? args : {} }, signal: controller.signal });
                if (called.kind === "completed") {
                    const finalSessionId = called.value.sessionId ?? session.sessionId;
                    return new Completed({ value: called.value.result, sessionId: finalSessionId === initialSessionId ? null : finalSessionId });
                }
                if (called.kind !== "failed") {
                    return called;
                }
                const failure = called.error.cause as McpFailure | undefined;
                if (retried || failure?.kind !== "network") {
                    return called;
                }
                retried = true;
                session = null;
            }
        };
        return { result: attempt(), abort: () => controller.abort() };
    }

    async discoverOAuth(serverUrl: string, cached?: OAuthDiscoveryState): Promise<Result<OAuthDiscoveryState, AppError>> {
        try {
            const fetchFn = HttpUtil.fetchFn();
            if (cached?.authorizationServerUrl != null) {
                const authorizationServerUrl = cached.authorizationServerUrl;
                let metadata = cached.authorizationServerMetadata;
                if (metadata === undefined) {
                    metadata = await discoverAuthorizationServerMetadata(authorizationServerUrl, { fetchFn });
                }
                let resourceMetadata = cached.resourceMetadata;
                if (resourceMetadata === undefined) {
                    try {
                        resourceMetadata = await discoverOAuthProtectedResourceMetadata(serverUrl, cached.resourceMetadataUrl == null ? undefined : { resourceMetadataUrl: cached.resourceMetadataUrl }, fetchFn);
                    } catch (error) {
                        if (error instanceof TypeError) {
                            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
                        }
                    }
                }
                return Result.ok({
                    authorizationServerUrl,
                    ...(metadata === undefined ? {} : { authorizationServerMetadata: metadata }),
                    ...(resourceMetadata === undefined ? {} : { resourceMetadata }),
                    ...(cached.resourceMetadataUrl === undefined ? {} : { resourceMetadataUrl: cached.resourceMetadataUrl }),
                });
            }
            const info = await discoverOAuthServerInfo(serverUrl, { fetchFn });
            return Result.ok({ ...info });
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }

    async registerOAuthClient(params: McpOAuthRegisterParams): Promise<Result<StoredOAuthClientInformation, AppError>> {
        try {
            const client = await registerClient(params.authorizationServerUrl, {
                ...(params.metadata === undefined ? {} : { metadata: params.metadata }),
                clientMetadata: params.clientMetadata,
                ...(params.scope === undefined ? {} : { scope: params.scope }),
                fetchFn: HttpUtil.fetchFn(),
            });
            return Result.ok(client);
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }

    async startOAuthAuthorization(params: McpOAuthAuthorizeParams): Promise<Result<McpOAuthAuthorization, AppError>> {
        try {
            const started = await startAuthorization(params.authorizationServerUrl, {
                ...(params.metadata === undefined ? {} : { metadata: params.metadata }),
                clientInformation: params.clientInformation,
                redirectUrl: params.redirectUrl,
                ...(params.scope === undefined ? {} : { scope: params.scope }),
                ...(params.state === undefined ? {} : { state: params.state }),
                ...(params.resource === undefined ? {} : { resource: params.resource }),
            });
            return Result.ok({ authorizationUrl: started.authorizationUrl, codeVerifier: started.codeVerifier });
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }

    async exchangeOAuthCode(params: McpOAuthExchangeParams): Promise<Result<StoredOAuthTokens, AppError>> {
        try {
            const tokens = await exchangeAuthorization(params.authorizationServerUrl, {
                ...(params.metadata === undefined ? {} : { metadata: params.metadata }),
                clientInformation: params.clientInformation,
                authorizationCode: params.authorizationCode,
                codeVerifier: params.codeVerifier,
                redirectUri: params.redirectUri,
                ...(params.resource === undefined ? {} : { resource: params.resource }),
                fetchFn: HttpUtil.fetchFn(),
            });
            return Result.ok(tokens);
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }

    // nm-style: keep-public — MCP OAuth 纯网络端口方法（刷新令牌）；当前授权流恒强制重授权暂不经过刷新分支，能力供传输 401 静默刷新接线。
    async refreshOAuthTokens(params: McpOAuthRefreshParams): Promise<Result<StoredOAuthTokens, AppError>> {
        try {
            const tokens = await refreshAuthorization(params.authorizationServerUrl, {
                ...(params.metadata === undefined ? {} : { metadata: params.metadata }),
                clientInformation: params.clientInformation,
                refreshToken: params.refreshToken,
                ...(params.scope === undefined ? {} : { scope: params.scope }),
                ...(params.resource === undefined ? {} : { resource: params.resource }),
                fetchFn: HttpUtil.fetchFn(),
            });
            return Result.ok(tokens);
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }
}
