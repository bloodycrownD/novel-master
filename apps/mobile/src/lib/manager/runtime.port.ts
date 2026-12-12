/**
 * Mobile Novel Master runtime types (CLI-equivalent services).
 *
 * 契约只留装配真正需要的字段（service-rules §4.2，裁决②）：存储与登记表
 * （kkv/sessionKkv/abortRegistry/agentAbortRegistry/streamRegistry/searchConfig
 * store/secretStore/tokenCounters/compaction 面与 mcp 切片）不再交应用持有，
 * 装配期作为条目装入核心包登记表（CoreServices.install）；`mcpConfig` 交
 * MCP 接缝（McpRuntimeSeams：configService/connectionManager/oauth）。
 *
 * @module lib/manager/runtime.port
 */

import type {CoreRows} from '@novel-master/core/registry';
import type {PersistentPreferences} from '@novel-master/core/service/persistent-preferences';
import type {PersistentStateService} from '@novel-master/core/service/persistent-state';
import type {TdbcConnection} from '@novel-master/core/driver/tdbc';
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import type {CloudSyncService as CoreCloudSyncService} from '@novel-master/core/service/cloud-sync';
import type {CompactionConditionsService, CompactionRunService} from '@novel-master/core/service/compaction-conditions';
import type {McpRuntimeSeams} from '@novel-master/core/model/mcp';
import type {
    MessageRuntimeService,
    MessageTranscriptEffectsService,
    ProjectService,
    SessionRuntimeService,
    UsageStatsService,
    UserVfsTurnService,
} from '@novel-master/core/service/chat';
import type {MessageCheckpointService} from '@novel-master/core/service/message-checkpoint';
import type {SimpleEventBus} from '@novel-master/core/common';
import type {ModelRequestService, ProviderModelService, ProviderService} from '@novel-master/core/service/provider';
import type {SmartSortRuleService} from '@novel-master/core/service/smart-sort-rule';
import type {SessionFsService} from '@novel-master/core/service/session-fs';
import type {VfsIoService, VfsService} from '@novel-master/core/service/vfs';
import type {DefaultWorkplaceService} from '@novel-master/core/service/workplace';
import type {SkillService} from '@novel-master/core/service/skills';
import type {SearchConfigService} from '@novel-master/core/service/search';
import type {CloudSyncStorageCreate} from '@/lib/service/cloud-sync/port/cloud-sync.port';
import type {SessionStreamUnitManager} from '@/lib/service/chat/port/session-stream-unit-manager.port';

/** Open connection with domain services (no CLI scope resolver or mock LLM). */
export interface MobileNovelMasterRuntime {
    readonly conn: TdbcConnection;
    readonly state: PersistentStateService;
    readonly preferences: PersistentPreferences;
    readonly projects: ProjectService;
    readonly sessions: SessionRuntimeService;
    readonly messages: MessageRuntimeService;
    /** Token 用量统计聚合（天/小时桶、汇总、分模型）。 */
    readonly usageStats: UsageStatsService;
    /** tail 截断 / 置位消息 transcript（不 capture worktree 块；截断/置位直连 messages）。 */
    readonly messageTranscriptEffects: MessageTranscriptEffectsService;
    readonly sessionFs: SessionFsService;
    readonly messageCheckpoint: MessageCheckpointService;
    readonly eventBus: SimpleEventBus;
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
    // core 门面瘦身（workplace.service）：listDirRules / renderFileTree 仅核心内部
    // 管理器消费不进门面，应用面契约对齐门面类型 DefaultWorkplaceService（与 desktop
    // runtime-singleton 的 workplace 契约同款）。
    workplace: ((rootPath: string) => DefaultWorkplaceService) & {
        /** 项目工作区根：= workplace(VfsRoots.projectWorkplace(projectId))。 */
        forProject(projectId: string): DefaultWorkplaceService;
        /** 会话工作区根：= workplace(VfsRoots.sessionWorkplace(projectId, sessionId))。 */
        forSession(projectId: string, sessionId: string): DefaultWorkplaceService;
    };
    /** 两域技能服务（清单 / 合并视图 / 读写 / 启停 / 复制删除）。 */
    skills(): SkillService;
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly modelRequests: ModelRequestService;
    /** 智能排序规则：CRUD/调序/批量/导入导出/预览（spec smart-filename-sort）。 */
    readonly smartSortRule: SmartSortRuleService;
    readonly agentRegistry: AgentRegistryService;
    /** 搜索引擎配置服务（search 工具 run 内现读引擎与 key；搜索配置页（列表+详情）消费）。 */
    readonly searchConfig: SearchConfigService;
    /**
   * MCP 组合工厂接缝（service-rules §4.2 / R13）：配置服务（镜像同步读口 + CRUD +
   * 授权面）、连接管理器（快照出口已按 per-server 工具禁用清单过滤，run 装配期
   * 经 core AgentTurnRuntimePort.mcp 消费）与 OAuth 回调接缝。镜像首读已在装配
   * 完成（prime）；`reload` 手动重读走 configService 成员。
   */
    readonly mcpConfig: McpRuntimeSeams;
    readonly userVfsTurn: UserVfsTurnService;
    /** 云同步装配缝（R12）：核心服务实例（探针/存储工厂经平台 IO 注入）+ pull/push 用的 SK 闭包存储组装口。 */
    readonly cloudSyncSeams: {readonly service: CoreCloudSyncService; readonly createStorage: CloudSyncStorageCreate};
    /** 核心压缩执行服务（R21：runManualCompaction/cancelManualCompaction；registry compactionRepo 行通道）。 */
    readonly compactionRun: CompactionRunService;
    /** 核心压缩条件服务（getConditions/setConditions/shouldRequestCompaction/getHideStartDepth；registry compactionConditionsRepo 行通道）。 */
    readonly compactionConditions: CompactionConditionsService;
    /**
   * 核心行表新增公开行（对象装配）里界面层要用的三个零件服务：字段名 = 核心行名
   * （类型取 CoreRows 同名键防漂移），值即核心常驻行实例（跨 install 换代保留，与
   * 原模块级单例语义一致）。界面层禁引 @novel-master/core/registry、不从核心包出口
   * 引值——消费通道是手机端登记表：install 后 Services.get(同名) 直达本字段。
   */
    readonly chatParts: CoreRows['chatParts'];
    readonly vfsParts: CoreRows['vfsParts'];
    readonly workplaceOps: CoreRows['workplaceOps'];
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
