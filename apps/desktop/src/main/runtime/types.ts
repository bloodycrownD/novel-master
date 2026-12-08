/**
 * Desktop Novel Master runtime types (CLI/mobile-equivalent services + dbPath).
 *
 * @module runtime/types
 */
import type { PersistentPreferences } from "@novel-master/core/service/persistent-preferences";
import type { PersistentState } from "@novel-master/core/service/persistent-state";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { AbortRegistry, AgentAbortRegistry } from "@novel-master/core/model/abort";
import type { AgentRegistryService } from "@novel-master/core/service/agent";
import type { AgentServiceFactory, MessageCheckpointFactory, ProviderServiceFactory } from "@novel-master/core/factory";
import type { MessageRuntimeService, MessageTranscriptEffectsService, ProjectService, SessionRuntimeService, UsageStatsService, UserVfsTurnService } from "@novel-master/core/service/chat";
import type { CompactionConditionEvaluator, CompactionConditionsStore } from "@novel-master/core/service/compaction-conditions";
import type { SimpleEventBus } from "@novel-master/core/common";
import type { ProviderModelService, ProviderService } from "@novel-master/core/service/provider";
import type { ProviderServiceBundle } from "@novel-master/core/factory";
import type { SecretStore } from "@novel-master/core/driver/sksp";
import type { TokenizerFamilyRegistry } from "@novel-master/core/driver/nmtp";
import type { SessionFsService } from "@novel-master/core/service/session-fs";
import type { SmartSortRuleService } from "@novel-master/core/service/smart-sort-rule";
import type { VfsIoService, VfsService } from "@novel-master/core/service/vfs";
import type { WorkplaceService } from "@novel-master/core/service/workplace";
import type { KkvService } from "@novel-master/core/service/kkv";
import type { SessionKkvService } from "@novel-master/core/service/session-kkv";
import type { SkillService } from "@novel-master/core/service/skills";
import type { SearchConfigStore } from "@novel-master/core/model/search";
import type { McpConfigStore, McpConnectionManager, McpOAuth } from "@novel-master/core/service/mcp";

/** Open connection with domain services (main-process singleton host). */
export interface DesktopNovelMasterRuntime {
    readonly conn: TdbcConnection;
    readonly dbPath: string;
    readonly state: PersistentState;
    readonly preferences: PersistentPreferences;
    /** Internal KKV handle for `AppUiPreferences` only — prefer `preferences` / `state`. */
    readonly kkv: KkvService;
    /** 会话级规则快照 / file_cache；Agent write upsert 与常驻工作区共用。 */
    readonly sessionKkv: SessionKkvService;
    readonly projects: ProjectService;
    readonly sessions: SessionRuntimeService;
    readonly messages: MessageRuntimeService;
    /** Token 用量统计（summary / 桶 / 分模型，设置页数据源）。 */
    readonly usageStats: UsageStatsService;
    /** tail 截断 / 置位消息 transcript（不 capture worktree 块；hide/show 直连 messages）。 */
    readonly messageTranscriptEffects: MessageTranscriptEffectsService;
    readonly sessionFs: SessionFsService;
    readonly messageCheckpoint: ReturnType<typeof MessageCheckpointFactory.create>;
    readonly eventBus: SimpleEventBus;
    readonly compactionConditions: CompactionConditionsStore;
    readonly compactionConditionEvaluator: CompactionConditionEvaluator;
    /** 统一路径模型的唯一树服务（全库一棵真实树，入参即绝对路径）。 */
    vfs(): VfsService;
    /** 统一导入导出服务（zip / 单文件 / 角色卡 + 批量协议），与 {@link vfs} 同 conn。 */
    vfsIo(): VfsIoService;
    /** 工作区规则服务，绑定一个子树根绝对路径（`/` 合法 = 全库浏览器）。 */
    workplace(rootPath: string): WorkplaceService;
    /** 两域技能服务（清单 / 合并视图 / 读写 / 启停 / 复制删除）。 */
    skills(): SkillService;
    readonly secretStore: SecretStore;
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly savedModelRepo: ProviderServiceBundle["savedModelRepo"];
    readonly providerRepo: ProviderServiceBundle["providerRepo"];
    readonly modelRequests: ReturnType<typeof ProviderServiceFactory.create>["modelRequests"];
    /** 智能排序规则管理（列表/增删改/启停/调序/导入导出/预览，设置页数据源）。 */
    readonly smartSortRule: SmartSortRuleService;
    readonly agentRegistry: AgentRegistryService;
    /** 进程内泛化取消注册表：按 `ABORT_KEY` 命名空间索引，长任务 handler 共用。 */
    readonly abortRegistry: AbortRegistry;
    /**
   * Agent 门面：按 sessionId 索引 in-flight run 的 controller，供停止按钮 /
   * core run 端口消费。与 {@link abortRegistry} 是**同一个泛化实例**（内部走
   * `ABORT_KEY.agent` + `AbortScopeFactory.fromController`），字段名刻意不同——core 若沿
   * 同名 `abortRegistry` 取用会拿到泛化实例，裸 sessionId 派发永远 miss。
   */
    readonly agentAbortRegistry: AgentAbortRegistry;
    /** 按 sessionId 索引 in-flight run 的流句柄，供 IPC 订阅 / 取消订阅。 */
    readonly streamRegistry: ReturnType<typeof AgentServiceFactory.createStreamRegistry>;
    /** 家族计数器注册中心（core 单例；驱动 register 时挂载家族工厂，app 只面对契约）。 */
    readonly tokenCounters: TokenizerFamilyRegistry;
    readonly userVfsTurn: UserVfsTurnService;
    /**
   * 搜索引擎配置（search 工具用）：core 工厂包 kkv + secretStore，
   * run-agent-turn 经结构化兼容读取本字段装配 search 闭包。
   */
    readonly searchConfig: SearchConfigStore;
    /** MCP 配置存储（KKV `nm-mcp` + SKSP）：desktop 配置页 CRUD 的唯一接缝，写后自带读缓存刷新。 */
    readonly mcpConfig: McpConfigStore;
    /**
   * MCP 连接管理器。字段名 `mcp` 与切片形状（`{ connectionManager }`）对齐
   * core `AgentTurnRuntimePort.mcp`——run-agent-turn 装配期经它注册 `mcp__` 工具。
   */
    readonly mcp: { readonly connectionManager: McpConnectionManager };
    /** MCP OAuth 双端回调接缝（spec §八）：desktop loopback handler 只调 start / handleCallback。 */
    readonly mcpOAuth: McpOAuth;
}
