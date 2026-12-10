/**
 * Desktop runtime: better-sqlite3 + platform SKSP + full Core service wiring.
 * Mirrors create-mobile-runtime.ts; secret store uses SKSP + env composite (CLI parity).
 *
 * @module runtime/create-desktop-runtime
 */
import { AgentServiceFactory, ChatServiceFactory, CompactionFactory, createKkvService, createMcpRuntime, createPersistentPreferences, MessageCheckpointFactory, PersistentStateFactory, ProviderServiceFactory, SessionFsServiceFactory, SkillsServiceFactory, SmartSortRuleServiceFactory, WorkplaceServiceFactory } from "@novel-master/core/factory";
import { TokenizerFamilyRegistry } from "@novel-master/core/driver/nmtp";
import { SimpleEventBus } from "@novel-master/core/common";
import { SearchConfigFactory } from "@novel-master/core/factory";
import { type McpRequestFn } from "@novel-master/core/service/mcp";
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

        // MCP 域装配（service-rules §4.2 R13）：配置服务（同步读镜像 + prime 首读）、
        // 连接管理器与 OAuth 接缝收进核心组合工厂一次装配，两端不再各自拼装；
        // 桌面只注入平台端口（KKV、复合密钥库、Node fetch 适配器）。
        // 桌面请求函数：Node 22 全局 fetch → McpRequestFn（响应头收全头小写表、
        // bodyText 完整读回——「原文透出」只在 transport 能看到 raw body 时成立）。
        // 超时由连接管理器按各 server timeoutMs 造 signal 透传（request.signal），
        // 适配器本身不按预算选建，requestFnFor 恒返回同一函数。
        const mcpRequestFn: McpRequestFn = async (request) => {
            const response = await fetch(request.url, { method: request.method, headers: { ...request.headers }, body: request.body, signal: request.signal ?? null });
            const headers: Record<string, string> = {};
            response.headers.forEach((value, key) => {
                headers[key.toLowerCase()] = value;
            });
            return { status: response.status, headers, bodyText: await response.text() };
        };
        const mcpSeams = createMcpRuntime({ kkv, secretStore, requestFnFor: () => mcpRequestFn });
        // 装配期首读两份镜像（首读失败空镜像继续，不阻断启动——本进程无 MCP 工具，
        // 配置页读时再刷新）。
        await mcpSeams.configService.prime();

        const providerBundle = ProviderServiceFactory.create({ conn, secretStore });
        // 家族计数器注册中心（core 单例）：DesktopDb.get() 已先触发
        // TokenizerNodeRegister.register（connection.ts），node 驱动的家族工厂与
        // driverName 在装配前就挂好了；cl100k 启动预热也在 register 内自暖。
        // 收进核心（裁决②）：作为压缩条件服务的工厂实参传入，不再以契约字段存放。
        const tokenCounters = TokenizerFamilyRegistry;

        const eventBus = new SimpleEventBus();
        // 压缩条件服务（裁决 F）：条件读写 + OR 触发器评估读口，评估器在服务类内组装；
        // tokenCounters / providerModels 作装配实参传入（裁决②）。服务实例结构兼容
        // CompactionConditionEvaluator，直接喂 agentTurn 的评估读口。
        const compactionConditions = CompactionFactory.createConditionsStore({ conn, tokenCounters, providerModels: providerBundle.providerModels });
        const agentRegistry = AgentServiceFactory.createRegistry({ conn, state });

        // 消息列表行解析让步（ic-08B 方案 B）：与 mobile 的 messageParseYield 同款
        // 机制（见 apps/mobile/src/runtime/create-mobile-runtime.ts 装配）——大会话
        // 下搜索/列表的全量行解压 + JSON.parse 按片让步，main 事件循环不再被单次
        // 同步 map 冻结（ic-08）。desktop 侧无 mobile 的 16ms 量子让步模块，用
        // setTimeout(0) 宏任务让步等价达成「片间交还事件循环」。
        const chat = ChatServiceFactory.createBundle({ conn, sessionDeps: { state, agentRegistry }, yieldFn: () => new Promise((resolve) => setTimeout(resolve, 0)) });
        const { projects, sessions, messages, usageStats } = chat;
        const messageTranscriptEffects = ChatServiceFactory.createMessageTranscriptEffects({ conn });
        const { userVfsTurn } = ChatServiceFactory.createUserVfsTurnBundle({ conn });

        // Agent stream registry：按 sessionId 索引 in-flight run 的流式累积文本
        // （子会话页首次进入查 partial 用）；应用侧自建实例经 turn 工厂实参传入
        // （类型为 stream registry 端口），不再以契约字段存放（裁决②）。
        const streamRegistry = AgentServiceFactory.createStreamRegistry();

        // agentTurn deps 与 runtime 字段必须同引用（§8.4 第 1 项：deps 复用装配局部
        // 变量）——messageCheckpoint / vfs 在此提取为局部常量，返回对象与 deps 共用
        // 同一实例 / 同一闭包。savedModelRepo / providerRepo / sessionKkv /
        // searchConfig / agentAbortRegistry / agentRegistry / workplace 不再进装配
        // 参数（裁决②）：core turn 工厂内部从 conn 组装，应用只传平台端口。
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
            eventBus,
            compactionConditions,
            agentRegistry,
            projects,
            sessions,
            messages,
            usageStats,
            messageTranscriptEffects,
            sessionFs: SessionFsServiceFactory.create({ conn }),
            messageCheckpoint,
            vfs: sessionVfs,
            vfsIo: () => VfsRuntimeFactory.createIoService({ conn }),
            workplace: workplaceAt,
            agentTurn: AgentServiceFactory.createTurnService({
                conn,
                secretStore,
                state,
                streamRegistry,
                sessions,
                messages,
                messageCheckpoint,
                modelRequests: providerBundle.modelRequests,
                eventBus,
                compactionConditionEvaluator: compactionConditions,
                vfs: sessionVfs,
                skills: () => SkillsServiceFactory.create({ conn }),
                preferences,
                mcp: { connectionManager: mcpSeams.connectionManager },
            }),
            skills: () => SkillsServiceFactory.create({ conn }),
            providers: providerBundle.providers,
            providerModels: providerBundle.providerModels,
            modelRequests: providerBundle.modelRequests,
            smartSortRule,
            userVfsTurn,
            searchConfig,
            mcpConfig: mcpSeams.configService,
            mcpOAuth: mcpSeams.oauth,
        });
    },
} as const;

