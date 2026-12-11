/**
 * Desktop runtime: better-sqlite3 + platform SKSP + full Core service wiring.
 * Mirrors create-mobile-runtime.ts; secret store uses SKSP + env composite (CLI parity).
 *
 * @module runtime/create-desktop-runtime
 */
import { SimpleEventBus } from "@novel-master/core/common";
import { SkspRegistry } from "@novel-master/core/driver/sksp";
import { CoreServices, createEnvSecretStore, resolvePlatformDriverName } from "@novel-master/core/registry";
import { ChatParts } from "@novel-master/core/service/chat";
import { CloudSyncServiceFactory } from "@novel-master/core/service/cloud-sync";
import { type McpRequestFn } from "@novel-master/core/service/mcp";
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
        // 事件总线由本端创建（裁决⑧），作条目装入，核心行表不造它。
        const eventBus = new SimpleEventBus();

        // 一代条目整体灌入（引擎：install 同时清行缓存）。yieldFn 条目是消息列表行
        // 解析让步（ic-08B 方案 B）：与 mobile 的 messageParseYield 同款机制——大会话
        // 下搜索/列表的全量行解压 + JSON.parse 按片让步，main 事件循环不再被单次
        // 同步 map 冻结（ic-08）。desktop 侧无 mobile 的 16ms 量子让步模块，用
        // setTimeout(0) 宏任务让步等价达成「片间交还事件循环」，chatBundle 行体内接
        // 给消息仓储。agentTurnExtras 的两个值是 secretStore / agentStreamRegistry
        // 行实例，行构造依赖 skspDb / skspEnv 条目已在——同一 install 实参里 get
        // 取不到（条目尚未就位），所以在 install 之后经 register 补登已造好的实例。
        CoreServices.install({ conn, eventBus, requestFnFor: () => mcpRequestFn, yieldFn: () => new Promise((resolve) => setTimeout(resolve, 0)), skspDb: dbStore, skspEnv: envStore });
        CoreServices.register("agentTurnExtras", { secretStore: CoreServices.get("secretStore"), streamRegistry: CoreServices.get("agentStreamRegistry") });
        const secretStore = CoreServices.get("secretStore");

        // MCP 域装配（service-rules §4.2 R13）：配置服务（同步读镜像 + prime 首读）、
        // 连接管理器与 OAuth 接缝在核心行表一次装配，两端不再各自拼装；桌面只注入
        // 平台端口（KKV、复合密钥库、请求函数，经条目）。装配期首读两份镜像（首读
        // 失败空镜像继续，不阻断启动——本进程无 MCP 工具，配置页读时再刷新）。
        const mcpSeams = CoreServices.get("mcp");
        await mcpSeams.configService.prime();

        const { projects, sessions, messages, usageStats } = CoreServices.get("chatBundle");
        const messageTranscriptEffects = CoreServices.get("messageTranscriptEffects");
        const userVfsTurn = CoreServices.get("userVfsTurn");
        // §一表 31：统一 tool turn 旗标快照经服务成员写入（旗标单例只经该服务触达；
        // 读偏好失败沿 Result 短路——与原装配面的已知失败通道一致）。
        const flagRefreshed = await userVfsTurn.refreshUnifiedToolTurnFlag();
        if (!flagRefreshed.ok) return Result.err(flagRefreshed.error);

        // 云同步装配缝（R12）：核心服务（探针/存储工厂经平台 IO 端口注入）+ syncNow
        // 用的 SK 闭包组装口，存 runtime 契约字段 cloudSyncSeams。KKV / 密钥库经登记
        // 行取（与核心行内同一代实例；§4.1 裸 KKV：runtime 契约不再持有 kkv 字段）。
        const cloudSyncIo = DesktopCloudSyncIo.createDesktopCloudSyncStorageIo({ secretStore });
        const cloudSyncSeams: DesktopCloudSyncSeams = {
            service: CloudSyncServiceFactory.create({ kkv: CoreServices.get("kkv"), secretStore, createStorage: cloudSyncIo.createStorage, probeStorage: cloudSyncIo.probeStorage }),
            createStorage: cloudSyncIo.createStorageWithLocalSecret,
        };

        // 统一路径模型唯一树服务：RevisionAware 包 Default（生产同款装配，镜像 mobile
        // 的单 vfs() 形态）。vfs 是登记函数行，行缓存「造的函数」、每次调用现造（原装配点
        // 箭头函数每次现造的语义不变），契约函数形态 () => CoreServices.get('vfs') 保持。
        const sessionVfs = CoreServices.get("vfs");
        // R9 链接路由管理器装配期挂载（模块级单例的依赖只能装配期注入——同
        // PromptService.mountOrchestration 惯例）：探测通道绑定本进程会话树。
        ChatParts.mountLinkRouting({ sessionVfs });
        // R6/R7 prompt 编排与 R15 token 会话读口的模块级单例挂载：promptOrchestration
        // 行体执行挂载并返回 {mounted:true}，行缓存保证一代只挂一次（桌面取、手机不取；
        // 这一行不填契约也没有行体消费它，漏取要到运行期才在提示词预览与 token 计量处
        // 抛 AssertionError）。
        CoreServices.get("promptOrchestration");

        return Result.ok({
            conn,
            dbPath,
            state: CoreServices.get("state"),
            preferences: CoreServices.get("preferences"),
            eventBus,
            compactionConditions: CoreServices.get("compactionConditions"),
            agentRegistry: CoreServices.get("agentRegistry"),
            projects,
            sessions,
            messages,
            usageStats,
            promptUsage: CoreServices.get("promptUsage"),
            messageTranscriptEffects,
            sessionFs: CoreServices.get("sessionFs"),
            messageCheckpoint: CoreServices.get("messageCheckpoint"),
            vfs: sessionVfs,
            vfsIo: CoreServices.get("vfsIo"),
            fileHistory: () => CoreServices.get("fileHistory"),
            workplace: CoreServices.get("workplaceAt"),
            agentTurn: CoreServices.get("agentTurn"),
            skills: () => CoreServices.get("skills"),
            providers: CoreServices.get("providers"),
            providerModels: CoreServices.get("providerModels"),
            modelRequests: CoreServices.get("modelRequests"),
            smartSortRule: CoreServices.get("smartSortRule"),
            userVfsTurn,
            // 云同步装配缝（R12）与压缩执行服务（R21）：取消分派（run-abort）与
            // 云同步壳、手动压缩 handler 的服务触点。
            cloudSyncSeams,
            compactionRun: CoreServices.get("compactionRun"),
            searchConfig: CoreServices.get("searchConfig"),
            mcpConfig: mcpSeams.configService,
            mcpOAuth: mcpSeams.oauth,
        });
    },
} as const;
