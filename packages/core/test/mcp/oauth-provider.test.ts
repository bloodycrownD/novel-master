/**
 * MCP OAuth 授权流程的测试：OauthManager 的 start → handleCallback 全链、回调拒收、
 * 令牌过期刷新，与 McpManager.oauthHost 的宿主守卫、状态写回合并与字段清除。
 *
 * 旧 McpOAuthProvider / McpOAuthFactory 已随 MCP 域重写删除（7bcf7c3b4）：令牌不再是
 * 长期凭证、不进密钥表，改为宿主行上的 settings.oauth（api/model/oauth 头注释）；
 * 流程编排搬到宿主无关的 OauthManager（域）+ 纯网络的 OAuthClientPort（infra）。
 * invalidateCredentials 的按 scope 清除由 OAuthHost.save 的 undefined 语义承接
 * （本文件「写回合并与清除」用例覆盖）；provider 的单键 JSON 读容错随 provider 删除，
 * 行级 settings 解析归仓储层（mcp-server.repository 测试面）。
 *
 * @module test/mcp/oauth-provider.test
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { OAuthDiscoveryState } from "@modelcontextprotocol/client";
import { McpServer } from "../../src/api/model/mcp/mcp-server.js";
import { Result } from "../../src/api/common/errors/result.js";
import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";
import { OauthManager, type OAuthHost } from "../../src/internal/domain/manager/oauth/oauth.manager.js";
import type { OAuthClientPort, OAuthExchangeParams, OAuthRefreshParams } from "../../src/internal/infra/oauth/port/oauth-client.port.js";
import { McpManager } from "../../src/internal/domain/manager/mcp/mcp.manager.js";
import type { OAuthState } from "../../src/api/model/oauth/oauth-state.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";

const SERVER_URL = "https://svc.example.com/mcp";
/** 授权服务器 metadata fixture（PKCE S256；经假 oauthClient 直接供给，不打网络）。 */
const AS_METADATA = { issuer: "https://auth.example.com", authorization_endpoint: "https://auth.example.com/authorize", token_endpoint: "https://auth.example.com/token", response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], grant_types_supported: ["authorization_code", "refresh_token"] } as OAuthDiscoveryState["authorizationServerMetadata"];
const DISCOVERY: OAuthDiscoveryState = { authorizationServerUrl: "https://auth.example.com", authorizationServerMetadata: AS_METADATA };
const REDIRECT_URL = "https://127.0.0.1:8765/callback";

/** 内存宿主：state 收在本地、save 记全量，断言直接读。 */
class MemoryHost implements OAuthHost {
    readonly url = SERVER_URL;
    state: Partial<OAuthState>;
    readonly saves: Partial<OAuthState>[] = [];
    constructor(initial: Partial<OAuthState> = {}) {
        this.state = initial;
    }
    async save(fields: Partial<OAuthState>): Promise<Result<OAuthState, AppError>> {
        this.saves.push(fields);
        this.state = {...this.state, ...fields};
        return Result.ok(this.state);
    }
}

/** 假 OAuthClientPort：五个网络步骤全部本地回给定型结果，参数与调用次序留档。 */
function fakeOauthClient(): {
    readonly port: OAuthClientPort;
    readonly calls: string[];
    readonly exchanges: OAuthExchangeParams[];
    readonly refreshes: OAuthRefreshParams[];
} {
    const calls: string[] = [];
    const exchanges: OAuthExchangeParams[] = [];
    const refreshes: OAuthRefreshParams[] = [];
    const port: OAuthClientPort = {
        discover: async () => {
            calls.push("discover");
            return Result.ok(DISCOVERY);
        },
        registerClient: async () => {
            calls.push("registerClient");
            return Result.ok({client_id: "client-1"} as never);
        },
        startAuthorization: async () => {
            calls.push("startAuthorization");
            return Result.ok({authorizationUrl: new URL(`https://auth.example.com/authorize?client_id=client-1&redirect_uri=${encodeURIComponent(REDIRECT_URL)}`), codeVerifier: "v-1"});
        },
        exchangeCode: async (params) => {
            calls.push("exchangeCode");
            exchanges.push(params);
            return Result.ok({access_token: "at-cb", refresh_token: "rt-cb", token_type: "Bearer", expires_in: 3_600});
        },
        refresh: async (params) => {
            calls.push("refresh");
            refreshes.push(params);
            return Result.ok({access_token: "at-new", refresh_token: "rt-2", token_type: "Bearer", expires_in: 3_600});
        },
    };
    return {port, calls, exchanges, refreshes};
}

/** OauthManager 装配：容器只供 oauthClient 一行，流程步骤全走假件。 */
function managerWith(client: OAuthClientPort): OauthManager {
    const manager = new OauthManager();
    manager.bindContainer({get: (name: string) => name === "oauthClient" ? client : (() => { throw new Error(`意外的取件：${name}`); })()} as never);
    return manager;
}

describe("OauthManager 授权流程（原 McpOAuthFactory 的意图迁移至此）", () => {
    it("start → handleCallback 全链：redirectUrl / discovery / client / state / codeVerifier 依序落宿主，换到的令牌带 issuer 与过期时刻落库，一次性状态收尾清掉", async () => {
        const {port, calls, exchanges} = fakeOauthClient();
        const manager = managerWith(port);
        const host = new MemoryHost();
        const started = unwrap(await manager.start(host, REDIRECT_URL));
        assert.ok(started.authorizeUrl.startsWith("https://auth.example.com/authorize"), started.authorizeUrl);
        // 发起腿按序把状态写进宿主：redirectUrl → discovery → client（带 issuer 戳）→ state → codeVerifier。
        assert.deepEqual(host.saves.map((save) => Object.keys(save)), [["redirectUrl"], ["discovery"], ["client"], ["state"], ["codeVerifier"]]);
        assert.equal(host.state.redirectUrl, REDIRECT_URL);
        assert.equal(host.state.discovery?.authorizationServerUrl, "https://auth.example.com");
        assert.equal((host.state.client as {client_id?: string; issuer?: string} | undefined)?.client_id, "client-1");
        assert.equal((host.state.client as {issuer?: string} | undefined)?.issuer, "https://auth.example.com");
        assert.ok(typeof host.state.state === "string" && host.state.state.length > 0);
        assert.equal(host.state.codeVerifier, "v-1");
        assert.deepEqual(calls, ["discover", "registerClient", "startAuthorization"]);
        // 回调腿：state 对上在途值、code 换令牌。
        const pendingState = host.state.state as string;
        unwrap(await manager.handleCallback(host, {code: "ac-9", state: pendingState}));
        assert.deepEqual(calls.slice(3), ["discover", "exchangeCode"]);
        assert.equal(exchanges[0]?.authorizationCode, "ac-9");
        assert.equal(exchanges[0]?.codeVerifier, "v-1");
        assert.equal(exchanges[0]?.redirectUri, REDIRECT_URL);
        // 令牌落宿主：issuer 戳 + 按 expires_in 算出的过期时刻。
        const tokens = host.state.tokens;
        assert.ok(tokens != null);
        assert.equal(tokens.access_token, "at-cb");
        assert.equal(tokens.issuer, "https://auth.example.com");
        assert.ok(tokens.expiresAtMs !== undefined && tokens.expiresAtMs > Date.now() + 3_500_000, "expiresAtMs 按 expires_in 算出");
        // 一次性状态（校验码、state）无论成败都清掉。
        assert.equal(host.state.codeVerifier, undefined);
        assert.equal(host.state.state, undefined);
    });

    it("handleCallback 拒收——无在途授权拒、state 不匹配拒、error 原样报、code 缺失拒；拒收分支不动一次性状态", async () => {
        const {port, calls} = fakeOauthClient();
        const manager = managerWith(port);
        // 无在途授权：空 state 上直接回调。
        const noPending = unwrapErr(await manager.handleCallback(new MemoryHost(), {code: "c", state: "s"}));
        assert.match(noPending.message, /没有进行中的 OAuth 授权/);
        // state 不匹配（CSRF）：拒收且不清在途 state（留给后续正确回调判定）。
        const mismatchedHost = new MemoryHost({state: "pending-state", redirectUrl: REDIRECT_URL});
        const mismatched = unwrapErr(await manager.handleCallback(mismatchedHost, {code: "c", state: "other-state"}));
        assert.match(mismatched.message, /state 与发起时不一致/);
        assert.equal(mismatchedHost.state.state, "pending-state");
        // error 原样报。
        const rejected = unwrapErr(await manager.handleCallback(new MemoryHost({state: "pending-state"}), {state: "pending-state", error: "access_denied"}));
        assert.match(rejected.message, /access_denied/);
        // code 缺失拒。
        const noCode = unwrapErr(await manager.handleCallback(new MemoryHost({state: "pending-state"}), {state: "pending-state"}));
        assert.match(noCode.message, /缺少授权 code/);
        assert.deepEqual(calls, [], "拒收分支不打任何网络步骤");
    });

    it("accessToken——没授权给 null；没过期直接给且不刷；过期有刷新令牌则换新落回宿主；过期缺刷新令牌旧样交出", async () => {
        const {port, calls, refreshes} = fakeOauthClient();
        const manager = managerWith(port);
        // 没授权。
        assert.equal(unwrap(await manager.accessToken(new MemoryHost())), null);
        // 没过期：直接给旧令牌，不碰刷新。
        const fresh = new MemoryHost({tokens: {access_token: "at-1", token_type: "Bearer", expiresAtMs: Date.now() + 600_000}});
        assert.equal(unwrap(await manager.accessToken(fresh)), "at-1");
        assert.equal(calls.includes("refresh"), false);
        // 过期 + 刷新令牌 + 客户端与发现缓存都在 → 换新落回。
        const expired = new MemoryHost({
            tokens: {access_token: "at-old", refresh_token: "rt-1", token_type: "Bearer", issuer: "https://auth.example.com", expiresAtMs: Date.now() - 1_000},
            client: {client_id: "client-1", issuer: "https://auth.example.com"} as never,
            discovery: DISCOVERY,
        });
        assert.equal(unwrap(await manager.accessToken(expired)), "at-new");
        assert.equal(refreshes[0]?.refreshToken, "rt-1");
        const newTokens = expired.state.tokens;
        assert.ok(newTokens != null);
        assert.equal(newTokens.access_token, "at-new");
        assert.equal(newTokens.refresh_token, "rt-2");
        assert.equal(newTokens.issuer, "https://auth.example.com", "issuer 戳沿用旧令牌的");
        assert.ok(newTokens.expiresAtMs !== undefined && newTokens.expiresAtMs > Date.now(), "过期时刻按新 expires_in 重算");
        // 过期但缺刷新令牌：旧样交出，让请求自己撞 401。
        const stale = new MemoryHost({tokens: {access_token: "at-old", token_type: "Bearer", expiresAtMs: Date.now() - 1_000}});
        assert.equal(unwrap(await manager.accessToken(stale)), "at-old");
    });
});

describe("McpManager.oauthHost 宿主面（原 factory 配置守卫与 provider 持久化意图的后继）", () => {
    /** 假仓储一行：queryById 回当前行，updateByParams 合并进行并留档。 */
    function managerWithServer(initial: McpServer | null): {
        readonly manager: McpManager;
        readonly updates: Array<{ readonly id: string; readonly settings: McpServer["settings"] }>;
        readonly current: () => McpServer | null;
    } {
        let current = initial;
        const updates: Array<{ readonly id: string; readonly settings: McpServer["settings"] }> = [];
        const manager = new McpManager();
        manager.bindContainer({
            get: (name: string) => {
                assert.equal(name, "mcpServerRepository", "宿主面只取仓储一行");
                return {
                    queryById: async () => Result.ok(current),
                    updateByParams: async (changes: { readonly id: string; readonly settings: McpServer["settings"] }) => {
                        updates.push(changes);
                        current = current?.with({settings: changes.settings}) ?? null;
                        return Result.ok(current);
                    },
                };
            },
        } as never);
        return {manager, updates, current: () => current};
    }

    const oauthServer = (oauth?: OAuthState): McpServer => new McpServer("svc", "", true, "http", SERVER_URL, "oauth", null, {timeoutMs: 120_000, ...(oauth === undefined ? {} : {oauth})}, {}, 100, 100);

    it("start 的配置守卫——server 不存在 / 非 oauth 鉴权都拒（非 http 传输类型已随模型收敛不存在）", async () => {
        const missing = managerWithServer(null);
        const missingErr = unwrapErr(await missing.manager.oauthHost("nope"));
        assert.match(missingErr.message, /未配置/);
        const plain = managerWithServer(new McpServer("plain", "", true, "http", SERVER_URL, "none", null, {timeoutMs: 120_000}, {}, 100, 100));
        const plainErr = unwrapErr(await plain.manager.oauthHost("plain"));
        assert.match(plainErr.message, /未配置 OAuth 鉴权/);
    });

    it("宿主给出地址与行上状态；save 读改写合并、undefined 清字段、写回后可重读（跨实例往返）", async () => {
        const seeded: OAuthState = {tokens: {access_token: "at-1", token_type: "Bearer"}, redirectUrl: "nm://oauth/callback"};
        const {manager, current} = managerWithServer(oauthServer(seeded));
        const host = unwrap(await manager.oauthHost("svc"));
        assert.equal(host.url, SERVER_URL);
        assert.equal(host.state.tokens?.access_token, "at-1");
        // 写回：新字段合并进行上状态，其余保留。
        const merged = unwrap(await host.save({state: "s1"}));
        assert.equal(merged.tokens?.access_token, "at-1", "合并保留既有令牌");
        assert.equal(merged.state, "s1");
        assert.equal(current()?.settings.oauth?.state, "s1");
        // 跨实例往返：重取宿主读回刚写的状态（模拟新 provider 实例）。
        const again = unwrap(await manager.oauthHost("svc"));
        assert.equal(again.state.state, "s1");
        // undefined 清字段：令牌清掉、其余保留（invalidateCredentials 的 scope 语义后继）。
        const cleared = unwrap(await again.save({tokens: undefined}));
        assert.equal(cleared.tokens, undefined);
        assert.equal(cleared.redirectUrl, "nm://oauth/callback", "按 scope 清除不动别的字段");
        assert.equal(current()?.settings.oauth?.tokens, undefined);
        assert.equal(current()?.settings.oauth?.redirectUrl, "nm://oauth/callback");
    });
});