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
import {agentActivity} from '@/lib/manager/agent-activity';
import {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import type {MobileRuntimeCore} from '@/lib/manager/runtime.port';
import {AppearancePrefRepository} from '@/lib/repository/impl/appearance-pref.repository';
import {DocumentIo} from '@/lib/repository/impl/document-io.repository';
import {createProjectRepository} from '@/lib/repository/impl/project.repository';
import {RnFileIo} from '@/lib/repository/impl/rn-file-io.repository';
import {createSessionRepository} from '@/lib/repository/impl/session.repository';
import {UiPrefRepository} from '@/lib/repository/impl/ui-pref.repository';
import {VfsIoRepository} from '@/lib/repository/impl/vfs-io.repository';
import {VfsRepository} from '@/lib/repository/impl/vfs.repository';
import {createAgentsService} from './agents/impl/agents.service';
import {createAppearanceService} from './appearance/impl/appearance.service';
import {createChatConfigService} from './chat-config/impl/chat-config.service';
import {createCloudSyncService} from './cloud-sync/impl/cloud-sync.service';
import {createMcpService} from './mcp/impl/mcp.service';
import {createProvidersService} from './providers/impl/providers.service';
import {createSearchService} from './search/impl/search.service';
import type {ServiceRows, ServiceSet} from './service-set.port';
import {createSkillsService} from './skills/impl/skills.service';
import {createSmartSortRuleService} from './smart-sort-rule/impl/smart-sort-rule.service';
import {createDbBackupService} from './storage/impl/db-backup.service';
import {createStorageService} from './storage/impl/storage.service';
import {createUpdatesService} from './updates/impl/updates.service';
import {createUsageStatsService} from './usage-stats/impl/usage-stats.service';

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

/** 行表：行体一律以 spec §3.2 行表为准；当前 = C1 首批 24 行（§3.3 点名清单，全部「现成员名 + get 现取」的中间态，W1-W4 换最终态 pick）。 */
const rows: {[K in keyof ServiceRows]: (get: ServiceAccessor) => ServiceSet[K]} = {
    // —— C1 首批服务行 ——
    appearance: get => createAppearanceService({store: get('uiPref')}),
    chatConfig: get => createChatConfigService({preferences: get('preferences'), compaction: get('compactionConditions'), store: get('uiPref')}),
    updates: get => createUpdatesService({store: get('uiPref')}),
    storage: get => createStorageService({conn: get('conn'), abortRegistry: get('abortRegistry'), kkv: get('kkv'), secretStore: get('secretStore')}),
    agents: get => createAgentsService({registry: get('agentRegistry'), state: get('state'), sessions: get('sessions'), providers: get('coreProviders'), providerModels: get('providerModels')}),
    cloudSync: get => createCloudSyncService({conn: get('conn'), abortRegistry: get('abortRegistry'), kkv: get('kkv'), secretStore: get('secretStore')}),
    usageStats: get => createUsageStatsService({usageStats: get('coreUsageStats')}),
    smartSortRule: get => createSmartSortRuleService({rule: get('coreSmartSortRule')}),
    providers: get => createProvidersService({providers: get('coreProviders'), providerModels: get('providerModels'), state: get('state'), savedModelRepo: get('savedModelRepo'), sessions: get('sessions')}),
    search: get => createSearchService({store: get('searchConfig')}),
    mcp: get => createMcpService({mcp: get('coreMcp'), secretStore: get('secretStore')}),
    // 撞名键映射：skills←coreSkills；vfsIo 现求值一实例（对齐 service-factory 现状，core import 通道保留）
    skills: get => createSkillsService({skills: get('coreSkills'), vfs: get('vfs'), vfsIo: get('vfsIo')(), projects: get('projects')}),
    notifications: () => AgentFinishedNotification,
    agentActivity: () => agentActivity,
    dbBackup: get => createDbBackupService({conn: get('conn'), abortRegistry: get('abortRegistry')}),
    yamlDocumentManager: () => YamlDocumentManager,
    // —— C1 首批仓储行 ——
    uiPref: get => UiPrefRepository.create(get('kkv')),
    projectRepo: get => createProjectRepository(get('projects'), get('sessions')),
    sessionRepo: get => createSessionRepository(get('sessions')),
    vfsRepo: () => VfsRepository,
    vfsIoRepo: () => VfsIoRepository,
    documentIoRepo: () => DocumentIo,
    fileIoRepo: () => RnFileIo,
    appearancePref: () => AppearancePrefRepository,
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
