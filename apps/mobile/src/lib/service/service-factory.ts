/**
 * 服务转发壳（service-composition §3.3 C2 转发）：不再自己 new 任何服务，全部成员
 * 改从登记表（registry.ts）取值组装——条目成员读 install 灌入的本代 runtime 值，
 * 行成员就是行实例（行缓存是单一实例源），旧 Services holder（services.ts）空参
 * get() 返回的 ServiceSet 因此与 `Services.get('行名')` 同一实例。本壳随 C4 与
 * services.ts 一起退役（§3.1）；全同步、无 IO——装配方在 `setStatus('ready')` 之前
 * 调用，这里不能有 await。
 */
import {Services} from './registry';
import type {ServiceSet} from './service-set.port';

export const ServiceFactory = {
    /** 全量服务表（应用启动装配方用这个）：成员名 = ServiceSet 键全集，拼错/漏成员都是编译错误。 */
    create(): ServiceSet {
        return {
            // —— 底层条目（35，spec §3.2）：条目优先，撞名 5 个是 core 前缀名 ——
            conn: Services.get('conn'),
            state: Services.get('state'),
            preferences: Services.get('preferences'),
            kkv: Services.get('kkv'),
            sessionKkv: Services.get('sessionKkv'),
            projects: Services.get('projects'),
            sessions: Services.get('sessions'),
            messages: Services.get('messages'),
            messageTranscriptEffects: Services.get('messageTranscriptEffects'),
            sessionFs: Services.get('sessionFs'),
            messageCheckpoint: Services.get('messageCheckpoint'),
            eventBus: Services.get('eventBus'),
            compactionConditions: Services.get('compactionConditions'),
            compactionConditionEvaluator: Services.get('compactionConditionEvaluator'),
            vfs: Services.get('vfs'),
            vfsIo: Services.get('vfsIo'),
            workplace: Services.get('workplace'),
            secretStore: Services.get('secretStore'),
            providerModels: Services.get('providerModels'),
            savedModelRepo: Services.get('savedModelRepo'),
            providerRepo: Services.get('providerRepo'),
            modelRequests: Services.get('modelRequests'),
            agentRegistry: Services.get('agentRegistry'),
            abortRegistry: Services.get('abortRegistry'),
            agentAbortRegistry: Services.get('agentAbortRegistry'),
            streamRegistry: Services.get('streamRegistry'),
            searchConfig: Services.get('searchConfig'),
            tokenCounters: Services.get('tokenCounters'),
            userVfsTurn: Services.get('userVfsTurn'),
            coreSkills: Services.get('coreSkills'),
            coreMcp: Services.get('coreMcp'),
            coreProviders: Services.get('coreProviders'),
            coreUsageStats: Services.get('coreUsageStats'),
            coreSmartSortRule: Services.get('coreSmartSortRule'),
            sessionStreamUnitManager: Services.get('sessionStreamUnitManager'),
            // —— 服务行：行实例（与登记表行缓存同一份，换代随 install 清缓存）——
            appearance: Services.get('appearance'),
            chatConfig: Services.get('chatConfig'),
            updates: Services.get('updates'),
            storage: Services.get('storage'),
            agents: Services.get('agents'),
            cloudSync: Services.get('cloudSync'),
            usageStats: Services.get('usageStats'),
            smartSortRule: Services.get('smartSortRule'),
            providers: Services.get('providers'),
            search: Services.get('search'),
            mcp: Services.get('mcp'),
            skills: Services.get('skills'),
            notifications: Services.get('notifications'),
            agentActivity: Services.get('agentActivity'),
            dbBackup: Services.get('dbBackup'),
            yamlDocumentManager: Services.get('yamlDocumentManager'),
            chatMessages: Services.get('chatMessages'),
            chatSessionsApi: Services.get('chatSessionsApi'),
            annotateDraft: Services.get('annotateDraft'),
            chatPromptTokens: Services.get('chatPromptTokens'),
            promptUpgrade: Services.get('promptUpgrade'),
            chatTranscriptEngine: Services.get('chatTranscriptEngine'),
            manualCompaction: Services.get('manualCompaction'),
            messageRollback: Services.get('messageRollback'),
            promptPreview: Services.get('promptPreview'),
            sessionPromptInput: Services.get('sessionPromptInput'),
            sessionLifecycle: Services.get('sessionLifecycle'),
            chatSessions: Services.get('chatSessions'),
            chatProjects: Services.get('chatProjects'),
            projectComposerStatus: Services.get('projectComposerStatus'),
            scope: Services.get('scope'),
            workplaceBlock: Services.get('workplaceBlock'),
            agentRun: Services.get('agentRun'),
            files: Services.get('files'),
            fileHistory: Services.get('fileHistory'),
            vfsMarkdownPreview: Services.get('vfsMarkdownPreview'),
            vfsApi: Services.get('vfsApi'),
            vfsEntries: Services.get('vfsEntries'),
            vfsList: Services.get('vfsList'),
            userVfsTurnManager: Services.get('userVfsTurnManager'),
            // —— 仓储行 ——
            uiPref: Services.get('uiPref'),
            projectRepo: Services.get('projectRepo'),
            sessionRepo: Services.get('sessionRepo'),
            vfsRepo: Services.get('vfsRepo'),
            vfsIoRepo: Services.get('vfsIoRepo'),
            documentIoRepo: Services.get('documentIoRepo'),
            fileIoRepo: Services.get('fileIoRepo'),
            appearancePref: Services.get('appearancePref'),
        };
    },
} as const;
