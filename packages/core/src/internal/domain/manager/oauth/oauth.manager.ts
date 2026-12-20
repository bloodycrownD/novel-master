/**
 * OAuth 授权管理器（登记行 `oauthManager`）：发起授权、接住回调完成 code 换 token、取能用的访问令牌。
 * 流程与宿主无关：宿主（`OAuthHost`，定义在本文件）给出自己的地址、当前授权状态和写回状态的办法，
 * MCP 服务器、网站站点各提供一份。纯网络步骤委托 infra 的 `OAuthClient`。
 * 一次性授权状态（校验码、state）无论成败都在回调收尾时清掉。
 *
 * @module domain/manager/oauth/oauth.manager
 */

import { checkResourceAllowed, resolveClientMetadata, resourceUrlFromServerUrl } from "@modelcontextprotocol/client";
import type { StoredOAuthClientInformation } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import { Errors } from "@/api/common/errors/errors.js";
import { Result } from "@/api/common/errors/result.js";
import { Random } from "@/api/common/util/random.js";
import type { OAuthCallback, OAuthState } from "@/api/model/oauth/oauth-state.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * OAuth 流程的宿主：谁在用 OAuth，谁就提供自己的地址、当前授权状态和写回状态的办法。
 * MCP 服务器、网站站点各提供一份；流程管理器只认这份接口，不认具体的域。
 */
export interface OAuthHost {
    /** 受保护资源的地址：发现授权服务器从它起步。 */
    readonly url: string;
    /** 当前已存的授权状态；字段缺省即没有。 */
    readonly state: Partial<OAuthState>;
    /** 读改写状态：合并字段后写回宿主，字段给 undefined 即清除；返回合并后的状态。 */
    save(fields: Partial<OAuthState>): Promise<Result<OAuthState, AppError>>;
}

export class OauthManager extends BaseManager {
    protected readonly row = "oauthManager";

    private get oauthClient() { return this.container.get("oauthClient"); }

    /** 发起授权：`redirectUrl` 由调用方先定好；返回给浏览器打开的地址。 */
    async start(host: OAuthHost, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>> {
        let record: Partial<OAuthState> = host.state;
        if (record.redirectUrl !== redirectUrl) {
            const saved = await host.save({ redirectUrl });
            if (!saved.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(saved.error)}` }));
            }
            record = saved.value;
        }
        const clientMetadata = resolveClientMetadata({ clientMetadata: { client_name: "nm", redirect_uris: [redirectUrl], response_types: ["code"], grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "none" }, redirectUrl });
        const discovered = await this.oauthClient.discover(host.url, record.discovery);
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!discovered.ok) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(discovered.error)}` }));
        }
        const discovery = discovered.value;
        if (record.discovery == null || record.discovery.authorizationServerUrl !== discovery.authorizationServerUrl || record.discovery.authorizationServerMetadata !== discovery.authorizationServerMetadata || record.discovery.resourceMetadata !== discovery.resourceMetadata || record.discovery.resourceMetadataUrl !== discovery.resourceMetadataUrl) {
            const saved = await host.save({ discovery });
            if (!saved.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(saved.error)}` }));
            }
            record = saved.value;
        }
        const metadata = discovery.authorizationServerMetadata;
        const issuer = metadata?.issuer ?? String(discovery.authorizationServerUrl);
        const resourceMetadata = discovery.resourceMetadata;
        if (resourceMetadata != null) {
            const defaultResource = resourceUrlFromServerUrl(host.url);
            if (!checkResourceAllowed({ requestedResource: defaultResource, configuredResource: resourceMetadata.resource })) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `Protected resource ${resourceMetadata.resource} does not match expected ${defaultResource} (or origin)` }));
            }
        }
        const resource = resourceMetadata?.resource;
        let scope = discovery.resourceMetadata?.scopes_supported?.join(" ") || clientMetadata.scope;
        if (scope && metadata?.scopes_supported?.includes("offline_access") && !scope.split(" ").includes("offline_access") && clientMetadata.grant_types?.includes("refresh_token")) {
            scope = `${scope} offline_access`;
        }
        let existingClient = record.client;
        if (existingClient != null && typeof existingClient.issuer === "string" && existingClient.issuer !== issuer && !(existingClient.issuer.endsWith("/") && existingClient.issuer.slice(0, -1) === issuer) && !(issuer.endsWith("/") && issuer.slice(0, -1) === existingClient.issuer)) {
            existingClient = undefined;
        }
        let clientInformation: StoredOAuthClientInformation;
        if (existingClient == null) {
            const registered = await this.oauthClient.registerClient({ authorizationServerUrl: discovery.authorizationServerUrl, ...(metadata === undefined ? {} : { metadata }), clientMetadata, ...(scope === undefined ? {} : { scope }) });
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!registered.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(registered.error)}` }));
            }
            clientInformation = { ...registered.value, issuer };
            const saved = await host.save({ client: clientInformation });
            if (!saved.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(saved.error)}` }));
            }
            record = saved.value;
        } else {
            clientInformation = existingClient;
            if (typeof clientInformation.issuer !== "string") {
                clientInformation = { ...clientInformation, issuer };
                const saved = await host.save({ client: clientInformation });
                if (!saved.ok) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(saved.error)}` }));
                }
                record = saved.value;
            }
        }
        const state = Random.uuid();
        const stateSaved = await host.save({ state });
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!stateSaved.ok) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(stateSaved.error)}` }));
        }
        record = stateSaved.value;
        const started = await this.oauthClient.startAuthorization({ authorizationServerUrl: discovery.authorizationServerUrl, ...(metadata === undefined ? {} : { metadata }), clientInformation, redirectUrl, ...(scope === undefined ? {} : { scope }), state, ...(resource === undefined ? {} : { resource }) });
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!started.ok) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(started.error)}` }));
        }
        const verifierSaved = await host.save({ codeVerifier: started.value.codeVerifier });
        if (!verifierSaved.ok) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(verifierSaved.error)}` }));
        }
        return Result.ok({ authorizeUrl: String(started.value.authorizationUrl) });
    }

    /**
     * 接住回调完成 code 换 token：state 校验（CSRF）→ 换 token → 一次性状态无论成败都清掉。
     */
    async handleCallback(host: OAuthHost, callback: OAuthCallback): Promise<Result<void, AppError>> {
        const stored: Partial<OAuthState> = host.state;
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (callback.error != null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `授权服务器返回错误: ${callback.error}` }));
        const pending = stored.state;
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (pending == null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `没有进行中的 OAuth 授权: ${host.url}` }));
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (callback.state !== pending) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "OAuth state 与发起时不一致，可能为 CSRF 或过期回调" }));
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (callback.code == null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "回调缺少授权 code" }));
        const code = callback.code;
        try {
            const cachedDiscovery = stored.discovery;
            const discovered = await this.oauthClient.discover(host.url, cachedDiscovery);
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!discovered.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: ${Errors.text(discovered.error)}` }));
            }
            const discovery = discovered.value;
            const metadata = discovery.authorizationServerMetadata;
            const issuer = metadata?.issuer ?? String(discovery.authorizationServerUrl);
            const recordedIssuer = cachedDiscovery?.authorizationServerMetadata?.issuer ?? cachedDiscovery?.authorizationServerUrl;
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (recordedIssuer === undefined) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "OAuth code 换 token 失败: discoveryState was not available on the callback leg; ensure the authorization flow persists discoveryState alongside codeVerifier" }));
            }
            // issuer 比较容忍单侧尾部斜杠，与 SDK SEP-2352 同口径。
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (recordedIssuer !== issuer && !(recordedIssuer.endsWith("/") && recordedIssuer.slice(0, -1) === issuer) && !(issuer.endsWith("/") && issuer.slice(0, -1) === recordedIssuer)) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: OAuth authorization server mismatch: recorded ${recordedIssuer}, resolved ${issuer}` }));
            }
            let record: Partial<OAuthState> = stored;
            if (record.discovery == null || record.discovery.authorizationServerUrl !== discovery.authorizationServerUrl || record.discovery.authorizationServerMetadata !== discovery.authorizationServerMetadata || record.discovery.resourceMetadata !== discovery.resourceMetadata || record.discovery.resourceMetadataUrl !== discovery.resourceMetadataUrl) {
                const saved = await host.save({ discovery });
                if (!saved.ok) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: ${Errors.text(saved.error)}` }));
                }
                record = saved.value;
            }
            const resourceMetadata = discovery.resourceMetadata;
            if (resourceMetadata != null) {
                const defaultResource = resourceUrlFromServerUrl(host.url);
                if (!checkResourceAllowed({ requestedResource: defaultResource, configuredResource: resourceMetadata.resource })) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `Protected resource ${resourceMetadata.resource} does not match expected ${defaultResource} (or origin)` }));
                }
            }
            const resource = resourceMetadata?.resource;
            let clientInformation = record.client;
            if (clientInformation != null && typeof clientInformation.issuer === "string" && clientInformation.issuer !== issuer && !(clientInformation.issuer.endsWith("/") && clientInformation.issuer.slice(0, -1) === issuer) && !(issuer.endsWith("/") && issuer.slice(0, -1) === clientInformation.issuer)) {
                clientInformation = undefined;
            }
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (clientInformation == null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "OAuth code 换 token 失败: Existing OAuth client information is required when exchanging an authorization code" }));
            }
            let stampedClient = clientInformation;
            if (typeof stampedClient.issuer !== "string") {
                stampedClient = { ...stampedClient, issuer };
                const saved = await host.save({ client: stampedClient });
                if (!saved.ok) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: ${Errors.text(saved.error)}` }));
                }
                record = saved.value;
            }
            const redirectUrl = record.redirectUrl;
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (redirectUrl == null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "OAuth code 换 token 失败: redirectUrl is required for authorization_code flow" }));
            }
            const verifier = record.codeVerifier;
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (verifier == null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: 缺少 PKCE codeVerifier：${host.url}（授权发起记录丢失，请重新发起授权）` }));
            }
            const exchanged = await this.oauthClient.exchangeCode({ authorizationServerUrl: discovery.authorizationServerUrl, ...(metadata === undefined ? {} : { metadata }), clientInformation: stampedClient, authorizationCode: code, codeVerifier: verifier, redirectUri: redirectUrl, ...(resource === undefined ? {} : { resource }) });
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!exchanged.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: ${Errors.text(exchanged.error)}` }));
            }
            const savedTokens = await host.save({ tokens: { ...exchanged.value, issuer, ...(exchanged.value.expires_in === undefined ? {} : { expiresAtMs: Date.now() + exchanged.value.expires_in * 1000 }) } });
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!savedTokens.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: ${Errors.text(savedTokens.error)}` }));
            }
            return Result.ok(undefined);
        } finally {
            try {
                await host.save({ codeVerifier: undefined, state: undefined });
            } catch {
                // 清理失败不覆盖主结果：残留的校验码 / state 会被下次授权覆盖。
            }
        }
    }

    /**
     * 取一枚能用的访问令牌：没授权给 null；没过期直接给；过期了用刷新令牌换新的并写回。
     * 换不了（没有刷新令牌，或发现缓存、客户端信息丢了）就把旧令牌原样交出去，让请求自己撞 401。
     */
    async accessToken(host: OAuthHost): Promise<Result<string | null, AppError>> {
        const tokens = host.state.tokens;
        if (tokens == null) return Result.ok(null);
        // nm-style: keep-branch — 过期与可否刷新的判断，保持主流程平铺。
        if (tokens.expiresAtMs === undefined || tokens.expiresAtMs - 30_000 > Date.now()) return Result.ok(tokens.access_token);
        const { client, discovery } = host.state;
        // nm-style: keep-branch — 过期与可否刷新的判断，保持主流程平铺。
        if (tokens.refresh_token == null || client == null || discovery == null) return Result.ok(tokens.access_token);
        const refreshed = await this.oauthClient.refresh({ authorizationServerUrl: discovery.authorizationServerUrl, ...(discovery.authorizationServerMetadata === undefined ? {} : { metadata: discovery.authorizationServerMetadata }), clientInformation: client, refreshToken: tokens.refresh_token, ...(tokens.scope === undefined ? {} : { scope: tokens.scope }), ...(discovery.resourceMetadata === undefined ? {} : { resource: discovery.resourceMetadata.resource }) });
        if (refreshed.ok) {
            const saved = await host.save({ tokens: { ...refreshed.value, issuer: tokens.issuer, ...(refreshed.value.expires_in === undefined ? {} : { expiresAtMs: Date.now() + refreshed.value.expires_in * 1000 }) } });
            return saved.ok ? Result.ok(refreshed.value.access_token) : Result.err(saved.error);
        }
        return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 刷新令牌失败: ${Errors.text(refreshed.error)}` }));
    }
}
