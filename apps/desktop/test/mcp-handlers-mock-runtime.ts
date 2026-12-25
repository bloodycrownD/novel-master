/**
 * MCP handler 单测专用 mock runtime（供 mcp-handlers-mock-hook.mjs 重定向）：
 * 按核心 MCP 管理器测试的口径起一代内存 SQLite + 核心登记表（真实 `mcpServerRepository` /
 * `mcpManager` / `DefaultMcpService` / `secretManager`），密钥写入走真实密钥表、加密零件
 * 换成一个记录写入并可注入失败的间谍；OAuth 流程编排（核心 `oauthManager` 行）可换假件，
 * 让授权腿不碰真实网络。业务写路径（校验 / 事务 / 换编号 / 密钥迁移）在测试里走真实核心顺序，
 * 假件只作后端与断言面。连接状态机随 MCP 重构移除，runtime 不再接连接管理器。
 *
 * @module test/mcp-handlers-mock-runtime
 */
import { AppError, Result, SimpleEventBus, TdbcOpen } from "@novel-master/core/common";
import type { McpServer } from "@novel-master/core/model/mcp";
import { CoreServices } from "@novel-master/core/registry";
import type { McpService } from "@novel-master/core/service/mcp";
import { NovelMasterBootstrap } from "@novel-master/core";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";

/** 内存间谍密钥存储：加密零件记录每次写入（明文进密钥表前过这里），可注入一次加密失败；读数走真实密钥管理器。 */
export function makeSecretStore(): MockSecretStore {
    const calls = { sets: [] as Array<{ ref: string; value: string }> };
    let failSet: Error | null = null;
    const cipher = {
        algo: "test",
        encrypt: async (ref: string, plain: string): Promise<string> => {
            calls.sets.push({ ref, value: plain });
            if (failSet != null) {
                const cause = failSet;
                failSet = null;
                throw cause;
            }
            return plain;
        },
        decrypt: async (_ref: string, ciphertext: string): Promise<string> => ciphertext,
        decryptLegacy: async (): Promise<string | null> => null,
    };
    return {
        calls,
        cipher,
        armSetFailure: (cause: Error): void => {
            failSet = cause;
        },
        peek: async (ref: string): Promise<string | null> => {
            const found = await CoreServices.get("secretManager").queryByRef(ref);
            if (!found.ok) throw found.error;
            return found.value;
        },
    };
}

export interface MockSecretStore {
    readonly calls: { readonly sets: Array<{ ref: string; value: string }> };
    readonly cipher: {
        readonly algo: string;
        encrypt(ref: string, plain: string): Promise<string>;
        decrypt(ref: string, ciphertext: string): Promise<string>;
        decryptLegacy(ref: string, ciphertext: unknown, iv: unknown): Promise<string | null>;
    };
    armSetFailure(cause: Error): void;
    peek(ref: string): Promise<string | null>;
}

/** loopback 回调参数（与核心 OAuth 回调同形）。 */
type MockOAuthCallback = { readonly code?: string; readonly state?: string; readonly error?: string };

/**
 * OAuth 流程编排假件（替换核心 `oauthManager` 行）：`start` 回显 authorizeUrl 并触发浏览器跳回
 * （onStart 里 fetch loopback redirectUrl 即模拟浏览器完成授权跳回），`handleCallback` 直接成功。
 * 连接状态机随 MCP 重构移除后，处理器只经 `mcpService.startOAuth / handleOAuthCallback` 走核心
 * `oauthManager`；单测把这一行换成假件，授权腿全程不碰真实网络。
 */
export function makeOAuthManager(onStart?: (redirectUrl: string) => void): MockOAuthManager {
    return {
        start: async (_host, redirectUrl) => {
            onStart?.(redirectUrl);
            return Result.ok({ authorizeUrl: redirectUrl });
        },
        handleCallback: async () => Result.ok(undefined),
    };
}

export interface MockOAuthManager {
    start(host: unknown, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>>;
    handleCallback(host: unknown, callback: MockOAuthCallback): Promise<Result<void, AppError>>;
}

/** fake runtime 形状（handler 只消费 mcpService；secretStore 供断言）。 */
export interface MockRuntime {
    readonly secretStore: MockSecretStore;
    /** 核心 MCP 服务真实例（套真仓储 / 真密钥表；OAuth 行可被假件替换）。 */
    readonly mcpService: McpService;
}

/** 装配 fake runtime：内存 SQLite + 核心登记表（真实 MCP 仓储 / 管理器 / 服务 / 密钥表）；servers 经服务 insert 铺进表、secrets 写进密钥表，再清掉铺数据留下的密钥写入痕迹。oauthManager 给了就替换核心 OAuth 行（授权腿不碰真实网络）。 */
export async function makeRuntime(options: { readonly secretStore?: MockSecretStore; readonly servers?: readonly McpServer[]; readonly secrets?: Readonly<Record<string, string>>; readonly oauthManager?: MockOAuthManager } = {}): Promise<MockRuntime> {
    const secretStore = options.secretStore ?? makeSecretStore();
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    await NovelMasterBootstrap.init(conn);
    CoreServices.install({ conn, eventBus: new SimpleEventBus(), secretCipher: secretStore.cipher });
    // OAuth 假件：替换核心 `oauthManager` 行（install 之后登记才生效，get 读条目优先于行缓存）。
    if (options.oauthManager != null) {
        (CoreServices as unknown as { register(name: string, value: unknown): void }).register("oauthManager", options.oauthManager);
    }
    const mcpService = CoreServices.get("mcpService");
    for (const server of options.servers ?? []) {
        const inserted = await mcpService.insert(server);
        if (!inserted.ok) throw inserted.error;
    }
    const secretManager = CoreServices.get("secretManager");
    for (const [ref, value] of Object.entries(options.secrets ?? {})) {
        const stored = await secretManager.insertByRef(ref, value);
        if (!stored.ok) throw stored.error;
    }
    secretStore.calls.sets.length = 0;
    return {
        secretStore,
        mcpService,
    };
}

/** 单例槽：测试用例先装配再调 handler（hook 把真单例重定向到本模块）。 */
export const runtimeHolder: { current: MockRuntime | undefined } = { current: undefined };

export const DesktopRuntimeSingleton = {
    get: async (): Promise<Result<MockRuntime, AppError>> => {
        if (runtimeHolder.current == null) return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "测试 runtime 未装配" }));
        return Result.ok(runtimeHolder.current);
    },
};
