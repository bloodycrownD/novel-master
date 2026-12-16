/**
 * 静态登记表（spec service-composition §3）：行表 rows + Container（install / register
 * / get）。条目表、行缓存、防重入与取件器四段已上收为核心包引擎 LazyRegistry
 * （@novel-master/core/common，di 方案），本文件只装行表并转写三个成员。组装根
 * （bootstrap/app-entry）启动与重建时 install(runtime) 整体替换条目并清行缓存，
 * register 补登 manager；服务与仓储各占一行，行工厂纯装配、零副作用、不抛（裁决 8，
 * 可执行核对见 __rowEntries/__callRow 与 __tests__/registry-rows.test.ts）。取用两
 * 通道：pick 给 impl 方法体（defineProperty getter 懒解析，主通道）；get 供行体现取
 * 与组装根（组装侧，逐行登记进 §3.2 构造期绑定清单）。不用 Proxy（Hermes 顾虑）。
 */
import {LazyRegistry, type RegistryAccessor, type RegistryRow} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import {AgentRunManager} from '@/lib/manager/agent-run.manager';
import {DbBackupManager} from '@/lib/manager/db-backup.manager';
import {ManualCompactionManager} from '@/lib/manager/manual-compaction.manager';
import {ProjectComposerStatusManager} from '@/lib/manager/project-composer-status.manager';
import {StartupCleanupManager} from '@/lib/manager/startup-cleanup.manager';
import {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import {TokenEstimatorFactory, SESSION_STREAM_MAX_SETTLED_UNITS} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {YieldQuantum} from '@/lib/utils/yield-quantum';
import type {MobileRuntimeCore} from '@/lib/manager/runtime.port';
import {AgentActivityRepository} from '@/lib/repository/agents/impl/agent-activity.repository';
import {AgentsRepository} from '@/lib/repository/agents/impl/agents.repository';
import {AnnotateDraftRepository} from '@/lib/repository/annotate-draft/impl/annotate-draft.repository';
import {AppearancePrefRepository} from '@/lib/repository/appearance-pref/impl/appearance-pref.repository';
import {ChatRepository} from '@/lib/repository/chat/impl/chat.repository';
import {CloudSyncRepository} from '@/lib/repository/cloud-sync/impl/cloud-sync.repository';
import {CompactionConditionsRepository} from '@/lib/repository/compaction-conditions/impl/compaction-conditions.repository';
import {CompactionRepository} from '@/lib/repository/compaction/impl/compaction.repository';
import {DocumentIo} from '@/lib/repository/document-io/impl/document-io.repository';
import {FileHistoryRepository} from '@/lib/repository/file-history/impl/file-history.repository';
import {MaintenanceRepository} from '@/lib/repository/maintenance/impl/maintenance.repository';
import {McpConfigRepository} from '@/lib/repository/mcp-config/impl/mcp-config.repository';
import {ProjectRepository} from '@/lib/repository/project/impl/project.repository';
import {PromptRepository} from '@/lib/repository/prompt/impl/prompt.repository';
import {PromptUsageRepository} from '@/lib/repository/prompt-usage/impl/prompt-usage.repository';
import {RnFileIo} from '@/lib/repository/file-io/impl/rn-file-io.repository';
import {RunRepository} from '@/lib/repository/run/impl/run.repository';
import {SessionRepository} from '@/lib/repository/session/impl/session.repository';
import {UiPrefRepository} from '@/lib/repository/ui-pref/impl/ui-pref.repository';
import {VfsIoRepository} from '@/lib/repository/vfs-io/impl/vfs-io.repository';
import {UserVfsTurnRepository} from '@/lib/repository/vfs/impl/user-vfs-turn.repository';
import {VfsRepository} from '@/lib/repository/vfs/impl/vfs.repository';
import {AgentRunService} from '../service/agents/impl/agent-run.service';
import {AgentsServiceImpl} from '../service/agents/impl/agents.service';
import {AppearanceService} from '../service/appearance/impl/appearance.service';
import {AnnotateDraftService} from '../service/chat/impl/annotate-draft.service';
import {DefaultChatService} from '../service/chat/impl/chat.service';
import {ChatPromptTokensService, PreciseUpgrade} from '../service/chat/impl/chat-prompt-tokens.service';
import {ChatTranscriptEngine} from '../service/chat/impl/chat-transcript-engine.service';
import {ManualCompactionService} from '../service/chat/impl/manual-compaction.service';
import {MessageRollbackService} from '../service/chat/impl/message-rollback.service';
import {MessagesService} from '../service/chat/impl/messages.service';
import {PromptPreviewService} from '../service/chat/impl/prompt-preview.service';
import {SessionPromptInputService} from '../service/chat/impl/session-prompt-input.service';
import {SessionsApi} from '../service/chat/impl/sessions-api.service';
import {SessionsService} from '../service/sessions/impl/sessions.service';
import {ChatConfigService} from '../service/chat-config/impl/chat-config.service';
import {CloudSyncFlowManager} from '../service/cloud-sync/impl/cloud-sync-coordinator';
import {CloudSyncService} from '../service/cloud-sync/impl/cloud-sync.service';
import {FileHistoryService} from '../service/files/impl/file-history.service';
import {FilesService} from '../service/files/impl/files.service';
import {VfsMarkdownPreviewEngine} from '../service/files/impl/vfs-markdown-preview-engine.service';
import {McpServiceImpl} from '../service/mcp/impl/mcp.service';
import {ProjectComposerStatusService} from '../service/projects/impl/project-composer-status.service';
import {ProjectsService} from '../service/projects/impl/projects.service';
import {ProvidersService} from '../service/providers/impl/providers.service';
import {ScopeService} from '../service/scope/impl/scope.service';
import {SearchService} from '../service/search/impl/search.service';
import type {ServiceRows, ServiceSet} from '../service/service-set.port';
import {SkillsService} from '../service/skills/impl/skills.service';
import {SmartSortRuleService} from '../service/smart-sort-rule/impl/smart-sort-rule.service';
import {DefaultDbBackupService} from '../service/storage/impl/db-backup.service';
import {LogExportManager} from '@/lib/manager/log-export.manager';
import {DefaultStorageService} from '../service/storage/impl/storage.service';
import {UpdatesService} from '../service/updates/impl/updates.service';
import {DefaultUsageStatsService} from '../service/usage-stats/impl/usage-stats.service';
import {UserVfsTurnManager} from '../service/vfs/impl/user-vfs-turn.service';
import {VfsEntryManager} from '../service/vfs/impl/vfs-entry.service';
import {VfsListManager} from '../service/vfs/impl/vfs-list.service';
import {VfsRepositoryApi} from '../service/vfs/impl/vfs-repository.service';
import {WorkplaceBlockManager} from '../service/vfs/impl/workplace-block.service';

/** 行体内取件器（引擎形态 RegistryAccessor<ServiceSet> 的本端别名）：get('name') 直调现取条目（组装侧专用，构造期绑定；允许范围逐行登记进 spec §3.2 构造期绑定清单）；get.pick(...) 返回 getter 对象，impl 方法体读 deps.X 的那一刻才查表拿当前那套（懒解析主通道）。 */
export type ServiceAccessor = RegistryAccessor<ServiceSet>;

/** 5 个与服务行撞名的核心条目：install 时显式改名——服务行沿用现 ServiceSet 成员名（usageStats/skills/mcp/providers/smartSortRule），UI 调用点零改动（§3.2）。 */
const RENAMED = {skills: 'coreSkills', mcp: 'coreMcp', providers: 'coreProviders', usageStats: 'coreUsageStats', smartSortRule: 'coreSmartSortRule'} as const;

export const Container = {
/** 组装根启动与重建时调用：条目整体替换（撞名 5 个经 RENAMED 改名）+ 清行缓存（spec §4.1）。 */
// nm-style: keep-public — 登记表唯一写入口（spec §3.3 的 Container 四方法契约；写侧单点是设计目标，同 services.ts provide 先例）
    install(runtime: MobileRuntimeCore): void {
        const renamed: Record<string, unknown> = {};
        for (const [name, value] of Object.entries(runtime)) renamed[RENAMED[name as keyof typeof RENAMED] ?? name] = value;
        registry.install(renamed as {-readonly [K in keyof ServiceSet]?: ServiceSet[K]});
    },
    /** 组装根补登一个已造好的实例（工厂阶段不实例化，避免纯工厂带副作用；di 方案名字表「取件口」：名字参数放宽为全部行名，只盖同名、不动行缓存）。 */
    register<K extends keyof ServiceSet>(name: K, value: ServiceSet[K]): void {
        registry.register(name, value);
    },
    /** 组装侧现取（行体内允许，见 spec §3.2 构造期绑定清单；impl 方法体一律走 deps 懒解析）。 */
    get<K extends keyof ServiceSet>(name: K): ServiceSet[K] {
        return registry.get(name);
    },
} as const;

/** 行工厂签名（引擎形态 RegistryRow<ServiceSet, keyof ServiceSet> 的本端别名；测试访问函数用）。 */
export type RowFactory = RegistryRow<ServiceSet, keyof ServiceSet>;

/** 行表：行体一律以 spec §3.2 行表为准；当前 = §3.2 最终态全表 + logExportManager 子件行（70 行，与条目合计名字两两不同；注释不再写三类分解数字——历史 41+21+2 与实际键数已漂移）。
 *  构造期绑定行按 §3.2 ◆/§3.3 清单登记六个：skills、uiPrefRepository、projectRepository、sessionRepository、chatSessions、
 *  chatProjects——其中 projectRepository/sessionRepository 随 W5 换 pick 懒载体（getter 对象整传，
 *  按判定标准已非构造期读死），真正攥本代快照的是 skills/uiPrefRepository/chatSessions/chatProjects
 *  四行（sessionLifecycle 行随 B10 合并删除）；换代通道 = install 清行缓存（spec §4.1）。 */
const rows: {[K in keyof ServiceRows]: (get: ServiceAccessor) => ServiceSet[K]} = {
    // —— C1 首批服务行 ——
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    appearance: () => new AppearanceService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    chatConfig: () => new ChatConfigService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    updates: () => new UpdatesService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    storage: () => new DefaultStorageService(),
    // 日志导出域子件行（取值属性只许取件整改；同层依赖整改【服务依赖零件跨目录】搬 lib/manager）：LogExportManager 无内存状态，storage 行的 logExport 出口经本行现取，行体只剩 new
    logExportManager: () => new LogExportManager(),
    // nm-style: keep-public — 行表按字符串键动态取用（Container.get('agents') 全 UI 消费：AgentEditorForm / AgentList 等），按名计数链不上字符串键。
    // 类内取值属性自取全部依赖（服务三片改造；resolveCurrentId 经核心行 agentRules），行体只剩 new
    agents: () => new AgentsServiceImpl(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    cloudSync: () => new CloudSyncService(),
    // 云同步流程壳行（登记表唯一出口：原 cloudSync 行字段自造 CloudSyncFlow 整改改名 CloudSyncFlowManager）：类内取值属性自取 cloudSyncRepository / cloudSyncSeams / dbBackupManager / agentActivityRepository，行体只剩 new；无内存状态，换代清缓存行为不变
    cloudSyncFlowManager: () => new CloudSyncFlowManager(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    usageStats: () => new DefaultUsageStatsService(),
    // 类内取值属性自取 coreSmartSortRule / smartSortParts 核心行 / yamlDocumentManager（服务三片改造），行体只剩 new
    smartSortRule: () => new SmartSortRuleService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    providers: () => new ProvidersService(),
    // 类内取值属性自取 searchConfig / searchParts 核心行（服务三片改造），行体只剩 new
    search: () => new SearchService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    mcp: () => new McpServiceImpl(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new；原 ◆ 构造期绑定与撞名键映射（skills←coreSkills）随取值属性退役
    skills: () => new SkillsService(),
    notifications: () => new AgentFinishedNotification(),
    // core AgentActivityService 常驻行直通（原 lib/manager 换名转发随对象装配退役；跨 install 换代保留计数）
    agentActivity: () => CoreServices.get('agentActivityService'),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    dbBackup: () => new DefaultDbBackupService(),
    // 备份管理器行（同层依赖整改②）：busy 计数/分块落盘/选择器编排逻辑本体（dbBackup 服务行被 storage/cloud-sync 消费，降级为管理器，dbBackup 行改薄壳转调）
    dbBackupManager: () => new DbBackupManager(),
    // 维护仓储（core maintenance 行触点：备份导出/导入事务、存储统计、数据清理、备份取消）——R10/R11 改道通道，storage/dbBackup 两行消费（maintenance-storage-backup 线落地）；fileIoRepository 改类内取值属性现取，行体只剩 new
    maintenanceRepository: () => new MaintenanceRepository(),
    // 类内取值属性自取 documentIoRepository / fileIoRepository 两行（对象装配拍板②），行体只剩 new
    yamlDocumentManager: () => new YamlDocumentManager(),
    // yamlDocumentManager 行下方原 projectLifecycleManager 行随「项目删除/复制整改」删除：删除编排收进核心包，手机端服务一行转调项目仓储
    // lib/manager 静态对象补类：sessions / appUi / fileIo 三依赖改类内取值属性（登记行 sessionRepository / uiPrefRepository / fileIoRepository），run() 无参
    startupCleanupManager: () => new StartupCleanupManager(),
    // —— chat 域行（W2 批，spec §3.2/§5.2 最终态）——
    // chat 服务行（「chat 服务行」裁决新增行）：成员经 chatRepository 逐字转调核心（发送链扫描/门闩、零件、R16 agent meta）；composer/transcript 两线消费。
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    chat: () => new DefaultChatService(),
    // chat 仓储行：核心 chatAttachmentScan / chatParts / chatPresentation 三常驻行与 agentRegistry 行经类内取值属性现取（对象装配拍板②，原出口单例直引随「两端不再 import 核心包实例」退役）。
    chatRepository: () => new ChatRepository(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    chatMessages: () => new MessagesService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    chatSessionsApi: () => new SessionsApi(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    annotateDraft: () => new AnnotateDraftService(),
    // 两行同文件同族（chat-prompt-tokens.service 一次装配闭包互引）；原 pick 第 9 个
    // agentRegistry 供 primeModelHint 薄委托的 agent pin 回退（§3.2 行表 v10 漏盘，裁决补入）——
    // 随 deps 退役改类内取值属性（含核心行 agentRegistry 触点）。
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    chatPromptTokens: () => new ChatPromptTokensService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    promptUpgrade: () => new PreciseUpgrade(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    chatTranscriptEngine: () => new ChatTranscriptEngine(),
    // 手动压缩编排管理器（同层依赖整改②）：hooks→Outcome 四态映射逻辑本体（chatMessages 行消费，manualCompaction 服务行改薄壳转调）
    manualCompactionManager: () => new ManualCompactionManager(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new；逻辑住 manualCompactionManager（同层依赖整改②），本行改薄壳转调
    manualCompaction: () => new ManualCompactionService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    messageRollback: () => new MessageRollbackService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    promptPreview: () => new PromptPreviewService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    sessionPromptInput: () => new SessionPromptInputService(),
    // —— chat/projects/scope/vfs 域行（W3 批，spec §3.2/§5.2 最终态）——
    // 构造期绑定行（spec §3.2 ◆ 清单）注释随 deps 退役：原 spread pick + manager 五闭包改类内取值属性（sessionLifecycle 行随 B10 合并删除，evict 清场进 SessionsService.remove）
    // nm-style: keep-public — 行表按字符串键动态取用（Container.get('chatSessions')：useChatTabScope / SessionDetailScreen 等），按名计数链不上字符串键。
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    chatSessions: () => new SessionsService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    chatProjects: () => new ProjectsService(),
    // Composer 状态条投影管理器（同层依赖整改②）：投影编排逻辑本体（vfs/scope 域服务消费，projectComposerStatus 服务行改薄壳转调）
    projectComposerStatusManager: () => new ProjectComposerStatusManager(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new；逻辑住 projectComposerStatusManager（同层依赖整改②），本行改薄壳转调
    projectComposerStatus: () => new ProjectComposerStatusService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    scope: () => new ScopeService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    workplaceBlock: () => new WorkplaceBlockManager(),
    // —— agents 域行（C7 真化，spec §3.2 行表）——
    // agentTurn 行改道核心包行表（di 方案）：构造在核心行表内按 AgentTurnDeps 逐键组装
    // （行间取 compactionConditions / mcp / skills 懒提供者等）；手机不装 agentTurnExtras
    // 条目，secretStore / streamRegistry 两个可选成员不注入（与原 lazySlice 懒载体口径一致），
    // 本行只转手取
    agentTurn: get => CoreServices.get('agentTurnService'),
    // 智能体 run 管理器（同层依赖整改②）：run 本体与 onRunFailed 日志增强逻辑（sessionStreamUnitManager 行消费，agentRun 服务行改薄壳转调）
    agentRunManager: () => new AgentRunManager(),
    // —— 构造参数整改线新增（SessionStreamUnitManager 构造清空后的两个装配行，负责人
    // 2026-12-13 口径；原拟的 runStateService 行随「纯内存模式」死分支删除退役）——
    // 实时 token 估算器工厂（原组装根 app-entry 注入的 tokenEstimatorFactory 收进本行；
    // 估算器本体在单元 begin() 时按会话模型解析，未就绪按 cl100k 兜底）。行体只剩 new
    // TokenEstimatorFactory（对象装配红线「不许工厂函数造对象」，原 makeTokenEstimatorFactory
    // 行体工厂补成类，类名 = 去掉 make 前缀）。
    tokenEstimatorFactory: () => new TokenEstimatorFactory(),
    // 流式单元编排器的调优旋钮（原构造旋钮参数收进本配置行；行体给生产缺省值，
    // 测试经 Container.register('streamUnitTuning', …) 换数据，不往构造函数里塞）。
    streamUnitTuning: () => ({settledGraceMs: undefined, maxSettledUnits: SESSION_STREAM_MAX_SETTLED_UNITS, yieldQuantum: YieldQuantum.create()}),
    // agentRun 行：逻辑住 agentRunManager（同层依赖整改②），本行改薄壳转调
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    agentRun: () => new AgentRunService(),
    // —— files 域行（W4 批，spec §3.2/§5.2 最终态）——
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    files: () => new FilesService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    fileHistory: () => new FileHistoryService(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    vfsMarkdownPreview: () => new VfsMarkdownPreviewEngine(),
    // —— vfs 域行（W4 批，spec §3.2/§5.2 最终态）——
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    vfsApi: () => new VfsRepositoryApi(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    vfsEntries: () => new VfsEntryManager(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    vfsList: () => new VfsListManager(),
    // 类内取值属性自取全部依赖（服务三片改造），行体只剩 new
    userVfsTurnManager: () => new UserVfsTurnManager(),
    // —— C1 首批仓储行 ——
    // kkv 改 UiPrefRepository 类内取值属性现取（核心行 kkv，条目 conn 为本代连接；runtime kkv 字段已退役）——每代新 store，换代靠两端 install 清行缓存
    uiPrefRepository: () => new UiPrefRepository(),
    // projects / sessions 改类内取值属性现取（核心行），行体只剩 new（原 ◆ 构造期绑定与 W5 pick 懒载体随 deps 退役）
    projectRepository: () => new ProjectRepository(),
    sessionRepository: () => new SessionRepository(),
    // vfs / conn / workplace 改 VfsRepository 类内取值属性现取（核心行 vfs / 条目 conn / 核心行 workplace），行体只剩 new（原工厂行随 deps 退役；sessionKkv 随 R4 删）
    vfsRepository: () => new VfsRepository(),
    vfsIoRepository: () => new VfsIoRepository(),
    documentIoRepository: () => new DocumentIo(),
    fileIoRepository: () => new RnFileIo(),
    appearancePrefRepository: () => new AppearancePrefRepository(),
    // —— §3.2 配套仓储行（mobile-registry 线；与上方 maintenanceRepository 合计 11 行，行名与 spec §3.2 逐一对照）——
    // annotateDraft 仓储（core annotateDraft 常驻行逐成员转调：批注草稿跨 install 换代保留，单例语义住核心行缓存，故不进 runtime 条目）
    annotateDraftRepository: () => new AnnotateDraftRepository(),
    // prompt 仓储（core prompt 常驻行逐成员转调：R6/R7 编排管理器由装配面 mountOrchestration 后可用；同层依赖整改【仓储名不副实】：原核心行直通补真仓储类，行名不变）
    promptRepository: () => new PromptRepository(),
    // promptUsage 仓储（core promptUsage 行逐成员转调：token 用量计数实例，同代单份语义由核心行缓存承载——chatPromptTokens/promptUpgrade 两行共享同代实例；同层依赖整改【仓储名不副实】：原核心行直通补真仓储类，行名不变）
    promptUsageRepository: () => new PromptUsageRepository(),
    // agents 仓储（core agentRegistry 行逐成员转调；同层依赖整改【仓储名不副实】：原 runtime agentRegistry 条目直通补真仓储类，行名不变——条目即核心行实例，取件链同源）
    agentsRepository: () => new AgentsRepository(),
    // Agent 运行计数仓储（core agentActivity 常驻行逐成员转调：isActive 读口；同层依赖整改【服务直接拿核心包】：服务侧经本仓储行取，界面只读窄口仍走 agentActivity 行）
    agentActivityRepository: () => new AgentActivityRepository(),
    // 云同步仓储（core CloudSyncService 经条目 cloudSyncSeams 的 service 面逐成员转调，R12 下沉通道；同层依赖整改【仓储名不副实】：原条目投影直通补真仓储类，行名不变）
    cloudSyncRepository: () => new CloudSyncRepository(),
    // MCP 配置仓储（条目 mcpConfig 的 configService 面逐成员转调，spec §3.2 #9）
    mcpConfigRepository: () => new McpConfigRepository(),
    // 文件历史仓储（core fileHistory 行绑定面逐成员转调：conn 由核心行体绑定，spec §3.2 #15）
    fileHistoryRepository: () => new FileHistoryRepository(),
    // userVfsTurn 仓储（core 会话通道 + vfsParts 残余组合；userVfsTurn / vfs / vfsParts 改类内取值属性现取，行体只剩 new）
    userVfsTurnRepository: () => new UserVfsTurnRepository(),
    // run 仓储（core agentTurn 行的 R14 成员面逐成员转调：受理/写通/水合/收尾 + isRunActive/abortRun + run 本体，spec §3.2 #18；同层依赖整改【仓储名不副实】：原经手机端 agentTurn 行转手补真仓储类，行名不变）
    runRepository: () => new RunRepository(),
    // compaction 仓储（core compactionRun 行逐成员转调：runCompaction/runManualCompaction/cancelManualCompaction，R15 后分词器家族收核心；同层依赖整改【仓储名不副实】：原 runtime compactionRun 条目直通补真仓储类，行名不变）
    compactionRepository: () => new CompactionRepository(),
    // compactionConditions 仓储（core compactionConditions 行逐成员转调：getConditions/setConditions/shouldRequestCompaction/getHideStartDepth，chatConfig 行消费；同层依赖整改【仓储名不副实】：原 runtime compactionConditions 条目直通补真仓储类，行名不变）
    compactionConditionsRepository: () => new CompactionConditionsRepository(),
};

/** 引擎实例：取件链（条目 → 行缓存 → 行工厂）与构造防重入都在引擎里（di 方案：四段上收 @novel-master/core/common；行缓存仍只在 install 时清）。 */
const registry = new LazyRegistry<ServiceSet>(rows);

// nm-style: keep-public — 测试专用行清单访问函数（registry-rows.test.ts 双档自校验，spec §3.4 可执行核对；生产零消费是设计目标）
/** 测试专用：遍历行表逐行调工厂用（行名清单委托引擎 rowNames()，工厂回本文件 rows 查；生产零消费）。 */
export const __rowEntries = (): Array<[keyof ServiceRows & string, RowFactory]> => registry.rowNames().map((name: string) => [name as keyof ServiceRows & string, rows[name as keyof ServiceRows & string]]);
/** 取件器的两种运行时形态：生产 callable（call + pick）；测试档假件对象（{pick, get}，经 as unknown 强转入参）。 */
type AccessorLike = ServiceAccessor | {pick: ServiceAccessor['pick']; get: (name: string) => unknown};
// nm-style: keep-local — 单点但内联会破坏类型收窄：ServiceAccessor 带 call signature，typeof 判恒真；AccessorLike union 形参位是「callable vs 测试假件对象」收窄的必要边界，内联即 never
/** 测试档 {pick, get} 形状的假件不是函数，行体的 get('name') 直调需要 callable 形态——经成员适配（生产 accessor 本身可调用，原样通过）。 */
const toCallable = (accessor: AccessorLike): ServiceAccessor => {
    if (typeof accessor !== 'function') {
        const call = ((name: keyof ServiceSet) => accessor.get(name)) as ServiceAccessor;
        return Object.assign(call, {pick: (...names: Parameters<ServiceAccessor['pick']>) => accessor.pick(...names)});
    }
    return accessor;
};
/** 测试专用：以给定取件器构造该行（假件经 toCallable 适配后委托引擎 callRow，防重入由引擎承担）——构造期互读/自读的环在此红（生产零消费）。 */
export const __callRow = (name: keyof ServiceRows & string, accessor: ServiceAccessor): unknown => registry.callRow(name, toCallable(accessor));
