/**
 * MCP OAuth 授权管理器（登记行 `mcpOAuthManager`）：start 发起授权跳转，
 * handleCallback 接住回调并完成 code 换 token，一次性授权状态无论成败都在收尾时清掉。
 * 编排在本管理器：读服务器行、读写服务器行上的 OAuth 状态、校验回调；
 * 纯网络步骤（discovery / DCR / 授权 URL / code 换 token / 刷新）委托给
 * `McpProtocolRepository`，仓储只收参数、只返回结果。
 *
 * @module domain/manager/mcp/mcp-oauth.manager
 */

import { checkResourceAllowed, resolveClientMetadata, resourceUrlFromServerUrl } from "@modelcontextprotocol/client";
import type { StoredOAuthClientInformation } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import { Errors } from "@/api/common/errors/errors.js";
import { Result } from "@/api/common/errors/result.js";
import { Random } from "@/api/common/util/random.js";
import type { McpOAuthCallback } from "@/api/model/mcp/mcp-config.js";
import type { McpServerOAuthState } from "@/api/model/mcp/mcp-server.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class McpOAuthManager extends BaseManager {
    protected readonly row = "mcpOAuthManager";

    private get mcpManager() { return this.container.get("mcpManager"); }
    private get mcpProtocolRepository() { return this.container.get("mcpProtocolRepository"); }

    /** 发起授权：`redirectUrl` 由调用方先定好（桌面先起本地 server 拿端口再调；start 不负责选端口）。 */
    async start(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>> {
        const found = await this.mcpManager.queryById(serverId);
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!found.ok || found.value == null) {
            return Result.err(found.ok ? new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器未配置: ${serverId}` }) : found.error);
        }
        const server = found.value;
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (server.authType !== "oauth") {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器 ${serverId} 未配置 OAuth 鉴权` }));
        }
        let record: Partial<McpServerOAuthState> = server.settings.oauth ?? {};
        if (record.redirectUrl !== redirectUrl) {
            const saved = await this.mcpManager.saveOAuth(serverId, { redirectUrl });
            if (!saved.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(saved.error)}` }));
            }
            record = saved.value;
        }
        const clientMetadata = resolveClientMetadata({ clientMetadata: { client_name: "nm", redirect_uris: [redirectUrl], response_types: ["code"], grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "none" }, redirectUrl });
        const discovered = await this.mcpProtocolRepository.discoverOAuth(server.url, record.discovery);
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!discovered.ok) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(discovered.error)}` }));
        }
        const discovery = discovered.value;
        if (record.discovery == null || record.discovery.authorizationServerUrl !== discovery.authorizationServerUrl || record.discovery.authorizationServerMetadata !== discovery.authorizationServerMetadata || record.discovery.resourceMetadata !== discovery.resourceMetadata || record.discovery.resourceMetadataUrl !== discovery.resourceMetadataUrl) {
            const saved = await this.mcpManager.saveOAuth(serverId, { discovery });
            if (!saved.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(saved.error)}` }));
            }
            record = saved.value;
        }
        const metadata = discovery.authorizationServerMetadata;
        const issuer = metadata?.issuer ?? String(discovery.authorizationServerUrl);
        const resourceMetadata = discovery.resourceMetadata;
        if (resourceMetadata != null) {
            const defaultResource = resourceUrlFromServerUrl(server.url);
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
            const registered = await this.mcpProtocolRepository.registerOAuthClient({ authorizationServerUrl: discovery.authorizationServerUrl, ...(metadata === undefined ? {} : { metadata }), clientMetadata, ...(scope === undefined ? {} : { scope }) });
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!registered.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(registered.error)}` }));
            }
            clientInformation = { ...registered.value, issuer };
            const saved = await this.mcpManager.saveOAuth(serverId, { client: clientInformation });
            if (!saved.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(saved.error)}` }));
            }
            record = saved.value;
        } else {
            clientInformation = existingClient;
            if (typeof clientInformation.issuer !== "string") {
                clientInformation = { ...clientInformation, issuer };
                const saved = await this.mcpManager.saveOAuth(serverId, { client: clientInformation });
                if (!saved.ok) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(saved.error)}` }));
                }
                record = saved.value;
            }
        }
        const state = Random.uuid();
        const stateSaved = await this.mcpManager.saveOAuth(serverId, { state });
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!stateSaved.ok) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(stateSaved.error)}` }));
        }
        record = stateSaved.value;
        const started = await this.mcpProtocolRepository.startOAuthAuthorization({ authorizationServerUrl: discovery.authorizationServerUrl, ...(metadata === undefined ? {} : { metadata }), clientInformation, redirectUrl, ...(scope === undefined ? {} : { scope }), state, ...(resource === undefined ? {} : { resource }) });
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!started.ok) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(started.error)}` }));
        }
        const verifierSaved = await this.mcpManager.saveOAuth(serverId, { codeVerifier: started.value.codeVerifier });
        if (!verifierSaved.ok) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${Errors.text(verifierSaved.error)}` }));
        }
        return Result.ok({ authorizeUrl: String(started.value.authorizationUrl) });
    }

    /**
     * 接住回调完成 code 换 token：state 校验（CSRF）→ 仓储换 token → 一次性状态
     * 无论成败都清掉。底层 infra 失败以 Result 冒出，由更上层的 IPC / service 边界收口。
     */
    // nm-style: keep-public — McpService.handleOAuthCallback 经容器行 mcpOAuthManager 转调（动态行取值，按名计数不可见）。
    async handleCallback(serverId: string, callback: McpOAuthCallback): Promise<Result<void, AppError>> {
        const found = await this.mcpManager.queryById(serverId);
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!found.ok || found.value == null) {
            return Result.err(found.ok ? new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器未配置: ${serverId}` }) : found.error);
        }
        const server = found.value;
        const stored: Partial<McpServerOAuthState> = server.settings.oauth ?? {};
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (callback.error != null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `授权服务器返回错误: ${callback.error}` }));
        const pending = stored.state;
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (pending == null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `没有进行中的 OAuth 授权: ${serverId}` }));
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (callback.state !== pending) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "OAuth state 与发起时不一致，可能为 CSRF 或过期回调" }));
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (callback.code == null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "回调缺少授权 code" }));
        const code = callback.code;
        try {
            const cachedDiscovery = stored.discovery;
            const discovered = await this.mcpProtocolRepository.discoverOAuth(server.url, cachedDiscovery);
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
            let record: Partial<McpServerOAuthState> = stored;
            if (record.discovery == null || record.discovery.authorizationServerUrl !== discovery.authorizationServerUrl || record.discovery.authorizationServerMetadata !== discovery.authorizationServerMetadata || record.discovery.resourceMetadata !== discovery.resourceMetadata || record.discovery.resourceMetadataUrl !== discovery.resourceMetadataUrl) {
                const saved = await this.mcpManager.saveOAuth(serverId, { discovery });
                if (!saved.ok) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: ${Errors.text(saved.error)}` }));
                }
                record = saved.value;
            }
            const resourceMetadata = discovery.resourceMetadata;
            if (resourceMetadata != null) {
                const defaultResource = resourceUrlFromServerUrl(server.url);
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
                const saved = await this.mcpManager.saveOAuth(serverId, { client: stampedClient });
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
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: 缺少 PKCE codeVerifier：${serverId}（授权发起记录丢失，请重新发起授权）` }));
            }
            const exchanged = await this.mcpProtocolRepository.exchangeOAuthCode({ authorizationServerUrl: discovery.authorizationServerUrl, ...(metadata === undefined ? {} : { metadata }), clientInformation: stampedClient, authorizationCode: code, codeVerifier: verifier, redirectUri: redirectUrl, ...(resource === undefined ? {} : { resource }) });
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!exchanged.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: ${Errors.text(exchanged.error)}` }));
            }
            const savedTokens = await this.mcpManager.saveOAuth(serverId, { tokens: { ...exchanged.value, issuer } });
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!savedTokens.ok) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: ${Errors.text(savedTokens.error)}` }));
            }
            return Result.ok(undefined);
        } finally {
            try {
                await this.mcpManager.saveOAuth(serverId, { codeVerifier: undefined, state: undefined });
            } catch {
                // 清理失败不覆盖主结果：残留的 verifier / state 会被下次授权覆盖。
            }
        }
    }
}
