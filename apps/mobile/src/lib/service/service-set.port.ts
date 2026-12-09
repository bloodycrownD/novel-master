/**
 * 手机端服务全表（spec service-composition §3）：RuntimeEntries 是底层条目（名字 =
 * runtime.port 成员名，5 个与服务行撞名者加 core 前缀），ServiceRows 是手机端服务与
 * 仓储的登记行（名字集合锁死在这里，决定 3），ServiceSet = 条目 ∪ 行。使用方只认
 * 这里，不 import 任何单个域服务；跨域依赖类型也经本文件取（§2.1 根枢纽）。
 */
import type {agentActivity} from '@/lib/manager/agent-activity';
import type {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import type {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import type {CloudSyncProgressUiState} from '@/lib/model/cloud-sync/cloud-sync-progress-view';
import type {RepositorySet} from '@/lib/repository/port/repositories.port';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
import type {AgentPickerRow, AgentsService} from './agents/port/agents.port';
import type {AppearanceService} from './appearance/port/appearance.port';
import type {SessionStreamUnitManager} from './chat/port/session-stream-unit-manager.port';
import type {ChatConfigService} from './chat-config/port/chat-config.port';
import type {CloudSyncService} from './cloud-sync/port/cloud-sync.port';
import type {McpService} from './mcp/port/mcp.port';
import type {ProvidersService} from './providers/port/providers.port';
import type {SearchService} from './search/port/search.port';
import type {SkillsService} from './skills/port/skills.port';
import type {SmartSortRuleDomainService} from './smart-sort-rule/port/smart-sort-rule.port';
import type {DbBackupService} from './storage/port/db-backup.port';
import type {StorageService} from './storage/port/storage.port';
import type {UpdatesService, UpdateCheckResultKind, UpdateCheckSideEffects} from './updates/port/updates.port';
import type {UsageStatsDomainService} from './usage-stats/port/usage-stats.port';

/** 底层条目：名字 = runtime.port 成员名（5 个撞名者改 core 前缀，install 显式改名）；manager 由组装根 register 补登。 */
export type RuntimeEntries = Omit<MobileNovelMasterRuntime, 'skills' | 'mcp' | 'providers' | 'usageStats' | 'smartSortRule'> & {
    readonly coreSkills: MobileNovelMasterRuntime['skills'];
    readonly coreMcp: MobileNovelMasterRuntime['mcp'];
    readonly coreProviders: MobileNovelMasterRuntime['providers'];
    readonly coreUsageStats: MobileNovelMasterRuntime['usageStats'];
    readonly coreSmartSortRule: MobileNovelMasterRuntime['smartSortRule'];
    readonly sessionStreamUnitManager: SessionStreamUnitManager;
};

/** 手机端服务与仓储的登记行：只声明当前批次工厂已就绪的行，按 §3.2 最终态（49 行）逐批扩充（当前 = C1 首批 24 行，点名清单见 §3.3）。 */
export interface ServiceRows {
    // C1 首批服务行：14 旧成员 + dbBackup（现签名提前登记）+ yamlDocumentManager（静态对象直包）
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
    readonly yamlDocumentManager: typeof YamlDocumentManager;
    // C1 首批仓储行：uiPref / projectRepo / sessionRepo 为工厂行，其余四个是静态对象直包（无状态函数包）
    /** 每代新 store（UiPrefRepository.create(kkv)，今天 app-entry 的 uiPref 构造入表）。 */
    readonly uiPref: UiPrefStore;
    readonly projectRepo: RepositorySet['project'];
    readonly sessionRepo: RepositorySet['session'];
    readonly vfsRepo: RepositorySet['vfs'];
    readonly vfsIoRepo: RepositorySet['vfsIo'];
    readonly documentIoRepo: RepositorySet['documentIo'];
    readonly fileIoRepo: RepositorySet['fileIo'];
    readonly appearancePref: RepositorySet['appearancePref'];
}

/** 全表：底层条目 ∪ 登记行。 */
export interface ServiceSet extends RuntimeEntries, ServiceRows {}

// 页面 / 组件用的类型只从这里取：它们是注册表成员的类型或其成员签名的一部分，不另开域文件入口。
export type {AgentPickerRow, AgentsService, UpdateCheckResultKind, UpdateCheckSideEffects, CloudSyncProgressUiState};
export type {CloudSyncConfigInput} from '@novel-master/core/driver/cloud-sync';
export type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
