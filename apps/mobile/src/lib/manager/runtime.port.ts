/**
 * Mobile Novel Master runtime types (CLI-equivalent services + KKV).
 *
 * @module lib/manager/runtime.port
 */

import type {PersistentPreferences} from '@novel-master/core/service/persistent-preferences';
import type {PersistentState} from '@novel-master/core/service/persistent-state';
import type {TdbcConnection} from '@novel-master/core/driver/tdbc';
import type {AbortRegistry, AgentAbortRegistry} from '@novel-master/core/model/abort';
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import type {AgentServiceFactory, MessageCheckpointFactory, ProviderServiceFactory} from '@novel-master/core/factory';
import type {
    MessageRuntimeService,
    MessageTranscriptEffectsService,
    ProjectService,
    SessionRuntimeService,
    UsageStatsService,
    UserVfsTurnService,
} from '@novel-master/core/service/chat';
import type {
    CompactionConditionEvaluator,
    CompactionConditionsStore,
} from '@novel-master/core/service/compaction-conditions';
import type {SimpleEventBus} from '@novel-master/core/common';
import type {SecretStore} from '@novel-master/core/driver/sksp';
import type {ProviderModelService, ProviderService} from '@novel-master/core/service/provider';
import type {ProviderServiceBundle} from '@novel-master/core/factory';
import type {TokenizerFamilyRegistry} from '@novel-master/core/driver/nmtp';
import type {SmartSortRuleService} from '@novel-master/core/service/smart-sort-rule';
import type {SessionFsService} from '@novel-master/core/service/session-fs';
import type {VfsIoService, VfsService} from '@novel-master/core/service/vfs';
import type {WorkplaceService} from '@novel-master/core/service/workplace';
import type {KkvService} from '@novel-master/core/service/kkv';
import type {SessionKkvService} from '@novel-master/core/service/session-kkv';
import type {SkillService} from '@novel-master/core/service/skills';
import type {SearchConfigStore} from '@novel-master/core/model/search';
import type {McpRuntimeSlice} from '@/lib/service/mcp/port/mcp-runtime.port';
import type {SessionStreamUnitManager} from '@/lib/service/chat/port/session-stream-unit-manager.port';

/** Open connection with domain services (no CLI scope resolver or mock LLM). */
export interface MobileNovelMasterRuntime {
    readonly conn: TdbcConnection;
    readonly state: PersistentState;
    readonly preferences: PersistentPreferences;
    /** Internal KKV handle for `AppUiPreferences` only — prefer `preferences` / `state`. */
    readonly kkv: KkvService;
    /** 会话级规则快照 / file_cache；Agent write upsert 与常驻工作区共用。 */
    readonly sessionKkv: SessionKkvService;
    readonly projects: ProjectService;
    readonly sessions: SessionRuntimeService;
    readonly messages: MessageRuntimeService;
    /** Token 用量统计聚合（天/小时桶、汇总、分模型）。 */
    readonly usageStats: UsageStatsService;
    /** tail 截断 / 置位消息 transcript（不 capture worktree 块；截断/置位直连 messages）。 */
    readonly messageTranscriptEffects: MessageTranscriptEffectsService;
    readonly sessionFs: SessionFsService;
    readonly messageCheckpoint: ReturnType<typeof MessageCheckpointFactory.create>;
    readonly eventBus: SimpleEventBus;
    readonly compactionConditions: CompactionConditionsStore;
    readonly compactionConditionEvaluator: CompactionConditionEvaluator;
    /** 单树 VFS（统一路径模型唯一服务）：全部方法收树内绝对路径。 */
    vfs(): VfsService;
    /** VFS 导入导出统一服务（zip / 角色卡 / 单文件按 format 分支 + 批量协议）。 */
    vfsIo(): VfsIoService;
    /**
   * 工作区规则服务：绑定工作区根绝对路径（规则行以树内绝对路径为键）。
   *
   * 纪律（vfs-path-interface spec §5.2）：`rootPath` 只能来自核心层 `VfsRoots.*`
   * 的返回、界面导航状态或服务返回的条目，**不许按内部目录约定自拼**；
   * 按业务编号取根用便捷方法 `forProject` / `forSession`（绑定任意根的场景，
   * 如选目录模式的注入根，才走底层入口）。
   */
    workplace: ((rootPath: string) => WorkplaceService) & {
        /** 项目工作区根：= workplace(VfsRoots.projectWorkplace(projectId))。 */
        forProject(projectId: string): WorkplaceService;
        /** 会话工作区根：= workplace(VfsRoots.sessionWorkplace(projectId, sessionId))。 */
        forSession(projectId: string, sessionId: string): WorkplaceService;
    };
    /** 两域技能服务（清单 / 合并视图 / 读写 / 启停 / 复制删除）。 */
    skills(): SkillService;
    readonly secretStore: SecretStore;
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly savedModelRepo: ProviderServiceBundle['savedModelRepo'];
    readonly providerRepo: ProviderServiceBundle['providerRepo'];
    readonly modelRequests: ReturnType<typeof ProviderServiceFactory.create>['modelRequests'];
    /** 智能排序规则：CRUD/调序/批量/导入导出/预览（spec smart-filename-sort）。 */
    readonly smartSortRule: SmartSortRuleService;
    readonly agentRegistry: AgentRegistryService;
    /** 进程内泛化取消注册表：按 `ABORT_KEY` 命名空间索引，agent 之外的移动长任务共用。 */
    readonly abortRegistry: AbortRegistry;
    /**
   * Agent 门面：按 sessionId 索引 in-flight run 的 controller，供停止按钮 /
   * core run 端口消费。与 {@link abortRegistry} 是**同一个泛化实例**（内部走
   * `ABORT_KEY.agent` + `scopeFromController`），字段名刻意不同——core 若沿
   * 同名 `abortRegistry` 取用会拿到泛化实例，裸 sessionId 派发永远 miss。
   */
    readonly agentAbortRegistry: AgentAbortRegistry;
    /** 按 sessionId 索引 in-flight run 的流句柄，供 IPC 订阅 / 取消订阅。 */
    readonly streamRegistry: ReturnType<typeof AgentServiceFactory.createStreamRegistry>;
    /** 搜索引擎配置存储（search 工具 run 内现读引擎与 key；搜索配置页（列表+详情）消费）。 */
    readonly searchConfig: SearchConfigStore;
    /**
   * MCP 接入切片（spec mcp-support Step 13/14）：配置镜像 + 连接管理器（快照出口
   * 已按 per-server 工具禁用清单过滤，run 装配期经 core AgentTurnRuntimePort.mcp
   * 消费）+ OAuth 回调接缝。字段名与 core port 切片同名（runtime 对象直接当 port 传）。
   */
    readonly mcp: McpRuntimeSlice;
    readonly tokenCounters: typeof TokenizerFamilyRegistry;
    readonly userVfsTurn: UserVfsTurnService;
    /**
   * 会话流式单元编排器（门禁、事件驱动 refcount、通知、前台保活、
   * per-session 单元注册表与投影订阅）。Step 6 起替换旧 agentRunManager
   * （不留双轨，调用方同批改完）。
   *
   * 工厂阶段不实例化（避免纯工厂带副作用）；由 src/bootstrap/app-entry 的
   * startMobileApp 在 runtime 创建完成后装配（构造注入 core 的
   * session_run_state 服务，自动 kick 重启水合）并经 Services.register 补登进
   * 登记表，生命周期跟随 runtime；上一份 runtime 由 bootstrap 模块级自管
   * （裁决 2，界面壳不持有），retry 重建时由 bootstrap 先 dispose 再
   * closeMobileConnection。
   */
    sessionStreamUnitManager: SessionStreamUnitManager;
}

/**
 * 工厂产出的 runtime 核心（缺 sessionStreamUnitManager，由 bootstrap/app-entry
 * 装配后补齐；也是登记表 Services.install 的入参形状）。runtime 只进组装根：
 * lib 层服务取用走登记表 Services，不再经 runtime。
 */
export type MobileRuntimeCore = Omit<
    MobileNovelMasterRuntime,
    'sessionStreamUnitManager'
>;
