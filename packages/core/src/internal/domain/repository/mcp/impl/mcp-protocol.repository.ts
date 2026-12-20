/**
 * MCP 协议仓储：工具清单拉取 / 工具调用的编排与 OAuth 纯网络步骤。
 * 握手、请求、响应解析、分页与断线重试由 McpClient 负责；仓储只建取消信号、
 * 调客户端、把失败按服务器配置归类。不读表、不读密钥，
 * 地址 / 令牌 / 会话编号 / 超时都由调用方传入。
 *
 * @module domain/repository/mcp/impl/mcp-protocol.repository
 */

import { discoverAuthorizationServerMetadata, discoverOAuthProtectedResourceMetadata, discoverOAuthServerInfo, exchangeAuthorization, refreshAuthorization, registerClient, startAuthorization } from "@modelcontextprotocol/client";
import type { OAuthDiscoveryState, StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { McpFailureClassifier } from "@/internal/domain/component/mcp/mcp-failure-classifier.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import type { McpClientPort } from "@/internal/infra/mcp/ports/mcp-client.port.js";
import type { McpOAuthAuthorization, McpOAuthAuthorizeParams, McpOAuthExchangeParams, McpOAuthRefreshParams, McpOAuthRegisterParams, McpProtocolPort } from "@/internal/domain/repository/mcp/port/mcp-protocol.port.js";

/** 客户端失败按服务器配置归类：detail 取分类结果的原文，cause 保留分类结果供上层读 kind / action / status。 */
function toFailure(server: McpServer, error: AppError): Failed {
    const failure = McpFailureClassifier.classifyError(server, error.cause ?? error);
    return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: failure.detail }, { cause: failure }));
}

export class McpProtocolRepository implements McpProtocolPort {
    constructor(private readonly mcpClient: McpClientPort) {}

    /** 拉工具清单：有会话编号直接续用，没有就先握手；分页拉完拼成一份。返回新会话编号（有变化时）与工具定义。 */
    listTools(server: McpServer, authToken: string | null, sessionId: string | null): InFlightRequest<Sessioned<readonly McpToolDefinition[]>> {
        const controller = new AbortController();
        const attempt = async (): Promise<Outcome<Sessioned<readonly McpToolDefinition[]>>> => {
            const listed = await this.mcpClient.listTools(server, authToken, sessionId, controller.signal);
            return listed.kind === "failed" ? toFailure(server, listed.error) : listed;
        };
        return { result: attempt(), abort: () => controller.abort() };
    }

    /** 调用 MCP 工具：停用的服务器前置短路；没有会话编号先握手；连接断了就重新握手再试一次。 */
    callTool(server: McpServer, authToken: string | null, sessionId: string | null, toolName: string, args: unknown): InFlightRequest<Sessioned<unknown>> {
        const controller = new AbortController();
        const attempt = async (): Promise<Outcome<Sessioned<unknown>>> => {
            if (server.enabled === false) {
                const detail = `MCP 服务器 ${server.id} 已停用`;
                return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: { kind: "server", action: "fix-config", detail } }));
            }
            const called = await this.mcpClient.callTool(server, authToken, sessionId, toolName, args, controller.signal);
            return called.kind === "failed" ? toFailure(server, called.error) : called;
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
