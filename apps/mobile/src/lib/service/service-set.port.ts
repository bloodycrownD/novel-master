/**
 * 手机端服务全表（spec service-composition §3）：RuntimeEntries 是底层条目（名字 =
 * runtime.port 成员名，5 个与服务行撞名者加 core 前缀），ServiceRows 是手机端服务与
 * 仓储的登记行（名字集合锁死在这里，决定 3），ServiceSet = 条目 ∪ 行。使用方只认
 * 这里，不 import 任何单个域服务；跨域依赖类型也经本文件取（§2.1 根枢纽）。
 */
import type {AgentActivityService, AgentRegistryService, AgentTurnService} from '@novel-master/core/service/agent';
import type {CompactionConditionsService, CompactionRunService} from '@novel-master/core/service/compaction-conditions';
import type {PromptUsageService} from '@novel-master/core/service/tokenizer';
import type {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import type {AgentRunManager} from '@/lib/manager/agent-run.manager';
import type {DbBackupManager} from '@/lib/manager/db-backup.manager';
import type {ManualCompactionManager} from '@/lib/manager/manual-compaction.manager';
import type {ProjectComposerStatusManager} from '@/lib/manager/project-composer-status.manager';
import type {StartupCleanupManager} from '@/lib/manager/startup-cleanup.manager';
import type {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import type {SessionStreamTokenEstimatorFactory, SessionStreamUnitTuning} from '@/lib/service/chat/port/session-stream-unit-manager.port';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import type {CloudSyncProgressUiState} from '@/lib/model/cloud-sync/cloud-sync-progress-view';
import type {AgentActivityRepositoryPort} from '@/lib/repository/agents/port/agent-activity.port';
import type {AnnotateDraftRepositoryPort} from '@/lib/repository/annotate-draft/port/annotate-draft.port';
import type {AppearancePrefPort} from '@/lib/repository/appearance-pref/port/appearance-pref.port';
import type {ChatRepositoryPort} from '@/lib/repository/chat/port/chat.port';
import type {CloudSyncRepositoryPort} from '@/lib/repository/cloud-sync/port/cloud-sync.port';
import type {DocumentIoPort} from '@/lib/repository/document-io/port/document-io.port';
import type {FileHistoryRepositoryPort} from '@/lib/repository/file-history/port/file-history.port';
import type {FileIoPort} from '@/lib/repository/file-io/port/file-io.port';
import type {MaintenanceRepositoryPort} from '@/lib/repository/maintenance/port/maintenance.port';
import type {McpConfigRepositoryPort} from '@/lib/repository/mcp-config/port/mcp-config.port';
import type {ProjectPort} from '@/lib/repository/project/port/project.port';
import type {PromptRepositoryPort} from '@/lib/repository/prompt/port/prompt.port';
import type {SessionPort} from '@/lib/repository/session/port/session.port';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';
import type {VfsIoPort} from '@/lib/repository/vfs-io/port/vfs-io.port';
import type {UserVfsTurnRepositoryPort} from '@/lib/repository/vfs/port/user-vfs-turn.port';
import type {VfsPort} from '@/lib/repository/vfs/port/vfs.port';
import type {AgentRunService} from './agents/port/agent-run.port';
import type {AgentsService} from './agents/port/agents.port';
import type {AppearanceService} from './appearance/port/appearance.port';
import type {AnnotateDraftService} from './chat/port/annotate-draft.port';
import type {ChatService} from './chat/port/chat.port';
import type {ChatPromptTokenLabel, PreciseUpgrade} from './chat/port/chat-prompt-tokens.port';
import type {ChatTranscriptEngine} from './chat/port/chat-transcript-engine.port';
import type {ManualCompactionService} from './chat/port/manual-compaction.port';
import type {MessageRollbackService} from './chat/port/message-rollback.port';
import type {MessagesService} from './chat/port/messages.port';
import type {PromptPreviewService} from './chat/port/prompt-preview.port';
import type {SessionPromptInputService} from './chat/port/session-prompt-input.port';
import type {SessionsApi} from './chat/port/sessions-api.port';
import type {SessionStreamUnitManager} from './chat/port/session-stream-unit-manager.port';
import type {SessionsService} from './sessions/port/sessions.port';
import type {ChatConfigService} from './chat-config/port/chat-config.port';
import type {CloudSyncService} from './cloud-sync/port/cloud-sync.port';
import type {CloudSyncFlowManager} from './cloud-sync/impl/cloud-sync-coordinator';
import type {McpService} from './mcp/port/mcp.port';
import type {ProjectComposerStatusService} from './projects/port/project-composer-status.port';
import type {ProjectsService} from './projects/port/projects.port';
import type {ProvidersService} from './providers/port/providers.port';
import type {ScopeService} from './scope/port/scope.port';
import type {SearchService} from './search/port/search.port';
import type {SkillsService} from './skills/port/skills.port';
import type {SmartSortRuleDomainService} from './smart-sort-rule/port/smart-sort-rule.port';
import type {DbBackupService} from './storage/port/db-backup.port';
import type {StorageService, LogExport} from './storage/port/storage.port';
import type {UpdatesService, UpdateCheckResultKind, UpdateCheckSideEffects} from './updates/port/updates.port';
import type {UsageStatsDomainService} from './usage-stats/port/usage-stats.port';
import type {WorkplaceBlockService} from './vfs/port/workplace-block.port';
import type {UserVfsTurnService} from './vfs/port/user-vfs-turn.port';
import type {VfsEntryService} from './vfs/port/vfs-entry.port';
import type {VfsListService} from './vfs/port/vfs-list.port';
import type {VfsRepositoryService} from './vfs/port/vfs-repository.port';
import type {FileHistoryService} from './files/port/file-history.port';
import type {FilesService} from './files/port/files.port';
import type {VfsMarkdownPreviewEngineService} from './files/port/vfs-markdown-preview-engine.port';

/**
 * 条目行名单（真源；spec 守卫节「服务实现取条目行按 MobileEntryRows 类型判」，服务层
 * 静态守卫从本类型解析名字集合，不许回退守卫内字面量名单——增删条目先改这里，
 * RuntimeEntries 键集合随本名单派生，漏改即编译红）：名字 = runtime.port 成员名
 * （撞名者改 core 前缀，install 显式改名；mcp 条目随 R13 退役，MCP 接入走
 * mcpConfig seams），sessionStreamUnitManager 由组装根 register 补登；
 * tokenEstimatorFactory / streamUnitTuning 是构造参数整改（负责人 2026-12-13 口径）
 * 收进来的两个非服务装配行（估算器工厂 / 调优旋钮配置），行工厂补登，进本名单后
 * 服务实现可按条目行取件（服务层静态守卫随本名单放行）；promptUpgrade 同款收编
 * （复核整改：PreciseUpgrade 无实例状态、可变状态住模块槽族，原 ChatPromptTokensService
 * 字段自造与登记行形成双装配路径，收成登记行单路径，服务实现按条目行取件）。
 */
export type MobileEntryRows =
    | 'conn'
    | 'state'
    | 'preferences'
    | 'projects'
    | 'sessions'
    | 'messages'
    | 'messageTranscriptEffects'
    | 'sessionFs'
    | 'messageCheckpoint'
    | 'eventBus'
    | 'notifications'
    | 'vfs'
    | 'vfsIo'
    | 'workplace'
    | 'providerModels'
    | 'modelRequests'
    | 'agentRegistry'
    | 'searchConfig'
    | 'mcpConfig'
    | 'userVfsTurn'
    | 'cloudSyncSeams'
    | 'compactionRun'
    | 'compactionConditions'
    | 'chatParts'
    | 'vfsParts'
    | 'workplaceOps'
    | 'sessionStreamUnitManager'
    | 'tokenEstimatorFactory'
    | 'streamUnitTuning'
    | 'promptUpgrade'
    | 'coreSkills'
    | 'coreProviders'
    | 'coreUsageStats'
    | 'coreSmartSortRule';

/** 底层条目：键集合 = 上方名单（非 core 前缀条目的值 = runtime.port 同名成员；core 前缀四条 = runtime 同源服务的改名别名；notifications / tokenEstimatorFactory / streamUnitTuning / promptUpgrade 不是 runtime 成员，值语义与 ServiceRows 同名行一致——行工厂补登）。 */
export type RuntimeEntries = {
    readonly [K in Exclude<MobileEntryRows, 'coreSkills' | 'coreProviders' | 'coreUsageStats' | 'coreSmartSortRule' | 'notifications' | 'tokenEstimatorFactory' | 'streamUnitTuning' | 'promptUpgrade'>]: MobileNovelMasterRuntime[K];
} & {
    readonly coreSkills: MobileNovelMasterRuntime['skills'];
    readonly coreProviders: MobileNovelMasterRuntime['providers'];
    readonly coreUsageStats: MobileNovelMasterRuntime['usageStats'];
    readonly coreSmartSortRule: MobileNovelMasterRuntime['smartSortRule'];
    readonly notifications: AgentFinishedNotification;
    readonly tokenEstimatorFactory: SessionStreamTokenEstimatorFactory;
    readonly streamUnitTuning: SessionStreamUnitTuning;
    readonly promptUpgrade: PreciseUpgrade;
};

/** 手机端服务与仓储的登记行：§3.2 最终态全表 + logExportManager 子件行——共 70 行（与条目合计名字两两不同；历史 41+21+2 分解数字与实际键数已漂移，不再写死），行体逐行对照 §3.2 行表。 */
export interface ServiceRows {
    // C1 首批服务行：14 旧成员 + dbBackup（现签名提前登记）+ yamlDocumentManager（类行，spec §3.2 最终态）+ logExportManager（取值属性只许取件整改）
    readonly appearance: AppearanceService;
    readonly chatConfig: ChatConfigService;
    readonly updates: UpdatesService;
    readonly storage: StorageService;
    /** 日志导出域子件（类 LogExportManager 的实例；无内存状态，storage 行的 logExport 出口经本行现取，取值属性只许取件整改新增行）。 */
    readonly logExportManager: LogExport;
    readonly agents: AgentsService;
    readonly cloudSync: CloudSyncService;
    /** 云同步流程壳（类 CloudSyncFlowManager 的实例；平台 IO 端口组装 + 一行转调核心 syncNow，无内存状态；cloudSync 行经本行现取——登记表唯一出口，原服务字段自造整改）。 */
    readonly cloudSyncFlowManager: CloudSyncFlowManager;
    readonly usageStats: UsageStatsDomainService;
    readonly smartSortRule: SmartSortRuleDomainService;
    readonly providers: ProvidersService;
    /** 搜索配置域：core store 的手机端窄口（search.service 同名薄委托）。 */
    readonly search: SearchService;
    readonly mcp: McpService;
    readonly skills: SkillsService;
    /** 通知与前台保活管理器（类 AgentFinishedNotification 的实例；模块级状态住 manager 模块 holder，跨换代保留）。 */
    readonly notifications: AgentFinishedNotification;
    /** Agent 运行态窄出口：界面只读 isActive / subscribe（core agentActivity 常驻行直通，值语义不变）。 */
    readonly agentActivity: Pick<AgentActivityService, 'isActive' | 'subscribe'>;
    readonly dbBackup: DbBackupService;
    /** 备份管理器（类 DbBackupManager 的实例；备份逻辑本体，dbBackup 行改薄壳转调，storage/cloud-sync 两服务消费，同层依赖整改②）。 */
    readonly dbBackupManager: DbBackupManager;
    readonly yamlDocumentManager: YamlDocumentManager;
    /** 启动收尾管理器（类 StartupCleanupManager 的实例；sessions / appUi / fileIo 三依赖经类内取值属性现取，run() 无参）。 */
    readonly startupCleanupManager: StartupCleanupManager;
    // chat 域行（W2 批，spec §3.2/§5.2）：chatMessages / chatSessionsApi 工厂行 + annotateDraft 常量行（字面量保留，§2.4）
    /** chat 发送链/零件出口：R8 发送链扫描与门闩、无区间全量扫描、`@`/`$` 检测、发送状态判定、R16 agent meta（成员名逐字照抄核心对应成员，经 chatRepository 转调；「chat 服务行」裁决行）。 */
    readonly chat: ChatService;
    /** 消息/运行侧服务：runtime.messages 五口 + 压缩取消 + 手动压缩编排 + 流式单元管理器出口 + MCP 后台补连。 */
    readonly chatMessages: MessagesService;
    /** 会话侧直引面：sessions get/listByProject/rename + agent meta 装载 + 全屏编辑草稿落库。 */
    readonly chatSessionsApi: SessionsApi;
    /** 批注草稿：core 有状态单例的静态薄委托（annotate-draft.service 同名常量）。 */
    readonly annotateDraft: AnnotateDraftService;
    /** 会话首帧/两阶段 token 占用标签读口（含 isAgentRunInFlight / primeModelHint 薄委托，§5.2）。 */
    readonly chatPromptTokens: ChatPromptTokenLabel;
    /** 后台精确升级生命周期收口：与 chatPromptTokens 同文件同族同 pick（§3.2）。 */
    readonly promptUpgrade: PreciseUpgrade;
    /** 转录引擎退役开关读口：读一次引擎键、丢弃读到的值（impl 文件头历史口径）。 */
    readonly chatTranscriptEngine: ChatTranscriptEngine;
    /** 手动压缩编排管理器（类 ManualCompactionManager 的实例；hooks→Outcome 映射逻辑本体，manualCompaction 行改薄壳转调，chatMessages 行消费，同层依赖整改②）。 */
    readonly manualCompactionManager: ManualCompactionManager;
    /** 手动压缩编排：runCompaction → UI 尾巴（与置位同口径；逻辑本体住 manualCompactionManager，同层依赖整改②）。 */
    readonly manualCompaction: ManualCompactionService;
    /** 消息长按回滚唯一通道 + 回滚失败分流三查询（§7.2）。 */
    readonly messageRollback: MessageRollbackService;
    /** 真实提示词预览：agent prompts + structured turns（RealPromptScreen 唯一出口）。 */
    readonly promptPreview: PromptPreviewService;
    /** 会话提示词输入组装：可见消息 + worktree/VFS 上下文 → LLM 输入（real prompt / token count 共用）。 */
    readonly sessionPromptInput: SessionPromptInputService;
    // chat/projects/scope/vfs 域行（W3 批，spec §3.2/§5.2 最终态）；sessionLifecycle 行随 B10 合并删除（删除流清场进 SessionsService.remove，SERVICE_ROW_NAMES 41→40 由 guards 线随改）
    /** 会话管理唯一出口：repo 直用 + manager 五口薄闭包（remove 内联全量清场）；构造期绑定行（spread pick，§3.2 ◆）。 */
    readonly chatSessions: SessionsService;
    /** 项目侧边栏唯一出口：项目仓储直用（六个方法一行转调）。 */
    readonly chatProjects: ProjectsService;
    /** Composer 状态条投影：core 单例薄委托（字面量保留，§2.4）。 */
    /** Composer 状态条投影管理器（类 ProjectComposerStatusManager 的实例；投影编排逻辑本体，projectComposerStatus 行改薄壳转调，vfs/scope 域服务消费，同层依赖整改②）。 */
    readonly projectComposerStatusManager: ProjectComposerStatusManager;
    /** Composer 状态条投影：core 单例薄委托（逻辑本体住 projectComposerStatusManager，同层依赖整改②）。 */
    readonly projectComposerStatus: ProjectComposerStatusService;
    /** 持久层项目/会话指针与内存 scope 的调和面。 */
    readonly scope: ScopeService;
    /** 常驻工作区手动重置：clear session kkv + 清 Composer 上条。 */
    readonly workplaceBlock: WorkplaceBlockService;
    /** 聊天发送编排（core AgentTurnService 接口面）：核心包工厂 AgentServiceFactory.createTurnService(deps) 一次性装配；deps 经 registry 的 lazySlice 懒载体整体懒解析（撞名键映射 skills←coreSkills、mcp←coreMcp，§3.2，不标 ◆）。 */
    readonly agentTurn: AgentTurnService;
    /** 智能体 run 管理器（类 AgentRunManager 的实例；run 本体与 onRunFailed 日志增强逻辑，agentRun 行改薄壳转调，sessionStreamUnitManager 行消费，同层依赖整改②）。 */
    readonly agentRunManager: AgentRunManager;
    // —— 构造参数整改线新增（SessionStreamUnitManager 构造清空后的两个装配行；
    // 原拟的 runStateService 行随「纯内存模式」死分支删除退役：生产恒持久化、开关无消费方）——
    /** 实时 token 估算器工厂（组装根 app-entry 原注入的 tokenEstimatorFactory 收进本行；按会话模型解析，未就绪返回 null 走单元启发式兜底）。 */
    readonly tokenEstimatorFactory: SessionStreamTokenEstimatorFactory;
    /** 流式单元编排器的调优旋钮（yieldQuantum / settledGraceMs / maxSettledUnits，原构造旋钮参数收进本配置行；行体给生产缺省值，测试经 register 换数据）。 */
    readonly streamUnitTuning: SessionStreamUnitTuning;
    /** 跑一轮对话唯一通道：逻辑本体住 agentRunManager（onRunFailed 日志增强随逻辑搬入，同层依赖整改②），本行改薄壳转调；manager 接芯 runAgentTurn 消费（§4.2）。 */
    readonly agentRun: AgentRunService;
    // files 域行（W4 批，spec §3.2/§5.2 最终态）：工厂行 + read() 去形参（engine）
    /** 程序化文件操作唯一出口：会话保存 / zip 字节拾取 / VFS 与工作区手机端句柄 / 模板同步两口。 */
    readonly files: FilesService;
    /** 文件历史唯一出口：列版本序列与单文件还原（conn 绑定在核心包 fileHistory 行）。 */
    readonly fileHistory: FileHistoryService;
    /** markdown 预览引擎开关读口：read() 去掉 appUi 形参，uiPrefRepository 行经取值属性现取。 */
    readonly vfsMarkdownPreview: VfsMarkdownPreviewEngineService;
    // vfs 域行（W4 批，spec §3.2/§5.2 最终态）
    /** VFS 字节导入导出与规则快照的仓储盲口：四口转调 vfsRepository / vfsIoRepository 行（hooks 层不引 lib/repository）。 */
    readonly vfsApi: VfsRepositoryService;
    /** 文件条目写操作编排：删除 / 改名 / 新建 / 批量移动与 workplace 规则切换（workplace 归属用可空根路径 workplaceRootPath，§5.2）。 */
    readonly vfsEntries: VfsEntryService;
    /** 文件列表装配流程：有工作区走一次 listDir，无工作区退化为 vfs.list + orphan 排序。 */
    readonly vfsList: VfsListService;
    /** 会话 scope 用户 VFS 操作编排：经 core userVfsTurn 执行的新建/改名/保存（写盘即时）。 */
    readonly userVfsTurnManager: UserVfsTurnService;
    // C1 首批仓储行：uiPrefRepository / appearancePrefRepository / projectRepository / sessionRepository / documentIoRepository / fileIoRepository 全为类行（行体 new，对象装配拍板①）
    /** 每代新 store（UiPrefRepository 类实例，kkv 经类内取值属性取核心行 kkv）；行体 new（原构造期绑定随 deps 退役）。 */
    readonly uiPrefRepository: UiPrefStore;
    /** 项目端口适配器（core projects/sessions 行 → ProjectPort；依赖经类内取值属性现取）。 */
    readonly projectRepository: ProjectPort;
    /** 会话端口适配器（core sessions 行 → SessionPort；依赖经类内取值属性现取）。 */
    readonly sessionRepository: SessionPort;
    /** VFS 仓储类（core vfs / conn / workplace / workplaceOps / vfsParts 经类内取值属性现取）。 */
    readonly vfsRepository: VfsPort;
    /** VFS 导入导出仓储类（core vfsIo 行 + documentIoRepository / fileIoRepository 两行经类内取值属性现取）。 */
    readonly vfsIoRepository: VfsIoPort;
    /** 文档选择器/另存为收口类（fileIoRepository 行经类内取值属性现取）。 */
    readonly documentIoRepository: DocumentIoPort;
    /** RN 文件 URI / 字节转换类（零依赖）。 */
    readonly fileIoRepository: FileIoPort;
    /** 维护端口适配器（core maintenance 行 → MaintenanceRepositoryPort：备份导出/导入事务、存储统计、数据清理、备份取消；R10/R11 改道通道，maintenance-storage-backup 线落地；fileIoRepository 行经类内取值属性现取）。 */
    readonly maintenanceRepository: MaintenanceRepositoryPort;
    /** chat 仓储（core chatAttachmentScan / chatParts / chatPresentation / agentRegistry 四行 → ChatRepositoryPort：发送链扫描与门闩、零件成员、R16 agent meta；chat 服务行的核心触点通道）。 */
    readonly chatRepository: ChatRepositoryPort;
    /** 外观偏好仓储类（uiPrefRepository 行经类内取值属性现取）。 */
    readonly appearancePrefRepository: AppearancePrefPort;
    // —— §3.2 配套仓储行（mobile-registry 线；与上方 maintenanceRepository 等合计 11 行，行名与 spec §3.2 逐一对照）——
    /** annotateDraft 仓储（core 常驻行逐成员转调，红线 R7 单例语义住核心行缓存；annotateDraft/projectComposerStatus 两行的核心触点通道）。 */
    readonly annotateDraftRepository: AnnotateDraftRepositoryPort;
    /** prompt 仓储（core prompt 常驻行逐成员转调；promptPreview/sessionPromptInput 的 R6/R7 核心读口通道）。 */
    readonly promptRepository: PromptRepositoryPort;
    /** token 用量计数实例（createPromptUsage() 每代一份；chatPromptTokens/promptUpgrade 的计数读口）。 */
    readonly promptUsageRepository: PromptUsageService;
    /** core AgentRegistryService 直通（runtime agentRegistry 条目，行体 pick；agents 行的核心编排通道）。 */
    readonly agentsRepository: AgentRegistryService;
    /** Agent 运行计数仓储（core agentActivity 常驻行逐成员转调；云同步流程的 Agent 空闲判定通道，同层依赖整改【服务直接拿核心包】：服务侧经本仓储行取，界面只读窄口仍走 agentActivity 行）。 */
    readonly agentActivityRepository: AgentActivityRepositoryPort;
    /** 云同步仓储（core CloudSyncService 经条目 cloudSyncSeams 的 service 面逐成员转调；cloudSync 行的 R12 下沉通道，同层依赖整改【仓储名不副实】补真仓储类）。 */
    readonly cloudSyncRepository: CloudSyncRepositoryPort;
    /** MCP 配置仓储（条目 mcpConfig 的 configService 面逐成员转调；mcp 行的核心触点通道）。 */
    readonly mcpConfigRepository: McpConfigRepositoryPort;
    /** 文件历史仓储（core fileHistory 绑定面逐成员转调；fileHistory 行通道，spec §3.2 #15）。 */
    readonly fileHistoryRepository: FileHistoryRepositoryPort;
    /** userVfsTurn 仓储（core 会话通道 + vfsParts 残余，core userVfsTurn / vfs / vfsParts 经类内取值属性现取；vfsEntries/files/userVfsTurnManager/workplaceBlock 的会话通道口）。 */
    readonly userVfsTurnRepository: UserVfsTurnRepositoryPort;
    /** core run 单元服务（AgentTurnService 的 R14 成员面：受理/写通/水合/收尾 + isRunActive/abortRun；session-stream-unit-manager/messages 的核心 run 通道）。 */
    readonly runRepository: AgentTurnService;
    /** core 压缩执行服务（runCompaction/runManualCompaction/cancelManualCompaction；chatMessages/manualCompaction 行通道，实例经 runtime.compactionRun 条目）。 */
    readonly compactionRepository: CompactionRunService;
    /** core 压缩条件服务（getConditions/setConditions/shouldRequestCompaction/getHideStartDepth；chatConfig 行通道，实例经 runtime.compactionConditions 条目）。 */
    readonly compactionConditionsRepository: CompactionConditionsService;
}

/** 全表：底层条目 ∪ 登记行。 */
export interface ServiceSet extends RuntimeEntries, ServiceRows {}

// 页面 / 组件用的类型从各域出口取（spec §2.1，如 agents 域 '@/lib/service/agents'）；这里只留仍未开出口域的类型。
export type {UpdateCheckResultKind, UpdateCheckSideEffects, CloudSyncProgressUiState};
// 跨域依赖类型的根枢纽出口（§2.1）：cloudSync 行的 deps.dbBackup 经这里取 storage 域端口类型；skills 域的 VfsServiceHandle 同此。
export type {DbBackupService};
// workplaceBlock 行的 deps.projectComposerStatus 经这里取 projects 域端口类型（§2.1）。
export type {ProjectComposerStatusService};
export type {VfsServiceHandle} from './files';
export type {McpRuntimeSlice} from './mcp/port/mcp-runtime.port';
export type {CloudSyncConfigInput} from '@novel-master/core/model/cloud-sync';
export type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';
