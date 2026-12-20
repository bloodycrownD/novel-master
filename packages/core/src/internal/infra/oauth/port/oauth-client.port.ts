/**
 * OAuth 客户端端口（infra）：对授权服务器发请求的五个纯网络步骤。
 * 只收调用方传入的参数，不读表、不存状态。
 *
 * @module infra/oauth/port/oauth-client.port
 */

import type { AuthorizationServerMetadata, OAuthClientMetadata, OAuthDiscoveryState, StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** 动态注册客户端的参数。 */
export interface OAuthRegisterParams {
    readonly authorizationServerUrl: string;
    readonly metadata?: AuthorizationServerMetadata;
    readonly clientMetadata: OAuthClientMetadata;
    readonly scope?: string;
}

/** 构造授权跳转的参数。 */
export interface OAuthAuthorizeParams {
    readonly authorizationServerUrl: string;
    readonly metadata?: AuthorizationServerMetadata;
    readonly clientInformation: StoredOAuthClientInformation;
    readonly redirectUrl: string;
    readonly scope?: string;
    readonly state?: string;
    readonly resource?: string;
}

/** 授权跳转结果：地址给浏览器打开，校验码等回调时用。 */
export interface OAuthAuthorization {
    readonly authorizationUrl: URL;
    readonly codeVerifier: string;
}

/** 授权码换令牌的参数。 */
export interface OAuthExchangeParams {
    readonly authorizationServerUrl: string;
    readonly metadata?: AuthorizationServerMetadata;
    readonly clientInformation: StoredOAuthClientInformation;
    readonly authorizationCode: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
    readonly resource?: string;
}

/** 刷新令牌的参数。 */
export interface OAuthRefreshParams {
    readonly authorizationServerUrl: string;
    readonly metadata?: AuthorizationServerMetadata;
    readonly clientInformation: StoredOAuthClientInformation;
    readonly refreshToken: string;
    readonly scope?: string;
    readonly resource?: string;
}

export interface OAuthClientPort {
    /** 发现授权服务器（传入缓存态时沿缓存补齐）。 */
    discover(serverUrl: string, cached?: OAuthDiscoveryState): Promise<Result<OAuthDiscoveryState, AppError>>;
    registerClient(params: OAuthRegisterParams): Promise<Result<StoredOAuthClientInformation, AppError>>;
    /** 生成 PKCE 校验码与授权跳转地址。 */
    startAuthorization(params: OAuthAuthorizeParams): Promise<Result<OAuthAuthorization, AppError>>;
    exchangeCode(params: OAuthExchangeParams): Promise<Result<StoredOAuthTokens, AppError>>;
    refresh(params: OAuthRefreshParams): Promise<Result<StoredOAuthTokens, AppError>>;
}
