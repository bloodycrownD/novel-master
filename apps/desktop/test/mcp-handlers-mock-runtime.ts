/**
 * MCP handler 单测专用 mock runtime（供 mcp-handlers-mock-hook.mjs 重定向）：
 * 按核心 MCP 管理器测试的口径起一代内存 SQLite + 核心登记表（真实 `mcpServerRepository` /
 * `mcpManager` / `DefaultMcpService` / `secretManager`），密钥写入走真实密钥表、加密零件
 * 换成一个记录写入并可注入失败的间谍；`mcpRuntime`（连接管理器与 OAuth）换成可断言假件。
 * 业务写路径（校验 / 事务 / 镜像刷新 / 换编号 / 密钥迁移）在测试里走真实核心顺序，
 * 假件只作后端与断言面。
 *
 * @module test/mcp-handlers-mock-runtime
 */
import { type Interrupt, AppError, Result, SimpleEventBus, TdbcOpen } from "@novel-master/core/common";
import type { McpServer, McpServerStatus, McpToolSnapshot } from "@novel-master/core/model/mcp";
import { CoreServices } from "@novel-master/core/registry";
import type { McpService } from "@novel-master/core/service/mcp";
import { NovelMasterBootstrap } from "@novel-master/core";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
// McpFailure 住核心 internal 模型层（未出厂）：替身按 dist 深文件直连类型（形态对齐 core-shim）。
import type { McpFailure } from "../../../packages/core/dist/internal/domain/model/mcp/mcp-failure.js";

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

/** 内存连接管理器：记录缓存读取 / 进页连接 / 显式连接 / invalidate 的调用痕迹（对齐 core 端口成员）。 */
export function makeConnectionManager(cached: readonly McpToolSnapshot[] = []): MockConnectionManager {
    const calls = { cached: 0, serverTools: 0, connectUnconnected: 0, connect: [] as string[], invalidated: [] as string[] };
    return {
        calls,
        cachedTools: () => {
            calls.cached += 1;
            return cached;
        },
        serverTools: (serverId) => {
            calls.serverTools += 1;
            return cached.filter((tool) => tool.serverId === serverId);
        },
        connectUnconnected: async () => {
            calls.connectUnconnected += 1;
        },
        connect: async (serverId) => {
            calls.connect.push(serverId);
            return { serverId, state: "ready" };
        },
        serverStatuses: () => [],
        callTool: async () => Result.err({ kind: "unknown", action: "report", detail: "mock 未实现 callTool" }),
        invalidate: (serverId) => {
            calls.invalidated.push(serverId);
        },
        closeAll: async () => undefined,
    };
}

export interface MockConnectionManager {
    readonly calls: { cached: number; serverTools: number; connectUnconnected: number; connect: string[]; invalidated: string[] };
    cachedTools(): readonly McpToolSnapshot[];
    serverTools(serverId: string): readonly McpToolSnapshot[];
    connectUnconnected(): Promise<void>;
    connect(serverId: string): Promise<McpServerStatus>;
    serverStatuses(): readonly McpServerStatus[];
    callTool(serverId: string, toolName: string, args: unknown, signal: AbortSignal): Promise<Result<unknown, McpFailure> | Interrupt>;
    invalidate(serverId: string): void;
    closeAll(): Promise<void>;
}

/** loopback 回调参数（与核心 OAuth 回调同形）。 */
type MockOAuthCallback = { readonly code?: string; readonly state?: string; readonly error?: string };

/** 内存 OAuth 双入口：start 回显 redirectUrl、handleCallback 直接成功并作废旧缓存（对齐核心目标态：授权成功作废在回调成员内部）。 */
export function makeMcpOAuth(options: { readonly invalidate?: (serverId: string) => void } = {}): MockMcpOAuth {
    return {
        start: async (_serverId, redirectUrl) => Result.ok({ authorizeUrl: redirectUrl }),
        handleCallback: async (serverId) => {
            options.invalidate?.(serverId);
            return Result.ok(undefined);
        },
    };
}

export interface MockMcpOAuth {
    start(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>>;
    handleCallback(serverId: string, callback: MockOAuthCallback): Promise<Result<void, AppError>>;
}

/** fake runtime 形状（handler 只消费 mcpService；secretStore / connectionManager / mcpOAuth 供断言）。 */
export interface MockRuntime {
    readonly secretStore: MockSecretStore;
    /** 核心 MCP 服务真实例（套真仓储 / 真密钥表，mcpRuntime 接内存连接管理器与 OAuth 假件）。 */
    readonly mcpService: McpService;
    readonly mcp: { readonly connectionManager: MockConnectionManager };
    readonly mcpOAuth: MockMcpOAuth;
}

/** 装配 fake runtime：内存 SQLite + 核心登记表（真实 MCP 仓储 / 管理器 / 服务 / 密钥表），mcpRuntime 换假件；servers 经服务 insert 铺进表、secrets 写进密钥表，再清掉铺数据留下的写入与作废痕迹。 */
export async function makeRuntime(options: { readonly secretStore?: MockSecretStore; readonly servers?: readonly McpServer[]; readonly secrets?: Readonly<Record<string, string>>; readonly connectionManager?: MockConnectionManager; readonly mcpOAuth?: MockMcpOAuth } = {}): Promise<MockRuntime> {
    const secretStore = options.secretStore ?? makeSecretStore();
    const connectionManager = options.connectionManager ?? makeConnectionManager();
    const mcpOAuth = options.mcpOAuth ?? makeMcpOAuth({ invalidate: (serverId) => connectionManager.invalidate(serverId) });
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    await NovelMasterBootstrap.init(conn);
    CoreServices.install({ conn, eventBus: new SimpleEventBus(), requestFnFor: () => async () => ({ status: 500, headers: {}, bodyText: "" }), secretCipher: secretStore.cipher });
    // mcpRuntime 是内部行（CoreServices 对外取件口不认内部行名），测试经全名域强制登记假件（照 core test/helpers/fresh-core 的 registerInternalRow）。
    const internalRegistry = CoreServices as unknown as { register(name: string, value: unknown): void };
    internalRegistry.register("mcpRuntime", {
        connectionManager,
        oauth: mcpOAuth,
        connect: (serverId: string) => connectionManager.connect(serverId),
        connectUnconnected: () => connectionManager.connectUnconnected(),
        serverStatuses: () => connectionManager.serverStatuses(),
        serverTools: (serverId: string) => connectionManager.serverTools(serverId),
        closeAll: () => connectionManager.closeAll(),
        startOAuth: (serverId: string, redirectUrl: string) => mcpOAuth.start(serverId, redirectUrl),
        handleOAuthCallback: (serverId: string, callback: MockOAuthCallback) => mcpOAuth.handleCallback(serverId, callback),
    });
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
    connectionManager.calls.invalidated.length = 0;
    return {
        secretStore,
        mcpService,
        mcp: { connectionManager },
        mcpOAuth,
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
