/**
 * MCP handler 单测专用 mock runtime（供 mcp-handlers-mock-hook.mjs 重定向）：
 * 不拉真实 SQLite——内存密钥管理器（secretManager 行）/ KKV / agent 注册表 /
 * 连接管理器，各用例经 `runtimeHolder.current` 装配后调 handler。
 *
 * 对象装配后的取件口径（对象装配方案「测试」节）：saveServer / 换 ID 的编排
 * 管理器经 `CoreContainer` 取 `kkvService` / `secretManager` / `mcpRuntime` 行——
 * 本夹具把三件假件登记进登记表（register 进条目，读取时条目优先于行缓存；同名
 * 覆盖，每次 makeRuntime 换一代假件）。配置存储用核心真实现
 * `McpConfigStoreFactory.create` 套假 kkv（撞名拒绝与生产同源同语义），
 * `runtime.mcpConfig` 也是核心真服务（`DefaultMcpConfigService`）套同一批假件
 * ——saveServer 编排 / 镜像语义（R13）在测试里走真实顺序，内存件仅作后端与
 * 断言面。
 *
 * @module test/mcp-handlers-mock-runtime
 */
import { type Interrupt, AppError, Result } from "@novel-master/core/common";
import type { McpServerConfig, McpServerStatus, McpToolSnapshot } from "@novel-master/core/model/mcp";
import { type CoreRows, CoreServices } from "@novel-master/core/registry";
import { type McpConfigService, DefaultMcpConfigService } from "@novel-master/core/service/mcp";
// McpFailure 住核心 internal 模型层（未出厂）：替身按 dist 深文件直连类型（形态对齐 core-shim）。
import type { McpFailure } from "../../../packages/core/dist/internal/domain/model/mcp/mcp-failure.js";
// McpConfigStoreFactory 住核心 internal 仓储层（未出厂）：配置存储与生产同源，按 dist 深文件直连（形态对齐 core-shim）。
import { McpConfigStoreFactory } from "../../../packages/core/dist/internal/domain/repository/mcp/impl/mcp-config-store.repository.js";

/** 内存密钥管理器（secretManager 行）：方法面与核心 SecretManager 的 MCP 用法同形；记录 insert / delete 调用；`failSet` 置错时下一次 insert 抛出（bearer 写入失败回滚用例）。 */
export function makeSecretStore(initial: Readonly<Record<string, string>> = {}): MockSecretStore {
    const store = new Map(Object.entries(initial));
    const calls: { sets: Array<{ ref: string; value: string }>; deletes: string[] } = { sets: [], deletes: [] };
    let failSet: Error | null = null;
    return {
        calls,
        armSetFailure: (cause: Error): void => {
            failSet = cause;
        },
        queryByRefs: async (refs: readonly string[]): Promise<Result<Record<string, string>, AppError>> => {
            const found: Record<string, string> = {};
            for (const ref of refs) {
                const value = store.get(ref);
                if (value !== undefined) found[ref] = value;
            }
            return Result.ok(found);
        },
        queryByRef: async (ref: string): Promise<Result<string | null, AppError>> => Result.ok(store.get(ref) ?? null),
        insertByRef: async (ref: string, value: string): Promise<Result<void, AppError>> => {
            calls.sets.push({ ref, value });
            if (failSet != null) {
                const cause = failSet;
                failSet = null;
                throw cause;
            }
            store.set(ref, value);
            return Result.ok(undefined);
        },
        deleteByRefs: async (refs: readonly string[]): Promise<Result<number, AppError>> => {
            let deleted = 0;
            for (const ref of refs) {
                calls.deletes.push(ref);
                if (store.delete(ref)) deleted += 1;
            }
            return Result.ok(deleted);
        },
        peek: (ref: string): string | undefined => store.get(ref),
    };
}

export interface MockSecretStore {
    readonly calls: { sets: Array<{ ref: string; value: string }>; deletes: string[] };
    armSetFailure(cause: Error): void;
    queryByRefs(refs: readonly string[]): Promise<Result<Record<string, string>, AppError>>;
    queryByRef(ref: string): Promise<Result<string | null, AppError>>;
    insertByRef(ref: string, value: string): Promise<Result<void, AppError>>;
    deleteByRefs(refs: readonly string[]): Promise<Result<number, AppError>>;
    peek(ref: string): string | undefined;
}

/** 内存 KKV：模块/键复合存 Map，缺键返回 KKV_NOT_FOUND（与 DefaultKkvService 同语义）；初始 servers 铺进配置键。 */
function makeKkv(initialServers: readonly McpServerConfig[]): CoreRows["kkvService"] {
    const map = new Map<string, string>();
    if (initialServers.length > 0) map.set(`${McpConfigStoreFactory.KKV_MODULE}/${McpConfigStoreFactory.KEY_SERVERS}`, JSON.stringify([...initialServers]));
    return {
        listKeys: async (module) => Result.ok([...map.keys()].filter((composite) => composite.startsWith(`${module}/`)).map((composite) => composite.slice(module.length + 1))),
        get: async (module, key) => {
            const value = map.get(`${module}/${key}`);
            if (value == null) return Result.err(new AppError("KKV_NOT_FOUND", { module, key }));
            return Result.ok(value);
        },
        set: async (module, key, value) => {
            map.set(`${module}/${key}`, value);
            return Result.ok(undefined);
        },
        delete: async (module, key) => {
            const composite = `${module}/${key}`;
            if (!map.has(composite)) return Result.err(new AppError("KKV_NOT_FOUND", { module, key }));
            map.delete(composite);
            return Result.ok(undefined);
        },
    };
}

/** 内存 agent 注册表：`failUpsert` 置真时 upsert 返回 err（引用改写失败回滚用例）。 */
export function makeAgentRegistry(options: { readonly failUpsert?: boolean } = {}): MockAgentRegistry {
    const agents = new Map<string, AgentLike>();
    const upserts: string[] = [];
    return {
        agents,
        upserts,
        seed: (agentId, def) => agents.set(agentId, def),
        listAgentIds: async () => [...agents.keys()],
        get: async (agentId) => (agents.has(agentId) ? Result.ok(agents.get(agentId) as AgentLike) : Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `agent 不存在: ${agentId}` }))),
        upsert: async (agentId, def) => {
            upserts.push(agentId);
            if (options.failUpsert === true) return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `agent 写回失败: ${agentId}` }));
            agents.set(agentId, def);
            return Result.ok(undefined);
        },
    };
}

/** agent 定义的窄形状（只保留注册表读写路径碰到的字段）。 */
export interface AgentLike {
    readonly name: string;
    readonly prompts: { readonly persist: readonly string[]; readonly dynamic: readonly string[] };
    readonly tools?: { readonly allow?: readonly string[]; readonly deny?: readonly string[] };
}

export interface MockAgentRegistry {
    readonly agents: Map<string, AgentLike>;
    readonly upserts: string[];
    seed(agentId: string, def: AgentLike): void;
    listAgentIds(): Promise<readonly string[]>;
    get(agentId: string): Promise<Result<AgentLike, AppError>>;
    upsert(agentId: string, def: AgentLike): Promise<Result<void, AppError>>;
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
    handleCallback(serverId: string, callback: { readonly code?: string; readonly state?: string; readonly error?: string }): Promise<Result<void, AppError>>;
}

/** fake runtime 形状（handler 只消费这四个成员 + mcpOAuth；configStore 是 mcpConfig 的 KKV 后端 store，供断言）。 */
export interface MockRuntime {
    readonly secretStore: MockSecretStore;
    /** 核心配置服务真实例（套真配置存储 / 内存 secretStore，invalidate 接内存连接管理器）。 */
    readonly mcpConfig: McpConfigService;
    /** 配置存储（与生产同源的 McpConfigStore；断言落库形态经 list()）。 */
    readonly configStore: ReturnType<typeof McpConfigStoreFactory.create>;
    readonly agentRegistry: MockAgentRegistry;
    readonly mcp: { readonly connectionManager: MockConnectionManager };
    readonly mcpOAuth: MockMcpOAuth;
}

/** 装配 fake runtime（servers 铺进登记表假 kkv，三件假件登记进登记表）。 */
export function makeRuntime(options: { readonly secretStore?: MockSecretStore; readonly servers?: readonly McpServerConfig[]; readonly agentRegistry?: MockAgentRegistry; readonly connectionManager?: MockConnectionManager; readonly mcpOAuth?: MockMcpOAuth } = {}): MockRuntime {
    const secretStore = options.secretStore ?? makeSecretStore();
    const kkv = makeKkv(options.servers ?? []);
    const connectionManager = options.connectionManager ?? makeConnectionManager();
    // 配置存储与生产同源（McpConfigStoreFactory 套登记表里的 kkv 假件）：
    // saveServer / 换 ID 的编排管理器经 CoreContainer 取到的就是这对假件。
    const configStore = McpConfigStoreFactory.create({ kkv });
    const mcpOAuth = options.mcpOAuth ?? makeMcpOAuth({ invalidate: (serverId) => connectionManager.invalidate(serverId) });
    // 核心真服务（R13）：bearer 写入时机、换 ID 回滚、写成功刷镜像在测试里走真实编排。
    // 构造已清空（方案「测试」节：原来 new X(假件) 的改成登记假件后取 X）——四件
    // 依赖类内经 CoreContainer 惰性取行，方法调用时取到的就是本夹具 register 进条目的
    // 三件假件（kkvService / secretManager 行 / mcpRuntime 行的 connectionManager 即本夹具的内存管理器）。
    const mcpConfig = new DefaultMcpConfigService();
    // 登记表三件假件（register 进条目，读取时条目优先于行缓存）：编排管理器经 CoreContainer
    // 取 `kkvService` / `secretManager` / `mcpRuntime`——`mcpRuntime` 接缝的 connectionManager
    // 就是内存管理器，编排里的连接作废（invalidate）可断言（calls.invalidated）。
    CoreServices.register("kkvService", kkv);
    CoreServices.register("secretManager", secretStore as unknown as CoreRows["secretManager"]);
    CoreServices.register("mcpRuntime", { configService: mcpConfig, connectionManager, oauth: mcpOAuth });
    return {
        secretStore,
        mcpConfig,
        configStore,
        agentRegistry: options.agentRegistry ?? makeAgentRegistry(),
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
