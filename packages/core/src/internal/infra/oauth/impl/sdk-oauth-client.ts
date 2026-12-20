/**
 * OAuth 客户端：MCP 官方 SDK 的授权步骤薄封装，发请求能力从 HttpUtil 取传输（未登记回落全局 fetch）。
 *
 * @module infra/oauth/impl/oauth-client
 */

import { discoverAuthorizationServerMetadata, discoverOAuthProtectedResourceMetadata, discoverOAuthServerInfo, exchangeAuthorization, refreshAuthorization, registerClient, startAuthorization } from "@modelcontextprotocol/client";
import type { OAuthDiscoveryState, StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import type { OAuthAuthorizeParams, OAuthClientPort, OAuthExchangeParams, OAuthRefreshParams, OAuthRegisterParams } from "../port/oauth-client.port.js";

export class SdkOAuthClient implements OAuthClientPort {
    async discover(serverUrl: string, cached?: OAuthDiscoveryState): Promise<Result<OAuthDiscoveryState, AppError>> {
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
                return Result.ok({ authorizationServerUrl, ...(metadata === undefined ? {} : { authorizationServerMetadata: metadata }), ...(resourceMetadata === undefined ? {} : { resourceMetadata }), ...(cached.resourceMetadataUrl === undefined ? {} : { resourceMetadataUrl: cached.resourceMetadataUrl }) });
            }
            return Result.ok({ ...(await discoverOAuthServerInfo(serverUrl, { fetchFn })) });
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }

    async registerClient(params: OAuthRegisterParams): Promise<Result<StoredOAuthClientInformation, AppError>> {
        try {
            return Result.ok(await registerClient(params.authorizationServerUrl, { ...(params.metadata === undefined ? {} : { metadata: params.metadata }), clientMetadata: params.clientMetadata, ...(params.scope === undefined ? {} : { scope: params.scope }), fetchFn: HttpUtil.fetchFn() }));
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }

    async startAuthorization(params: OAuthAuthorizeParams): Promise<Result<{ readonly authorizationUrl: URL; readonly codeVerifier: string }, AppError>> {
        try {
            const started = await startAuthorization(params.authorizationServerUrl, { ...(params.metadata === undefined ? {} : { metadata: params.metadata }), clientInformation: params.clientInformation, redirectUrl: params.redirectUrl, ...(params.scope === undefined ? {} : { scope: params.scope }), ...(params.state === undefined ? {} : { state: params.state }), ...(params.resource === undefined ? {} : { resource: params.resource }) });
            return Result.ok({ authorizationUrl: started.authorizationUrl, codeVerifier: started.codeVerifier });
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }

    async exchangeCode(params: OAuthExchangeParams): Promise<Result<StoredOAuthTokens, AppError>> {
        try {
            return Result.ok(await exchangeAuthorization(params.authorizationServerUrl, { ...(params.metadata === undefined ? {} : { metadata: params.metadata }), clientInformation: params.clientInformation, authorizationCode: params.authorizationCode, codeVerifier: params.codeVerifier, redirectUri: params.redirectUri, ...(params.resource === undefined ? {} : { resource: params.resource }), fetchFn: HttpUtil.fetchFn() }));
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }

    async refresh(params: OAuthRefreshParams): Promise<Result<StoredOAuthTokens, AppError>> {
        try {
            return Result.ok(await refreshAuthorization(params.authorizationServerUrl, { ...(params.metadata === undefined ? {} : { metadata: params.metadata }), clientInformation: params.clientInformation, refreshToken: params.refreshToken, ...(params.scope === undefined ? {} : { scope: params.scope }), ...(params.resource === undefined ? {} : { resource: params.resource }), fetchFn: HttpUtil.fetchFn() }));
        } catch (error) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: error instanceof Error ? error.message : String(error) }));
        }
    }
}
