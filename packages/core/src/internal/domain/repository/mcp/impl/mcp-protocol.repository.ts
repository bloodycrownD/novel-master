/**
 * MCP 协议仓储：工具清单拉取 / 工具调用的网络层与 OAuth 纯网络步骤。
 * 发请求能力取 TransportRegistry 登记的 fetch（未登记回落全局 fetch）；
 * 不读表、不读密钥，地址 / 令牌 / 会话编号 / 超时都由调用方传入。
 *
 * @module domain/repository/mcp/impl/mcp-protocol.repository
 */

import { SdkError, SdkErrorCode, discoverAuthorizationServerMetadata, discoverOAuthProtectedResourceMetadata, discoverOAuthServerInfo, exchangeAuthorization, refreshAuthorization, registerClient, startAuthorization } from "@modelcontextprotocol/client";
import type { OAuthDiscoveryState, StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Cancelled, Completed, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { TransportRegistry } from "@/api/driver/transport.js";
import type { FetchFn } from "@/api/common/net/http-util.js";
import { McpFailureClassifier } from "@/internal/domain/component/mcp/mcp-failure-classifier.js";
import { McpFailureOps, type McpFailure } from "@/internal/domain/model/mcp/mcp-failure.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import { McpServerRules } from "@/api/model/mcp/mcp-server-rules.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import { OfficialMcpClient } from "@/internal/infra/mcp/impl/official-mcp-client.js";
import { McpTransportError } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { McpOAuthAuthorization, McpOAuthAuthorizeParams, McpOAuthExchangeParams, McpOAuthRefreshParams, McpOAuthRegisterParams, McpProtocolPort } from "@/internal/domain/repository/mcp/port/mcp-protocol.port.js";

/** 单 server 握手这一段的预算上限。 */
const MCP_CONNECT_BUDGET_MS = 8_000;

/** 打开临时 client 的结果：成功拿到 client / 被调用方中止 / 已知失败。 */
type ClientOpen =
    | { readonly ok: true; readonly client: OfficialMcpClient }
    | { readonly ok: false; readonly cancelled: true }
    | { readonly ok: false; readonly cancelled: false; readonly failure: McpFailure };

/** auth 失败的 action 按 server 鉴权配置细化（bearer → fix-config，其余 → reauthorize）。 */
const withAuthAction = (config: McpServer, failure: McpFailure): McpFailure => ({...failure, action: McpFailureClassifier.actionForKind(failure.kind, config.authType)});

/** 任意错误 → McpFailure：没有响应的传输错误归 network / retry，有响应的按 raw 四层分类；官方超时归 network / retry；其余按文本归 unknown。 */
const failureOf = (config: McpServer, error: unknown): McpFailure => {
    if (error instanceof McpTransportError) {
        if (error.raw == null) {
            return withAuthAction(config, { kind: "network", action: "retry", detail: error.message });
        }
        return withAuthAction(config, McpFailureClassifier.classify({ status: error.raw.status, contentType: error.raw.contentType, body: error.raw.body ?? error.message, wwwAuthenticate: error.wwwAuthenticate }));
    }
    if (SdkError.isInstance(error)) {
        const kind = error.code === SdkErrorCode.RequestTimeout ? "network" : "protocol";
        return withAuthAction(config, { kind, action: kind === "network" ? "retry" : "report", detail: error.message });
    }
    return withAuthAction(config, McpFailureClassifier.classify({ body: error instanceof Error ? error.message : String(error) }));
};

/** 把可能失败的 Promise 收成 Result：抛出物原样进 Err，不在这里重抛。 */
const settlePromise = async <T>(pending: Promise<T>): Promise<Result<T, unknown>> => pending.then((value) => Result.ok<T>(value), (error: unknown) => Result.err<unknown>(error));

/** McpFailure 挂到 AppError.cause 上交给上层（调用方要按 404 判会话失效，也要还原原始失败）。 */
const failureError = (failure: McpFailure): AppError => new AppError("INFRA_UNEXPECTED_ERROR", { detail: failure.detail }, { cause: failure });

/** 空串按未保存处理。 */
const normalizeSessionId = (sessionId: string | null): string | null => (sessionId != null && sessionId !== "" ? sessionId : null);

/** 只把服务器这次发回的新编号交出去；没变（或没发）返回 null。 */
const issuedSessionId = (previous: string | null, client: OfficialMcpClient): string | null => {
    const current = client.sessionId();
    return current !== null && current !== previous ? current : null;
};

/** OAuth 网络失败统一收成 AppError（detail 保留 SDK 原文，由编排层按场景包前缀）。 */
const oauthNetworkError = (error: unknown): AppError => new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) });

/** 打开临时 client：带 sessionId 直接续用不握手；没有就握手并套连接预算（父信号中止优先判取消）。 */
const openClient = async (server: McpServer, authToken: string | null, sessionId: string | null, parentSignal: AbortSignal): Promise<ClientOpen> => {
    const base = { url: server.url, authToken, timeoutMs: server.settings.timeoutMs };
    if (sessionId != null) {
        const connected = await settlePromise(OfficialMcpClient.connect({ ...base, sessionId }, parentSignal));
        if (connected.ok) {
            return { ok: true, client: connected.value };
        }
        if (RequestAbort.isAbortLikeError(connected.error) || parentSignal.aborted) {
            return { ok: false, cancelled: true };
        }
        return { ok: false, cancelled: false, failure: failureOf(server, connected.error) };
    }
    const budgetMs = Math.min(server.settings.timeoutMs, MCP_CONNECT_BUDGET_MS);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budgetMs);
    // nm-style: keep-closure — add/removeEventListener 同引用不变量，需要持引用闭包。
    const onParentAbort = (): void => {
        controller.abort();
    };
    if (parentSignal.aborted) {
        controller.abort();
    } else {
        parentSignal.addEventListener("abort", onParentAbort);
    }
    try {
        const connected = await settlePromise(OfficialMcpClient.connect(base, controller.signal));
        if (!connected.ok) {
            if (RequestAbort.isAbortLikeError(connected.error) || controller.signal.aborted) {
                if (parentSignal.aborted) {
                    return { ok: false, cancelled: true };
                }
                return { ok: false, cancelled: false, failure: { kind: "network", action: "retry", detail: `连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求` } };
            }
            return { ok: false, cancelled: false, failure: failureOf(server, connected.error) };
        }
        return { ok: true, client: connected.value };
    } finally {
        clearTimeout(timer);
        parentSignal.removeEventListener("abort", onParentAbort);
    }
};

export class McpProtocolRepository implements McpProtocolPort {
    private get fetchFn(): FetchFn {
        return TransportRegistry.get()?.fetch ?? globalThis.fetch;
    }

    /** 拉工具清单：有会话编号直接请求，没有就先握手。返回新会话编号（有变化时）与工具定义。 */
    listTools(server: McpServer, authToken: string | null, sessionId: string | null): InFlightRequest<Sessioned<readonly McpToolDefinition[]>> {
        const controller = new AbortController();
        const initialSession = normalizeSessionId(sessionId);
        // nm-style: keep-local — 请求必须立即开跑，同时把 abort 交给调用方；命名局部 async 闭包避免立即执行函数形态。
        const attempt = async (): Promise<Outcome<Sessioned<readonly McpToolDefinition[]>>> => {
            // nm-style: keep-branch — sse 不支持在发起前短路，后续拉取主体保持平铺。
            if (!McpServerRules.isTransportSupported(server)) {
                return new Failed(failureError(McpFailureOps.unsupportedTransport(server.transportType)));
            }
            const opened = await openClient(server, authToken, initialSession, controller.signal);
            // nm-style: keep-branch — 没打开 client 先把取消 / 失败交还，后续请求主体保持平铺。
            if (!opened.ok) {
                return opened.cancelled ? new Cancelled("user-stop") : new Failed(failureError(opened.failure));
            }
            const client = opened.client;
            const listed = await settlePromise(client.listTools(controller.signal));
            if (!listed.ok) {
                const aborted = RequestAbort.isAbortLikeError(listed.error) || controller.signal.aborted;
                const failure = aborted ? null : failureOf(server, listed.error);
                await client.close().catch(() => undefined);
                return aborted ? new Cancelled("user-stop") : new Failed(failureError(failure!));
            }
            const value: readonly McpToolDefinition[] = listed.value.map((tool) => ({
                name: tool.name,
                ...(tool.description === undefined ? {} : {description: tool.description}),
                ...(tool.inputSchema === undefined ? {} : {inputSchema: tool.inputSchema}),
            }));
            const session = issuedSessionId(initialSession, client);
            await client.close().catch(() => undefined);
            return new Completed({ value, sessionId: session });
        };
        return { result: attempt(), abort: () => controller.abort() };
    }

    /** 调用 MCP 工具：没有会话编号先握手；连接级失败重握手重试一次；会话失效失败交还调用方处理。 */
    callTool(server: McpServer, authToken: string | null, sessionId: string | null, toolName: string, args: unknown): InFlightRequest<Sessioned<unknown>> {
        const controller = new AbortController();
        const initialSession = normalizeSessionId(sessionId);
        // nm-style: keep-local — 请求必须立即开跑，同时把 abort 交给调用方；命名局部 async 闭包避免立即执行函数形态。
        const attempt = async (): Promise<Outcome<Sessioned<unknown>>> => {
            if (server.enabled === false) {
                return new Failed(failureError({ kind: "server", action: "fix-config", detail: `MCP 服务器 ${server.id} 已停用` }));
            }
            if (!McpServerRules.isTransportSupported(server)) {
                return new Failed(failureError(McpFailureOps.unsupportedTransport(server.transportType)));
            }
            const opened = await openClient(server, authToken, initialSession, controller.signal);
            // nm-style: keep-branch — 没打开 client 先把取消 / 失败交还，后续调用与重试主体保持平铺。
            if (!opened.ok) {
                return opened.cancelled ? new Cancelled("user-stop") : new Failed(failureError(opened.failure));
            }
            const firstClient = opened.client;
            const called = await settlePromise(firstClient.callTool(toolName, args, controller.signal));
            if (called.ok) {
                const session = issuedSessionId(initialSession, firstClient);
                await firstClient.close().catch(() => undefined);
                return new Completed({ value: called.value, sessionId: session });
            }
            if (RequestAbort.isAbortLikeError(called.error) || controller.signal.aborted) {
                await firstClient.close().catch(() => undefined);
                return new Cancelled("user-stop");
            }
            const transportError = called.error instanceof McpTransportError ? called.error : null;
            const connectionLost = transportError !== null && transportError.raw == null;
            if (!connectionLost) {
                const failure = failureOf(server, called.error);
                await firstClient.close().catch(() => undefined);
                return new Failed(failureError(failure));
            }
            await firstClient.close().catch(() => undefined);
            const reopened = await openClient(server, authToken, null, controller.signal);
            // nm-style: keep-branch — 重连握手没成功先把取消 / 失败交还，后续重试主体保持平铺。
            if (!reopened.ok) {
                return reopened.cancelled ? new Cancelled("user-stop") : new Failed(failureError(reopened.failure));
            }
            const secondClient = reopened.client;
            const retried = await settlePromise(secondClient.callTool(toolName, args, controller.signal));
            if (retried.ok) {
                const session = issuedSessionId(initialSession, secondClient);
                await secondClient.close().catch(() => undefined);
                return new Completed({ value: retried.value, sessionId: session });
            }
            const retryAborted = RequestAbort.isAbortLikeError(retried.error) || controller.signal.aborted;
            const retryFailure = retryAborted ? null : failureOf(server, retried.error);
            await secondClient.close().catch(() => undefined);
            return retryAborted ? new Cancelled("user-stop") : new Failed(failureError(retryFailure!));
        };
        return { result: attempt(), abort: () => controller.abort() };
    }

    async discoverOAuth(serverUrl: string, cached?: OAuthDiscoveryState): Promise<Result<OAuthDiscoveryState, AppError>> {
        try {
            const fetchFn = this.fetchFn;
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
                            return Result.err(oauthNetworkError(error));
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
            return Result.err(oauthNetworkError(error));
        }
    }

    async registerOAuthClient(params: McpOAuthRegisterParams): Promise<Result<StoredOAuthClientInformation, AppError>> {
        try {
            const client = await registerClient(params.authorizationServerUrl, {
                ...(params.metadata === undefined ? {} : { metadata: params.metadata }),
                clientMetadata: params.clientMetadata,
                ...(params.scope === undefined ? {} : { scope: params.scope }),
                fetchFn: this.fetchFn,
            });
            return Result.ok(client);
        } catch (error) {
            return Result.err(oauthNetworkError(error));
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
            return Result.err(oauthNetworkError(error));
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
                fetchFn: this.fetchFn,
            });
            return Result.ok(tokens);
        } catch (error) {
            return Result.err(oauthNetworkError(error));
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
                fetchFn: this.fetchFn,
            });
            return Result.ok(tokens);
        } catch (error) {
            return Result.err(oauthNetworkError(error));
        }
    }
}
