/**
 * Desktop runtime: better-sqlite3 + platform SKSP + full Core service wiring.
 * Mirrors create-mobile-runtime.ts; secret store uses SKSP + env composite (CLI parity).
 *
 * @module runtime/create-desktop-runtime
 */
import { ABORT_KEY, type AgentAbortRegistry } from "@novel-master/core/model/abort";
import { AbortRegistryFactory } from "@novel-master/core/factory";
import { AbortScopeFactory } from "@novel-master/core/common";
import { AgentServiceFactory, ChatServiceFactory, CompactionFactory, createKkvService, createPersistentPreferences, MessageCheckpointFactory, PersistentStateFactory, ProviderServiceFactory, SessionFsServiceFactory, SessionKkvServiceFactory, SkillsServiceFactory, SmartSortRuleServiceFactory, WorkplaceServiceFactory } from "@novel-master/core/factory";
import { TokenizerFamilyRegistry } from "@novel-master/core/driver/nmtp";
import { SimpleEventBus } from "@novel-master/core/common";
import { SearchConfigFactory } from "@novel-master/core/factory";
import { McpConfigStoreFactory, McpConnectionManagerFactory, McpOAuthFactory } from "@novel-master/core/factory";
import { type McpConfigStore, type McpDisabledTools, type McpRequestFn } from "@novel-master/core/service/mcp";
import { type McpServerConfig } from "@novel-master/core/model/mcp";
import { userVfsUnifiedToolTurnFlag } from "@novel-master/core/common";
import { VfsRuntimeFactory } from "@novel-master/core/factory";
import { type VfsService } from "@novel-master/core/service/vfs";
import { SkspFactory } from "@novel-master/core/factory";
import { SkspRegistry } from "@novel-master/core/driver/sksp";
import { DesktopDb, DesktopDbPath, type DesktopNovelMasterRuntime } from "./desktop-runtime-singleton.js";
import { LlmFetchSetup } from "./setup-llm-fetch.js";
import type { AppError } from "@novel-master/core/common";
import { Result } from "@novel-master/core/common";

// nm-style 注记：文件名 create- 动词前缀，按内容主体起名（DesktopRuntimeFactory，镜像 mobile 的 MobileRuntimeFactory）。
export const DesktopRuntimeFactory = {
    /**
   * Opens the app DB once and returns service handles aligned with CLI/mobile runtime.
   */
    // nm-style: keep-local — runtime.test / agent-registry-handlers / agent-run-saved-model-session 等多测试直引构造 runtime（8 个调用点）；进程级装配入口不随调用点搬移。
    create: async (): Promise<Result<DesktopNovelMasterRuntime, AppError>> => {
        LlmFetchSetup.ensureConfigured();
        const conn = await DesktopDb.get();
        const dbPath = DesktopDbPath.resolve();

        const state = PersistentStateFactory.create({ conn });
        const kkv = createKkvService({ conn });
        const preferences = createPersistentPreferences({ conn });
        const unifiedTurnPref = await preferences.getUserVfsUnifiedToolTurn();
        // 已知失败沿 Result 上行（错误通道迁移七期）：singleton 链按 Result 接力，
        // 由各 IPC 消费方经 toIpcResult / formatIpcError 收口，不再走 throw。
        if (!unifiedTurnPref.ok) return Result.err(unifiedTurnPref.error);
        userVfsUnifiedToolTurnFlag.refresh(unifiedTurnPref.value);
        const smartSortRule = SmartSortRuleServiceFactory.create({ conn });

        const skspName = SkspFactory.resolvePlatformDriverName(process.platform);
        if (!skspName.ok) return Result.err(skspName.error);
        const dbStore = SkspRegistry.resolve(skspName.value).createStore(conn);
        const envStore = process.env.NM_SKSP_DISABLE_ENV === "1" ? undefined : SkspFactory.createEnvSecretStore();
        const secretStore = SkspFactory.createCompositeSecretStore({
            db: dbStore,
            env: envStore,
        });
        // search 工具配置：KKV `nm-search` 模块 + SKSP key ref（与 mobile 同构，core 工厂统一逻辑）
        const searchConfig = SearchConfigFactory.createStore({ kkv, secretStore });

        // MCP 域装配（mcp-support Step 13/14）：配置 store 包一层读缓存——connection
        // manager 的 listServers 是同步签名、KKV 读是异步，经缓存桥接；写方法成功后
        // 重读刷新（servers 与禁用工具表各自刷新各自的）。配置 CRUD 全部经本实例
        // （唯一写入口），缓存永不落后；装配期首读失败不阻断启动（缓存空列表 =
        // 本进程无 MCP 工具，配置页读时再刷新）。
        const mcpBaseStore = McpConfigStoreFactory.create({ kkv, secretStore });
        const mcpServersCache: { current: readonly McpServerConfig[] } = { current: [] };
        const mcpDisabledCache: { current: McpDisabledTools } = { current: {} };
        const mcpConfig: McpConfigStore = {
            list: async () => {
                const result = await mcpBaseStore.list();
                if (result.ok) mcpServersCache.current = result.value;
                return result;
            },
            save: async (config) => {
                const result = await mcpBaseStore.save(config);
                if (result.ok) await mcpConfig.list();
                return result;
            },
            create: async (config) => {
                const result = await mcpBaseStore.create(config);
                if (result.ok) await mcpConfig.list();
                return result;
            },
            rename: async (oldId, config) => {
                const result = await mcpBaseStore.rename(oldId, config);
                if (result.ok) await mcpConfig.list();
                return result;
            },
            remove: async (serverId) => {
                const result = await mcpBaseStore.remove(serverId);
                if (result.ok) {
                    await mcpConfig.list();
                    await mcpConfig.listDisabledTools();
                }
                return result;
            },
            listDisabledTools: async () => {
                const result = await mcpBaseStore.listDisabledTools();
                if (result.ok) mcpDisabledCache.current = result.value;
                return result;
            },
            setToolDisabled: async (serverId, toolName, disabled) => {
                const result = await mcpBaseStore.setToolDisabled(serverId, toolName, disabled);
                if (result.ok) await mcpConfig.listDisabledTools();
                return result;
            },
        };
        await mcpConfig.list();
        await mcpConfig.listDisabledTools();
        // 桌面请求函数：Node 22 全局 fetch → McpRequestFn（响应头收全头小写表、
        // bodyText 完整读回——「原文透出」只在 transport 能看到 raw body 时成立）。
        const mcpRequestFn: McpRequestFn = async (request) => {
            const response = await fetch(request.url, { method: request.method, headers: { ...request.headers }, body: request.body, signal: request.signal ?? null });
            const headers: Record<string, string> = {};
            response.headers.forEach((value, key) => {
                headers[key.toLowerCase()] = value;
            });
            return { status: response.status, headers, bodyText: await response.text() };
        };
        // disabledTools 读禁用表缓存：每工具开关写在配置页，过滤发生在 cachedTools 出口，
        // 下一次装配自然生效（装配与 run 共享本闭包读同一份缓存）。
        const mcpConnections = McpConnectionManagerFactory.create({ listServers: () => mcpServersCache.current, requestFn: mcpRequestFn, bearerToken: secretStore.get.bind(secretStore), disabledTools: (serverId) => mcpDisabledCache.current[serverId] ?? [] });
        const mcpOAuth = McpOAuthFactory.create({ listServers: () => mcpServersCache.current, secretStore });

        const providerBundle = ProviderServiceFactory.create({ conn, secretStore });
        // 家族计数器注册中心（core 单例）：DesktopDb.get() 已先触发
        // TokenizerNodeRegister.register（connection.ts），node 驱动的家族工厂与
        // driverName 在装配前就挂好了；cl100k 启动预热也在 register 内自暖。
        const tokenCounters = TokenizerFamilyRegistry;

        const eventBus = new SimpleEventBus();
        const compactionConditions = CompactionFactory.createConditionsStore({ conn });
        const agentRegistry = AgentServiceFactory.createRegistry({ conn, state });
        // 泛化 registry + Agent 门面（spec §二「实例拓扑」）：门面把 core 的
        // `(sessionId, AbortController)` 契约适配到 `agent:` 命名空间，scope 经
        // `AbortScopeFactory.fromController` 取——与 run 根 scope 共用同一 WeakMap memoize 实例，
        // 不另建缓存 Map。两者必须同实例，否则停止按钮与 run 注册各说各话。
        const abortRegistry = AbortRegistryFactory.create();
        const agentAbortRegistry: AgentAbortRegistry = {
            register: (sessionId, controller) => abortRegistry.register(ABORT_KEY.agent(sessionId), AbortScopeFactory.fromController(controller)),
            tryRegister: (sessionId, controller) => abortRegistry.tryRegister(ABORT_KEY.agent(sessionId), AbortScopeFactory.fromController(controller)),
            abort: (sessionId) => abortRegistry.abort(ABORT_KEY.agent(sessionId)),
            unregister: (sessionId, controller) => abortRegistry.unregister(ABORT_KEY.agent(sessionId), AbortScopeFactory.fromController(controller)),
            has: (sessionId) => abortRegistry.has(ABORT_KEY.agent(sessionId)),
        };
        const streamRegistry = AgentServiceFactory.createStreamRegistry();

        // 消息列表行解析让步（ic-08B 方案 B）：与 mobile 的 messageParseYield 同款
        // 机制（见 apps/mobile/src/runtime/create-mobile-runtime.ts 装配）——大会话
        // 下搜索/列表的全量行解压 + JSON.parse 按片让步，main 事件循环不再被单次
        // 同步 map 冻结（ic-08）。desktop 侧无 mobile 的 16ms 量子让步模块，用
        // setTimeout(0) 宏任务让步等价达成「片间交还事件循环」。
        const chat = ChatServiceFactory.createBundle({ conn, sessionDeps: { state, agentRegistry }, yieldFn: () => new Promise((resolve) => setTimeout(resolve, 0)) });
        const { projects, sessions, messages, usageStats } = chat;
        const messageTranscriptEffects = ChatServiceFactory.createMessageTranscriptEffects({ conn });
        const sessionKkv = SessionKkvServiceFactory.create({ conn });
        const { userVfsTurn } = ChatServiceFactory.createUserVfsTurnBundle({ conn });

        const compactionConditionEvaluator = CompactionFactory.createEvaluator({
            conditionsStore: compactionConditions,
            tokenCounters,
            providerModels: providerBundle.providerModels,
        });

        // agentTurn deps 与 runtime 字段必须同引用（§8.4 第 1 项：deps 复用装配局部
        // 变量）——messageCheckpoint / vfs 在此提取为局部常量，返回对象与 deps 共用
        // 同一实例 / 同一闭包；workplace 同引用（每次调用新建服务的语义不变）。
        const messageCheckpoint = MessageCheckpointFactory.create({ conn });
        // 统一路径模型唯一树服务：RevisionAware 包 Default（生产同款装配，
        // 镜像 mobile 的单 vfs() 形态）；进程内单例，conn 关闭前全程复用。
        const sessionVfs = (() => VfsRuntimeFactory.createTreeService({ conn })) as () => VfsService;
        const workplaceAt = (rootPath: string) => WorkplaceServiceFactory.create({ conn, rootPath });

        return Result.ok({
            conn,
            dbPath,
            state,
            preferences,
            kkv,
            eventBus,
            compactionConditions,
            compactionConditionEvaluator,
            agentRegistry,
            abortRegistry,
            agentAbortRegistry,
            streamRegistry,
            tokenCounters,
            projects,
            sessions,
            messages,
            usageStats,
            messageTranscriptEffects,
            sessionFs: SessionFsServiceFactory.create({ conn }),
            messageCheckpoint,
            sessionKkv,
            vfs: sessionVfs,
            vfsIo: () => VfsRuntimeFactory.createIoService({ conn }),
            workplace: workplaceAt,
            agentTurn: AgentServiceFactory.createTurnService({
                state,
                agentRegistry,
                agentAbortRegistry,
                streamRegistry,
                sessions,
                messages,
                messageCheckpoint,
                modelRequests: providerBundle.modelRequests,
                savedModelRepo: providerBundle.savedModelRepo,
                providerRepo: providerBundle.providerRepo,
                eventBus,
                compactionConditionEvaluator,
                sessionKkv,
                vfs: sessionVfs,
                workplace: workplaceAt,
                skills: () => SkillsServiceFactory.create({ conn }),
                preferences,
                searchConfig,
                mcp: { connectionManager: mcpConnections },
            }),
            skills: () => SkillsServiceFactory.create({ conn }),
            secretStore,
            providers: providerBundle.providers,
            providerModels: providerBundle.providerModels,
            savedModelRepo: providerBundle.savedModelRepo,
            providerRepo: providerBundle.providerRepo,
            modelRequests: providerBundle.modelRequests,
            smartSortRule,
            userVfsTurn,
            searchConfig,
            mcpConfig,
            mcp: { connectionManager: mcpConnections },
            mcpOAuth,
        });
    },
} as const;

