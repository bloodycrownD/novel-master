/**
 * MCP 协议仓储端口：工具清单拉取 / 工具调用的网络层与 OAuth 纯网络步骤。
 * 发请求能力由实现从 TransportRegistry 取 fetch（未登记回落全局 fetch）；
 * 端口方法只收调用方传入的参数，不读表、不读密钥。
 *
 * @module domain/repository/mcp/port/mcp-protocol.port
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import type { AuthorizationServerMetadata, OAuthClientMetadata, OAuthDiscoveryState, StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";

/** 动态注册客户端的参数。 */
export interface McpOAuthRegisterParams {
    readonly authorizationServerUrl: string;
    readonly metadata?: AuthorizationServerMetadata;
    readonly clientMetadata: OAuthClientMetadata;
    readonly scope?: string;
}

/** 构造授权跳转的参数。 */
export interface McpOAuthAuthorizeParams {
    readonly authorizationServerUrl: string;
    readonly metadata?: AuthorizationServerMetadata;
    readonly clientInformation: StoredOAuthClientInformation;
    readonly redirectUrl: string;
    readonly scope?: string;
    readonly state?: string;
    readonly resource?: string;
}

/** 授权跳转结果（URL 给浏览器打开，codeVerifier 落库等回调）。 */
export interface McpOAuthAuthorization {
    readonly authorizationUrl: URL;
    readonly codeVerifier: string;
}

/** 授权码换令牌的参数。 */
export interface McpOAuthExchangeParams {
    readonly authorizationServerUrl: string;
    readonly metadata?: AuthorizationServerMetadata;
    readonly clientInformation: StoredOAuthClientInformation;
    readonly authorizationCode: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
    readonly resource?: string;
}

/** 刷新令牌的参数。 */
export interface McpOAuthRefreshParams {
    readonly authorizationServerUrl: string;
    readonly metadata?: AuthorizationServerMetadata;
    readonly clientInformation: StoredOAuthClientInformation;
    readonly refreshToken: string;
    readonly scope?: string;
    readonly resource?: string;
}

/** MCP 协议网络层：工具请求 + OAuth 授权流程的网络与协议步骤。 */
export interface McpProtocolPort {
    /** 拉工具清单：有会话编号直接请求，没有就先握手。返回新会话编号（有变化时）与工具定义。 */
    listTools(server: McpServer, authToken: string | null, sessionId: string | null): InFlightRequest<Sessioned<readonly McpToolDefinition[]>>;
    /** 调用 MCP 工具：没有会话编号先握手；连接级失败重握手重试一次；会话失效失败交还调用方处理。 */
    callTool(server: McpServer, authToken: string | null, sessionId: string | null, toolName: string, args: unknown): InFlightRequest<Sessioned<unknown>>;
    /** 取授权服务器元数据（传入缓存态时沿缓存补齐），不读写存储。 */
    discoverOAuth(serverUrl: string, cached?: OAuthDiscoveryState): Promise<Result<OAuthDiscoveryState, AppError>>;
    /** 动态注册客户端。 */
    registerOAuthClient(params: McpOAuthRegisterParams): Promise<Result<StoredOAuthClientInformation, AppError>>;
    /** 生成 PKCE verifier 与授权跳转 URL。 */
    startOAuthAuthorization(params: McpOAuthAuthorizeParams): Promise<Result<McpOAuthAuthorization, AppError>>;
    /** 授权码换令牌。 */
    exchangeOAuthCode(params: McpOAuthExchangeParams): Promise<Result<StoredOAuthTokens, AppError>>;
    /** 刷新令牌。 */
    refreshOAuthTokens(params: McpOAuthRefreshParams): Promise<Result<StoredOAuthTokens, AppError>>;
}
