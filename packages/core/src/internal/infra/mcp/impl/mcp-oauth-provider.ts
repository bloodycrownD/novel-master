/**
 * MCP OAuth 2.1 provider（spec Step 12 / §八）：官方 `OAuthClientProvider` 契约
 * （`@modelcontextprotocol/client@2.4.0` 的类型声明为准）的适配实现
 * （{@link OfficialMcpClient} 同域先例：SDK 契约适配住 infra/mcp/impl）；编排
 * 接缝（start / handleCallback 的 Result 边界）住
 * `domain/manager/mcp/mcp-oauth.manager` 的 {@link McpOAuthFactory}——infra 层
 * 不引 domain 契约类型（层方向 R4）；密钥管理器经 CoreContainer 取（私有取值
 * 属性），单键 ref 由调用方经 `McpSecretRefs.oauth(serverId)` 现算传入。
 *
 * 全部 OAuth 会话状态落密钥管理器单键 `mcp/{serverId}/oauth`（ref 契约
 * {@link McpSecretRefs.oauth}）的 JSON 对象：tokens / clientInformation /
 * codeVerifier / state / redirectUrl / discoveryState 各占一个独立键。PKCE
 * verifier 与 state 必须持久化、不能只放内存——移动端授权期间进程可能被系统
 * 回收，回来后新建 provider 实例先读回 verifier 才能换 token（spec §八）。
 *
 * provider 契约方法沿 SDK 协议以 throw 报错（官方接口没有 Result 通道，与 zod
 * preprocess 同为边界例外）；{@link McpOAuthFactory.create} 产出的两个入口是
 * Result 边界：配置守卫 / 回调校验与 SDK auth() 抛出的异常（不按 OAuthError
 * 再分流）统一收成 `INFRA_VALIDATION_FAILED`（detail 永远带原文），
 * `INFRA_UNEXPECTED_ERROR` 只在 auth() 未产生授权跳转的防御分支出现——MCP 域
 * 尚无专属错误码（error-codes.ts 本节点不改），后续接线波次如需专属码在此集中替换。
 *
 * @module infra/mcp/impl/mcp-oauth-provider
 */

import { type OAuthClientMetadata, type OAuthClientProvider, type OAuthDiscoveryState, type StoredOAuthClientInformation, type StoredOAuthTokens } from "@modelcontextprotocol/client";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import { Random } from "@/api/common/util/random.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";

/** `mcp/{serverId}/oauth` 单键的持久化形状；undefined 字段经 JSON.stringify 消失即删除语义。 */
interface McpOAuthPersisted {
    readonly client?: StoredOAuthClientInformation;
    readonly tokens?: StoredOAuthTokens;
    readonly codeVerifier?: string;
    readonly state?: string;
    readonly redirectUrl?: string;
    readonly discovery?: OAuthDiscoveryState;
}

/** `invalidateCredentials` 的 scope（官方契约枚举）。 */
type McpInvalidateScope = "all" | "client" | "tokens" | "verifier" | "discovery";

/** scope → 要清空的字段（"all" 直接删整键，不在此表）。 */
const CLEAR_FIELDS: Readonly<Record<Exclude<McpInvalidateScope, "all">, Partial<McpOAuthPersisted>>> = {
    client: { client: undefined },
    tokens: { tokens: undefined },
    verifier: { codeVerifier: undefined, state: undefined },
    discovery: { discovery: undefined },
};

/** app 回调的原始载荷（桌面 loopback handler 与移动 deep link service 原样透传的查询参数）。 */
export interface McpOAuthCallback {
    readonly code?: string;
    readonly state?: string;
    readonly error?: string;
}

/**
 * 单个 MCP server 的 OAuth 客户端（官方 {@link OAuthClientProvider} 契约实现）。
 * 无内存缓存：每个契约方法现读现写密钥管理器，跨实例（进程重启）语义天然正确；
 * 同一流程内 SDK 顺序调用这些方法，读改写之间没有并发写者，不需要加锁。
 */
export class McpOAuthProvider implements OAuthClientProvider {
    private redirect: string | undefined;
    /** 最近一次授权跳转 URL（redirectToAuthorization 记录，start 返回给调用方开浏览器）。 */
    authorizeUrl: string | null = null;

    private constructor(private readonly ref: string) {}

    /** 密钥管理器（secretManager 行）：provider 的持久化状态读写经它。 */
    private get secretManager() { return CoreContainer.get("secretManager"); }

    /**
     * 恢复（或新建）provider：从密钥管理器读回持久化状态；传入 `redirectUrl` 时绑定
     * 该值并持久化（start 的授权腿），不传则沿用已存的值（handleCallback 的回调
     * 腿——SDK 在 code 换 token 时要求 provider.redirectUrl 与发起时一致）。
     * `ref` 是单键 ref（调用方经 `McpSecretRefs.oauth(serverId)` 现算）——infra
     * 不引 domain 契约类型（层方向 R4），键名装配留在 manager 编排侧。
     */
    static async restore(ref: string, redirectUrl?: string): Promise<McpOAuthProvider> {
        const provider = new McpOAuthProvider(ref);
        const loaded = await provider.load();
        if (loaded.ok) {
            provider.redirect = redirectUrl ?? loaded.value.redirectUrl;
            if (redirectUrl != null && redirectUrl !== loaded.value.redirectUrl) {
                await provider.patch({ redirectUrl });
            }
            return provider;
        }
        return Promise.reject(loaded.error);
    }

    // nm-style: keep-public — OAuthClientProvider 契约 getter；官方 SDK 按接口名调用，按名计数看不见运行时消费。
    get redirectUrl(): string | URL | undefined {
        return this.redirect;
    }

    // nm-style: keep-public — OAuthClientProvider 契约 getter（DCR 提交元数据），官方 SDK 运行时按接口名调用。
    /**
     * DCR 客户端元数据：桌面 loopback / 移动 deep link 都是 public client（无
     * client_secret），`token_endpoint_auth_method: "none"`；redirect_uris 必须与
     * 发起授权时的 redirect_uri 逐字一致，否则授权服务器会拒。
     */
    get clientMetadata(): OAuthClientMetadata {
        return { client_name: "nm", redirect_uris: this.redirect == null ? [] : [this.redirect], response_types: ["code"], grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "none" };
    }

    /** 生成并持久化 OAuth state（一次性消费：handleCallback 校验通过后随 verifier 一起清掉）。 */
    async state(): Promise<string> {
        const value = Random.uuid();
        await this.patch({ state: value });
        return value;
    }

    // nm-style: keep-public — OAuthClientProvider 契约方法（DCR 结果读回 + 回调腿换 token），官方 SDK 运行时按接口名调用。
    async clientInformation(): Promise<StoredOAuthClientInformation | undefined> {
        const loaded = await this.load();
        return loaded.ok ? loaded.value.client : Promise.reject(loaded.error);
    }

    // nm-style: keep-public — OAuthClientProvider 契约方法（DCR 结果落库），官方 SDK 运行时按接口名调用。
    async saveClientInformation(clientInformation: StoredOAuthClientInformation): Promise<void> {
        await this.patch({ client: clientInformation });
    }

    // nm-style: keep-public — OAuthClientProvider 契约方法（transport 每请求读 bearer token），官方 SDK 运行时按接口名调用。
    async tokens(): Promise<StoredOAuthTokens | undefined> {
        const loaded = await this.load();
        return loaded.ok ? loaded.value.tokens : Promise.reject(loaded.error);
    }

    // nm-style: keep-public — OAuthClientProvider 契约方法（交换 / 刷新成功后落库），官方 SDK 运行时按接口名调用。
    async saveTokens(tokens: StoredOAuthTokens): Promise<void> {
        await this.patch({ tokens });
    }

    // nm-style: keep-public — OAuthClientProvider 契约方法（授权腿跳浏览器），官方 SDK 运行时按接口名调用。
    async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
        this.authorizeUrl = String(authorizationUrl);
    }

    // nm-style: keep-public — OAuthClientProvider 契约方法（PKCE verifier 持久化），官方 SDK 运行时按接口名调用。
    async saveCodeVerifier(codeVerifier: string): Promise<void> {
        await this.patch({ codeVerifier });
    }

    /** 读回发起授权时保存的 PKCE verifier；缺失说明授权发起记录丢了（换 token 无法继续）。 */
    async codeVerifier(): Promise<string> {
        const loaded = await this.load();
        if (loaded.ok) {
            const verifier = loaded.value.codeVerifier;
            // nm-throw: keep — OAuthClientProvider 契约边界：codeVerifier(): Promise<string> 无 Result 通道，缺失只能以异常上行、由官方 auth() 收口。
            if (verifier == null) throw new Error(`缺少 PKCE codeVerifier：${this.ref}（授权发起记录丢失，请重新发起授权）`);
            return verifier;
        }
        return Promise.reject(loaded.error);
    }

    // nm-style: keep-public — OAuthClientProvider 契约方法（官方 auth() 在 invalid_client / invalid_grant 时按接口名调用重试）。
    /**
     * SDK 按需失效凭据（invalid_client / invalid_grant 自动重试时调用）：`"all"`
     * 直接删整键，其余 scope 只清对应字段；`"verifier"` 连 state 一起清——两者
     * 同属一次授权尝试的一次性状态。
     */
    async invalidateCredentials(scope: McpInvalidateScope): Promise<void> {
        if (scope === "all") {
            const deleted = await this.secretManager.deleteByRefs([this.ref]);
            return deleted.ok ? undefined : Promise.reject(deleted.error);
        }
        await this.patch(CLEAR_FIELDS[scope]);
    }

    // nm-style: keep-public — SDK 要求 saveDiscoveryState 与 discoveryState 成对实现（实现前者的前提下，
    // 回调腿读不到 discovery state 会直接抛 AuthorizationServerMismatchError），两者是同一 IO 管线的两端。
    async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
        await this.patch({ discovery: state });
    }

    // nm-style: keep-public — OAuthClientProvider 契约方法（与 saveDiscoveryState 成对的读端），官方 SDK 运行时按接口名调用。
    async discoveryState(): Promise<OAuthDiscoveryState | undefined> {
        const loaded = await this.load();
        return loaded.ok ? loaded.value.discovery : Promise.reject(loaded.error);
    }

    // nm-style: keep-public — provider 会话状态的领域操作（读自身持久化 state 做 CSRF 校验）；McpOAuthFactory 闭包没有 persisted 形状的访问通道，不能 own 这段逻辑。
    /**
     * 回调腿前置校验：授权服务器明确报 error 原样拒收、state 与发起时不一致拒收
     * （state 防 CSRF，SDK 不校验、是 host 的责任）、code 缺失拒收；通过后返回待
     * 交换的 code。
     */
    async verifyCallback(callback: McpOAuthCallback): Promise<Result<string, AppError>> {
        if (callback.error != null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `授权服务器返回错误: ${callback.error}` }));
        const loaded = await this.load();
        if (!loaded.ok) return Result.err(loaded.error);
        const pending = loaded.value.state;
        if (pending == null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `没有进行中的 OAuth 授权: ${this.ref}` }));
        if (callback.state !== pending) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "OAuth state 与发起时不一致，可能为 CSRF 或过期回调" }));
        if (callback.code == null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "回调缺少授权 code" }));
        return Result.ok(callback.code);
    }

    /**
     * 读密钥管理器里的 `mcp/{serverId}/oauth` 并容错归一：键缺失回空对象，损坏 JSON / 字段形状
     * 不认识按未知丢弃（与配置迁移同口径）。tokens / client / discovery 顶层形状
     * 由 isRecord 保证，内部字段交 SDK 消费侧处理——坏值会在刷新 / 交换时失败并
     * 回退到重新授权，不会静默错误授权。读失败沿 Result.err 交给调用方按 SDK 边界处理。
     */
    private async load(): Promise<Result<McpOAuthPersisted, AppError>> {
        const found = await this.secretManager.queryByRef(this.ref);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const raw = found.value;
        if (raw == null) return Result.ok({});
        const parsed = Json.parseText(raw);
        if (!parsed.ok || !Guards.isRecord(parsed.value)) return Result.ok({});
        const objectOf = <T>(value: unknown): T | undefined => (Guards.isRecord(value) ? (value as T) : undefined);
        const textOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
        return Result.ok({ client: objectOf(parsed.value.client), tokens: objectOf(parsed.value.tokens), discovery: objectOf(parsed.value.discovery), codeVerifier: textOf(parsed.value.codeVerifier), state: textOf(parsed.value.state), redirectUrl: textOf(parsed.value.redirectUrl) });
    }

    // nm-style: keep-local — 全部 setter 的共享密钥 IO 管线：读改写单键 JSON 的原子性收在这一处。
    private async patch(fields: Partial<McpOAuthPersisted>): Promise<void> {
        const loaded = await this.load();
        if (!loaded.ok) {
            return Promise.reject(loaded.error);
        }
        const saved = await this.secretManager.insertByRef(this.ref, JSON.stringify({...loaded.value, ...fields}));
        if (!saved.ok) {
            return Promise.reject(saved.error);
        }
    }
}
