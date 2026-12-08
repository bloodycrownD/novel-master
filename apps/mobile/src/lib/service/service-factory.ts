/**
 * 服务工厂：唯一 import 各域 `createXxxService` 的地方。使用方经这里拿服务，不认识具体域文件。
 * 全部同步、无 IO——装配方在 `setStatus('ready')` 之前调用，这里不能有 await。
 */
import {agentActivity} from '@/lib/manager/agent-activity';
import {AgentFinishedNotification} from '@/lib/manager/agent-finished-notification.manager';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
import {createAgentsService} from './agents/impl/agents.service';
import {createAppearanceService} from './appearance/impl/appearance.service';
import {createChatConfigService} from './chat-config/impl/chat-config.service';
import {createCloudSyncService} from './cloud-sync/impl/cloud-sync.service';
import {createMcpService} from './mcp/impl/mcp.service';
import {createProvidersService} from './providers/impl/providers.service';
import type {ServiceSet} from './service-set.port';
import {createSearchService} from './search/impl/search.service';
import {createSkillsService} from './skills/impl/skills.service';
import {createSmartSortRuleService} from './smart-sort-rule/impl/smart-sort-rule.service';
import {createStorageService} from './storage/impl/storage.service';
import {createUpdatesService} from './updates/impl/updates.service';
import {createUsageStatsService} from './usage-stats/impl/usage-stats.service';

export const ServiceFactory = {
    /** 全量服务：拿到 runtime 与本地偏好 store 的装配方（应用启动）用这个。 */
    create(runtime: MobileNovelMasterRuntime, store: UiPrefStore): ServiceSet {
        return {
            appearance: createAppearanceService({store}),
            chatConfig: createChatConfigService({preferences: runtime.preferences, compaction: runtime.compactionConditions, store}),
            updates: createUpdatesService({store}),
            storage: createStorageService({conn: runtime.conn, abortRegistry: runtime.abortRegistry, kkv: runtime.kkv, secretStore: runtime.secretStore}),
            agents: createAgentsService({registry: runtime.agentRegistry, state: runtime.state, sessions: runtime.sessions, providers: runtime.providers, providerModels: runtime.providerModels}),
            cloudSync: createCloudSyncService({conn: runtime.conn, abortRegistry: runtime.abortRegistry, kkv: runtime.kkv, secretStore: runtime.secretStore}),
            usageStats: createUsageStatsService({usageStats: runtime.usageStats}),
            smartSortRule: createSmartSortRuleService({rule: runtime.smartSortRule}),
            providers: createProvidersService({providers: runtime.providers, providerModels: runtime.providerModels, state: runtime.state, savedModelRepo: runtime.savedModelRepo, sessions: runtime.sessions}),
            search: createSearchService({store: runtime.searchConfig}),
            mcp: createMcpService({mcp: runtime.mcp, secretStore: runtime.secretStore}),
            skills: createSkillsService({skills: runtime.skills, vfs: runtime.vfs.bind(runtime), vfsIo: runtime.vfsIo(), projects: runtime.projects}),
            notifications: AgentFinishedNotification,
            agentActivity,
        };
    },
} as const;
