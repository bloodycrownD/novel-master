/**
 * 核心包行表（`@novel-master/core/registry` 的行体，di 方案「核心包行表」）：
 * 一行一个对象，get 时才造、造过缓存（引擎 LazyRegistry 住 api/common/registry）。
 * 行体从 api/factory 各方法体逐字搬入（每个行体上方注释写来源），只按方案
 * 「行体改写清单」五条改写：① 条目形参改 get('条目')；② 工厂互调改行间取；
 * ③ promptOrchestration 宿主切片六项改行间取；④ agentTurn 按 AgentTurnDeps
 * 逐键组装；⑤ compaction 两行 tokenCounters 直引核心内部单例。其余逐字。
 * 可选条目（yieldFn / skspEnv / sessionFsOptions / agentTurnExtras）在引擎里
 * 「值为 undefined 视同未装」，经 optionalEntry 容缺读取——未登记的
 * AssertionError 即「没装」，按 undefined 选用（桌面/手机两代形态两端都不变）。
 * 行体纪律（沿用手机端既有裁决）：纯装配、零外部副作用、不抛、不订阅、不定时；
 * MCP 的预热（await configService.prime()）仍由两端组装根取行后调。
 *
 * @module api/registry/core-rows
 */

import { MessageCheckpointManager } from "@/internal/domain/manager/message-checkpoint/message-checkpoint.manager.js";
import { DefaultMessageRollbackService } from "@/internal/domain/manager/message-checkpoint/message-rollback.manager.js";
import { AgentRegistryManager } from "@/internal/domain/manager/agent/agent-registry.manager.js";
import { AgentStreamRegistryImpl } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import { AgentActivityTracker } from "@/internal/domain/manager/agent/agent-activity-tracker.manager.js";
import { AgentRunShared } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import { AgentProjectResolver } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import { AgentTools } from "@/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import { SavedModelUuid } from "@/internal/domain/manager/provider/assert-saved-model-uuid.manager.js";
import { DefaultSavedModelSettings } from "@/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import { DatabaseBackupExport } from "@/internal/domain/manager/maintenance/export-database-backup.manager.js";
import { ProviderTableBackupManager } from "@/internal/domain/manager/db-backup/provider-table-backup.manager.js";
import { ProviderApiKey } from "@/internal/domain/manager/provider/resolve-provider-api-key.manager.js";
import { LlmProtocol } from "@/internal/domain/manager/provider/infer-llm-protocol-from-model-id.manager.js";
import { DynamicMacrosExpansion } from "@/internal/domain/manager/prompt/expand-dynamic-macros.manager.js";
import { LlmExport } from "@/internal/domain/manager/prompt/normalize-for-llm-export.manager.js";
import { OrphanToolResults } from "@/internal/domain/manager/prompt/normalize-orphan-tool-results-for-llm.manager.js";
import { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import { ChatTokenEstimateMemo } from "@/internal/domain/manager/tokenizer/chat-token-estimate-memo.manager.js";
import { PromptLlmInputCount } from "@/internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";
import { PromptUsageApprox } from "@/internal/domain/manager/tokenizer/prompt-usage-approx.manager.js";
import { PromptWholeCache } from "@/internal/domain/manager/tokenizer/prompt-whole-cache.manager.js";
import { SessionApiPromptTokenCache } from "@/internal/domain/manager/tokenizer/session-api-prompt-token-cache.manager.js";
import { TokenChunkCache } from "@/internal/domain/manager/tokenizer/token-chunk-cache.manager.js";
import { DefaultAgentRunLifecycleServiceImpl } from "@/api/service/agent/impl/agent-run-lifecycle.service.js";
import { DefaultModelRequestService } from "@/internal/domain/manager/provider/model-request.manager.js";
import { DefaultModelRetryPolicyService } from "@/internal/domain/manager/provider/model-retry-policy.manager.js";
import { PromptUsageManager } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import { ProviderModelManager } from "@/internal/domain/manager/provider/provider-model.manager.js";
import { CloudSyncConfigManager } from "@/internal/domain/manager/cloud-sync/cloud-sync-config.manager.js";
import { CloudSyncFlowManager } from "@/internal/domain/manager/cloud-sync/cloud-sync-flow.manager.js";
import { ManualCompactionManager } from "@/internal/domain/manager/compaction-conditions/manual-compaction.manager.js";
import { MaintenanceLongTasks } from "@/internal/domain/manager/maintenance/maintenance-long-tasks.manager.js";
import { PersistentPreferencesManager } from "@/internal/domain/manager/persistent-preferences/persistent-preferences.manager.js";
import { SessionRunUnitManager } from "@/internal/domain/manager/session-run-state/session-run-unit.manager.js";
import { SkillsManager } from "@/internal/domain/manager/skills/skills.manager.js";
import { SmartSortRuleManager } from "@/internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.js";
import { TemplatePullManager } from "@/internal/domain/manager/template/template-pull.manager.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { VfsTreeManager } from "@/internal/domain/manager/vfs/vfs-tree.manager.js";
import { VfsMetaManager } from "@/internal/domain/manager/vfs/vfs-meta.manager.js";
import { VfsVersionManager } from "@/internal/domain/manager/vfs/vfs-version.manager.js";
import { LiveHeadRevisionSeedManager } from "@/internal/domain/manager/vfs/live-head-revision-seed.manager.js";
import { ImportDirRuleEnsurer } from "@/internal/domain/manager/vfs/ensure-import-dir-rules.manager.js";
import { FileAgentDefinitionRepository } from "@/internal/domain/repository/agent/impl/file-based-agent-definition.repository.js";
import { KkvModelSuggestionRepository } from "@/internal/domain/repository/provider/impl/kkv-model-suggestion.repository.js";
import { PersistentStateRepository } from "@/internal/domain/repository/persistent-state/impl/persistent-state.repository.js";
import { DefaultCompactionConditionsStore } from "@/internal/domain/repository/compaction-conditions/impl/compaction-conditions-store.repository.js";
import { KkvManager } from "@/internal/domain/manager/kkv/kkv.manager.js";
import { SessionRunStateManager } from "@/internal/domain/manager/session-run-state/session-run-state.manager.js";
import { WorkplaceViewCacheSlot } from "@/internal/domain/manager/workplace/workplace-view-cache.manager.js";
import { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";
import { McpRuntime } from "@/internal/domain/manager/mcp/mcp-runtime.manager.js";
import { DefaultMcpConfigService } from "@/internal/domain/manager/mcp/mcp-config.manager.js";
import { DefaultAgentRunner } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import { CoordinatedWrite } from "@/internal/domain/manager/common/coordinated-write.manager.js";
import { ToolRegistry } from "@/internal/domain/manager/tool/tool-registry.manager.js";
import { ToolRunner } from "@/internal/domain/manager/tool/tool-runner.manager.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import { AttachmentHydrator } from "@/internal/domain/manager/chat/attachment-hydrator.manager.js";
import { RestorePathOps } from "@/internal/domain/manager/message-checkpoint/restore-path.manager.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { CharacterCardImportManager } from "@/internal/domain/manager/vfs/character-card-import.manager.js";
import { VfsBatchIoManager } from "@/internal/domain/manager/vfs/vfs-batch-io.manager.js";
import { VfsZipIoManager } from "@/internal/domain/manager/vfs/vfs-zip-io.manager.js";
import { CompactionOps } from "@/internal/domain/manager/compaction-conditions/run-compaction.manager.js";
import { SqliteSessionKkv } from "@/internal/domain/manager/session-kkv/sqlite-session-kkv.manager.js";
import { ChatAnnotateDraftStore } from "@/internal/domain/manager/chat/chat-annotate-draft-store.manager.js";
import { ProjectManager } from "@/internal/domain/manager/project/project.manager.js";
import { MessageDeletionChain } from "@/internal/domain/manager/chat/message-deletion-chain.manager.js";
import { ComposerSendScan } from "@/internal/domain/manager/chat/composer-send-scan.manager.js";
import { ForkCopySeeder } from "@/internal/domain/manager/chat/fork-copy-seeder.manager.js";
import { UserVfsTurnOps } from "@/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";
import { PromptAssembler } from "@/internal/domain/manager/chat/prompt-assembler.manager.js";
import { PreviewThinkingContext } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import { SessionCopyOps } from "@/internal/domain/manager/chat/session-copy-machine.manager.js";
import { MessageManager } from "@/internal/domain/manager/chat/message.manager.js";
import { SessionManager } from "@/internal/domain/manager/session/session.manager.js";
import { MessageTranscriptEffectsManager } from "@/internal/domain/manager/chat/message-transcript-effects.manager.js";
import { UsageStatsAggregator } from "@/internal/domain/manager/chat/usage-stats.manager.js";
import { UserVfsTurnManager } from "@/internal/domain/manager/chat/user-vfs-turn.manager.js";
import { PromptPreviewManager } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import { SessionPromptInputManager } from "@/internal/domain/manager/chat/session-prompt-input.manager.js";
import { RollbackWithDraftManager } from "@/internal/domain/manager/chat/rollback-with-draft.manager.js";
import { MessageFloorOps } from "@/internal/domain/manager/chat/message-floor-compensation.manager.js";
import { MessageForkOps } from "@/internal/domain/manager/chat/message-fork.manager.js";
import { ChatLinkRouter } from "@/internal/domain/manager/chat/chat-link-route.manager.js";
import { RollbackFlow } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import { CheckpointCapture } from "@/internal/domain/manager/message-checkpoint/checkpoint-capture.manager.js";
import { MissingRevisions } from "@/internal/domain/manager/message-checkpoint/detect-missing-revisions.manager.js";
import { RollbackTargetTree } from "@/internal/domain/manager/message-checkpoint/resolve-target-tree.manager.js";
import { TruncateTail } from "@/internal/domain/manager/message-checkpoint/truncate-tail.manager.js";
import { DirectoryChain } from "@/internal/domain/manager/message-checkpoint/ensure-directory-chain.manager.js";
import { CompositeSecretStore, EnvSecretStore } from "@/internal/domain/manager/sksp/sksp-factory.manager.js";
import { BlobGcTask } from "@/internal/domain/manager/maintenance/blob-gc.manager.js";
import { CheckpointRecordGcTask } from "@/internal/domain/manager/maintenance/checkpoint-record-gc.manager.js";
import { DbMaintenance } from "@/internal/domain/manager/maintenance/db-maintenance.manager.js";
import { ImportDatabaseBackup } from "@/internal/domain/manager/maintenance/import-database-backup.manager.js";
import { SkillRegisterGc } from "@/internal/domain/manager/maintenance/skill-register-gc.manager.js";
import { VersionCleanup } from "@/internal/domain/manager/maintenance/version-cleanup.manager.js";
import { PurgeDeletedSoft, SessionDataPurge } from "@/internal/domain/manager/maintenance/purge-deleted.manager.js";
import { SessionWorkspaceInit } from "@/internal/domain/manager/template/initialize-session-workspace.manager.js";
import { SessionWorkspacePush } from "@/internal/domain/manager/template/push-session-workspace.manager.js";
import { DefaultKkvService } from "@/api/service/kkv/impl/kkv.service.js";
import { DefaultPersistentPreferences } from "@/api/service/persistent-preferences/impl/persistent-preferences.service.js";
import { PersistentStateServiceImpl } from "@/api/service/persistent-state/impl/persistent-state.service.js";
import { DefaultSmartSortRuleService } from "@/api/service/smart-sort-rule/impl/smart-sort-rule.service.js";
import { DefaultSearchConfigService } from "@/api/service/search/impl/search-config.service.js";
import { DefaultProviderService } from "@/api/service/provider/impl/default-provider.service.js";
import { DefaultProviderModelService } from "@/api/service/provider/impl/provider-model.service.js";
import { DefaultCompactionConditionsService } from "@/api/service/compaction-conditions/impl/compaction-conditions.service.js";
import { DefaultCompactionRunServiceImpl, ManualCompactionRunService } from "@/api/service/compaction-conditions/impl/run-compaction.service.js";
import { AgentTurnServiceImpl } from "@/api/service/agent/impl/run-agent-turn.service.js";
import { DefaultAgentRulesService } from "@/api/service/agent/impl/agent-parts.service.js";
import { AgentActivityService } from "@/api/service/agent/impl/agent-activity.service.js";
import { DefaultSearchPartsService } from "@/api/service/search/impl/search-parts.service.js";
import { DefaultSmartSortPartsService } from "@/api/service/smart-sort-rule/impl/smart-sort-parts.service.js";
import { DefaultPromptAssembleService } from "@/api/service/prompt/impl/prompt-assemble.service.js";
import { DefaultPromptService } from "@/api/service/prompt/impl/prompt.service.js";
import { PromptOrchestration } from "@/api/service/prompt/impl/prompt-orchestration.service.js";
import { DefaultProjectService } from "@/api/service/project/impl/project.service.js";
import { DefaultSessionRuntimeService } from "@/api/service/chat/impl/session-runtime.service.js";
import { DefaultMessageRuntimeService } from "@/api/service/chat/impl/message-runtime.service.js";
import { DefaultUsageStatsService } from "@/api/service/chat/impl/usage-stats.service.js";
import { DefaultMessageTranscriptEffectsService } from "@/api/service/chat/impl/message-transcript-effects.service.js";
import { DefaultUserVfsTurnService } from "@/api/service/chat/impl/user-vfs-turn.service.js";
import { AnnotateDraftServiceImpl } from "@/api/service/chat/impl/annotate-draft.service.js";
import { DefaultChatPartsService } from "@/api/service/chat/impl/chat-parts.service.js";
import { DefaultChatAttachmentScanService } from "@/api/service/chat/impl/composer-scan.service.js";
import { DefaultChatPresentationService } from "@/api/service/chat/impl/presentation.service.js";
import { DefaultSessionFsService } from "@/api/service/session-fs/impl/session-fs.service.js";
import { SessionRunStateServiceImpl } from "@/api/service/session-run-state/impl/session-run-state.service.js";
import { SkillsService } from "@/api/service/skills/impl/skills.service.js";
import { DefaultWorkplaceService } from "@/api/service/workplace/impl/workplace.service.js";
import { DefaultWorkplaceOpsService } from "@/api/service/workplace/impl/workplace-ops.service.js";
import { DefaultVfsIoService } from "@/api/service/vfs/impl/vfs-io.service.js";
import { DefaultVfsService } from "@/api/service/vfs/impl/vfs.service.js";
import { DefaultVfsMetaService } from "@/api/service/vfs/impl/vfs-meta.service.js";
import { DefaultMaintenanceService } from "@/api/service/maintenance/impl/maintenance.service.js";
import { DefaultCloudSyncService } from "@/api/service/cloud-sync/impl/cloud-sync.service.js";
import { DefaultPromptUsageService } from "@/api/service/tokenizer/impl/default-prompt-usage.service.js";
import { DefaultLlmProtocolService } from "@/api/service/llm-protocol/impl/llm-protocol.service.js";
import { OpenAiProtocolService } from "@/api/service/llm-protocol/impl/openai/openai-protocol.service.js";
import { AnthropicProtocolService } from "@/api/service/llm-protocol/impl/anthropic/anthropic-protocol.service.js";
import { GeminiProtocolService } from "@/api/service/llm-protocol/impl/gemini/gemini-protocol.service.js";
import { AbortRegistry } from "@/internal/domain/component/abort/abort-registry.js";
import { tdbcTemplateRow } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { RepositoryManager } from "@/internal/infra/tdbc/logic/repository-manager.js";
import { repositoryRow, type RegistryRow } from "@/api/common/registry/registry.port.js";
import { SqliteProjectRepository } from "@/internal/domain/repository/project/impl/sqlite-project.repository.js";
import { SessionRepository } from "@/internal/domain/repository/session/impl/session.repository.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repository/session-run-state/impl/sqlite-session-run-state.repository.js";
import { SqliteSkillRegisterRepository } from "@/internal/domain/repository/skills/impl/sqlite-skill-register.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import { SqliteVfsContentStore } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-content-store.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import type { CoreEntries, CoreContainerRows, CoreRows, CoreSet } from "./core-set.port.js";

// nm-style: keep-public — 行表的唯一生产消费位是 CoreServices 构造实参（core-services.ts「new LazyRegistry<CoreSet>(coreRows)」）与两端组装根/测试的字符串键 get('…')，按名计数一律不可见（工具 prod 0c/0r）；测试直构同款登记表（T-R5/T-R6）是设计内消费。
/** 可选条目名：这些条目类型里标 ?，没装是正常状态（引擎按此名单读作 undefined，其余名字没装才抛）。 */
export const CORE_OPTIONAL_KEYS = ["yieldFn", "skspEnv", "sessionFsOptions", "agentTurnExtras", "vfsIoTestHook"] as const;

/** 常驻行名单（方案名字表「常驻行名单」）：今天以模块级单例存在的对象，install 换代不清这些行的缓存（引擎 LazyRegistry 第三参），行为与今天的进程级单例一致；名单随各线落地逐线补齐。 */
// nm-style: keep-public — 唯一生产消费位是 CoreServices 构造第三参（core-services.ts），行名按字符串字面量计数不可见。
export const CORE_STICKY_KEYS: Exclude<keyof CoreSet, keyof CoreEntries>[] = ["annotateDraftService", "chatPartsService", "chatAttachmentScanService", "chatPresentationService", "chatAnnotateDraftStore", "maintenanceService", "vfsService", "vfsMetaService", "workplaceOpsService", "agentRunLifecycleService", "compactionRunService", "promptService", "agentActivityService", "searchPartsService", "smartSortPartsService", "promptAssembleService", "agentRulesService", "agentActivityTracker", "promptUsageManager", "maintenanceLongTasks", "sessionApiPromptTokenCache", "promptWholeCache", "tokenChunkCache", "chatTokenEstimateMemo"];

/** 事务范围行名单：这些行能进事务范围容器（execute 回调里按行名取到绑事务连接的实例）；行体必须实现 ScopeAware，否则 openScoped 断言红。 */
// nm-style: keep-public — 唯一生产消费位是 core-services 的 openScoped，行名按字符串字面量计数不可见。
export const CORE_SCOPE_KEYS: Exclude<keyof CoreSet, keyof CoreEntries>[] = [
    "tdbcTemplate",
    "projectManager",
    "projectRepository",
    "sessionRepository",
    "sessionRunStateRepository",
    "skillRegisterRepository",
    "vfsManager",
    "vfsVersionManager",
    "vfsTreeManager",
    "vfsMetaManager",
    "liveHeadRevisionSeedManager",
    "importDirRuleEnsurer",
    "vfsEntryRepository",
    "vfsRevisionRepository",
    "vfsContentStore",
    "messageCheckpointRepository",
    "workplaceRepository",
    "sessionManager",
    "messageManager",
    "forkCopySeeder",
    "messageForkOps",
    "messageTranscriptEffectsManager",
    "sessionCopyOps",
    "messageDeletionChain",
    "messageCheckpointManager",
    "checkpointCapture",
    "rollbackFlow",
    "directoryChain",
    "restorePathOps",
    "sessionFiles",
    "truncateTail",
    "userVfsTurnManager",
    "skillsManager",
    "smartSortRuleManager",
    "templatePullManager",
    "sessionWorkspaceInit",
    "sessionWorkspacePush",
    "characterCardImportManager",
    "vfsBatchIoManager",
    "vfsZipIoManager",
    "purgeDeletedSoft",
    "sessionDataPurge",
    "skillRegisterGc",
    "versionCleanup",
];

export const coreRows: { readonly [K in keyof CoreRows | keyof CoreContainerRows]: RegistryRow<CoreSet, K> } = {
    // 来自 createKkvService（api/factory/kkv/create-kkv-service.ts）；仓储按 conn 现造收进 DefaultKkvService 类内取值属性（对象装配拍板②），行体只剩 new
    kkvService: () => new DefaultKkvService(),

    // 来自 createSessionKkvService（internal/domain/repository/session-kkv/create-session-kkv-service.ts，工厂随红线「不许工厂函数造对象」退役）——端口适配器补成类 SqliteSessionKkv，conn 在类内经取值属性取
    sessionKkv: () => new SqliteSessionKkv(),

    // 来自 createPersistentPreferences（api/factory/persistent-preferences/create-persistent-preferences.ts）；
    // 转发件 create-persistent-preferences-manager 随工厂层退役（di 方案拍板⑥）；管理器装配（按 kkv
    // 行现造）收进 DefaultPersistentPreferences 类内取值属性（对象装配拍板②），行体只剩 new。
    persistentPreferences: () => new DefaultPersistentPreferences(),

    // 来自 PersistentStateFactory.create（api/factory/persistent-state/create-persistent-state.ts）；
    // 装配（kkv / sessionKkv 行间取、仓储现造）收进 PersistentStateServiceImpl 类内取值属性（对象装配拍板②），行体只剩 new
    persistentStateService: () => new PersistentStateServiceImpl(),

    // 来自 SmartSortRuleServiceFactory.create（api/factory/smart-sort-rule/create-smart-sort-rule.service.ts）；
    // 管理器装配（conn 取值属性、按连接造仓储函数、内置种子规则）收进 DefaultSmartSortRuleService
    // 类内取值属性（对象装配拍板②），行体只剩 new
    smartSortRuleService: () => new DefaultSmartSortRuleService(),

    // 来自 SearchConfigFactory.createStore（api/factory/search/search-config-factory.ts）；
    // kkv / secretStore 依赖收进 DefaultSearchConfigService 类内取值属性（对象装配拍板②），行体只剩 new
    searchConfigService: () => new DefaultSearchConfigService(),

    // 方案行表「providerBundle、chatBundle 两行删除；providers / providerModels / modelRequests /
    // retryPolicy 成为一行一个的真行」：原 providerBundle 行（ProviderServiceFactory.create +
    // createRetryPolicy，api/factory/provider/，工厂目录退役）删除，四行行体直接 new 对应服务类；
    // 行内装配（仓储按 conn 现造、管理器组装、kkv / secretStore / sessionKkv 行间取、取消登记表
    // 实例内 memo）收进 DefaultProviderService / DefaultProviderModelService / DefaultModelRequestService /
    // DefaultModelRetryPolicyService 类内取值属性（对象装配拍板②），行为与 bundle 同代一致。
    // nm-style: keep-public — 两端组装根 get('providerService') 等短名取值（create-desktop-runtime.ts 等）；按字符串键计数不可见。
    providerService: () => new DefaultProviderService(),
    providerModelService: () => new DefaultProviderModelService(),
    modelRequestService: () => new DefaultModelRequestService(),
    modelRetryPolicyService: () => new DefaultModelRetryPolicyService(),

    // 来自 createMcpRuntime（api/factory/mcp/create-mcp-runtime.ts）：行体装配（configStore 现造、
    // configService 晚绑定接线、requestFn 按 timeoutMs memo、connectionManager / oauth 装配）收进
    // McpRuntime 类（方案行表「mcp 行补成类 McpRuntime：接缝形状 McpRuntimeSeams 不变，晚绑定与
    // 请求函数缓存收进这个类」；kkv / secretStore / requestFnFor 改类内取值属性，对象装配拍板②），
    // 行体只剩 new
    mcpRuntime: () => new McpRuntime(),

    // 内部行（manager/mcp 域）：mcp 行类 McpRuntime 装配 configService 用。DefaultMcpConfigService
    // 随 mcp 行归位 manager/mcp 树（服务层边界守卫②清偿：登记表对 api/service/mcp 声明面的装配边
    // 随归位消失）。构造参数整改（负责人定稿「不做按参数现造的行」）：行体拍平成
    // () => new DefaultMcpConfigService()，构造函数清空——configStore / secretStore /
    // invalidate / connection 四件依赖在服务类内经取值属性取（连接作废与连接通道经服务的
    // mcp 行取值属性回取宿主 connectionManager，调用时求值，与原晚绑定闭包同语义）。
    mcpConfigService: () => new DefaultMcpConfigService(),

    // 来自 CompactionFactory.createConditionsStore（api/factory/compaction-conditions/compaction-factory.ts）；
    // 装配（store 现造 + provider 读口接线 + PromptTokenUsage.resolve 参数组装）收进
    // DefaultCompactionConditionsService 类内取值属性与私有方法（对象装配拍板②，经 providerModels /
    // promptTokenUsage 行间取，分词家族经 TokenizerRegistry 驱动登记表取），行体只剩 new
    compactionConditionsService: () => new DefaultCompactionConditionsService(),

    // 来自 CompactionFactory.createRunService（api/factory/compaction-conditions/compaction-factory.ts）；
    // manual 装配（registry / conditions / sessionKkv / messages manager 现造）收进
    // ManualCompactionRunService 构造（对象装配拍板②，类内经行间取），行体只剩 new
    manualCompactionRunService: () => new ManualCompactionRunService(),

    // 内部行（方案行表「内部行」）：原模块级单例 DefaultCompactionRunService（两参 runCompaction
    // 兼容面、无 manual 装配、手动压缩成员经 assert 拦截）改常驻行——行为与原进程级单例一致。
    compactionRunService: () => new DefaultCompactionRunServiceImpl(),

    // 来自 AgentServiceFactory.createRegistry（api/factory/agent/agent-service-factory.ts）；
    // 行内装配（agent 定义文件仓储链按 conn 现造、state 行取、SessionManager
    // 会话读口窄切片、saved-model / provider 仓储直读的模型标签三态读口）收进
    // AgentRegistryManager 类内取值属性（对象装配拍板②），行体只剩 new
    agentRegistryManager: () => new AgentRegistryManager(),

    // 来自 AgentServiceFactory.createStreamRegistry（api/factory/agent/agent-service-factory.ts）；
    // 闭包工厂补成类 AgentStreamRegistryImpl（方案行表「类名不能叫 AgentStreamRegistry，撞存储名单守卫」），
    // 行体只剩 new
    // nm-style: keep-public — 桌面 agentTurnExtras 装配经 get('agentStreamRegistry') 取行（create-desktop-runtime.ts）；行间取按字符串键，按名计数不可见。
    agentStreamRegistry: () => new AgentStreamRegistryImpl(),

    // 来自 AgentServiceFactory.createTurnService（api/factory/agent/agent-service-factory.ts，
    // 装配工厂随「不许工厂函数造对象」红线退役）：行体只剩 new；依赖构造参数（AgentTurnDeps）
    // 改 AgentTurnServiceImpl 类内取值属性——条目与行在用的时候才经 CoreContainer 取
    // （compactionConditionEvaluator ← compactionConditions 行、mcp ← mcp 行、skills 懒提供者
    // ← skills 行）；secretStore / streamRegistry / searchConfig 三个可选成员只在装了
    // agentTurnExtras 条目的代生效（桌面装、手机不装，两端各自不变，同原行注入口径）。
    agentTurnService: () => new AgentTurnServiceImpl(),

    // 方案行表内公开常驻行（复核整改由内部行升公开行，主代理裁决）：原模块级单例
    // DefaultAgentRunLifecycleService（Agent run 生命周期判定，纯判定无状态）改行——
    // 行为与原进程级单例一致；桌面 renderer 经 @shared/logic/agent 转出取用。
    agentRunLifecycleService: () => new DefaultAgentRunLifecycleServiceImpl(),

    // 方案行表「由转取行变成真行」：原 chatBundle 行（ChatServiceFactory.createBundle，api/factory/chat/chat-service-factory.ts）删除，
    // 四行行体直接 new 对应服务类；行内装配（仓储按 conn 现造、yieldFn / state / agentRegistry 行间取、
    // 管理器类内字段）收进各服务实现类（api/service/chat/impl），行为与 bundle 同代一致。
    projectService: () => new DefaultProjectService(),
    sessionRuntimeService: () => new DefaultSessionRuntimeService(),
    messageRuntimeService: () => new DefaultMessageRuntimeService(),
    usageStatsService: () => new DefaultUsageStatsService(),

    // 方案行表「新增（公开）」：原 api/service/chat/impl 各文件的模块级单例改行（单例导出随装配改造删除）；
    // annotateDraft 逐方法转调内部行 chatAnnotateDraftStore，chatParts / chatAttachmentScan / chatPresentation
    // 逐方法转调 internal/domain/component/chat 零件本体（服务规则整改已收口，实现即薄类）。
    // 常驻行：install 换代不清缓存，与今天的进程级单例一致（批注草稿状态、chatParts 的 R9 路由挂载跨代保留）。
    // nm-style: keep-public — 两端经 CoreServices.get(行名) 取值（桌面 messages.ts / mobile chat.repository.ts 等）；按字符串键计数不可见。
    annotateDraftService: () => new AnnotateDraftServiceImpl(),
    chatPartsService: () => new DefaultChatPartsService(),
    chatAttachmentScanService: () => new DefaultChatAttachmentScanService(),
    chatPresentationService: () => new DefaultChatPresentationService(),

    // 内部行（方案行表「内部行」）：批注草稿进程内 store（ChatAnnotateDraftStore，类名带 Impl 后缀避开存储名单守卫）——常驻行，
    // bySession 状态与 listeners 集合跨 install 换代保留；annotateDraft 行与 manager 层
    // rollback-with-draft 经取值属性取同一实例。
    chatAnnotateDraftStore: () => new ChatAnnotateDraftStore(),

    // 内部行（manager/chat 域：原静态对象 / 对象字面量 / 闭包工厂补成类，行名 = 原对象名小驼峰）。
    // 行体只剩 new；依赖在类内经取值属性取（对象装配拍板②），事务回调内仍用回调给的 tx 现造仓储
    //（repos 内部行落地前的过渡口径，事务入口迁移六片统一改 this.repos）。
    projectManager: () => new ProjectManager(),
    // 复制在途防重（常驻行）：事务内外的项目管理器实例共用同一份在途集合。
    // 仓储行（试点四个 + vfs 片）：事务外用 conn 行现造；事务里由事务范围容器用事务连接 new（见 repositoryRow）。
    projectRepository: repositoryRow(SqliteProjectRepository),
    sessionRepository: repositoryRow(SessionRepository),
    sessionRunStateRepository: repositoryRow(SqliteSessionRunStateRepository),
    skillRegisterRepository: repositoryRow(SqliteSkillRegisterRepository),
    vfsEntryRepository: repositoryRow(SqliteVfsEntryRepository),
    vfsRevisionRepository: repositoryRow(SqliteVfsRevisionRepository),
    vfsContentStore: repositoryRow(SqliteVfsContentStore),
    messageCheckpointRepository: repositoryRow(SqliteMessageCheckpointRepository),
    workplaceRepository: repositoryRow(SqliteWorkplaceRepository),
    messageDeletionChain: () => new MessageDeletionChain(),
    composerSendScan: () => new ComposerSendScan(),
    forkCopySeeder: () => new ForkCopySeeder(),
    userVfsTurnOps: () => new UserVfsTurnOps(),
    promptAssembler: () => new PromptAssembler(),
    previewThinkingContext: () => new PreviewThinkingContext(),
    sessionCopyOps: () => new SessionCopyOps(),

    // 内部行（manager/chat 域「取值属性只许取件」片新增）：被别的文件用到的管理器类逐个
    // 登记，行名 = 类名的小驼峰（Default 前缀按 PersistentStateRepository → persistentState
    // 先例去除）。行体只剩 new；原来在取值属性里 / 服务实现字段里 new 出来的依赖改经行取。
    messageManager: () => new MessageManager(),
    sessionManager: () => new SessionManager(),
    messageTranscriptEffectsManager: () => new MessageTranscriptEffectsManager(),
    usageStatsAggregator: () => new UsageStatsAggregator(),
    userVfsTurnManager: () => new UserVfsTurnManager(),
    promptPreviewManager: () => new PromptPreviewManager(),
    sessionPromptInputManager: () => new SessionPromptInputManager(),
    rollbackWithDraftManager: () => new RollbackWithDraftManager(),
    messageFloorOps: () => new MessageFloorOps(),
    messageForkOps: () => new MessageForkOps(),
    chatLinkRouter: () => new ChatLinkRouter(),

    // 内部行（manager/{agent,provider,prompt,tokenizer} 域：原静态对象 / 对象字面量补成类，
    // 行名 = 原对象名小驼峰，同上方 manager/chat 域先例）。行体只剩 new；依赖在类内经取值
    // 属性取（对象装配拍板②）。
    agentRunShared: () => new AgentRunShared(),
    agentProjectResolver: () => new AgentProjectResolver(),
    agentTools: () => new AgentTools(),
    savedModelUuid: () => new SavedModelUuid(),
    defaultSavedModelSettings: () => new DefaultSavedModelSettings(),
    databaseBackupExport: () => new DatabaseBackupExport(),
    // 内部行（manager/db-backup 域）：服务商三表备份快照读写编排管理器（dump(conn) /
    // scrub(conn) / ATTACH 副本清空 / 单事务 restore；export / import-database-backup
    // 两管理器经本行取，连接是调用时才知道的值、各方法首参收）。
    providerTableBackupManager: () => new ProviderTableBackupManager(),
    providerApiKey: () => new ProviderApiKey(),
    llmProtocol: () => new LlmProtocol(),
    // 内部行（驱动系统方案 A：大模型协议是核心包里的服务，不是驱动——端口 LlmProtocolService 加
    // 每家一个实现类，底下走 transport 驱动；自 repo/llm/registry 的 Registry 迁来登记）。行体
    // 只剩 new；各实现类的网络传输经取值属性从 TransportRegistry 驱动登记表取，没登记时非流式
    // 请求回落运行环境自带的全局 fetch、流式断言报错（两端在启动装配登记，位置不动）。
    llmProtocolService: () => new DefaultLlmProtocolService(),
    openAiProtocolService: () => new OpenAiProtocolService(),
    anthropicProtocolService: () => new AnthropicProtocolService(),
    geminiProtocolService: () => new GeminiProtocolService(),
    dynamicMacrosExpansion: () => new DynamicMacrosExpansion(),
    llmExport: () => new LlmExport(),
    orphanToolResults: () => new OrphanToolResults(),
    promptBuilder: () => new PromptBuilder(),
    chatTokenEstimateMemo: () => new ChatTokenEstimateMemo(),
    promptLlmInputCount: () => new PromptLlmInputCount(),
    promptUsageApprox: () => new PromptUsageApprox(),

    // 内部行（manager/tokenizer 域，消息 token 缓存线：原 repo 缓存仓储归位成管理器）。
    // L1 会话级整串 prompt 计数缓存、L2 块 token 平面缓存（进程内跨会话共享一份）、
    // 会话级 API promptTokens 进程内缓存（按 sessionId 分桶）。行体只剩 new。
    promptWholeCache: () => new PromptWholeCache(),
    tokenChunkCache: () => new TokenChunkCache(),
    sessionApiPromptTokenCache: () => new SessionApiPromptTokenCache(),

    // 来自 ChatServiceFactory.createMessageTranscriptEffects（api/factory/chat/chat-service-factory.ts）；
    // 行内装配（conn / 消息管理器现造 / sessionKkv 行间取）收进 MessageTranscriptEffectsManager
    // 类内取值属性（对象装配拍板②），行体只剩 new。
    messageTranscriptEffectsService: () => new DefaultMessageTranscriptEffectsService(),

    // 来自 ChatServiceFactory.createUserVfsTurnBundle（api/factory/chat/chat-service-factory.ts）；
    // 行内装配（仓储现造 / toolRunner / resolveToolCtx 工具上下文 / sessionKkv·smartSortRule·workplace·
    // messageCheckpoint·preferences 行间取）收进 UserVfsTurnManager 类内取值属性（对象装配拍板②，
    // 同 agentTurn「构造里现造的那几个对象改成取值属性或私有方法」口径），行体只剩 new。
    userVfsTurnService: () => new DefaultUserVfsTurnService(),

    // 来自 MessageCheckpointFactory.create（api/factory/message-checkpoint/message-checkpoint-factory.ts）；
    // conn 装配收进 MessageCheckpointManager 的类内取值属性（对象装配拍板②），行体只剩 new
    messageCheckpointManager: () => new MessageCheckpointManager(),

    // 来自 MessageCheckpointFactory.createRollback（api/factory/message-checkpoint/message-checkpoint-factory.ts）；
    // 装配（conn / sessionFsOptions 条目的 probe·yieldFn / 事务内 VFS 装配）收进
    // DefaultMessageRollbackService 与 RollbackFlow 的类内取值属性（对象装配拍板②），行体只剩 new。
    // sessionFsOptions 条目（生产里唯一调用方 session-fs 行透传的同源装配项）在类内经 CoreContainer 容缺读取
    // nm-style: keep-public — 行间取经字符串键：sessionFs 行体 get('messageRollbackService') 注入 DefaultSessionFsService（本文件），测试经 freshCore 取行；按名计数链不上字符串键。
    messageRollbackService: () => new DefaultMessageRollbackService(),

    // 内部行（manager/message-checkpoint 域：原对象字面量补成类，行名 = 原对象名小驼峰，
    // 同上方 manager/chat 域先例）。行体只剩 new；事务回调内仍用回调给的 tx 现造仓储
    //（repos 内部行落地前的过渡口径，事务入口迁移六片统一改 this.repos）。
    checkpointCapture: () => new CheckpointCapture(),
    missingRevisions: () => new MissingRevisions(),
    rollbackTargetTree: () => new RollbackTargetTree(),
    truncateTail: () => new TruncateTail(),
    directoryChain: () => new DirectoryChain(),
    // 「取值属性只许取件」片新增：原来方法体内 new 出来的零参管理器改经行取。
    rollbackFlow: () => new RollbackFlow(),
    // 内部行（manager/message-checkpoint 域）：会话 workplace 子树的 live file heads 与
    // 路径换算（检查点 capture / 回滚恢复共用）。行体只剩 new。
    sessionFiles: () => new SessionFiles(),

    // 来自 SessionFsServiceFactory.create（api/factory/session-fs/create-session-fs-service.ts）；
    // 装配（messageRollback 行间取、R20 锚点消息读口现造）收进 DefaultSessionFsService
    // 类内取值属性（对象装配拍板②），行体只剩 new
    sessionFsService: () => new DefaultSessionFsService(),

    // 来自 createSessionRunStateService（api/factory/session-run-state/create-session-run-state-service.ts）；
    // 仓储按 conn 现造收进 SessionRunStateServiceImpl 类内取值属性（对象装配拍板②），行体只剩 new
    // nm-style: keep-public — 手机组装根 get('sessionRunStateService') 注入 run 状态持久层（app-entry.ts），测试经 freshCore().get('sessionRunStateService')；行间取按字符串键，按名计数不可见。
    sessionRunStateService: () => new SessionRunStateServiceImpl(),

    // 内部行（manager/vfs 域）：单树 VFS 管理器、树操作、版本统一记录、父目录链补建、
    // 导入目录规则补行。全部继承 BaseManager 并按需经事务范围容器取事务内实例。
    vfsTreeManager: () => new VfsTreeManager(),
    vfsMetaManager: () => new VfsMetaManager(),
    vfsVersionManager: () => new VfsVersionManager(),
    liveHeadRevisionSeedManager: () => new LiveHeadRevisionSeedManager(),
    importDirRuleEnsurer: () => new ImportDirRuleEnsurer(),

    // 单树 VFS 管理器（直取行：核心内部经 get("vfsManager") 取实例；事务范围里
    // scope.get("vfsManager") 返回绑定事务容器的实例）。
    vfsManager: () => new VfsManager(),

    // 来自 VfsRuntimeFactory.createIoService（api/factory/vfs/vfs-runtime-factory.ts）：
    // 行体拍平成 () => new DefaultVfsIoService()（构造参数整改：构造函数清空、行体回归
    // 「一行一个对象」——原「每次现造」的函数行随构造 options 退役取消，服务与三个协作
    // 管理器均无内存状态，缓存一代一份行为等价；依赖与测试缝在各管理器类内经行间取）。
    vfsIoService: () => new DefaultVfsIoService(),

    // 常驻行：无状态，install 换代不清缓存。
    vfsService: () => new DefaultVfsService(),
    vfsMetaService: () => new DefaultVfsMetaService(),

    // 来自 SkillsServiceFactory.create（api/factory/skills/create-skills-service.ts）；
    // 管理器装配收进 SkillsManager 类内取值属性（conn 行间取、单树 VFS 经 vfs 函数行现造，
    // 对象装配拍板②），SkillsService 经 manager 取值属性零参现造，行体只剩 new
    skillsService: () => new SkillsService(),

    // 来自 WorkplaceServiceFactory.create（api/factory/workplace/create-workplace-service.ts）：
    // 负责人追加定稿「不做按参数现造的行」：原「缓存按根现造函数」的函数行改无参真行
    // （行名改 workplace），rootPath 是 DefaultWorkplaceService / WorkplaceManager 每个
    // 用到它的方法的首个参数，由调用方逐方法上传；conn / 两个仓储 / smart 规则两 provider 收进
    // WorkplaceManager 类内取值属性（对象装配拍板②：conn 经 CoreContainer 取当代条目、
    // smart 规则统一走 SmartSortRuleService.listCompiledRules 行间取，与管理页/CLI 同源）。
    workplaceService: () => new DefaultWorkplaceService(),
    // 内部行：WorkplaceManager（核心内部链 run-agent-turn / session-prompt-input /
    // agent-runner 直用管理器，不走应用侧门面）。非常驻行（一行一代）。
    workplaceManager: () => new WorkplaceManager(),

    // 方案行表「新增（公开）」：原 api/service/workplace/impl/workplace-ops.service.ts 的模块级
    // 单例改行（单例导出随装配改造删除）；实现是转调 WorkplaceEval / WorkplaceLabels /
    // RuleSnapshot / WorkplaceRuleOps 本体的薄类。常驻行：与今天的进程级单例一致。
    workplaceOpsService: () => new DefaultWorkplaceOpsService(),

    // 来自 createPromptUsage（api/factory/tokenizer/create-prompt-usage-service.ts）
    // 本行零依赖，0 参函数可赋 RegistryRow 单行签名（引擎按 row(accessor) 调用）——同手机端 fileHistoryRepo 代理行先例。
    promptUsageService: () => new DefaultPromptUsageService(),

    // 方案行表「新增（公开）」：api/service/{prompt,search,smart-sort-rule,agent}/impl 的模块级
    // 单例改行（单例导出随装配改造删除）；实现是逐方法转调零件 / 管理器本体的薄类。
    // 常驻行（CORE_STICKY_KEYS）：install 换代不清缓存，与今天的进程级单例一致
    // （prompt 的 R6/R7 编排挂载状态跨代保留；agentActivity 的计数经内部行 agentActivityTracker）。
    // nm-style: keep-public — 两端经 CoreServices.get(行名) 取值（desktop handlers / mobile service 层）；按字符串键计数不可见。
    promptService: () => new DefaultPromptService(),
    promptAssembleService: () => new DefaultPromptAssembleService(),
    searchPartsService: () => new DefaultSearchPartsService(),
    smartSortPartsService: () => new DefaultSmartSortPartsService(),
    agentRulesService: () => new DefaultAgentRulesService(),
    agentActivityService: () => new AgentActivityService(),

    // 内部行（方案行表「内部行」）：AgentActivityTracker 与 PromptUsageManager——原模块级单例
    // 改常驻内部行，行为与原进程级单例一致；agentActivity 行逐方法转调前者，promptOrchestration
    // 行的 mountSessionDeps 挂到后者（消费方 compactionConditions / promptUsage 行间取同一实例）。
    agentActivityTracker: () => new AgentActivityTracker(),
    promptUsageManager: () => new PromptUsageManager(),

    // 方案行表「新增（公开）」：原 api/service/maintenance/impl/maintenance.service.ts 的模块级
    // 单例 MaintenanceService 改行。常驻行：长任务守卫与取消登记（tracker+registry）跨 install
    // 换代保留，与今天的进程级单例一致——tracker 经常驻行 agentActivityTracker、registry 经
    // 常驻内部行 maintenanceLongTasks（见下方该行注），两件都在 CORE_STICKY_KEYS 名单里。
    maintenanceService: () => new DefaultMaintenanceService(),

    // 方案行表外新增（负责人拍板）：云同步服务行——原两端装配段经 CloudSyncServiceFactory 造
    // （工厂随「不许工厂函数造对象」退役）；kkv / secretStore 条目改类内取值属性，平台对象存储
    // 改经 ObjectStorageRegistry 驱动登记表取（cloudSyncStorage 条目随驱动整改退役）。
    // 非常驻行（flow 的取消登记表随行换代重建，方案常驻名单不含本行）。
    cloudSyncService: () => new DefaultCloudSyncService(),

    // 来自 mountPromptOrchestration（api/factory/tokenizer/mount-prompt-orchestration.ts，
    // 工厂目录退役后先行内联进行体）：方案行表「promptOrchestration 行补成类
    // PromptOrchestration：构造时完成挂载（挂到 prompt 行与内部行 promptTokenUsage 上），
    // 仍是每代一行、取到即挂」，行体只剩 new；两个编排管理器现造与 mountSessionDeps
    // 依赖切片（行间取）收进 PromptOrchestration 构造与类内取值属性（对象装配拍板②）。
    // nm-style: keep-public — 桌面组装根唯一取行位 get('promptOrchestration')（create-desktop-runtime.ts；spec §两端组装根点名「这一行不填契约也没有行体消费它」，漏取要到运行期才红）；行体零消费 + 按名计数不可见。
    promptOrchestration: () => new PromptOrchestration(),

    // 来自 SkspFactory.createCompositeSecretStore / createEnvSecretStore（internal/domain/manager/sksp/sksp-factory.manager.ts）：
    // 闭包对象补成类 CompositeSecretStore（拍板⑥）；db / env 在类内经取值属性取（对象装配拍板②：
    // skspDb 条目、skspEnv 可选条目——桌面按 NM_SKSP_DISABLE_ENV 开关装、安卓恒不装，未装经引擎
    // 容缺读作 undefined，类内分支与原「按有无 env 选用」的行体等价），行体只剩 new
    compositeSecretStore: () => new CompositeSecretStore(),

    // 内部行（构造参数整改线「管理器全部托管」新增）：env 只读密钥库——桌面装 skspEnv
    // 条目的实例经 sksp-startup.createEnvSecretStore 从本行取（该启动函数在 CoreServices.install
    // 之前调，行缓存先于 install 造出的实例随条目存活，EnvSecretStore 无内存状态、读取期才碰 env，行为等价）。
    envSecretStore: () => new EnvSecretStore(),

    // 内部行（manager/{maintenance,template} 域：原对象字面量 / create(conn) 工厂补成类，
    // 行名 = 原对象名小驼峰，同上方 manager/chat 域先例）。行体只剩 new；conn 在各类内经取值
    // 属性取（对象装配拍板②），事务回调内仍用回调给的 tx 现造仓储（repos 内部行落地前的
    // 过渡口径，事务入口迁移六片统一改 this.repos）。
    // 注：api/driver/driver-kit 的 SkspNodeFactory 与其加密件 AesGcm（sksp-crypto.ts，2026-12-14
    // 收口自 internal/domain/manager/sksp/aes-gcm.manager.ts 归位）、    // FileCacheGcTask 不登记行——前两者依赖 node:crypto（进 core-rows 会把 Node 内建拖进手机端
    // Metro 依赖闭包），后者由 bootstrap 装配点现造登记。
    dbMaintenance: () => new DbMaintenance(),
    importDatabaseBackup: () => new ImportDatabaseBackup(),
    skillRegisterGc: () => new SkillRegisterGc(),
    // 三个 GC 维护任务改登记行（项目删除/复制整改 §4）：手动清理链（db-maintenance 的
    // runDatabaseMaintenance）逐个 await 本行的 run 同步执行；写入后不再自动安排。
    blobGcTask: () => new BlobGcTask(),
    versionCleanup: () => new VersionCleanup(),
    checkpointRecordGcTask: () => new CheckpointRecordGcTask(),
    sessionDataPurge: () => new SessionDataPurge(),
    // 软删数据清理体改登记行（项目删除/复制整改 §4）：自动触发点全撤（删除/启动都不再自动清），
    // 手动清理链（db-maintenance 的 runDatabaseMaintenance）经本行显式调 runAll。
    purgeDeletedSoft: () => new PurgeDeletedSoft(),
    sessionWorkspaceInit: () => new SessionWorkspaceInit(),
    sessionWorkspacePush: () => new SessionWorkspacePush(),

    // 内部行（manager 其余域「取值属性只许取件」整改线新增：被别的文件用到的零参管理器类
    // 逐个登记，行名 = 类名小驼峰（Default 前缀剥掉），同上方各域先例）。行体只剩 new；依赖在
    // 各类内经取值属性取（对象装配拍板②）。原「带数据参数现造不在本批」的几个 options 类
    //（VfsZipIoManager({testHook}) 等）与 CompactionOps 已随构造参数整改线登记；仍不登记的：
    // WorkplaceManager(rootPath)（工作区线）、api/driver/driver-kit 的 SkspNodeFactory 与其加密件
    // AesGcm（依赖 node:crypto，进手机端 Metro 依赖闭包）、    // FileCacheGcTask（bootstrap 装配点现造）。
    providerManager: () => new ProviderManager(),
    providerModelManager: () => new ProviderModelManager(),
    cloudSyncConfigManager: () => new CloudSyncConfigManager(),
    cloudSyncFlowManager: () => new CloudSyncFlowManager(),
    manualCompactionManager: () => new ManualCompactionManager(),
    // 常驻行（CORE_STICKY_KEYS）：本行实例字段 registry 是备份导出 / 导入 / 数据清理三个
    // 入口共享的进程级取消登记表（基线 MaintenanceService 模块级单例构造一次永生）——
    // 不进名单的话 install 换代（备份导入 / rebootstrap）重建登记表，在途任务的取消落空。
    maintenanceLongTasks: () => new MaintenanceLongTasks(),
    persistentPreferencesManager: () => new PersistentPreferencesManager(),
    sessionRunUnitManager: () => new SessionRunUnitManager(),
    skillsManager: () => new SkillsManager(),
    smartSortRuleManager: () => new SmartSortRuleManager(),
    templatePullManager: () => new TemplatePullManager(),

    // 内部行（「取值属性只许取件」核心包服务层片新增）：providerModels 服务的取消登记表
    //（在途 fetch 登记 / cancelPull 命中同一份；AbortRegistry 零参类）——服务内部用的
    // 有状态对象成为内部行。非常驻行：providerModels 行一代一份 → 原实例内 memo 一代一份，
    // 行缓存同代语义一致。
    abortRegistry: () => new AbortRegistry(),

    // 内部行：连接绑定的 SQL 模板对象——总容器取 conn 条目造；事务范围容器按 openScoped 的 fromConnection 标记造绑事务连接的实例；仓储行的模板分支从这里取。
    tdbcTemplate: tdbcTemplateRow,

    // 内部行（方案红线「管理器不碰连接」，事务入口迁移六片）：事务入口 RepositoryManager
    //（项目删除方案 §1 定稿写法，构造改对象装配拍板②的零参取值属性形态）——管理器开事务
    // 经 execute / executeForResult，事务外取仓储经 get；事务回调里只许用回调给的 tx 取件，
    // 事务外那套取件口记下造它时的连接，换代后 get 发现连接换了整批重造。
    repositoryManager: () => new RepositoryManager(),

    // 内部行（「管理器不碰连接守卫」拍板⑨清偿线）：manager 树内现造仓储 / 取连接的依赖
    // 收进登记表行（行体在 registry 树，不属守卫扫描面）。行名 = 类名小驼峰；带依赖的
    // 行体经 CoreContainer 行间取当代条目（与 vfs 行先例同款）。
    // agent 定义文件仓储链：revision-aware VFS（user source）+ 文件仓储——agentRegistry
    // 行的读写下层（原 agent-registry.manager 的 repository() 每次现造收进行）。函数行
    //（行缓存造实例的函数，每次调用现造，与原语义一致；行体只造闭包，conn 没装的
    // 测试代 T-R6 逐行构造也不触发链构造）。FileAgentDefinitionRepository 构造零参，
    // VFS 依赖在类内经取值属性取 vfs 行（ vfs 行实例缺省 user source，与原嵌装配一致）。
    fileAgentDefinitionRepository: () => () => new FileAgentDefinitionRepository(),
    // kkv 模型建议仓储：providers 行的模型建议读写下层（原 provider.manager 的 suggestions() 现造收进行）。
    kkvModelSuggestionRepository: () => new KkvModelSuggestionRepository(),
    // 工作区指针状态：providerModels 行 setCurrentModelId 的指针下层（spec §56 点名行名 persistentState，
    // 原 provider-model.manager 的 state() 现造收进行）。
    persistentStateRepository: () => new PersistentStateRepository(),
    // KKV 存储访问管理器（kkv 行实现宿主；服务层不碰存储守卫清偿：仓储触碰收进本层，服务逐方法转调）。
    kkvManager: () => new KkvManager(),
    // Session run state 持久访问管理器（session-run-state 行实现宿主；同上清偿）。
    sessionRunStateManager: () => new SessionRunStateManager(),
    // 压缩条件存储（compaction-conditions 服务行的 store() 现造收进行；构造参数整改后行体只剩 new，kkv 在类内经取值属性取）。
    compactionConditionsStore: () => new DefaultCompactionConditionsStore(),
    // workplace 评估链 L1 缓存槽：一行一代，install 换代清行缓存即冷缓存——与原模块级
    // WeakMap<TdbcConnection,…> 以连接为键、rebootstrap 天然冷缓存语义一致
    //（原 workplace-view-cache 的 ensureEntry 方法体内取 conn 收进行体）。
    workplaceViewCacheSlot: () => new WorkplaceViewCacheSlot(),

    // 内部行（构造参数整改线新增：manager 树内被别的文件 new 的管理器类逐个托管，行名 =
    // 类名小驼峰，行体 () => new 类()——「管理器全部托管」负责人 2026-12-12 定稿）。构造
    // 函数清空：依赖改各类内取值属性；调用那一刻才知道的值（会话对象、工具注册表、事务
    // 通道、允许路径清单等）由调用方逐方法上传（见各类头注释与 restore-path 等行注）。
    agentRunner: () => new DefaultAgentRunner(),
    toolRegistry: () => new ToolRegistry(),
    toolRunner: () => new ToolRunner<BuiltinToolContext>(),
    attachmentHydrator: () => new AttachmentHydrator(),
    restorePathOps: () => new RestorePathOps(),
    characterCardImportManager: () => new CharacterCardImportManager(),
    vfsBatchIoManager: () => new VfsBatchIoManager(),
    vfsZipIoManager: () => new VfsZipIoManager(),
    compactionOps: () => new CompactionOps(),
    // CoordinatedWrite（manager/common/coordinated-write.manager）：跨资源写协调器是「每次
    // 操作一个实例」的行——steps 集合是实例态，注册的一套步骤随 run 一次消费，不能像普通行
    // 那样一代缓存一份，行体写「返回造实例的函数」（函数行，同上方 fileAgentDefinitionRepository
    // 行口径：行缓存造实例的函数，每次调用现造，与原语义一致）。provider create/edit/delete、
    // 消息楼层补偿、agent turn append+capture 三处补偿回滚链经 CoreContainer.get 取此函数按
    // 操作现造，manager/{chat,provider} 不直引 manager/common 类（方向守卫 R3，同 vfsTreeManager
    // 行注先例）。
    coordinatedWrite: () => () => new CoordinatedWrite(),
};
