/**
 * 静态登记表（spec service-composition §3）：行表 rows + 条目表 entries + Services
 * （install / register / get / pick）。组装根（bootstrap/app-entry）启动与重建时
 * install(runtime) 整体替换条目并清行缓存，register 补登 manager；服务与仓储各占
 * 一行，行工厂纯装配、零副作用、不抛（裁决 8，可执行核对见 __rowEntries/__callRow
 * 与 __tests__/registry-rows.test.ts）。取用两通道：pick 给 impl 方法体（defineProperty
 * getter 懒解析，主通道）；get 供行体现取与组装根（组装侧，逐行登记进 §3.2 构造期
 * 绑定清单）。不用 Proxy（Hermes 顾虑）。
 */
import {AssertionError} from '@novel-master/core/common';
import {AgentServiceFactory, VfsRuntimeFactory, createKkvService, createPromptUsage} from '@novel-master/core/factory';
import {agentRulesService} from '@novel-master/core/service/agent';
import type {AgentTurnDeps} from '@novel-master/core/service/agent';
import {annotateDraftService} from '@novel-master/core/service/chat';
import {PromptService} from '@novel-master/core/service/prompt';
import {SearchParts} from '@novel-master/core/service/search';
import {SmartSortParts} from '@novel-master/core/service/smart-sort-rule';
import {VfsParts} from '@novel-master/core/service/vfs';
import {WorkplaceOpsService} from '@novel-master/core/service/workplace';
import {agentActivity} from '@/lib/manager/agent-activity';
import {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import {createYamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import type {MobileRuntimeCore} from '@/lib/manager/runtime.port';
import {createAppearancePrefRepository} from '@/lib/repository/appearance-pref/impl/appearance-pref.repository';
import {ChatRepository} from '@/lib/repository/chat/impl/chat.repository';
import {DocumentIo} from '@/lib/repository/document-io/impl/document-io.repository';
import {MaintenanceRepository} from '@/lib/repository/maintenance/impl/maintenance.repository';
import {ProjectRepository} from '@/lib/repository/project/impl/project.repository';
import {RnFileIo} from '@/lib/repository/file-io/impl/rn-file-io.repository';
import {createSessionRepository} from '@/lib/repository/session/impl/session.repository';
import {UiPrefRepository} from '@/lib/repository/ui-pref/impl/ui-pref.repository';
import {createVfsIoRepository} from '@/lib/repository/vfs-io/impl/vfs-io.repository';
import {createUserVfsTurnRepository} from '@/lib/repository/vfs/impl/user-vfs-turn.repository';
import {createVfsRepository} from '@/lib/repository/vfs/impl/vfs.repository';
import {AgentRunService} from './agents/impl/agent-run.service';
import {AgentsServiceImpl} from './agents/impl/agents.service';
import {AppearanceService} from './appearance/impl/appearance.service';
import {AnnotateDraftService} from './chat/impl/annotate-draft.service';
import {DefaultChatService} from './chat/impl/chat.service';
import {ChatPromptTokensService, PreciseUpgrade} from './chat/impl/chat-prompt-tokens.service';
import {ChatTranscriptEngine} from './chat/impl/chat-transcript-engine.service';
import {ManualCompactionService} from './chat/impl/manual-compaction.service';
import {MessageRollbackService} from './chat/impl/message-rollback.service';
import {MessagesService} from './chat/impl/messages.service';
import {PromptPreviewService} from './chat/impl/prompt-preview.service';
import {SessionPromptInputService} from './chat/impl/session-prompt-input.service';
import {SessionsApi} from './chat/impl/sessions-api.service';
import {SessionsService} from './chat/impl/sessions.service';
import {ChatConfigService} from './chat-config/impl/chat-config.service';
import {CloudSyncService} from './cloud-sync/impl/cloud-sync.service';
import {FileHistoryService} from './files/impl/file-history.service';
import {FilesService} from './files/impl/files.service';
import {VfsMarkdownPreviewEngine} from './files/impl/vfs-markdown-preview-engine.service';
import {McpServiceImpl} from './mcp/impl/mcp.service';
import {ProjectComposerStatusService} from './projects/impl/project-composer-status.service';
import {ProjectsService} from './projects/impl/projects.service';
import {ProvidersService} from './providers/impl/providers.service';
import {ScopeService} from './scope/impl/scope.service';
import {SearchService} from './search/impl/search.service';
import type {ServiceRows, ServiceSet} from './service-set.port';
import {SkillsService} from './skills/impl/skills.service';
import {SmartSortRuleService} from './smart-sort-rule/impl/smart-sort-rule.service';
import {DefaultDbBackupService} from './storage/impl/db-backup.service';
import {DefaultStorageService} from './storage/impl/storage.service';
import {UpdatesService} from './updates/impl/updates.service';
import {DefaultUsageStatsService} from './usage-stats/impl/usage-stats.service';
import {UserVfsTurnManager} from './vfs/impl/user-vfs-turn.service';
import {VfsEntryManager} from './vfs/impl/vfs-entry.service';
import {VfsListManager} from './vfs/impl/vfs-list.service';
import {VfsRepositoryApi} from './vfs/impl/vfs-repository.service';
import {WorkplaceBlockManager} from './vfs/impl/workplace-block.service';

/** 底层条目：install 整体重灌，读法先于行缓存（条目优先）。 */
const entries = new Map<string, unknown>();
/** 行实例缓存：install 清空——构造期绑定行（攥本代快照）的换代通道（spec §4.1）。 */
const cache = new Map<string, unknown>();
/** 构造防重入：行工厂构造期内互读/自读同一行在此暴露成环。 */
const creating = new Set<string>();

export interface ServiceAccessor {
    /** 行体内现取条目：get('name') 直调（组装侧专用，构造期绑定；允许范围逐行登记进 spec §3.2 构造期绑定清单）。 */
    <K extends keyof ServiceSet>(name: K): ServiceSet[K];
    /** 懒解析依赖：get.pick(...) 返回 getter 对象，impl 方法体读 deps.X 的那一刻才查表拿当前那套（懒解析主通道）。 */
    pick<K extends readonly (keyof ServiceSet)[]>(...names: K): Pick<ServiceSet, K[number]>;
}

/** 5 个与服务行撞名的核心条目：install 时显式改名——服务行沿用现 ServiceSet 成员名（usageStats/skills/mcp/providers/smartSortRule），UI 调用点零改动（§3.2）。 */
const RENAMED = {skills: 'coreSkills', mcp: 'coreMcp', providers: 'coreProviders', usageStats: 'coreUsageStats', smartSortRule: 'coreSmartSortRule'} as const;

export const Services = {
/** 组装根启动与重建时调用：条目整体替换（撞名 5 个经 RENAMED 改名）+ 清行缓存（spec §4.1）。 */
// nm-style: keep-public — 登记表唯一写入口（spec §3.3 的 Services 四方法契约；写侧单点是设计目标，同 services.ts provide 先例）
    install(runtime: MobileRuntimeCore): void {
        entries.clear();
        cache.clear();
        for (const [name, value] of Object.entries(runtime)) entries.set(RENAMED[name as keyof typeof RENAMED] ?? name, value);
    },
    /** 组装根装配 sessionStreamUnitManager 后补登（工厂阶段不实例化，避免纯工厂带副作用）。 */
    register(name: 'sessionStreamUnitManager', value: ServiceSet['sessionStreamUnitManager']): void {
        entries.set(name, value);
    },
    /** 组装侧现取（行体内允许，见 spec §3.2 构造期绑定清单；impl 方法体一律走 deps 懒解析）。 */
    get<K extends keyof ServiceSet>(name: K): ServiceSet[K] {
        return getEntry(name) as ServiceSet[K];
    },
} as const;

/** 行工厂签名：行表强类型之外的查表面（rowMap 与测试访问函数用）。 */
export type RowFactory = (get: ServiceAccessor) => unknown;

/** 行体内 get('name') 现取 + get.pick(...) 懒载体共用的取件器（构造期绑定行由此攥本代快照，换代靠 install 清行缓存）。 */
const accessor: ServiceAccessor = Object.assign(
    <K extends keyof ServiceSet>(name: K): ServiceSet[K] => getEntry(name) as ServiceSet[K],
    {
        pick<K extends readonly (keyof ServiceSet)[]>(...names: K): Pick<ServiceSet, K[number]> {
            const out = {} as Pick<ServiceSet, K[number]>;
            for (const name of names) Object.defineProperty(out, name, {enumerable: true, get: () => getEntry(name)});
            return out;
        },
    },
);

/** agentTurn 行的 deps 懒载体映射（spec §3.2 agentTurn 行）：键名照核心包 AgentTurnDeps
 *  （§16.2-7 不改 core 键名）。AgentTurnDeps 经 §4.2 重塑（存储与登记表不再进装配参数：
 *  savedModelRepo / providerRepo / sessionKkv / searchConfig / agentAbortRegistry /
 *  agentRegistry / workplace 由 core 工厂内部从 conn 组装，应用不再持有），必填 conn
 *  从装配处现取；评估器经 compactionConditionsRepo 行（CompactionConditionsService
 *  结构满足 CompactionConditionEvaluator 面，裁决 F）；可选成员 secretStore /
 *  streamRegistry 本端登记表无对应条目、不注入（core 口径：CLI 不注入也能跑）。
 *  撞名键显式映射 skills←coreSkills、mcp←mcpConfig（R13 后 turn 装配的 mcp 键取
 *  seams 的 connectionManager 面）；必填成员全列进字面量、satisfies 防漏键
 *  （§14.9 人工键映射核销三处之一）。 */
const AGENT_TURN_SLICE_ENTRIES = {
    conn: 'conn',
    state: 'state',
    sessions: 'sessions',
    messages: 'messages',
    messageCheckpoint: 'messageCheckpoint',
    modelRequests: 'modelRequests',
    eventBus: 'eventBus',
    compactionConditionEvaluator: 'compactionConditionsRepo',
    vfs: 'vfs',
    skills: 'coreSkills',
    preferences: 'preferences',
    mcp: 'mcpConfig',
} as const satisfies Record<Exclude<keyof AgentTurnDeps, 'secretStore' | 'streamRegistry'>, keyof ServiceSet>;

// nm-style hygiene 对本 helper 报 INLINE_CANDIDATE（1 call / <20 行，keep-local 指令不生效）：
// 不内联是 spec §3.2 的点名形态（agentTurn 行体的懒载体，Object.defineProperty 循环不许拆进
// 单行装配的行体）；agentRun 行简化为 pick('agentTurn') 后已不复用本载体。
/** 行体懒载体：deps 全成员 defineProperty getter 整体懒解析（行不攥本代快照，不标 ◆ 构造期绑定）。 */
const lazySlice = (get: ServiceAccessor): AgentTurnDeps => {
    const out = {} as AgentTurnDeps;
    for (const [key, entry] of Object.entries(AGENT_TURN_SLICE_ENTRIES)) Object.defineProperty(out, key, {enumerable: true, get: () => get(entry as keyof ServiceSet)});
    return out;
};

/** 行表：行体一律以 spec §3.2 行表为准；当前 = §3.2 最终态全表（41 服务 + 21 仓储 = 62 行，与条目合计名字两两不同）。
 *  构造期绑定行按 §3.2 ◆/§3.3 清单登记六个：skills、uiPref、projectRepo、sessionRepo、chatSessions、
 *  chatProjects——其中 projectRepo/sessionRepo 随 W5 换 pick 懒载体（getter 对象整传，
 *  按判定标准已非构造期读死），真正攥本代快照的是 skills/uiPref/chatSessions/chatProjects
 *  四行（sessionLifecycle 行随 B10 合并删除）；换代通道 = install 清行缓存（spec §4.1）。 */
const rows: {[K in keyof ServiceRows]: (get: ServiceAccessor) => ServiceSet[K]} = {
    // —— C1 首批服务行 ——
    appearance: get => new AppearanceService(get.pick('appearancePref')),
    chatConfig: get => new ChatConfigService(get.pick('preferences', 'compactionConditionsRepo', 'uiPref')),
    updates: get => new UpdatesService(get.pick('uiPref')),
    storage: get => new DefaultStorageService(get.pick('conn', 'dbBackup', 'maintenanceRepo', 'fileIoRepo', 'documentIoRepo')),
    // nm-style: keep-public — 行表按字符串键动态取用（Services.get('agents') 全 UI 消费：AgentEditorForm / AgentList 等），按名计数链不上字符串键。
    agents: get => {
        const state = get('state');
        const agentsRepo = get('agentsRepo');
        const sessions = get('sessions');
        return new AgentsServiceImpl({agentsRepo, state, sessions, coreProviders: get('coreProviders'), providerModels: get('providerModels'), yamlDocumentManager: get('yamlDocumentManager'), resolveCurrentId: projectId => agentRulesService.resolveCurrentId({state, agentRegistry: agentsRepo, sessions}, projectId)});
    },
    cloudSync: get => new CloudSyncService({cloudSyncRepo: get('cloudSyncRepo'), createStorage: get('cloudSyncSeams').createStorage, dbBackup: get('dbBackup')}),
    usageStats: get => new DefaultUsageStatsService(get.pick('coreUsageStats')),
    smartSortRule: get => new SmartSortRuleService({coreSmartSortRule: get('coreSmartSortRule'), coreSmartSortParts: SmartSortParts, yamlDocumentManager: get('yamlDocumentManager')}),
    providers: get => new ProvidersService(get.pick('coreProviders', 'providerModels', 'state', 'sessions')),
    search: get => new SearchService({searchConfig: get('searchConfig'), coreSearchParts: SearchParts}),
    mcp: get => new McpServiceImpl({mcpConfigRepo: get('mcpConfigRepo'), mcpConfig: get('mcpConfig')}),
    // ◆ 构造期绑定行（§3.2/§3.3 七行清单之一）：行体内 get 现取条目。撞名键映射：skills←coreSkills；vfsIo 现求值一实例（对齐 service-factory 现状，core import 通道保留）；vfsIoRepo 供 exportZip（io 形参 W4 随仓储行真化收拢，spec §6.2）
    skills: get => new SkillsService({skills: get('coreSkills'), vfs: get('vfs'), vfsIoRepo: get('vfsIoRepo'), projects: get('projects')}),
    notifications: () => AgentFinishedNotification,
    agentActivity: () => agentActivity,
    dbBackup: get => new DefaultDbBackupService(get.pick('conn', 'maintenanceRepo', 'fileIoRepo', 'documentIoRepo')),
    // 维护仓储（core MaintenanceService 触点：备份导出/导入事务、存储统计、数据清理、备份取消）——R10/R11 改道通道，storage/dbBackup 两行消费（maintenance-storage-backup 线落地）。
    maintenanceRepo: get => new MaintenanceRepository({fileIoRepo: get('fileIoRepo')}),
    yamlDocumentManager: get => createYamlDocumentManager(get.pick('documentIoRepo', 'fileIoRepo')),
    // —— chat 域行（W2 批，spec §3.2/§5.2 最终态）——
    // chat 服务行（「chat 服务行」裁决新增行）：成员经 chatRepo 逐字转调核心（发送链扫描/门闩、零件、R16 agent meta）；composer/transcript 两线消费。
    chat: get => new DefaultChatService({chatRepo: get('chatRepo')}),
    // chat 仓储行：核心 ChatAttachmentScanService/ChatParts 模块单例 impl 直引（合法包装通道），agentRegistry 经 runtime 条目注入（resolveSessionAgentMeta 的包装对象）。
    chatRepo: get => new ChatRepository({agentRegistry: get('agentRegistry')}),
    chatMessages: get => new MessagesService({messages: get('messages'), compactionRepo: get('compactionRepo'), manualCompaction: get('manualCompaction'), mcpConfigRepo: get('mcpConfigRepo'), sessionStreamUnitManager: get('sessionStreamUnitManager')}),
    chatSessionsApi: get => new SessionsApi(get.pick('sessions', 'state', 'agentRegistry', 'coreProviders', 'providerModels')),
    annotateDraft: get => new AnnotateDraftService({annotateDraftRepo: get('annotateDraftRepo')}),
    // 两行同文件同族（chat-prompt-tokens.service 一次装配闭包互引）；pick 第 9 个
    // agentRegistry 供 primeModelHint 薄委托的 agent pin 回退（§3.2 行表 v10 漏盘，裁决补入）。
    chatPromptTokens: get => new ChatPromptTokensService(get.pick('promptUsageRepo', 'runRepo', 'sessions', 'providerModels', 'agentRegistry')),
    promptUpgrade: get => new PreciseUpgrade(get.pick('promptUsageRepo', 'runRepo', 'sessions', 'providerModels', 'agentRegistry')),
    chatTranscriptEngine: get => new ChatTranscriptEngine(get.pick('uiPref')),
    manualCompaction: get => new ManualCompactionService({compactionRepo: get('compactionRepo')}),
    messageRollback: get => new MessageRollbackService(get.pick('sessionFs', 'messageCheckpoint')),
    promptPreview: get => new PromptPreviewService({promptRepo: get('promptRepo')}),
    sessionPromptInput: get => new SessionPromptInputService({promptRepo: get('promptRepo')}),
    // —— chat/projects/scope/vfs 域行（W3 批，spec §3.2/§5.2 最终态）——
    // 构造期绑定行（spec §3.2 ◆ 清单）：spread pick 现值 + manager 五闭包调用时现取（sessionLifecycle 行随 B10 合并删除，evict 清场进 SessionsService.remove）
    // nm-style: keep-public — 行表按字符串键动态取用（Services.get('chatSessions')：useChatTabScope / SessionDetailScreen 等），按名计数链不上字符串键。
    chatSessions: get => new SessionsService({...get.pick('sessionRepo'), activeSessionIds: () => get('sessionStreamUnitManager').activeSessionIds(), interruptedSessionIds: () => get('sessionStreamUnitManager').interruptedSessionIds(), hasActiveRun: id => get('sessionStreamUnitManager').hasActiveRun(id), subscribe: listener => get('sessionStreamUnitManager').subscribe(listener), stop: key => get('sessionStreamUnitManager').stop(key), sessions: get('sessions'), notifications: get('notifications'), forgetSession: id => get('sessionStreamUnitManager').forgetSession(id)}),
    chatProjects: get => new ProjectsService({...get.pick('projectRepo', 'projects'), forgetSession: id => get('sessionStreamUnitManager').forgetSession(id)}),
    projectComposerStatus: get => new ProjectComposerStatusService({annotateDraftRepo: get('annotateDraftRepo')}),
    scope: get => new ScopeService(get.pick('state', 'projects', 'sessions')),
    workplaceBlock: get => new WorkplaceBlockManager({userVfsTurnRepo: get('userVfsTurnRepo'), projectComposerStatus: get('projectComposerStatus')}),
    // —— agents 域行（C7 真化，spec §3.2 行表）——
    // agentTurn 行真化：核心包工厂 AgentServiceFactory.createTurnService(deps) 一次性装配；deps 经
    // lazySlice 懒载体整体懒解析（键名照 core AgentTurnDeps，撞名键映射见 AGENT_TURN_SLICE_ENTRIES），不标 ◆
    agentTurn: get => AgentServiceFactory.createTurnService(lazySlice(get)),
    // agentRun 行简化：薄包装只收 agentTurn 行实例（onRunFailed 日志增强在 mobile impl），不标 ◆
    agentRun: get => new AgentRunService(get.pick('agentTurn')),
    // —— files 域行（W4 批，spec §3.2/§5.2 最终态）——
    files: get => new FilesService({vfs: get('vfs'), workplace: get('workplace'), sessions: get('sessions'), userVfsTurnManager: get('userVfsTurnManager'), userVfsTurnRepo: get('userVfsTurnRepo'), vfsIoRepo: get('vfsIoRepo')}),
    fileHistory: get => new FileHistoryService({fileHistoryRepo: get('fileHistoryRepo')}),
    vfsMarkdownPreview: get => new VfsMarkdownPreviewEngine(get.pick('uiPref')),
    // —— vfs 域行（W4 批，spec §3.2/§5.2 最终态）——
    vfsApi: get => new VfsRepositoryApi({vfsRepo: get('vfsRepo'), vfsIoRepo: get('vfsIoRepo'), workplaceOps: WorkplaceOpsService, vfsParts: VfsParts}),
    vfsEntries: get => new VfsEntryManager({workplace: get('workplace'), vfsRepo: get('vfsRepo'), userVfsTurnManager: get('userVfsTurnManager'), userVfsTurnRepo: get('userVfsTurnRepo')}),
    vfsList: get => new VfsListManager({vfs: get('vfs'), workplace: get('workplace'), workplaceOps: WorkplaceOpsService}),
    userVfsTurnManager: get => new UserVfsTurnManager({userVfsTurnRepo: get('userVfsTurnRepo'), projectComposerStatus: get('projectComposerStatus'), annotateDraftRepo: get('annotateDraftRepo')}),
    // —— C1 首批仓储行 ——
    // ◆ 构造期绑定行（§3.2/§3.3 七行清单之一）：core KkvService 按 conn 现建（runtime kkv 字段退役，spec §4.1 裸 KKV 行「经 bootstrap 装配传参」口径）——每代新 store，换代靠 install 清行缓存
    uiPref: get => UiPrefRepository.create(createKkvService({conn: get('conn')})),
    // ◆（§3.2/§3.3 七行清单登记；W5 起行体换 pick 懒载体——getter 对象整传，按判定标准已非构造期读死）
    projectRepo: get => new ProjectRepository(get.pick('projects', 'sessions')),
    sessionRepo: get => createSessionRepository(get.pick('sessions')),
    // vfs / vfsIo 两行随 W4 收拢换工厂行：vfs、io 形参收进懒 deps（spec §6.2 第 2 处）；sessionKkv 随 R4 删（deps 换 conn）
    vfsRepo: get => createVfsRepository(get.pick('vfs', 'conn', 'workplace')),
    vfsIoRepo: get => createVfsIoRepository(get.pick('vfsIo')),
    documentIoRepo: () => DocumentIo,
    fileIoRepo: () => RnFileIo,
    appearancePref: get => createAppearancePrefRepository(get.pick('uiPref')),
    // —— §3.2 配套仓储行（mobile-registry 线；与上方 maintenanceRepo 合计 11 行，行名与 spec §3.2 逐一对照）——
    // core annotateDraftService 进程级单例直挂（红线 R7：跨 runtime 换代保留，故不进 runtime 条目）
    annotateDraftRepo: () => annotateDraftService,
    // core PromptService 模块单例直挂（R6/R7 编排管理器由装配面 mountOrchestration 后可用）
    promptRepo: () => PromptService,
    // token 用量计数实例：spec §3.2 #5「bootstrap 现建一次」的同代单份语义由行缓存承载（chatPromptTokens/promptUpgrade 两行共享同代实例）
    promptUsageRepo: () => createPromptUsage(),
    // core AgentRegistryService 直通（runtime agentRegistry 条目，行体 pick）
    agentsRepo: get => get('agentRegistry'),
    // core CloudSyncService（cloudSyncSeams 条目的 service 面，R12 下沉通道）
    cloudSyncRepo: get => get('cloudSyncSeams').service,
    // core McpConfigService（mcpConfig seams 的 configService 面，spec §3.2 #9）
    mcpConfigRepo: get => get('mcpConfig').configService,
    // core file-history 绑定实例（conn 现取，spec §3.2 #15 行体直挂形态）
    fileHistoryRepo: get => VfsRuntimeFactory.createFileHistory({conn: get('conn')}),
    // userVfsTurn 仓储（core 会话通道 + VfsParts 残余组合，port/impl 由 vfs 线建）
    userVfsTurnRepo: get => createUserVfsTurnRepository(get.pick('userVfsTurn', 'vfs')),
    // core run 单元服务（AgentTurnService 的 R14 成员面：受理/写通/水合/收尾 + isRunActive/abortRun；agentTurn 行实例，spec §3.2 #18）
    runRepo: get => get('agentTurn'),
    // core 压缩执行服务（runCompaction/runManualCompaction/cancelManualCompaction；实例经 runtime.compactionRun 条目——R15 后分词器家族收核心，手机端不自调需 tokenCounters 的工厂；lib/repository 薄包装 port/impl 待收口建后行体换 new）
    compactionRepo: get => get('compactionRun'),
    // core 压缩条件服务（getConditions/setConditions/shouldRequestCompaction/getHideStartDepth；实例经 runtime.compactionConditions 条目，chatConfig 行消费）
    compactionConditionsRepo: get => get('compactionConditions'),
};

const rowMap = new Map<string, RowFactory>();
for (const [name, row] of Object.entries(rows)) rowMap.set(name, row as RowFactory);

function getEntry(name: string): unknown {
    const installed = entries.get(name);
    if (installed !== undefined) return installed;
    const cached = cache.get(name);
    if (cached !== undefined) return cached;
    if (creating.has(name)) {
        // nm-throw: keep — 不变量破坏（行工厂构造期互读/自读成环，装配错了才可达）走 AssertionError 总纲，不占产品码
        throw new AssertionError(`Services 登记行构造期互读/自读：${name}`);
    }
    const row = rowMap.get(name);
    if (row == null) {
        // nm-throw: keep — 不变量破坏（未 install 就取件 / 名字不在全表），装配顺序错了才可达
        throw new AssertionError(`Services 未登记：${name}`);
    }
    creating.add(name);
    try {
        const created = row(accessor);
        cache.set(name, created);
        return created;
    } finally {
        creating.delete(name);
    }
}

// nm-style: keep-public — 测试专用行清单访问函数（registry-rows.test.ts 双档自校验，spec §3.4 可执行核对；生产零消费是设计目标）
/** 测试专用：遍历行表逐行调工厂用（生产零消费）。 */
export const __rowEntries = (): Array<[keyof ServiceRows & string, RowFactory]> => Object.entries(rows) as Array<[keyof ServiceRows & string, RowFactory]>;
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
/** 测试专用：以给定取件器构造该行（直调行工厂），并置于 creating 防重入之下——构造期互读/自读的环在此红（生产零消费）。 */
export const __callRow = (name: keyof ServiceRows & string, accessor: ServiceAccessor): unknown => {
    if (creating.has(name)) {
        // nm-throw: keep — 不变量破坏（与 getEntry 同一防重入口径）：构造期互读/自读成环，装配错了才可达
        throw new AssertionError(`Services 登记行构造期互读/自读：${name}`);
    }
    creating.add(name);
    try {
        return rows[name](toCallable(accessor));
    } finally {
        creating.delete(name);
    }
};
