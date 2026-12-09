/**
 * 手机端服务全表（spec service-composition §3）：RuntimeEntries 是底层条目（名字 =
 * runtime.port 成员名，5 个与服务行撞名者加 core 前缀），ServiceRows 是手机端服务与
 * 仓储的登记行（名字集合锁死在这里，决定 3），ServiceSet = 条目 ∪ 行。使用方只认
 * 这里，不 import 任何单个域服务；跨域依赖类型也经本文件取（§2.1 根枢纽）。
 */
import type {AgentTurnService} from '@novel-master/core/service/agent';
import type {agentActivity} from '@/lib/manager/agent-activity';
import type {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import type {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import type {CloudSyncProgressUiState} from '@/lib/model/cloud-sync/cloud-sync-progress-view';
import type {AppearancePrefPort} from '@/lib/repository/appearance-pref/port/appearance-pref.port';
import type {DocumentIoPort} from '@/lib/repository/document-io/port/document-io.port';
import type {FileIoPort} from '@/lib/repository/file-io/port/file-io.port';
import type {ProjectPort} from '@/lib/repository/project/port/project.port';
import type {SessionPort} from '@/lib/repository/session/port/session.port';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';
import type {VfsIoPort} from '@/lib/repository/vfs-io/port/vfs-io.port';
import type {VfsPort} from '@/lib/repository/vfs/port/vfs.port';
import type {AgentRunService} from './agents/port/agent-run.port';
import type {AgentsService} from './agents/port/agents.port';
import type {AppearanceService} from './appearance/port/appearance.port';
import type {AnnotateDraftService} from './chat/port/annotate-draft.port';
import type {ChatPromptTokenLabel, PreciseUpgrade} from './chat/port/chat-prompt-tokens.port';
import type {ChatTranscriptEngine} from './chat/port/chat-transcript-engine.port';
import type {ManualCompactionService} from './chat/port/manual-compaction.port';
import type {MessageRollbackService} from './chat/port/message-rollback.port';
import type {MessagesService} from './chat/port/messages.port';
import type {PromptPreviewService} from './chat/port/prompt-preview.port';
import type {SessionLifecycleManager} from './chat/port/session-lifecycle.port';
import type {SessionPromptInputService} from './chat/port/session-prompt-input.port';
import type {SessionsApi} from './chat/port/sessions-api.port';
import type {SessionStreamUnitManager} from './chat/port/session-stream-unit-manager.port';
import type {SessionsService} from './chat/port/sessions.port';
import type {ChatConfigService} from './chat-config/port/chat-config.port';
import type {CloudSyncService} from './cloud-sync/port/cloud-sync.port';
import type {McpService} from './mcp/port/mcp.port';
import type {ProjectComposerStatusService} from './projects/port/project-composer-status.port';
import type {ProjectsService} from './projects/port/projects.port';
import type {ProvidersService} from './providers/port/providers.port';
import type {ScopeService} from './scope/port/scope.port';
import type {SearchService} from './search/port/search.port';
import type {SkillsService} from './skills/port/skills.port';
import type {SmartSortRuleDomainService} from './smart-sort-rule/port/smart-sort-rule.port';
import type {DbBackupService} from './storage/port/db-backup.port';
import type {StorageService} from './storage/port/storage.port';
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

/** 底层条目：名字 = runtime.port 成员名（5 个撞名者改 core 前缀，install 显式改名）；manager 由组装根 register 补登。 */
export type RuntimeEntries = Omit<MobileNovelMasterRuntime, 'skills' | 'mcp' | 'providers' | 'usageStats' | 'smartSortRule'> & {
    readonly coreSkills: MobileNovelMasterRuntime['skills'];
    readonly coreMcp: MobileNovelMasterRuntime['mcp'];
    readonly coreProviders: MobileNovelMasterRuntime['providers'];
    readonly coreUsageStats: MobileNovelMasterRuntime['usageStats'];
    readonly coreSmartSortRule: MobileNovelMasterRuntime['smartSortRule'];
    readonly sessionStreamUnitManager: SessionStreamUnitManager;
};

/** 手机端服务与仓储的登记行：§3.2 最终态全表——41 服务行 + 8 仓储行 = 49 行（与 35 条目合计 84 名字两两不同），行体逐行对照 §3.2 行表。 */
export interface ServiceRows {
    // C1 首批服务行：14 旧成员 + dbBackup（现签名提前登记）+ yamlDocumentManager（工厂行，spec §3.2 最终态）
    readonly appearance: AppearanceService;
    readonly chatConfig: ChatConfigService;
    readonly updates: UpdatesService;
    readonly storage: StorageService;
    readonly agents: AgentsService;
    readonly cloudSync: CloudSyncService;
    readonly usageStats: UsageStatsDomainService;
    readonly smartSortRule: SmartSortRuleDomainService;
    readonly providers: ProvidersService;
    /** 搜索配置域：core store 的手机端窄口（search.service 同名薄委托）。 */
    readonly search: SearchService;
    readonly mcp: McpService;
    readonly skills: SkillsService;
    /** 模块级单例（带不能按 runtime 重建的模块状态），成员直接是那个 namespace 对象。 */
    readonly notifications: typeof AgentFinishedNotification;
    /** Agent 运行态窄出口：界面只读 isActive / subscribe（值语义不变）。 */
    readonly agentActivity: Pick<typeof agentActivity, 'isActive' | 'subscribe'>;
    readonly dbBackup: DbBackupService;
    readonly yamlDocumentManager: YamlDocumentManager;
    // chat 域行（W2 批，spec §3.2/§5.2）：chatMessages / chatSessionsApi 工厂行 + annotateDraft 常量行（字面量保留，§2.4）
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
    /** 手动压缩编排：runCompaction → UI 尾巴（与置位同口径）。 */
    readonly manualCompaction: ManualCompactionService;
    /** 消息长按回滚唯一通道 + 回滚失败分流三查询（§7.2）。 */
    readonly messageRollback: MessageRollbackService;
    /** 真实提示词预览：agent prompts + structured turns（RealPromptScreen 唯一出口）。 */
    readonly promptPreview: PromptPreviewService;
    /** 会话提示词输入组装：可见消息 + worktree/VFS 上下文 → LLM 输入（real prompt / token count 共用）。 */
    readonly sessionPromptInput: SessionPromptInputService;
    /** 会话删除流程与异步复制入口；构造期绑定行（forgetSession 闭包现取，§3.2 ◆）。 */
    readonly sessionLifecycle: SessionLifecycleManager;
    // chat/projects/scope/vfs 域行（W3 批，spec §3.2/§5.2 最终态）
    /** 会话管理唯一出口：repo 直用 + manager 五口薄闭包 + lifecycle 集中清内存；构造期绑定行（spread pick，§3.2 ◆）。 */
    readonly chatSessions: SessionsService;
    /** 项目侧边栏唯一出口：repo 直用 + core projects.get 薄委托 + forgetSession 闭包；构造期绑定行（spread pick，§3.2 ◆）。 */
    readonly chatProjects: ProjectsService;
    /** Composer 状态条投影：core 单例薄委托（字面量保留，§2.4）。 */
    readonly projectComposerStatus: ProjectComposerStatusService;
    /** 持久层项目/会话指针与内存 scope 的调和面。 */
    readonly scope: ScopeService;
    /** 常驻工作区手动重置：clear session kkv + 清 Composer 上条。 */
    readonly workplaceBlock: WorkplaceBlockService;
    /** 聊天发送编排（core AgentTurnService 接口面）：核心包工厂 AgentServiceFactory.createTurnService(deps) 一次性装配；deps 经 registry 的 lazySlice 懒载体整体懒解析（撞名键映射 skills←coreSkills、mcp←coreMcp，§3.2，不标 ◆）。 */
    readonly agentTurn: AgentTurnService;
    /** 跑一轮对话唯一通道：agentTurn 行实例的手机端薄包装（onRunFailed 日志增强；manager 接芯 runAgentTurn 消费，§4.2）；deps 只收 agentTurn 行——行体 pick('agentTurn')（§3.2，不标 ◆）。 */
    readonly agentRun: AgentRunService;
    // files 域行（W4 批，spec §3.2/§5.2 最终态）：工厂行 + read() 去形参（engine）
    /** 程序化文件操作唯一出口：会话保存 / zip 字节拾取 / VFS 与工作区手机端句柄 / 模板同步两口。 */
    readonly files: FilesService;
    /** 文件历史唯一出口：列版本序列与单文件还原（conn 经 deps 现取）。 */
    readonly fileHistory: FileHistoryService;
    /** markdown 预览引擎开关读口：read() 去掉 appUi 形参，deps.uiPref 现取。 */
    readonly vfsMarkdownPreview: VfsMarkdownPreviewEngineService;
    // vfs 域行（W4 批，spec §3.2/§5.2 最终态）
    /** VFS 字节导入导出与规则快照的仓储盲口：四口转调 vfsRepo / vfsIoRepo 行（hooks 层不引 lib/repository）。 */
    readonly vfsApi: VfsRepositoryService;
    /** 文件条目写操作编排：删除 / 改名 / 新建 / 批量移动与 workplace 规则切换（workplace 归属用可空根路径 workplaceRootPath，§5.2）。 */
    readonly vfsEntries: VfsEntryService;
    /** 文件列表装配流程：有工作区走一次 listDir，无工作区退化为 vfs.list + orphan 排序。 */
    readonly vfsList: VfsListService;
    /** 会话 scope 用户 VFS 操作编排：经 core userVfsTurn 执行的新建/改名/保存（写盘即时）。 */
    readonly userVfsTurnManager: UserVfsTurnService;
    // C1 首批仓储行：uiPref / appearancePref / projectRepo / sessionRepo 为工厂行，其余三个是静态对象直包（无状态函数包）
    /** 每代新 store（UiPrefRepository.create(kkv)，今天 app-entry 的 uiPref 构造入表）；构造期绑定行（get 现取，§3.2 ◆）。 */
    readonly uiPref: UiPrefStore;
    /** 项目端口适配器（core ProjectService/SessionService → ProjectPort）；§3.2 ◆ 登记，W5 起行体为 pick 懒载体（getter 对象整传，非构造期读死）。 */
    readonly projectRepo: ProjectPort;
    /** 会话端口适配器（core SessionService → SessionPort）；§3.2 ◆ 登记，W5 起行体为 pick 懒载体（非构造期读死）。 */
    readonly sessionRepo: SessionPort;
    /** vfs / vfsIo 两行随 W4 收拢换工厂行：vfs、io 形参收进懒 deps（spec §6.2 第 2 处）。 */
    readonly vfsRepo: VfsPort;
    readonly vfsIoRepo: VfsIoPort;
    readonly documentIoRepo: DocumentIoPort;
    readonly fileIoRepo: FileIoPort;
    readonly appearancePref: AppearancePrefPort;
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
export type {CloudSyncConfigInput} from '@novel-master/core/driver/cloud-sync';
export type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';
