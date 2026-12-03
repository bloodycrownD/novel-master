/**
 * 全部域服务的集合。使用方只认这里：经 `ServiceFactory.create(...)` 构造、运行时注册表
 * `Services.get()` 取用，不 import 任何单个域服务。
 */
import type {SearchConfigStore} from '@novel-master/core';
import type {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import type {AgentsService} from './agents/agents.service';
import type {AppearanceService} from './appearance/appearance.service';
import type {ChatConfigService} from './chat-config/chat-config.service';
import type {CloudSyncService} from './cloud-sync/cloud-sync.service';
import type {McpService} from './mcp/mcp.service';
import type {ProvidersService} from './providers/providers.service';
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
    /** 纯 core 域：成员就是 core 的 SearchConfigStore，不写转发函数。 */
    readonly search: SearchConfigStore;
    readonly mcp: McpService;
    readonly skills: SkillsService;
    /** 模块级单例（带不能按 runtime 重建的模块状态），成员直接是那个 namespace 对象。 */
    readonly notifications: typeof AgentFinishedNotification;
}

// 页面 / 组件用的类型只从这里取：它们是注册表成员的类型或其成员签名的一部分，不另开域文件入口。
export type {AgentPickerRow, AgentsService, UpdateCheckResultKind, UpdateCheckSideEffects, CloudSyncProgressUiState};
export type {CloudSyncConfigInput} from '@novel-master/core';
