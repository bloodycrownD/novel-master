/**
 * 核心包登记表的装配集合类型（`CoreSet = CoreEntries ∪ CoreContainerRows ∪ CoreRows`）：条目由两端
 * 组装根 `install` 时给，行由 core-rows.ts 的行体在 `get` 时才造。行名与类型照
 * di 方案行表逐字一致（core-services.ts / index.ts 只认这里的名字）。本文件只有
 * 类型，不含运行时逻辑。
 *
 * @module api/registry/core-set.port
 */

import type { SimpleEventBus } from "@/api/common/events.js";
import type { KkvService } from "@/api/common/kkv.js";
import type { AgentStreamRegistryImpl } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import type { AgentTurnService } from "@/api/service/agent/port/agent-turn.port.js";
import type { AgentRegistryService } from "@/api/service/agent/port/agent-registry.port.js";
import type { SqliteProjectRepository } from "@/internal/domain/repo/project/impl/sqlite-project.repository.js";
import type { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import type { SqliteSessionRunStateRepository } from "@/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";
import type { SqliteSkillRegisterRepository } from "@/internal/domain/repo/skills/impl/sqlite-skill-register.repository.js";
import type { AgentRulesService, AgentActivityService } from "@/api/service/agent/port/agent-parts.port.js";
import type { AgentRunLifecycleService } from "@/api/service/agent/port/agent-run-lifecycle.port.js";
import type { AgentActivityTracker } from "@/internal/domain/manager/agent/agent-activity-tracker.manager.js";
import type { MessageTranscriptEffectsService } from "@/api/service/chat/port/message-transcript-effects.port.js";
import type { UserVfsTurnService } from "@/api/service/chat/port/user-vfs-turn.port.js";
import type { MessageRuntimeService, SessionRuntimeService } from "@/api/service/chat/port/runtime-slice.port.js";
import type { ProjectService } from "@/api/service/project/port/project.port.js";
import type { UsageStatsService } from "@/api/service/chat/port/usage-stats.port.js";
import type { AnnotateDraftService } from "@/api/service/chat/port/annotate-draft.port.js";
import type { ChatAttachmentScanService } from "@/api/service/chat/port/composer-scan.port.js";
import type { ChatPresentationService } from "@/api/service/chat/port/presentation.port.js";
import type { ChatPartsService } from "@/api/service/chat/port/chat-parts.port.js";
import type { ChatAnnotateDraftStoreImpl } from "@/internal/domain/manager/chat/chat-annotate-draft-store.manager.js";
import type { ProjectManager } from "@/internal/domain/manager/project/project.manager.js";
import type { MessageDeletionChain } from "@/internal/domain/manager/chat/message-deletion-chain.manager.js";
import type { ComposerSendScan } from "@/internal/domain/manager/chat/composer-send-scan.manager.js";
import type { ForkCopySeeder } from "@/internal/domain/manager/chat/fork-copy-seeder.manager.js";
import type { UserVfsTurnOps } from "@/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";
import type { PromptAssembler } from "@/internal/domain/manager/chat/prompt-assembler.manager.js";
import type { PromptUsageManager } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import type { PreviewThinkingContext } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import type { SessionCopyOps } from "@/internal/domain/manager/chat/session-copy-machine.manager.js";
import type { DefaultMessageManager } from "@/internal/domain/manager/chat/message.manager.js";
import type { DefaultSessionManager } from "@/internal/domain/manager/chat/session.manager.js";
import type { MessageTranscriptEffectsManager } from "@/internal/domain/manager/chat/message-transcript-effects.manager.js";
import type { UsageStatsAggregator } from "@/internal/domain/manager/chat/usage-stats.manager.js";
import type { UserVfsTurnManager } from "@/internal/domain/manager/chat/user-vfs-turn.manager.js";
import type { PromptPreviewManager } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import type { SessionPromptInputManager } from "@/internal/domain/manager/chat/session-prompt-input.manager.js";
import type { RollbackWithDraftManager } from "@/internal/domain/manager/chat/rollback-with-draft.manager.js";
import type { MessageFloorOps } from "@/internal/domain/manager/chat/message-floor-compensation.manager.js";
import type { MessageForkOps } from "@/internal/domain/manager/chat/message-fork.manager.js";
import type { ChatLinkRouter } from "@/internal/domain/manager/chat/chat-link-route.manager.js";
import type { BackfillRunner } from "@/internal/domain/manager/message-checkpoint/backfill-runner.manager.js";
import type { RollbackFlow } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import type { AgentRunShared } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import type { AgentProjectResolver } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type { AgentTools } from "@/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import type { SavedModelUuid } from "@/internal/domain/manager/provider/assert-saved-model-uuid.manager.js";
import type { DefaultSavedModelSettings } from "@/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import type { ProviderApiKey } from "@/internal/domain/manager/provider/resolve-provider-api-key.manager.js";
import type { LlmProtocol } from "@/internal/domain/manager/provider/infer-llm-protocol-from-model-id.manager.js";
import type { DynamicMacrosExpansion } from "@/internal/domain/manager/prompt/expand-dynamic-macros.manager.js";
import type { LlmExport } from "@/internal/domain/manager/prompt/normalize-for-llm-export.manager.js";
import type { OrphanToolResults } from "@/internal/domain/manager/prompt/normalize-orphan-tool-results-for-llm.manager.js";
import type { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import type { ChatTokenEstimateMemo } from "@/internal/domain/manager/tokenizer/chat-token-estimate-memo.manager.js";
import type { PromptLlmInputCount } from "@/internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";
import type { PromptUsageApprox } from "@/internal/domain/manager/tokenizer/prompt-usage-approx.manager.js";
import type { PromptWholeCache } from "@/internal/domain/manager/tokenizer/prompt-whole-cache.manager.js";
import type { TokenChunkCache } from "@/internal/domain/manager/tokenizer/token-chunk-cache.manager.js";
import type { SessionApiPromptTokenCache } from "@/internal/domain/manager/tokenizer/session-api-prompt-token-cache.manager.js";
import type { CheckpointCapture } from "@/internal/domain/manager/message-checkpoint/checkpoint-capture.manager.js";
import type { MissingRevisions } from "@/internal/domain/manager/message-checkpoint/detect-missing-revisions.manager.js";
import type { RollbackTargetTree } from "@/internal/domain/manager/message-checkpoint/resolve-target-tree.manager.js";
import type { TruncateTail } from "@/internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.js";
import type { BackfillMissingRevision } from "@/internal/domain/manager/message-checkpoint/backfill-missing-revision.manager.js";
import type { DirectoryChain } from "@/internal/domain/manager/message-checkpoint/ensure-directory-chain.manager.js";
import type { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import type { BlobGcTask } from "@/internal/domain/manager/maintenance/blob-gc.manager.js";
import type { CheckpointRecordGcTask } from "@/internal/domain/manager/maintenance/checkpoint-record-gc.manager.js";
import type { DbMaintenance } from "@/internal/domain/manager/maintenance/db-maintenance.manager.js";
import type { DatabaseBackupExport } from "@/internal/domain/manager/maintenance/export-database-backup.manager.js";
import type { ImportDatabaseBackup } from "@/internal/domain/manager/maintenance/import-database-backup.manager.js";
import type { SkillRegisterGc } from "@/internal/domain/manager/maintenance/skill-register-gc.manager.js";
import type { VersionCleanupTask } from "@/internal/domain/manager/maintenance/version-cleanup.manager.js";
import type { PurgeDeletedSoft, SessionDataPurge } from "@/internal/domain/manager/maintenance/purge-deleted.manager.js";
import type { SessionWorkspaceInit } from "@/internal/domain/manager/template/initialize-session-workspace.manager.js";
import type { SessionWorkspacePush } from "@/internal/domain/manager/template/push-session-workspace.manager.js";
import type { CoordinatedWrite } from "@/internal/domain/manager/common/coordinated-write.manager.js";
import type { CompactionConditionsService } from "@/api/service/compaction-conditions/port/conditions.service.port.js";
import type { CompactionRunService } from "@/api/service/compaction-conditions/port/compaction-run.port.js";
import type { McpRuntimeSeams } from "@/api/model/mcp/mcp-runtime.js";
import type { SessionKkvPort } from "@/api/common/session-kkv.js";
import type { SessionFsServiceOptions } from "@/api/model/session/session-fs-options.js";
import type { FileHistoryView } from "@/api/service/vfs/impl/file-history-view.service.js";
import type { DefaultVfsIoService } from "@/api/service/vfs/impl/vfs-io.service.js";
import type { VfsPartsService } from "@/api/service/vfs/port/vfs-parts.port.js";
import type { WorkplaceOpsService } from "@/api/service/workplace/port/workplace-ops.port.js";
import type { MaintenanceService } from "@/api/service/maintenance/port/maintenance.port.js";
import type { CloudSyncService } from "@/api/service/cloud-sync/port/cloud-sync.port.js";
import type { SkillService } from "@/api/service/skills/port/skill.port.js";
import type { DefaultWorkplaceService } from "@/api/service/workplace/impl/workplace.service.js";
import type { ModelRequestService } from "@/api/service/provider/port/model-request.port.js";
import type { ModelRetryPolicyService } from "@/api/service/provider/port/model-retry-policy.port.js";
import type { ProviderModelService } from "@/api/service/provider/port/provider-model.port.js";
import type { ProviderService } from "@/api/service/provider/port/provider.port.js";
import type { PersistentPreferences } from "@/api/service/persistent-preferences/port/persistent-preferences.port.js";
import type { PersistentStateService } from "@/api/service/persistent-state/port/persistent-state.port.js";
import type { MessageRollbackService, SessionFsService } from "@/api/service/session-fs/port/session-fs.port.js";
import type { SearchConfigService } from "@/api/service/search/port/search-config.port.js";
import type { SearchPartsService } from "@/api/service/search/port/search-parts.port.js";
import type { SessionRunStateService } from "@/api/service/session-run-state/port/session-run-state.port.js";
import type { SmartSortRuleService } from "@/api/service/smart-sort-rule/port/smart-sort-rule.port.js";
import type { SmartSortPartsService } from "@/api/service/smart-sort-rule/port/smart-sort-parts.port.js";
import type { MessageCheckpointService } from "@/api/service/message-checkpoint/port/message-checkpoint.port.js";
import type { PromptUsageService } from "@/api/service/tokenizer/port/prompt-usage.port.js";
import type { PromptAssembleService } from "@/api/service/prompt/port/prompt-assemble.port.js";
import type { DefaultPromptService } from "@/api/service/prompt/impl/prompt.service.js";
import type { PromptOrchestration } from "@/api/service/prompt/impl/prompt-orchestration.service.js";
import type { DefaultLlmProtocolService } from "@/api/service/llm-protocol/impl/llm-protocol.service.js";
import type { OpenAiProtocolService } from "@/api/service/llm-protocol/impl/openai/openai-protocol.service.js";
import type { AnthropicProtocolService } from "@/api/service/llm-protocol/impl/anthropic/anthropic-protocol.service.js";
import type { GeminiProtocolService } from "@/api/service/llm-protocol/impl/gemini/gemini-protocol.service.js";
import type { SecretStore } from "@/api/driver/sksp.js";
import type { AbortRegistryPort } from "@/internal/domain/component/abort/abort-registry.js";
import type { EnvSecretStore, EnvSecretStoreLike } from "@/internal/domain/manager/sksp/sksp-factory.manager.js";
import type { McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { RepositoryManagerPort } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import type { AgentDefinitionPort } from "@/internal/domain/repo/agent/port/agent-definition.port.js";
import type { ModelSuggestionPort } from "@/internal/domain/repo/provider/port/model-suggestion.port.js";
import type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";
import type { ProviderTableBackupManager } from "@/internal/domain/manager/db-backup/provider-table-backup.manager.js";
import type { RevisionAwareVfsManager } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { VfsTreeCopyManager } from "@/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import type { WriteWithRevision } from "@/internal/domain/manager/vfs/write-with-revision.manager.js";
import type { ParentDirs } from "@/internal/domain/manager/vfs/ensure-parent-dirs.manager.js";
import type { ImportDirRuleEnsurer } from "@/internal/domain/manager/vfs/ensure-import-dir-rules.manager.js";
import type { LiveHeadRevisionSeedManager } from "@/internal/domain/manager/vfs/live-head-revision-seed.manager.js";
import type { VfsMoveManager } from "@/internal/domain/manager/vfs/vfs-move.manager.js";
import type { DefaultMcpConfigService } from "@/internal/domain/manager/mcp/mcp-config.manager.js";
import type { DefaultAgentRunner } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { ToolRegistry } from "@/internal/domain/manager/tool/tool-registry.manager.js";
import type { ToolRunner } from "@/internal/domain/manager/tool/tool-runner.manager.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { AttachmentHydrator } from "@/internal/domain/manager/chat/attachment-hydrator.manager.js";
import type { BackfillBaselineOps } from "@/internal/domain/manager/message-checkpoint/backfill-baseline-checkpoints.manager.js";
import type { RestorePathOps } from "@/internal/domain/manager/message-checkpoint/restore-path.manager.js";
import type { ReviveDeletedEntryOps } from "@/internal/domain/manager/message-checkpoint/revive-deleted-entry.manager.js";
import type { CharacterCardImportManager } from "@/internal/domain/manager/vfs/character-card-import.manager.js";
import type { VfsBatchIoManager } from "@/internal/domain/manager/vfs/vfs-batch-io.manager.js";
import type { VfsZipIoManager } from "@/internal/domain/manager/vfs/vfs-zip-io.manager.js";
import type { CompactionOps } from "@/internal/domain/manager/compaction-conditions/run-compaction.manager.js";
import type { VfsIoTestHook } from "@/internal/domain/manager/vfs/vfs-io-test-hook.manager.js";
import type { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";
import type { WorkplaceViewCacheSlot } from "@/internal/domain/manager/workplace/workplace-view-cache.manager.js";
import type { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import type { ProviderModelManager } from "@/internal/domain/manager/provider/provider-model.manager.js";
import type { CloudSyncConfigManager } from "@/internal/domain/manager/cloud-sync/cloud-sync-config.manager.js";
import type { CloudSyncFlowManager } from "@/internal/domain/manager/cloud-sync/cloud-sync-flow.manager.js";
import type { ManualCompactionManager } from "@/internal/domain/manager/compaction-conditions/manual-compaction.manager.js";
import type { MaintenanceLongTasks } from "@/internal/domain/manager/maintenance/maintenance-long-tasks.manager.js";
import type { PersistentPreferencesManager } from "@/internal/domain/manager/persistent-preferences/persistent-preferences.manager.js";
import type { SessionRunUnitManager } from "@/internal/domain/manager/session-run-state/session-run-unit.manager.js";
import type { SessionRunStateManager } from "@/internal/domain/manager/session-run-state/session-run-state.manager.js";
import type { KkvManager } from "@/internal/domain/manager/kkv/kkv.manager.js";
import type { DefaultCompactionConditionsStore } from "@/internal/domain/repo/compaction-conditions/impl/compaction-conditions-store.repository.js";
import type { SkillsManager } from "@/internal/domain/manager/skills/skills.manager.js";
import type { SmartSortRuleManager } from "@/internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.js";
import type { DefaultTemplatePullService } from "@/internal/domain/manager/template/template-pull.manager.js";

/** 条目（两端组装根 `install` 时给）：可选条目（标注 ?）没装时读作 undefined，由行体按有无选用；其余条目没装是装配错误。 */
export interface CoreEntries {
    readonly conn: TdbcConnection;
    readonly eventBus: SimpleEventBus;
    /** MCP 单请求预算（毫秒）→ 请求函数的适配构造（桌面传常函数、移动按预算选建原生 request）。 */
    readonly requestFnFor: (timeoutMs: number) => McpRequestFn;
    /** 消息列表行解析的片间让步；缺省 = repository 直通同步 map（与现状逐字节等价）。 */
    readonly yieldFn?: () => Promise<void>;
    /** 密钥库底层的平台库（SKSP driver createStore 产物）。 */
    readonly skspDb: SecretStore;
    /** 环境密钥库来源（可选）：桌面按 NM_SKSP_DISABLE_ENV 开关装，安卓恒不装。 */
    readonly skspEnv?: EnvSecretStoreLike;
    /** session-fs 回滚链装配项（两端原样传：桌面不装；手机生产装 {yieldFn}，开发版再加 probe）。 */
    readonly sessionFsOptions?: SessionFsServiceOptions;
    /** agentTurn 的两个可选依赖（可选）：桌面装 {secretStore, streamRegistry}，手机不装。 */
    readonly agentTurnExtras?: { readonly secretStore: SecretStore; readonly streamRegistry: AgentStreamRegistryImpl };
    /** VFS 导入链测试缝（可选条目，构造参数整改）：生产不装 = undefined；测试经 register 注入（zip / 批量 / 角色卡三管理器共用一个 VfsIoTestHook，各类按自身 Pick 切片消费）。 */
    readonly vfsIoTestHook?: VfsIoTestHook;
    /** VFS 导入完成后的 baseline 回填开关（可选条目，构造参数整改）：生产不装 = 缺省开启。 */
    readonly vfsIoBackfillBaseline?: boolean;
}

/** 行（get 时才造、造过缓存）：行体见 core-rows.ts，一行一个对象，来源工厂见各行体上注。两端应用只能取到这里列出的行。 */
export interface CoreRows {
    readonly kkv: KkvService;
    readonly preferences: PersistentPreferences;
    readonly state: PersistentStateService;
    readonly smartSortRule: SmartSortRuleService;
    readonly searchConfig: SearchConfigService;
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly modelRequests: ModelRequestService;
    /** providerBundle 行删除后的真行（方案行表「由转取行变成真行」；retryPolicy 同批并入）。 */
    readonly retryPolicy: ModelRetryPolicyService;
    readonly mcp: McpRuntimeSeams;
    readonly compactionConditions: CompactionConditionsService;
    readonly compactionRun: CompactionRunService;
    readonly agentRegistry: AgentRegistryService;
    readonly agentStreamRegistry: AgentStreamRegistryImpl;
    readonly agentTurn: AgentTurnService;
    /** Agent run 生命周期判定（常驻公开行：原模块级单例 DefaultAgentRunLifecycleService，判定无状态；桌面 renderer 经 @shared/logic/agent 转出取用——复核整改由内部行升公开行，主代理裁决）。 */
    readonly runLifecycle: AgentRunLifecycleService;
    readonly projects: ProjectService;
    readonly sessions: SessionRuntimeService;
    readonly messages: MessageRuntimeService;
    readonly usageStats: UsageStatsService;
    /** 常驻行（CORE_STICKY_KEYS）：今天以模块级单例存在的对象，install 换代不清缓存。 */
    readonly annotateDraft: AnnotateDraftService;
    readonly chatParts: ChatPartsService;
    readonly chatAttachmentScan: ChatAttachmentScanService;
    readonly chatPresentation: ChatPresentationService;
    readonly messageTranscriptEffects: MessageTranscriptEffectsService;
    readonly userVfsTurn: UserVfsTurnService;
    readonly messageCheckpoint: MessageCheckpointService;
    readonly messageRollback: MessageRollbackService;
    readonly sessionFs: SessionFsService;
    readonly sessionRunState: SessionRunStateService;
    /** 现状每次现造：行缓存的是「造的函数」，两次调用返回不同实例（同 vfsIo 口径）；inner 单树管理器经取值属性取内部行 vfsManager。 */
    readonly vfs: () => RevisionAwareVfsManager;
    /** 构造参数整改后行体拍平（原「每次现造」函数行随构造 options 退役取消）：服务无内存状态，缓存一代一份行为等价。 */
    readonly vfsIo: DefaultVfsIoService;
    /** 文件历史绑定面：conn 在 FileHistoryView 内经取值属性取当代连接，方法即 FileHistory 同一函数。 */
    readonly fileHistory: FileHistoryView;
    readonly skills: SkillService;
    /** 无参真行（负责人追加定稿「不做按参数现造的行」）：rootPath 是每个用到它的方法的首个参数，调用方逐方法上传。类型按产物写门面类：WorkplaceService 接口含 listDirRules / renderFileTree 两个只有管理器才有的成员，门面类有意不实现（与桌面契约字段同款）。 */
    readonly workplace: DefaultWorkplaceService;
    /** 内部行：WorkplaceManager（核心内部链直用管理器，不走应用侧门面）。非常驻行（一行一代）。 */
    readonly workplaceManager: WorkplaceManager;
    /** 常驻行（CORE_STICKY_KEYS）：原 workplace-ops / vfs-parts / maintenance 三处模块级单例改行。 */
    readonly vfsParts: VfsPartsService;
    readonly workplaceOps: WorkplaceOpsService;
    readonly maintenance: MaintenanceService;
    /** 云同步服务（负责人拍板新增行：原两端装配段经 CloudSyncServiceFactory 造，工厂退役）。 */
    readonly cloudSync: CloudSyncService;
    readonly promptUsage: PromptUsageService;
    /** 方案行表「新增（公开）」：api/service/{agent,search,smart-sort-rule,prompt}/impl 的模块级单例改行；常驻行（CORE_STICKY_KEYS），行为与原进程级单例一致。 */
    /** 类型按产物写实现类：mountOrchestration 装配接缝在类上（同 fileHistory 行先例），消费面满足 PromptService 端口。 */
    readonly prompt: DefaultPromptService;
    readonly promptAssemble: PromptAssembleService;
    readonly searchParts: SearchPartsService;
    readonly smartSortParts: SmartSortPartsService;
    readonly agentRules: AgentRulesService;
    readonly agentActivity: AgentActivityService;
    /** 行体构造即挂载（挂 prompt 行与内部行 promptTokenUsage），缓存保证一代只挂一次。 */
    readonly promptOrchestration: PromptOrchestration;
    readonly secretStore: SecretStore;
}

/**
 * 内部行：只给核心包行表里的其他行用，应用取不到（CoreServices 的取件口不认这些名字，
 * 见 core-services.ts）。
 */
export interface CoreContainerRows {
    /** 内部会话键值服务（类 SqliteSessionKkv，端口适配器；应用取不到）。 */
    readonly sessionKkv: SessionKkvPort;
    /** 批注草稿进程内 store（常驻内部行：状态与监听器集合跨 install 换代保留）。类型写实现类 ChatAnnotateDraftStoreImpl（类名带 Impl 后缀避开存储名单守卫）。 */
    readonly chatAnnotateDraftStore: ChatAnnotateDraftStoreImpl;
    /** 压缩执行服务（常驻内部行：原模块级单例 DefaultCompactionRunService，两参 runCompaction 兼容面）。 */
    readonly compactionRunDefault: CompactionRunService;
    /** Agent 运行活动计数 tracker（常驻内部行：引用计数与订阅者集合跨 install 换代保留；agentActivity 行与 maintenance 守卫经它取同一实例）。 */
    readonly agentActivityTracker: AgentActivityTracker;
    /** 会话 prompt token 用量编排（常驻内部行：原模块级单例 PromptTokenUsage；promptOrchestration 行的 mountSessionDeps 挂载目标）。 */
    readonly promptTokenUsage: PromptUsageManager;
    /** 项目事务与复制链（原 ProjectLifecycle 静态对象补成类 ProjectManager）。 */
    readonly projectManager: ProjectManager;
    /** 项目复制在途防重（常驻行）：同一项目在途时再复制返回 PROJECT_BUSY_COPYING。 */
    /** 项目 / 会话 / 会话运行态 / 技能登记四个仓储各一行（仓储行试点：与管理器同一套取件写法，事务里按行名取到绑事务连接的实例）。 */
    readonly projectRepository: SqliteProjectRepository;
    readonly sessionRepository: SqliteSessionRepository;
    readonly sessionRunStateRepository: SqliteSessionRunStateRepository;
    readonly skillRegisterRepository: SqliteSkillRegisterRepository;
    /** 消息删除链事务体（原 MessageDeletionChain 静态对象补成类）。 */
    readonly messageDeletionChain: MessageDeletionChain;
    /** 发送链区间扫描编排（原 ComposerSendScan 静态对象补成类）。 */
    readonly composerSendScan: ComposerSendScan;
    /** fork / 异步复制共用播种入口（原 ForkCopySeeder 静态对象补成类）。 */
    readonly forkCopySeeder: ForkCopySeeder;
    /** UI VFS turn op 构建器集合（原 UserVfsTurnOps 对象字面量补成类）。 */
    readonly userVfsTurnOps: UserVfsTurnOps;
    /** 用户消息附件拼装入口（原 PromptAssembler 静态对象补成类）。 */
    readonly promptAssembler: PromptAssembler;
    /** 预览思考上下文解析（原 PreviewThinkingContext 静态对象补成类）。 */
    readonly previewThinkingContext: PreviewThinkingContext;
    /** 会话异步复制状态机（原 createSessionCopyOps 闭包工厂补成类；单飞槽一代一套）。 */
    readonly sessionCopyOps: SessionCopyOps;
    // —— 以下为 manager/chat 域「取值属性只许取件」片新增：被别的文件用到的管理器类逐个登记，
    // 行名 = 类名的小驼峰（Default 前缀按 DefaultPersistentState → persistentState 先例去除）——
    /** 消息管理器（MessageService 沉没宿主；messageRuntime / message 服务门面与 MessageFloorOps 共用）。 */
    readonly messageManager: DefaultMessageManager;
    /** 会话管理器（SessionService 沉没宿主；sessionRuntime / session 服务门面与 agentRegistry 共用）。 */
    readonly sessionManager: DefaultSessionManager;
    /** 消息 tail 截断 / 置位的统一副作用管理器（messageTranscriptEffects 行薄转调的本体）。 */
    readonly messageTranscriptEffectsManager: MessageTranscriptEffectsManager;
    /** Usage stats 聚合器（usageStats 行统计读口的聚合本体）。 */
    readonly usageStatsAggregator: UsageStatsAggregator;
    /** 用户 VFS turn 管理器（userVfsTurn 行的编排本体）。 */
    readonly userVfsTurnManager: UserVfsTurnManager;
    /** 真实提示词预览编排管理器（prompt / promptOrchestration 行的消费本体）。 */
    readonly promptPreviewManager: PromptPreviewManager;
    /** 会话提示词输入组装管理器（prompt / promptOrchestration 行与 promptPreviewManager 共用）。 */
    readonly sessionPromptInputManager: SessionPromptInputManager;
    /** 回滚 + 批注草稿处理合并管理器（sessionFs 行回滚链的编排本体）。 */
    readonly rollbackWithDraftManager: RollbackWithDraftManager;
    /** 消息置位楼层 ops（messageTranscriptEffectsManager 的 hide/show 补偿编排）。 */
    readonly messageFloorOps: MessageFloorOps;
    /** 会话分叉状态机（DefaultMessageManager.fork 的收口本体）。 */
    readonly messageForkOps: MessageForkOps;
    /** R9 聊天链接点击意图三步编排（chatParts 行的路由本体）。 */
    readonly chatLinkRouter: ChatLinkRouter;
    // —— 以下为 manager/{agent,provider,prompt,tokenizer} 域装配线新增（同上先例：原静态对象 / 对象字面量补成类，行名 = 原对象名小驼峰）——
    /** Agent run 共享 resolve 语义（原 AgentRunShared 对象字面量补成类）。 */
    readonly agentRunShared: AgentRunShared;
    /** 项目域 Agent 解析入口（原 AgentProjectResolver 对象字面量补成类）。 */
    readonly agentProjectResolver: AgentProjectResolver;
    /** Agent 工具策略过滤（原 AgentTools 对象字面量补成类）。 */
    readonly agentTools: AgentTools;
    /** saved model UUID 校验（原 SavedModelUuid 对象字面量补成类）。 */
    readonly savedModelUuid: SavedModelUuid;
    /** 新建/回填默认 per-model 设置（原 DefaultSavedModelSettings 对象字面量补成类）。 */
    readonly defaultSavedModelSettings: DefaultSavedModelSettings;
    /** 数据库导出（checkpoint → 拷贝 → 清除服务商三表；原 DatabaseBackupExport 对象字面量补成类）。 */
    readonly databaseBackupExport: DatabaseBackupExport;
    /** 服务商三表备份快照读写编排管理器（dump(conn) / scrub(conn) / ATTACH 副本清空 scrubInDatabase(conn,…) / 单事务 restore(conn,…)；连接是调用时才知道的值，各方法首参收）。 */
    readonly providerTableBackupManager: ProviderTableBackupManager;
    /** provider API key 解析（SKSP 覆盖 + 内置回落；原 ProviderApiKey 对象字面量补成类）。 */
    readonly providerApiKey: ProviderApiKey;
    /** 已保存模型 UUID → LLM 协议推断（原 LlmProtocol 对象字面量补成类）。 */
    readonly llmProtocol: LlmProtocol;
    /** dynamic 区宏实时展开（原 DynamicMacrosExpansion 对象字面量补成类）。 */
    readonly dynamicMacrosExpansion: DynamicMacrosExpansion;
    /** LLM export 区内 merge（原 LlmExport 对象字面量补成类）。 */
    readonly llmExport: LlmExport;
    /** 孤儿 tool_result / tool_use 归一化（原 OrphanToolResults 对象字面量补成类）。 */
    readonly orphanToolResults: OrphanToolResults;
    /** 提示词组装绑定面（原 PromptBuilder 对象字面量补成类，方法转调同文件模块级本体函数）。 */
    readonly promptBuilder: PromptBuilder;
    /** chip token 读数的进程内记忆（原 ChatTokenEstimateMemo 对象字面量补成类；memo 模块级 holder 跨 install 换代保留，与原进程级缓存一致）。 */
    readonly chatTokenEstimateMemo: ChatTokenEstimateMemo;
    /** prompt token 计数编排（原 PromptLlmInputCount 对象字面量补成类）。 */
    readonly promptLlmInputCount: PromptLlmInputCount;
    /** token 读口近似链（原 PromptUsageApprox 对象字面量补成类）。 */
    readonly promptUsageApprox: PromptUsageApprox;
    /** L1 会话级整串 prompt 计数缓存（message-token-cache 第一层；自 repo 缓存仓储归位成管理器）。 */
    readonly promptWholeCache: PromptWholeCache;
    /** L2 块 token 平面缓存（message-token-cache 第二层，进程内跨会话共享一份）。 */
    readonly tokenChunkCache: TokenChunkCache;
    /** 会话级 API promptTokens 进程内缓存（按 sessionId 分桶；自 repo 缓存仓储归位成管理器）。 */
    readonly sessionApiPromptTokenCache: SessionApiPromptTokenCache;
    // —— 以下为 manager/message-checkpoint 域（消息检查点线）新增（同上先例：原对象字面量补成类，行名 = 原对象名小驼峰）——
    /** 检查点 capture 事务（原 CheckpointCapture 对象字面量补成类）。 */
    readonly checkpointCapture: CheckpointCapture;
    /** 回滚前缺失 revision 检测（原 MissingRevisions 对象字面量补成类）。 */
    readonly missingRevisions: MissingRevisions;
    /** 回滚 target 树解析（原 RollbackTargetTree 对象字面量补成类）。 */
    readonly rollbackTargetTree: RollbackTargetTree;
    /** 共享 tail 截断事务体（原 TruncateTail 对象字面量补成类）。 */
    readonly truncateTail: TruncateTail;
    /** checkpoint 缺失 revision 回补（原 BackfillMissingRevision 对象字面量补成类）。 */
    readonly backfillMissingRevision: BackfillMissingRevision;
    /** 回滚 restore 前父目录链重建（原 DirectoryChain 对象字面量补成类）。 */
    readonly directoryChain: DirectoryChain;
    /** backfill 三段式编排（messageCheckpoint 行 backfillMissingBaselines 的本体；「取值属性只许取件」片新增）。 */
    readonly backfillRunner: BackfillRunner;
    /** 回滚族操作对象（messageRollback 行 rollbackToMessage 的状态机本体；「取值属性只许取件」片新增）。 */
    readonly rollbackFlow: RollbackFlow;
    /** 会话 workplace 子树的 live file heads 与路径换算（检查点 capture / 回滚恢复共用）。 */
    readonly sessionFiles: SessionFiles;
    /** rollback reconcile 的事务内 VFS（RevisionAwareVfsManager）。行体「返回造实例的函数」（同 vfs 行口径）：构造零参、实例无状态，版本行 source 是写/删方法的方法参数（restore 链的墓碑删除由调用点传 "rollback"）——manager/message-checkpoint 不直接 import manager/vfs 类（方向守卫 R3），实例经本行取。 */
    readonly rollbackVfs: () => RevisionAwareVfsManager;
    /** 单树 VFS 管理器（manager/vfs 域内部行，vfs / rollbackVfs 行的 inner；「管理器全部托管」——生产代码不 new 管理器类，一律经本行取）。 */
    readonly vfsManager: VfsManager;
    /** 单树 VFS 树复制（fork / 会话复制的 workplace 子树前缀拷贝与整前缀删除；同上「管理器全部托管」）。 */
    readonly vfsTreeCopyManager: VfsTreeCopyManager;
    /** 父目录链补建（统一路径模型下逐级建真实目录行；ensure 事务内外双形态）。 */
    readonly parentDirs: ParentDirs;
    /** 写文件 + 全局发号 append revision 的共享写路径（批量 ingest 与 RevisionAwareVfsManager 写路径的本体；事务内形态）。 */
    readonly writeWithRevision: WriteWithRevision;
    /** live head 版本播种（replaceSubtree 链：ZIP / 角色卡 / 项目复制与模板拉取）。 */
    readonly liveHeadRevisionSeedManager: LiveHeadRevisionSeedManager;
    /** VFS 路径移动编排管理器（fs 工具 mv 分支与 workplace 改名编排；行名随调用面既定名 vfsMove，类名 VfsMoveManager）。 */
    readonly vfsMove: VfsMoveManager;
    /** 导入目录规则补行编排（角色卡 / ZIP 导入的新增目录统一补默认启用规则行）。 */
    readonly importDirRuleEnsurer: ImportDirRuleEnsurer;
    // —— 以下为 manager/{maintenance,template} 域（运维线）新增（同上先例：原对象字面量 / create(conn) 工厂补成类，行名 = 原对象名小驼峰）——
    /** 数据库维护链：存储统计 + 孤儿行清理 → 缓存 GC → checkpoint → VACUUM（原 DbMaintenance 对象与 create(conn) 工厂补成类；conn 在类内经取值属性取）。 */
    readonly dbMaintenance: DbMaintenance;
    /** 数据库备份导入替换/回滚事务（R10；原 ImportDatabaseBackup 对象字面量补成类，平台依赖是调用方逐次传入的数据形参）。 */
    readonly importDatabaseBackup: ImportDatabaseBackup;
    /** 技能注册表孤儿行清理（原 SkillRegisterGc 对象字面量补成类；dbMaintenance 行的手动链调用）。 */
    readonly skillRegisterGc: SkillRegisterGc;
    /** blob 回收任务（blob-gc；项目删除/复制整改 §4 由 bootstrap 装配点现造改登记行，手动清理链逐个调 run）。 */
    readonly blobGc: BlobGcTask;
    /** 版本清理任务（version-cleanup；同 blobGc 口径改登记行）。 */
    readonly versionCleanup: VersionCleanupTask;
    /** 检查点记录回收任务（checkpoint-record-gc；同 blobGc 口径改登记行）。 */
    readonly checkpointRecordGc: CheckpointRecordGcTask;
    /** 会话数据公共五步清（原 SessionDataPurge 对象字面量补成类；purgeDeletedSoft 与 chat 复制链共用）。 */
    readonly sessionDataPurge: SessionDataPurge;
    /** 软删数据清理体（原 PurgeDeletedTask 退役改登记行，项目删除/复制整改 §4：自动触发点全撤，手动清理链经本行显式调 runAll）。 */
    readonly purgeDeletedSoft: PurgeDeletedSoft;
    /** 会话工作区从 project template 初始化（pull；原 SessionWorkspaceInit 对象字面量补成类）。 */
    readonly sessionWorkspaceInit: SessionWorkspaceInit;
    /** 会话工作区推送回 project 模板（push；原 SessionWorkspacePush 对象字面量补成类）。 */
    readonly sessionWorkspacePush: SessionWorkspacePush;
    // —— 以下为 manager 其余域（云同步 / 压缩 / 运维长任务 / 偏好 / 会话运行态 / 技能 / 智能排序 / 模板 / provider）取值属性整改线新增：被别的文件用到的零参管理器类逐个登记为内部行，行名 = 类名小驼峰（Default 前缀剥掉），行体见 core-rows.ts ——
    /** Provider 配置管理器（providers 行实现宿主；服务薄类与 ProviderModelManager 取同一行实例）。 */
    readonly providerManager: ProviderManager;
    /** 模型选择编排管理器（providerModels 行实现宿主）。 */
    readonly providerModelManager: ProviderModelManager;
    /** 云同步配置读写（kkv / secretStore / 平台存储探针在类内经取值属性取，无内存状态）。 */
    readonly cloudSyncConfigManager: CloudSyncConfigManager;
    /** 云同步流程管理器（syncBusy 互斥与取消登记随行换代重建，与原服务行内 flowInstance ??= 同代一致）。 */
    readonly cloudSyncFlowManager: CloudSyncFlowManager;
    /** 手动压缩执行（manual 成员；原服务行字段直造改行间取）。 */
    readonly manualCompactionManager: ManualCompactionManager;
    /** 维护长任务族（备份导入 / 回填 / 各 GC 的统一编排；原 maintenance 行字段直造改行间取）。 */
    readonly maintenanceLongTasks: MaintenanceLongTasks;
    /** 持久偏好编排管理器（preferences 行实现宿主）。 */
    readonly persistentPreferencesManager: PersistentPreferencesManager;
    /** 会话运行态单元（run 状态落库 + 取消登记的每会话读写口；原 run-agent-turn 内 memo 直造改行间取）。 */
    readonly sessionRunUnitManager: SessionRunUnitManager;
    /** KKV 存储访问管理器（kkv 行实现宿主；服务层不碰存储守卫清偿：仓储触碰收进本层）。 */
    readonly kkvManager: KkvManager;
    /** Session run state 持久访问管理器（session-run-state 行实现宿主；同上清偿）。 */
    readonly sessionRunStateManager: SessionRunStateManager;
    /** 压缩条件存储（compaction-conditions 服务行的 store() 现造收进行）。 */
    readonly compactionConditionsStore: DefaultCompactionConditionsStore;
    /** 技能域管理器（skills 行实现宿主；SkillsService 经 manager 零参现造改行间取）。 */
    readonly skillsManager: SkillsManager;
    /** 智能排序规则管理器（smartSortRule 行实现宿主）。 */
    readonly smartSortRuleManager: SmartSortRuleManager;
    /** 会话模板拉取 / 推送服务（session.manager 的 pull/pushSessionTemplate 本体）。 */
    readonly templatePullService: DefaultTemplatePullService;
    /** providerModels 服务的取消登记表（在途 fetch 登记 / cancelPull 命中同一份；非常驻行，「取值属性只许取件」核心包服务层片新增）。类型写标注端口 AbortRegistryPort（存储名单守卫），实现恒为 AbortRegistry。 */
    readonly providerModelsAbortRegistry: AbortRegistryPort;
    /** MCP 配置服务（mcp 行类 McpRuntime 装配 configService 用；构造参数整改后行体拍平，类型写实现类，同 fileHistory / prompt 行先例）。 */
    readonly mcpConfigServiceFactory: DefaultMcpConfigService;
    // —— 以下为驱动系统整改线新增内部行：大模型协议是核心包里的服务（端口 LlmProtocolService 加
    // 每家一个实现类，底下走 transport 驱动），自 repo/llm/registry 的 Registry 迁来登记；类型写
    // 实现类（同 mcpConfigServiceFactory 行先例），网络传输经取值属性从 TransportRegistry 取 ——
    /** 大模型协议服务分派口（forKind 按 LlmProtocolKind 返回三家的实现行之一）。 */
    readonly llmProtocolService: DefaultLlmProtocolService;
    /** OpenAI 协议实现（请求体映射与流解析跟自家类走）。 */
    readonly openAiProtocolService: OpenAiProtocolService;
    /** Anthropic 协议实现（api-version 与工具名两家专用件跟实现类走）。 */
    readonly anthropicProtocolService: AnthropicProtocolService;
    /** Gemini 协议实现。 */
    readonly geminiProtocolService: GeminiProtocolService;
    // —— 以下为「构造参数整改」线新增内部行：manager 树内被别的文件 new 的管理器类逐个托管
    //（「管理器全部托管」负责人 2026-12-12 定稿），行名 = 类名小驼峰，行体 () => new 类()；
    // 各类构造函数清空，依赖在类内经取值属性取，调用时数据由调用方逐方法上传 ——
    /** Agent 运行器（agent-runner.manager 的 DefaultAgentRunner；每 run 数据 session / toolCtx / includeCompactionOrchestrator 收进 run 的参数 AgentRunOptions）。 */
    readonly agentRunner: DefaultAgentRunner;
    /** 工具登记表管理器（tool-registry.manager 的 ToolRegistry；全局唯一那张表——名字 → 工具实体——住它的取值属性，注册 / 注销 / 按名查 / 列出是对表的方法）。 */
    readonly toolRegistry: ToolRegistry;
    /** 并行工具执行器（tool-runner.manager 的 ToolRunner；按名字从 toolRegistry 那张表查实体，本回合可用名单经 ctx.toolNames 调用时上传）。 */
    readonly toolRunner: ToolRunner<BuiltinToolContext>;
    /** 用户消息附件 hydrate 管理器（chat/attachment-hydrator.manager；一轮 prepare 独占的 runtime / seen / workplaceSeen / budget / skillSnapshot 收进 hydrateMessage 的 round 参数）。 */
    readonly attachmentHydrator: AttachmentHydrator;
    /** 回填族操作对象（message-checkpoint/backfill-baseline-checkpoints.manager；读写通道与会话定位由调用方逐方法上传同一份 BackfillBaselineDeps）。 */
    readonly backfillBaselineOps: BackfillBaselineOps;
    /** 回滚单路径恢复操作对象（message-checkpoint/restore-path.manager；事务通道由 rollback-flow 在事务回调内按 tx 取件组装、逐方法上传）。 */
    readonly restorePathOps: RestorePathOps;
    /** 已删 entry 复活操作对象（message-checkpoint/revive-deleted-entry.manager；同上逐方法上传）。 */
    readonly reviveDeletedEntryOps: ReviveDeletedEntryOps;
    /** 角色卡导入管理器（vfs/character-card-import.manager；测试缝经可选条目 vfsIoTestHook / vfsIoBackfillBaseline 取值属性自取）。 */
    readonly characterCardImportManager: CharacterCardImportManager;
    /** 批量导入协议管理器（vfs/vfs-batch-io.manager；测试缝同上）。 */
    readonly vfsBatchIoManager: VfsBatchIoManager;
    /** ZIP 导入导出管理器（vfs/vfs-zip-io.manager；测试缝同上）。 */
    readonly vfsZipIoManager: VfsZipIoManager;
    /** env 只读密钥库（manager/sksp/sksp-factory.manager 的 EnvSecretStore；「管理器全部托管」——桌面装 skspEnv 条目的实例经 sksp-startup.createEnvSecretStore 从本行取，生产代码不 new 管理器类）。 */
    readonly envSecretStore: EnvSecretStore;
    /** 压缩执行器本体（compaction-conditions/run-compaction.manager 的 CompactionOps；无构造函数零参托管——agent-runner / manual-compaction / compactionRunDefault 行经本行取）。 */
    readonly compactionOps: CompactionOps;
    // —— 以下为「管理器不碰连接守卫」（拍板⑨）清偿线新增：manager 树内现造仓储 / 取连接的依赖收进行，行名 = 类名小驼峰（类型标注端口，同 providerModelsAbortRegistry 口径）——
    /** agent 定义文件仓储链（revision-aware VFS + user source；agentRegistry 行的读写下层）。现状每次现造：行缓存的是「造的函数」（同 vfs 口径）。 */
    readonly fileAgentDefinitionRepository: () => AgentDefinitionPort;
    /** kkv 模型建议仓储（providers 行的模型建议读写下层）。 */
    readonly kkvModelSuggestionRepository: ModelSuggestionPort;
    /** 工作区指针状态（providerModels 行的 setCurrentModelId 指针下层）。 */
    readonly persistentState: PersistentState;
    /** workplace 评估链 L1 缓存槽（一行一代：install 换代清缓存即冷缓存，与原 WeakMap 以连接为键语义一致）。 */
    readonly workplaceViewCache: WorkplaceViewCacheSlot;
    /** 事务入口（方案红线「管理器不碰连接」：管理器开事务经 execute / executeForResult，事务外取仓储经 get；类 RepositoryManager，端口 RepositoryManagerPort）。 */
    readonly repos: RepositoryManagerPort;
    // —— 以下为「构造参数整改」线 · CoordinatedWrite 托管新增（同上「管理器全部托管」口径）：
    // 跨资源写协调器是每次操作一个实例——steps 集合是实例态，注册的一套步骤随 run 一次消费，
    // 不能像普通行那样一代缓存一份，行体写「返回造实例的函数」（同 fileAgentDefinitionRepository
    // 函数行口径）；provider create/edit/delete、消息楼层补偿、agent turn append+capture 三处
    // 补偿回滚链经本行取，manager/{chat,provider} 不直引 manager/common 类（方向守卫 R3）——
    /** 跨资源写协调器（manager/common/coordinated-write.manager 的 CoordinatedWrite；调用点 `CoreContainer.get("coordinatedWrite")()` 按操作现造实例，随后 register / run）。 */
    readonly coordinatedWrite: () => CoordinatedWrite;
}

/** 装配集合：条目 ∪ 内部行 ∪ 行（两端条目行名两两不同，交叉合并即全集）。 */
export type CoreSet = CoreEntries & CoreContainerRows & CoreRows;
