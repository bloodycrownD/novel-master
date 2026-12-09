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
import {AgentServiceFactory} from '@novel-master/core/factory';
import type {AgentTurnDeps} from '@novel-master/core/service/agent';
import {agentActivity} from '@/lib/manager/agent-activity';
import {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import {createYamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import type {MobileRuntimeCore} from '@/lib/manager/runtime.port';
import {createAppearancePrefRepository} from '@/lib/repository/appearance-pref/impl/appearance-pref.repository';
import {DocumentIo} from '@/lib/repository/document-io/impl/document-io.repository';
import {createProjectRepository} from '@/lib/repository/project/impl/project.repository';
import {RnFileIo} from '@/lib/repository/file-io/impl/rn-file-io.repository';
import {createSessionRepository} from '@/lib/repository/session/impl/session.repository';
import {UiPrefRepository} from '@/lib/repository/ui-pref/impl/ui-pref.repository';
import {createVfsIoRepository} from '@/lib/repository/vfs-io/impl/vfs-io.repository';
import {createVfsRepository} from '@/lib/repository/vfs/impl/vfs.repository';
import {createAgentRunService} from './agents/impl/agent-run.service';
import {createAgentsService} from './agents/impl/agents.service';
import {createAppearanceService} from './appearance/impl/appearance.service';
import {AnnotateDraftService} from './chat/impl/annotate-draft.service';
import {createChatPromptTokens, createPreciseUpgrade} from './chat/impl/chat-prompt-tokens.service';
import {createChatTranscriptEngine} from './chat/impl/chat-transcript-engine.service';
import {createManualCompaction} from './chat/impl/manual-compaction.service';
import {createMessageRollback} from './chat/impl/message-rollback.service';
import {createMessagesService} from './chat/impl/messages.service';
import {createPromptPreview} from './chat/impl/prompt-preview.service';
import {createSessionLifecycle} from './chat/impl/session-lifecycle.service';
import {createSessionPromptInput} from './chat/impl/session-prompt-input.service';
import {createSessionsApi} from './chat/impl/sessions-api.service';
import {createSessionsService} from './chat/impl/sessions.service';
import {createChatConfigService} from './chat-config/impl/chat-config.service';
import {createCloudSyncService} from './cloud-sync/impl/cloud-sync.service';
import {createFileHistoryService} from './files/impl/file-history.service';
import {createFilesService} from './files/impl/files.service';
import {createVfsMarkdownPreview} from './files/impl/vfs-markdown-preview-engine.service';
import {createMcpService} from './mcp/impl/mcp.service';
import {ProjectComposerStatusService} from './projects/impl/project-composer-status.service';
import {createProjectsService} from './projects/impl/projects.service';
import {createProvidersService} from './providers/impl/providers.service';
import {createScopeService} from './scope/impl/scope.service';
import {createSearchService} from './search/impl/search.service';
import type {ServiceRows, ServiceSet} from './service-set.port';
import {createSkillsService} from './skills/impl/skills.service';
import {createSmartSortRuleService} from './smart-sort-rule/impl/smart-sort-rule.service';
import {createDbBackupService} from './storage/impl/db-backup.service';
import {createStorageService} from './storage/impl/storage.service';
import {createUpdatesService} from './updates/impl/updates.service';
import {createUsageStatsService} from './usage-stats/impl/usage-stats.service';
import {createUserVfsTurnManager} from './vfs/impl/user-vfs-turn.service';
import {createVfsEntryManager} from './vfs/impl/vfs-entry.service';
import {createVfsListManager} from './vfs/impl/vfs-list.service';
import {createVfsRepositoryApi} from './vfs/impl/vfs-repository.service';
import {createWorkplaceBlock} from './vfs/impl/workplace-block.service';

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
 *  （§16.2-7 不改 core 键名），撞名键显式映射 skills←coreSkills、mcp←coreMcp；全成员
 *  列进字面量、satisfies 防漏键（§14.9 人工键映射核销三处之一）。 */
const AGENT_TURN_SLICE_ENTRIES = {
    state: 'state',
    agentAbortRegistry: 'agentAbortRegistry',
    streamRegistry: 'streamRegistry',
    agentRegistry: 'agentRegistry',
    sessions: 'sessions',
    messages: 'messages',
    messageCheckpoint: 'messageCheckpoint',
    modelRequests: 'modelRequests',
    savedModelRepo: 'savedModelRepo',
    providerRepo: 'providerRepo',
    eventBus: 'eventBus',
    compactionConditionEvaluator: 'compactionConditionEvaluator',
    sessionKkv: 'sessionKkv',
    vfs: 'vfs',
    workplace: 'workplace',
    skills: 'coreSkills',
    preferences: 'preferences',
    searchConfig: 'searchConfig',
    mcp: 'coreMcp',
} as const satisfies Record<keyof AgentTurnDeps, keyof ServiceSet>;

// nm-style hygiene 对本 helper 报 INLINE_CANDIDATE（1 call / <20 行，keep-local 指令不生效）：
// 不内联是 spec §3.2 的点名形态（agentTurn 行体的懒载体，Object.defineProperty 循环不许拆进
// 单行装配的行体）；agentRun 行简化为 pick('agentTurn') 后已不复用本载体。
/** 行体懒载体：deps 全成员 defineProperty getter 整体懒解析（行不攥本代快照，不标 ◆ 构造期绑定）。 */
const lazySlice = (get: ServiceAccessor): AgentTurnDeps => {
    const out = {} as AgentTurnDeps;
    for (const [key, entry] of Object.entries(AGENT_TURN_SLICE_ENTRIES)) Object.defineProperty(out, key, {enumerable: true, get: () => get(entry as keyof ServiceSet)});
    return out;
};

/** 行表：行体一律以 spec §3.2 行表为准；当前 = §3.2 最终态全表（41 服务 + 8 仓储 = 49 行，与 35 条目合计 84 名字两两不同）。
 *  构造期绑定行按 §3.2 ◆/§3.3 清单登记七个：skills、uiPref、projectRepo、sessionRepo、chatSessions、
 *  chatProjects、sessionLifecycle——其中 projectRepo/sessionRepo 随 W5 换 pick 懒载体（getter 对象整传，
 *  按判定标准已非构造期读死），真正攥本代快照的是 skills/uiPref/chatSessions/chatProjects/sessionLifecycle
 *  五行；换代通道 = install 清行缓存（spec §4.1）。 */
const rows: {[K in keyof ServiceRows]: (get: ServiceAccessor) => ServiceSet[K]} = {
    // —— C1 首批服务行 ——
    appearance: get => createAppearanceService(get.pick('appearancePref')),
    chatConfig: get => createChatConfigService(get.pick('preferences', 'compactionConditions', 'uiPref')),
    updates: get => createUpdatesService(get.pick('uiPref')),
    storage: get => createStorageService(get.pick('conn', 'abortRegistry', 'dbBackup', 'fileIoRepo', 'documentIoRepo')),
    agents: get => createAgentsService(get.pick('agentRegistry', 'state', 'sessions', 'coreProviders', 'providerModels', 'yamlDocumentManager')),
    cloudSync: get => createCloudSyncService(get.pick('conn', 'abortRegistry', 'kkv', 'secretStore', 'dbBackup')),
    usageStats: get => createUsageStatsService(get.pick('coreUsageStats')),
    smartSortRule: get => createSmartSortRuleService(get.pick('coreSmartSortRule', 'yamlDocumentManager')),
    providers: get => createProvidersService(get.pick('coreProviders', 'providerModels', 'state', 'savedModelRepo', 'sessions')),
    search: get => createSearchService(get.pick('searchConfig')),
    mcp: get => createMcpService(get.pick('coreMcp', 'secretStore')),
    // ◆ 构造期绑定行（§3.2/§3.3 七行清单之一）：行体内 get 现取条目。撞名键映射：skills←coreSkills；vfsIo 现求值一实例（对齐 service-factory 现状，core import 通道保留）；vfsIoRepo 供 exportZip（io 形参 W4 随仓储行真化收拢，spec §6.2）
    skills: get => createSkillsService({skills: get('coreSkills'), vfs: get('vfs'), vfsIo: get('vfsIo')(), vfsIoRepo: get('vfsIoRepo'), projects: get('projects')}),
    notifications: () => AgentFinishedNotification,
    agentActivity: () => agentActivity,
    dbBackup: get => createDbBackupService(get.pick('conn', 'abortRegistry', 'fileIoRepo', 'documentIoRepo')),
    yamlDocumentManager: get => createYamlDocumentManager(get.pick('documentIoRepo', 'fileIoRepo')),
    // —— chat 域行（W2 批，spec §3.2/§5.2 最终态）——
    chatMessages: get => createMessagesService(get.pick('messages', 'abortRegistry', 'manualCompaction', 'coreMcp', 'sessionStreamUnitManager')),
    chatSessionsApi: get => createSessionsApi(get.pick('sessions', 'state', 'agentRegistry', 'coreProviders', 'providerModels')),
    annotateDraft: () => AnnotateDraftService,
    // 两行同文件同族（chat-prompt-tokens.service 一次装配闭包互引）；pick 第 9 个
    // agentRegistry 供 primeModelHint 薄委托的 agent pin 回退（§3.2 行表 v10 漏盘，裁决补入）。
    chatPromptTokens: get => createChatPromptTokens(get.pick('tokenCounters', 'sessions', 'providerModels', 'sessionKkv', 'abortRegistry', 'messages', 'state', 'sessionPromptInput', 'agentRegistry')),
    promptUpgrade: get => createPreciseUpgrade(get.pick('tokenCounters', 'sessions', 'providerModels', 'sessionKkv', 'abortRegistry', 'messages', 'state', 'sessionPromptInput', 'agentRegistry')),
    chatTranscriptEngine: get => createChatTranscriptEngine(get.pick('uiPref')),
    manualCompaction: get => createManualCompaction(get.pick('abortRegistry', 'compactionConditionEvaluator', 'sessionKkv', 'messages')),
    messageRollback: get => createMessageRollback(get.pick('sessionFs', 'messageCheckpoint')),
    promptPreview: get => createPromptPreview(get.pick('coreSkills', 'sessions', 'preferences', 'savedModelRepo', 'providerRepo', 'state', 'agentRegistry', 'sessionPromptInput')),
    sessionPromptInput: get => createSessionPromptInput(get.pick('messages', 'workplace', 'vfs', 'sessionKkv', 'coreSkills', 'state', 'agentRegistry', 'sessions')),
    // 构造期绑定行（spec §3.2 ◆ 清单）：spread pick 现值 + forgetSession 闭包现取——换代靠 install 清行缓存
    sessionLifecycle: get => createSessionLifecycle({...get.pick('sessionRepo', 'sessions', 'notifications'), forgetSession: id => get('sessionStreamUnitManager').forgetSession(id)}),
    // —— chat/projects/scope/vfs 域行（W3 批，spec §3.2/§5.2 最终态）——
    // 构造期绑定行（spec §3.2 ◆ 清单）：spread pick 现值 + manager/lifecycle 五闭包调用时现取
    chatSessions: get => createSessionsService({...get.pick('sessionRepo'), activeSessionIds: () => get('sessionStreamUnitManager').activeSessionIds(), interruptedSessionIds: () => get('sessionStreamUnitManager').interruptedSessionIds(), subscribe: listener => get('sessionStreamUnitManager').subscribe(listener), stop: key => get('sessionStreamUnitManager').stop(key), evict: (targetSessionId, targetProjectId) => get('sessionLifecycle').evict(targetSessionId, targetProjectId)}),
    chatProjects: get => createProjectsService({...get.pick('projectRepo', 'projects'), forgetSession: id => get('sessionStreamUnitManager').forgetSession(id)}),
    projectComposerStatus: () => ProjectComposerStatusService,
    scope: get => createScopeService(get.pick('state', 'projects', 'sessions')),
    workplaceBlock: get => createWorkplaceBlock(get.pick('sessionKkv', 'projectComposerStatus')),
    // —— agents 域行（C7 真化，spec §3.2 行表）——
    // agentTurn 行真化：核心包工厂 AgentServiceFactory.createTurnService(deps) 一次性装配；deps 经
    // lazySlice 懒载体整体懒解析（键名照 core AgentTurnDeps，撞名键映射见 AGENT_TURN_SLICE_ENTRIES），不标 ◆
    agentTurn: get => AgentServiceFactory.createTurnService(lazySlice(get)),
    // agentRun 行简化：薄包装只收 agentTurn 行实例（onRunFailed 日志增强在 mobile impl），不标 ◆
    agentRun: get => createAgentRunService(get.pick('agentTurn')),
    // —— files 域行（W4 批，spec §3.2/§5.2 最终态）——
    files: get => createFilesService(get.pick('vfs', 'workplace', 'sessions', 'userVfsTurnManager', 'vfsIoRepo')),
    fileHistory: get => createFileHistoryService(get.pick('conn')),
    vfsMarkdownPreview: get => createVfsMarkdownPreview(get.pick('uiPref')),
    // —— vfs 域行（W4 批，spec §3.2/§5.2 最终态）——
    vfsApi: get => createVfsRepositoryApi(get.pick('vfsRepo', 'vfsIoRepo')),
    vfsEntries: get => createVfsEntryManager(get.pick('vfs', 'workplace', 'vfsRepo', 'userVfsTurnManager', 'userVfsTurn')),
    vfsList: get => createVfsListManager(get.pick('vfs', 'workplace')),
    userVfsTurnManager: get => createUserVfsTurnManager(get.pick('userVfsTurn', 'projectComposerStatus', 'vfs')),
    // —— C1 首批仓储行 ——
    // ◆ 构造期绑定行（§3.2/§3.3 七行清单之一）：get('kkv') 现取——每代新 store，换代靠 install 清行缓存
    uiPref: get => UiPrefRepository.create(get('kkv')),
    // ◆（§3.2/§3.3 七行清单登记；W5 起行体换 pick 懒载体——getter 对象整传，按判定标准已非构造期读死）
    projectRepo: get => createProjectRepository(get.pick('projects', 'sessions')),
    sessionRepo: get => createSessionRepository(get.pick('sessions')),
    // vfs / vfsIo 两行随 W4 收拢换工厂行：vfs、io 形参收进懒 deps（spec §6.2 第 2 处）
    vfsRepo: get => createVfsRepository(get.pick('vfs', 'sessionKkv', 'workplace')),
    vfsIoRepo: get => createVfsIoRepository(get.pick('vfsIo')),
    documentIoRepo: () => DocumentIo,
    fileIoRepo: () => RnFileIo,
    appearancePref: get => createAppearancePrefRepository(get.pick('uiPref')),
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
