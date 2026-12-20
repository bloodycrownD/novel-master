/**
 * MCP OAuth 授权管理器（登记行 `mcpOAuthManager`）：start 发起授权跳转，
 * handleCallback 接住回调并完成 code 换 token，一次性授权状态无论成败都在收尾时清掉。
 * 编排在本管理器：读服务器行、读写密钥表单键 `mcp/{id}/oauth`、校验回调；
 * 纯网络步骤（discovery / DCR / 授权 URL / code 换 token / 刷新）委托给
 * `McpProtocolRepository`，仓储只收参数、只返回结果。
 *
 * @module domain/manager/mcp/mcp-oauth.manager
 */

import { checkResourceAllowed, resolveClientMetadata, resourceUrlFromServerUrl } from "@modelcontextprotocol/client";
import type { OAuthDiscoveryState, OAuthProtectedResourceMetadata, StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import { Random } from "@/api/common/util/random.js";
import type { McpOAuthCallback } from "@/api/model/mcp/mcp-config.js";
import { McpSecretRefs } from "@/api/model/mcp/mcp-secret-refs.js";
import type { McpServerDto } from "@/api/model/mcp/mcp-server.dto.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

const log = LogFactory.create("mcp.oauth");

/** `mcp/{serverId}/oauth` 单键的持久化形状；undefined 字段经 JSON.stringify 消失即删除语义。 */
interface McpOAuthRecord {
    readonly client?: StoredOAuthClientInformation;
    readonly tokens?: StoredOAuthTokens;
    readonly codeVerifier?: string;
    readonly state?: string;
    readonly redirectUrl?: string;
    readonly discovery?: OAuthDiscoveryState;
}

/** 编排方实际用到的密钥管理器读取面。 */
interface McpOAuthSecretStore {
    queryByRef(ref: string): Promise<Result<string | null, AppError>>;
    insertByRef(ref: string, plain: string): Promise<Result<void, AppError>>;
}

/** 读密钥管理器里的 `mcp/{serverId}/oauth` 并容错归一：缺失回空对象，损坏 JSON / 字段形状不认识按未知丢弃。 */
const loadOAuthRecord = async (secrets: McpOAuthSecretStore, ref: string): Promise<Result<McpOAuthRecord, AppError>> => {
    const found = await secrets.queryByRef(ref);
    if (!found.ok) {
        return Result.err(found.error);
    }
    const raw = found.value;
    // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
    if (raw == null) return Result.ok({});
    const parsed = Json.parseText(raw);
    // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
    if (!parsed.ok || !Guards.isRecord(parsed.value)) return Result.ok({});
    const objectOf = <T>(value: unknown): T | undefined => (Guards.isRecord(value) ? (value as T) : undefined);
    const textOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
    return Result.ok({ client: objectOf(parsed.value.client), tokens: objectOf(parsed.value.tokens), discovery: objectOf(parsed.value.discovery), codeVerifier: textOf(parsed.value.codeVerifier), state: textOf(parsed.value.state), redirectUrl: textOf(parsed.value.redirectUrl) });
};

/** 读改写密钥表单键 JSON（编排方的存储回调）；返回合并后的记录供后续步骤继续用。 */
const saveOAuthRecord = async (secrets: McpOAuthSecretStore, ref: string, fields: Partial<McpOAuthRecord>): Promise<Result<McpOAuthRecord, AppError>> => {
    const loaded = await loadOAuthRecord(secrets, ref);
    // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
    if (!loaded.ok) {
        return Result.err(loaded.error);
    }
    const next = { ...loaded.value, ...fields };
    const saved = await secrets.insertByRef(ref, JSON.stringify(next));
    return saved.ok ? Result.ok(next) : Result.err(saved.error);
};

/** 读服务器行列表并收窄成 HTTP server（配置缺失 / 非 HTTP 都回校验失败）。 */
const pickHttpServer = (serverId: string, servers: readonly McpServerDto[]): Result<McpServerDto, AppError> => {
    const config = servers.find((candidate) => candidate.id === serverId);
    if (config == null) {
        return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器未配置: ${serverId}` }));
    }
    if (config.transportType !== "http") {
        return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器 ${config.id} 不是 HTTP 传输，无法走 OAuth 授权` }));
    }
    return Result.ok(config);
};

/** issuer 比较（容忍单侧尾部斜杠，与 SDK SEP-2352 同口径）。 */
const issuersMatch = (a: string, b: string): boolean => a === b || (a.endsWith("/") && a.slice(0, -1) === b) || (b.endsWith("/") && b.slice(0, -1) === a);

/** 去掉 issuer 对不上的旧客户端信息；无 issuer 戳的旧数据原样返回，由调用方补戳。 */
const discardClientIfIssuerMismatch = (client: StoredOAuthClientInformation | undefined, issuer: string): StoredOAuthClientInformation | undefined => {
    if (client == null) return undefined;
    if (typeof client.issuer !== "string") return client;
    return issuersMatch(client.issuer, issuer) ? client : undefined;
};

/** 资源指示器校验：元数据里的 resource 必须与服务器 URL 匹配，返回元数据原文。 */
const resolveOAuthResource = (serverUrl: string, resourceMetadata: OAuthProtectedResourceMetadata | undefined): Result<string | undefined, AppError> => {
    // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
    if (resourceMetadata == null) return Result.ok(undefined);
    const defaultResource = resourceUrlFromServerUrl(serverUrl);
    if (!checkResourceAllowed({ requestedResource: defaultResource, configuredResource: resourceMetadata.resource })) {
        return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `Protected resource ${resourceMetadata.resource} does not match expected ${defaultResource} (or origin)` }));
    }
    return Result.ok(resourceMetadata.resource);
};

/** 发现态是否要与持久化缓存同步（比较各字段，避免无谓写密钥表）。 */
const discoveryChanged = (previous: OAuthDiscoveryState | undefined, next: OAuthDiscoveryState): boolean => previous == null || previous.authorizationServerUrl !== next.authorizationServerUrl || previous.authorizationServerMetadata !== next.authorizationServerMetadata || previous.resourceMetadata !== next.resourceMetadata || previous.resourceMetadataUrl !== next.resourceMetadataUrl;

/** OAuth 场景错误包装（detail 永远带 SDK 原文 / 原因）。 */
const oauthFailure = (detailPrefix: string, error: unknown): AppError => new AppError("INFRA_VALIDATION_FAILED", { detail: `${detailPrefix}: ${error instanceof Error ? error.message : String(error)}` });

export class McpOAuthManager extends BaseManager {
    protected readonly row = "mcpOAuthManager";

    private get mcpManager() { return this.container.get("mcpManager"); }
    private get secretManager() { return this.container.get("secretManager"); }
    private get mcpProtocolRepository() { return this.container.get("mcpProtocolRepository"); }

    /** 发起授权：`redirectUrl` 由调用方先定好（桌面先起本地 server 拿端口再调；start 不负责选端口）。 */
    async start(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>> {
        const listed = await this.mcpManager.queryByParams({});
        if (!listed.ok) {
            log.warn(`MCP 配置读取失败，按空列表降级: ${listed.error.message}`);
        }
        const server = pickHttpServer(serverId, listed.ok ? listed.value : []);
        if (!server.ok) {
            return Result.err(server.error);
        }
        if (server.value.authType !== "oauth") {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器 ${serverId} 未配置 OAuth 鉴权` }));
        }
        const ref = McpSecretRefs.oauth(serverId);
        const secrets = this.secretManager;
        const loaded = await loadOAuthRecord(secrets, ref);
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!loaded.ok) {
            return Result.err(oauthFailure("OAuth 授权发起失败", loaded.error));
        }
        let record = loaded.value;
        if (record.redirectUrl !== redirectUrl) {
            const saved = await saveOAuthRecord(secrets, ref, { redirectUrl });
            if (!saved.ok) {
                return Result.err(oauthFailure("OAuth 授权发起失败", saved.error));
            }
            record = saved.value;
        }
        const clientMetadata = resolveClientMetadata({ clientMetadata: { client_name: "nm", redirect_uris: [redirectUrl], response_types: ["code"], grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "none" }, redirectUrl });
        const discovered = await this.mcpProtocolRepository.discoverOAuth(server.value.url, record.discovery);
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!discovered.ok) {
            return Result.err(oauthFailure("OAuth 授权发起失败", discovered.error));
        }
        const discovery = discovered.value;
        if (discoveryChanged(record.discovery, discovery)) {
            const saved = await saveOAuthRecord(secrets, ref, { discovery });
            if (!saved.ok) {
                return Result.err(oauthFailure("OAuth 授权发起失败", saved.error));
            }
            record = saved.value;
        }
        const metadata = discovery.authorizationServerMetadata;
        const issuer = metadata?.issuer ?? String(discovery.authorizationServerUrl);
        const resource = resolveOAuthResource(server.value.url, discovery.resourceMetadata);
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!resource.ok) {
            return Result.err(oauthFailure("OAuth 授权发起失败", resource.error));
        }
        let scope = discovery.resourceMetadata?.scopes_supported?.join(" ") || clientMetadata.scope;
        if (scope && metadata?.scopes_supported?.includes("offline_access") && !scope.split(" ").includes("offline_access") && clientMetadata.grant_types?.includes("refresh_token")) {
            scope = `${scope} offline_access`;
        }
        const existingClient = discardClientIfIssuerMismatch(record.client, issuer);
        let clientInformation: StoredOAuthClientInformation;
        if (existingClient == null) {
            const registered = await this.mcpProtocolRepository.registerOAuthClient({ authorizationServerUrl: discovery.authorizationServerUrl, ...(metadata === undefined ? {} : { metadata }), clientMetadata, ...(scope === undefined ? {} : { scope }) });
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!registered.ok) {
                return Result.err(oauthFailure("OAuth 授权发起失败", registered.error));
            }
            clientInformation = { ...registered.value, issuer };
            const saved = await saveOAuthRecord(secrets, ref, { client: clientInformation });
            if (!saved.ok) {
                return Result.err(oauthFailure("OAuth 授权发起失败", saved.error));
            }
            record = saved.value;
        } else {
            clientInformation = existingClient;
            if (typeof clientInformation.issuer !== "string") {
                clientInformation = { ...clientInformation, issuer };
                const saved = await saveOAuthRecord(secrets, ref, { client: clientInformation });
                if (!saved.ok) {
                    return Result.err(oauthFailure("OAuth 授权发起失败", saved.error));
                }
                record = saved.value;
            }
        }
        const state = Random.uuid();
        const stateSaved = await saveOAuthRecord(secrets, ref, { state });
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!stateSaved.ok) {
            return Result.err(oauthFailure("OAuth 授权发起失败", stateSaved.error));
        }
        record = stateSaved.value;
        const started = await this.mcpProtocolRepository.startOAuthAuthorization({ authorizationServerUrl: discovery.authorizationServerUrl, ...(metadata === undefined ? {} : { metadata }), clientInformation, redirectUrl, ...(scope === undefined ? {} : { scope }), state, ...(resource.value === undefined ? {} : { resource: resource.value }) });
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!started.ok) {
            return Result.err(oauthFailure("OAuth 授权发起失败", started.error));
        }
        const verifierSaved = await saveOAuthRecord(secrets, ref, { codeVerifier: started.value.codeVerifier });
        if (!verifierSaved.ok) {
            return Result.err(oauthFailure("OAuth 授权发起失败", verifierSaved.error));
        }
        return Result.ok({ authorizeUrl: String(started.value.authorizationUrl) });
    }

    /**
     * 接住回调完成 code 换 token：state 校验（CSRF）→ 仓储换 token → 一次性状态
     * 无论成败都清掉。密钥管理器 infra 失败以 Result 冒出，由更上层的 IPC / service 边界收口。
     */
    // nm-style: keep-public — McpService.handleOAuthCallback 经容器行 mcpOAuthManager 转调（动态行取值，按名计数不可见）。
    async handleCallback(serverId: string, callback: McpOAuthCallback): Promise<Result<void, AppError>> {
        const listed = await this.mcpManager.queryByParams({});
        if (!listed.ok) {
            log.warn(`MCP 配置读取失败，按空列表降级: ${listed.error.message}`);
        }
        const server = pickHttpServer(serverId, listed.ok ? listed.value : []);
        if (!server.ok) {
            return Result.err(server.error);
        }
        const ref = McpSecretRefs.oauth(serverId);
        const secrets = this.secretManager;
        const loaded = await loadOAuthRecord(secrets, ref);
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (!loaded.ok) {
            return Result.err(loaded.error);
        }
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (callback.error != null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `授权服务器返回错误: ${callback.error}` }));
        const pending = loaded.value.state;
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (pending == null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `没有进行中的 OAuth 授权: ${ref}` }));
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (callback.state !== pending) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "OAuth state 与发起时不一致，可能为 CSRF 或过期回调" }));
        // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
        if (callback.code == null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "回调缺少授权 code" }));
        const code = callback.code;
        try {
            const cachedDiscovery = loaded.value.discovery;
            const discovered = await this.mcpProtocolRepository.discoverOAuth(server.value.url, cachedDiscovery);
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!discovered.ok) {
                return Result.err(oauthFailure("OAuth code 换 token 失败", discovered.error));
            }
            const discovery = discovered.value;
            const metadata = discovery.authorizationServerMetadata;
            const issuer = metadata?.issuer ?? String(discovery.authorizationServerUrl);
            const recordedIssuer = cachedDiscovery?.authorizationServerMetadata?.issuer ?? cachedDiscovery?.authorizationServerUrl;
            if (recordedIssuer === undefined) {
                return Result.err(oauthFailure("OAuth code 换 token 失败", new Error("discoveryState was not available on the callback leg; ensure the authorization flow persists discoveryState alongside codeVerifier")));
            }
            if (!issuersMatch(recordedIssuer, issuer)) {
                return Result.err(oauthFailure("OAuth code 换 token 失败", new Error(`OAuth authorization server mismatch: recorded ${recordedIssuer}, resolved ${issuer}`)));
            }
            let record = loaded.value;
            if (discoveryChanged(record.discovery, discovery)) {
                const saved = await saveOAuthRecord(secrets, ref, { discovery });
                if (!saved.ok) {
                    return Result.err(oauthFailure("OAuth code 换 token 失败", saved.error));
                }
                record = saved.value;
            }
            const resource = resolveOAuthResource(server.value.url, discovery.resourceMetadata);
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!resource.ok) {
                return Result.err(oauthFailure("OAuth code 换 token 失败", resource.error));
            }
            const clientInformation = discardClientIfIssuerMismatch(record.client, issuer);
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (clientInformation == null) {
                return Result.err(oauthFailure("OAuth code 换 token 失败", new Error("Existing OAuth client information is required when exchanging an authorization code")));
            }
            let stampedClient = clientInformation;
            if (typeof stampedClient.issuer !== "string") {
                stampedClient = { ...stampedClient, issuer };
                const saved = await saveOAuthRecord(secrets, ref, { client: stampedClient });
                if (!saved.ok) {
                    return Result.err(oauthFailure("OAuth code 换 token 失败", saved.error));
                }
                record = saved.value;
            }
            const redirectUrl = record.redirectUrl;
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (redirectUrl == null) {
                return Result.err(oauthFailure("OAuth code 换 token 失败", new Error("redirectUrl is required for authorization_code flow")));
            }
            const verifier = record.codeVerifier;
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (verifier == null) {
                return Result.err(oauthFailure("OAuth code 换 token 失败", new Error(`缺少 PKCE codeVerifier：${ref}（授权发起记录丢失，请重新发起授权）`)));
            }
            const exchanged = await this.mcpProtocolRepository.exchangeOAuthCode({ authorizationServerUrl: discovery.authorizationServerUrl, ...(metadata === undefined ? {} : { metadata }), clientInformation: stampedClient, authorizationCode: code, codeVerifier: verifier, redirectUri: redirectUrl, ...(resource.value === undefined ? {} : { resource: resource.value }) });
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!exchanged.ok) {
                return Result.err(oauthFailure("OAuth code 换 token 失败", exchanged.error));
            }
            const savedTokens = await saveOAuthRecord(secrets, ref, { tokens: { ...exchanged.value, issuer } });
            // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
            if (!savedTokens.ok) {
                return Result.err(oauthFailure("OAuth code 换 token 失败", savedTokens.error));
            }
            return Result.ok(undefined);
        } finally {
            try {
                await saveOAuthRecord(secrets, ref, { codeVerifier: undefined, state: undefined });
            } catch {
                // 清理失败不覆盖主结果：残留的 verifier / state 会被下次授权覆盖。
            }
        }
    }
}
