/**
 * 全部域服务的集合。使用方只认这里：经 `ServiceFactory.create(...)` 构造、运行时注册表
 * `Services.get()` 取用，不 import 任何单个域服务。
 */
import type {agentActivity} from '@/lib/manager/agent-activity';
import type {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import type {AgentsService} from './agents/agents.service';
import type {AppearanceService} from './appearance/appearance.service';
import type {ChatConfigService} from './chat-config/chat-config.service';
import type {CloudSyncService} from './cloud-sync/cloud-sync.service';
import type {McpService} from './mcp/mcp.service';
import type {ProvidersService} from './providers/providers.service';
import type {SearchService} from './search/search.service';
import type {SkillsService} from './skills/skills.service';
import type {SmartSortRuleDomainService} from './smart-sort-rule/smart-sort-rule.service';
import type {StorageService} from './storage/storage.service';
import type {UpdatesService, UpdateCheckResultKind, UpdateCheckSideEffects} from './updates/updates.service';
import type {AgentPickerRow} from './agents/agents.service';
import type {CloudSyncProgressUiState} from './cloud-sync/cloud-sync-progress-ui';
import type {UsageStatsDomainService} from './usage-stats/usage-stats.service';

export interface ServiceSet {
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
    /** Agent 运行态窄出口：界面只读 isActive / subscribe（factory 直传同一 manager 单例，值语义不变）。 */
    readonly agentActivity: Pick<typeof agentActivity, 'isActive' | 'subscribe'>;
}

// 页面 / 组件用的类型只从这里取：它们是注册表成员的类型或其成员签名的一部分，不另开域文件入口。
export type {AgentPickerRow, AgentsService, UpdateCheckResultKind, UpdateCheckSideEffects, CloudSyncProgressUiState};
export type {CloudSyncConfigInput} from '@novel-master/core';
export type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
