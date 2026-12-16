/**
 * Desktop runtime: better-sqlite3 + platform SKSP + full Core service wiring.
 * Mirrors create-mobile-runtime.ts; secret store uses SKSP + env composite (CLI parity).
 *
 * @module runtime/create-desktop-runtime
 */
import { SimpleEventBus } from "@novel-master/core/common";
import { ObjectStorageRegistry } from "@novel-master/core/driver/cloud-sync";
import { SkspRegistry } from "@novel-master/core/driver/sksp";
import { CoreServices, createEnvSecretStore, resolvePlatformDriverName } from "@novel-master/core/registry";
import { DesktopDb, DesktopDbPath, type DesktopNovelMasterRuntime } from "./desktop-runtime-singleton.js";
import { DesktopCloudSyncIo, type DesktopCloudSyncSeams } from "../services/cloud-sync.service.js";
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
        // 已知失败沿 Result 上行（错误通道迁移七期）：singleton 链按 Result 接力，
        // 由各 IPC 消费方经 toIpcResult / formatIpcError 收口，不再走 throw。

        // SKSP 密钥库启动段：平台名解析（registry 出口函数）→ db store 出 conn；
        // env 段按 NM_SKSP_DISABLE_ENV 开关。两者只作登记表条目装入（skspDb /
        // skspEnv），复合密钥库不再在此拼装，由 get('secretStore') 行取。
        const skspName = resolvePlatformDriverName(process.platform);
        if (!skspName.ok) return Result.err(skspName.error);
        const dbStore = SkspRegistry.resolve(skspName.value).createStore(conn);
        // env 段开关状态由启动函数承担（装 = 实例，停用 = undefined）。
        const envStore = createEnvSecretStore(process.env.NM_SKSP_DISABLE_ENV === "1");

        // 事件总线由本端创建（裁决⑧），作条目装入，核心行表不造它。
        const eventBus = new SimpleEventBus();

        // 一代条目整体灌入（引擎：install 同时清行缓存）。yieldFn 条目是消息列表行
        // 解析让步（ic-08B 方案 B）：与 mobile 的 messageParseYield 同款机制——大会话
        // 下搜索/列表的全量行解压 + JSON.parse 按片让步，main 事件循环不再被单次
        // 同步 map 冻结（ic-08）。desktop 侧无 mobile 的 16ms 量子让步模块，用
        // setTimeout(0) 宏任务让步等价达成「片间交还事件循环」，messages 行体内接
        // 给消息仓储。agentTurnExtras 的两个值是 secretStore / agentStreamRegistry
        // 行实例，行构造依赖 skspDb / skspEnv 条目已在——同一 install 实参里 get
        // 取不到（条目尚未就位），所以在 install 之后经 register 补登已造好的实例。
        // 桌面请求函数：Node 22 全局 fetch → McpRequestFn（响应头收全头小写表、
        // bodyText 完整读回——「原文透出」只在 transport 能看到 raw body 时成立）。
        // 超时由连接管理器按各 server timeoutMs 造 signal 透传（request.signal），
        // 适配器本身不按预算选建，requestFnFor 恒返回这一份 fetch 适配函数。
        CoreServices.install({
            conn,
            eventBus,
            requestFnFor: () => async (request) => {
                const response = await fetch(request.url, { method: request.method, headers: { ...request.headers }, body: request.body, signal: request.signal ?? null });
                const headers: Record<string, string> = {};
                response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
                return { status: response.status, headers, bodyText: await response.text() };
            },
            yieldFn: () => new Promise((resolve) => setTimeout(resolve, 0)),
            skspDb: dbStore,
            skspEnv: envStore,
        });
        CoreServices.register("agentTurnExtras", { secretStore: CoreServices.get("compositeSecretStore"), streamRegistry: CoreServices.get("agentStreamRegistry") });
        const secretStore = CoreServices.get("compositeSecretStore");

        // MCP 域装配（service-rules §4.2 R13）：配置服务（同步读镜像 + prime 首读）、
        // 连接管理器与 OAuth 接缝在核心行表一次装配，两端不再各自拼装；桌面只注入
        // 平台端口（KKV、复合密钥库、请求函数，经条目）。装配期首读两份镜像（首读
        // 失败空镜像继续，不阻断启动——本进程无 MCP 工具，配置页读时再刷新）。
        const mcpSeams = CoreServices.get("mcpRuntime");
        await mcpSeams.configService.prime();

        // chatBundle 行已删除（方案名字表）：projects / sessions / messages / usageStats 一行一个真行，短名取值。
        const projects = CoreServices.get("projectService");
        const sessions = CoreServices.get("sessionRuntimeService");
        const messages = CoreServices.get("messageRuntimeService");
        const usageStats = CoreServices.get("usageStatsService");
        const messageTranscriptEffects = CoreServices.get("messageTranscriptEffectsService");
        const userVfsTurn = CoreServices.get("userVfsTurnService");
        // §一表 31：统一 tool turn 旗标快照经服务成员写入（旗标单例只经该服务触达；
        // 读偏好失败沿 Result 短路——与原装配面的已知失败通道一致）。
        const flagRefreshed = await userVfsTurn.refreshUnifiedToolTurnFlag();
        if (!flagRefreshed.ok) return Result.err(flagRefreshed.error);

        // 云同步装配缝（R12）：核心服务经核心行 cloudSync 取（CloudSyncServiceFactory 随
        // 工厂退役，KKV / 密钥库在服务类内经取值属性取行）；平台存储的工厂与探针两口经
        // ObjectStorageRegistry 登记为 s3 驱动（A.3：cloudSyncStorage 条目退役；登记
        // 时机照旧——install 之后）。pull/push 用的 SK 闭包组装口存 runtime 契约字段
        // cloudSyncSeams。
        const cloudSyncIo = DesktopCloudSyncIo.createDesktopCloudSyncStorageIo({ secretStore });
        ObjectStorageRegistry.register({ name: "s3", createStorage: cloudSyncIo.createStorage, probeStorage: cloudSyncIo.probeStorage });
        const cloudSyncSeams: DesktopCloudSyncSeams = {
            service: CoreServices.get("cloudSyncService"),
            createStorage: cloudSyncIo.createStorageWithLocalSecret,
        };

        // 统一路径模型唯一树服务：RevisionAware 包 Default（生产同款装配，镜像 mobile
        // 的单 vfs() 形态）。vfs 是登记函数行，行缓存「造的函数」、每次调用现造（原装配点
        // 箭头函数每次现造的语义不变），契约函数形态 () => CoreServices.get('vfs') 保持。
        const sessionVfs = CoreServices.get("vfs");
        // R9 链接路由不再装配期挂载（方案决定②）：探测通道由 ChatLinkRouter 在管理器
        // 内部经取值属性自取 vfs 行；chatParts 是常驻行，行为与原模块级单例一致。
        // R6/R7 prompt 编排与 R15 token 会话读口的模块级单例挂载：promptOrchestration
        // 行体执行挂载并返回 {mounted:true}，行缓存保证一代只挂一次（桌面取、手机不取；
        // 这一行不填契约也没有行体消费它，漏取要到运行期才在提示词预览与 token 计量处
        // 抛 AssertionError）。
        CoreServices.get("promptOrchestration");

        return Result.ok({
            conn,
            dbPath,
            state: CoreServices.get("persistentStateService"),
            preferences: CoreServices.get("persistentPreferences"),
            eventBus,
            compactionConditions: CoreServices.get("compactionConditionsService"),
            agentRegistry: CoreServices.get("agentRegistryManager"),
            projects,
            sessions,
            messages,
            usageStats,
            annotateDraft: CoreServices.get("annotateDraftService"),
            chatParts: CoreServices.get("chatPartsService"),
            chatAttachmentScan: CoreServices.get("chatAttachmentScanService"),
            promptUsage: CoreServices.get("promptUsageService"),
            prompt: CoreServices.get("promptService"),
            messageTranscriptEffects,
            sessionFs: CoreServices.get("sessionFsService"),
            messageCheckpoint: CoreServices.get("messageCheckpoint"),
            vfs: sessionVfs,
            // vfsIo 行随构造参数整改拍平成缓存实例：这里包一层薄取件，rt.vfsIo() 调用面不变（服务无内存状态，与原每次现造同语义）。
            vfsIo: () => CoreServices.get("vfsIoService"),
            fileHistory: () => CoreServices.get("fileHistory"),
            workplace: CoreServices.get("workplaceService"),
            vfsParts: CoreServices.get("vfsService"),
            workplaceOps: CoreServices.get("workplaceOpsService"),
            agentTurn: CoreServices.get("agentTurnService"),
            agentRules: CoreServices.get("agentRulesService"),
            agentActivity: CoreServices.get("agentActivityService"),
            skills: () => CoreServices.get("skillsService"),
            providers: CoreServices.get("providerService"),
            providerModels: CoreServices.get("providerModelService"),
            modelRequests: CoreServices.get("modelRequestService"),
            smartSortRule: CoreServices.get("smartSortRuleService"),
            userVfsTurn,
            // 云同步装配缝（R12）与压缩执行服务（R21）：取消分派（run-abort）与
            // 云同步壳、手动压缩 handler 的服务触点。
            cloudSyncSeams,
            compactionRun: CoreServices.get("manualCompactionRunService"),
            maintenance: CoreServices.get("maintenanceService"),
            searchConfig: CoreServices.get("searchConfigService"),
            searchParts: CoreServices.get("searchPartsService"),
            mcpConfig: mcpSeams.configService,
            mcpOAuth: mcpSeams.oauth,
        });
    },
} as const;
