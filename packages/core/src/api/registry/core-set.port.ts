/**
 * 核心包登记表的装配集合类型（`CoreSet = CoreEntries ∪ CoreInternalRows ∪ CoreRows`）：条目由两端
 * 组装根 `install` 时给，行由 core-rows.ts 的行体在 `get` 时才造。行名与类型照
 * di 方案行表逐字一致（core-services.ts / index.ts 只认这里的名字）。本文件只有
 * 类型，不含运行时逻辑。
 *
 * @module api/registry/core-set.port
 */

import type { SimpleEventBus } from "@/api/common/events.js";
import type { AgentStreamRegistryImpl } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import type { AgentTurnService } from "@/api/service/agent/port/agent-turn.port.js";
import type { AgentRegistryService } from "@/api/service/agent/port/agent-registry.port.js";
import type { AgentRulesService, AgentActivityService } from "@/api/service/agent/port/agent-parts.port.js";
import type { AgentRunLifecycleService } from "@/api/service/agent/port/agent-run-lifecycle.port.js";
import type { AgentActivityTracker } from "@/internal/domain/manager/agent/agent-activity-tracker.manager.js";
import type { MessageTranscriptEffectsService } from "@/api/service/chat/port/message-transcript-effects.port.js";
import type { UserVfsTurnService } from "@/api/service/chat/port/user-vfs-turn.port.js";
import type { MessageRuntimeService, SessionRuntimeService } from "@/api/service/chat/port/runtime-slice.port.js";
import type { ProjectService } from "@/api/service/chat/port/project.port.js";
import type { UsageStatsService } from "@/api/service/chat/port/usage-stats.port.js";
import type { AnnotateDraftService } from "@/api/service/chat/port/annotate-draft.port.js";
import type { ChatAttachmentScanService } from "@/api/service/chat/port/composer-scan.port.js";
import type { ChatPresentationService } from "@/api/service/chat/port/presentation.port.js";
import type { ChatPartsService } from "@/api/service/chat/port/chat-parts.port.js";
import type { ChatAnnotateDraftStoreImpl } from "@/internal/domain/manager/chat/chat-annotate-draft-store.manager.js";
import type { ProjectManager } from "@/internal/domain/manager/chat/project-manager.manager.js";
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
import type { DatabaseBackupExport } from "@/internal/domain/manager/provider/export-database-backup.manager.js";
import type { ProviderApiKey } from "@/internal/domain/manager/provider/resolve-provider-api-key.manager.js";
import type { LlmProtocol } from "@/internal/domain/manager/provider/infer-llm-protocol-from-model-id.manager.js";
import type { DynamicMacrosExpansion } from "@/internal/domain/manager/prompt/expand-dynamic-macros.manager.js";
import type { LlmExport } from "@/internal/domain/manager/prompt/normalize-for-llm-export.manager.js";
import type { OrphanToolResults } from "@/internal/domain/manager/prompt/normalize-orphan-tool-results-for-llm.manager.js";
import type { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import type { ChatTokenEstimateMemo } from "@/internal/domain/manager/tokenizer/chat-token-estimate-memo.manager.js";
import type { PromptLlmInputCount } from "@/internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js";
import type { PromptUsageApprox } from "@/internal/domain/manager/tokenizer/prompt-usage-approx.manager.js";
import type { CheckpointCapture } from "@/internal/domain/manager/message-checkpoint/checkpoint-capture.manager.js";
import type { MissingRevisions } from "@/internal/domain/manager/message-checkpoint/detect-missing-revisions.manager.js";
import type { RollbackTargetTree } from "@/internal/domain/manager/message-checkpoint/resolve-target-tree.manager.js";
import type { TruncateTail } from "@/internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.js";
import type { BackfillMissingRevision } from "@/internal/domain/manager/message-checkpoint/backfill-missing-revision.manager.js";
import type { DirectoryChain } from "@/internal/domain/manager/message-checkpoint/ensure-directory-chain.manager.js";
import type { DbMaintenance } from "@/internal/domain/manager/maintenance/db-maintenance.manager.js";
import type { ImportDatabaseBackup } from "@/internal/domain/manager/maintenance/import-database-backup.manager.js";
import type { SkillRegisterGc } from "@/internal/domain/manager/maintenance/skill-register-gc.manager.js";
import type { SessionDataPurge } from "@/internal/domain/manager/maintenance/purge-deleted.manager.js";
import type { SessionWorkspaceInit } from "@/internal/domain/manager/template/initialize-session-workspace.manager.js";
import type { SessionWorkspacePush } from "@/internal/domain/manager/template/push-session-workspace.manager.js";
import type { CompactionConditionsService } from "@/api/service/compaction-conditions/port/conditions.service.port.js";
import type { CompactionRunService } from "@/api/service/compaction-conditions/port/compaction-run.port.js";
import type { KkvService } from "@/api/model/kkv/kkv.js";
import type { McpRuntimeSeams } from "@/api/model/mcp/mcp-runtime.js";
import type { SessionFsServiceOptions } from "@/api/model/session/session-fs-options.js";
import type { FileHistoryView } from "@/api/service/vfs/impl/file-history-view.service.js";
import type { VfsPartsService } from "@/api/service/vfs/port/vfs-parts.port.js";
import type { WorkplaceOpsService } from "@/api/service/workplace/port/workplace-ops.port.js";
import type { MaintenanceService } from "@/api/service/maintenance/port/maintenance.port.js";
import type { CloudSyncService, CloudSyncStorageFactory } from "@/api/service/cloud-sync/port/cloud-sync.port.js";
import type { FamilyRegistryContainer } from "@/internal/domain/manager/tokenizer/family-registry.manager.js";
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
import type { VfsIoService } from "@/api/service/vfs/port/vfs-io.port.js";
import type { SessionKkvPort } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import type { AbortRegistryPort } from "@/internal/domain/component/abort/abort-registry.js";
import type { EnvSecretStoreLike } from "@/internal/domain/manager/sksp/sksp-factory.manager.js";
import type { McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { RepositoryManagerPort, TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import type { AgentDefinitionRepository } from "@/internal/domain/repo/agent/port/agent-definition.port.js";
import type { ModelSuggestionRepository } from "@/internal/domain/repo/provider/port/model-suggestion.port.js";
import type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";
import type { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import type { DefaultMcpConfigService, DefaultMcpConfigServiceDeps } from "@/internal/domain/manager/mcp/mcp-config.manager.js";
import type { WorkplaceViewCacheSlot } from "@/internal/domain/manager/workplace/workplace-view-cache.manager.js";
import type { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import type { ProviderModelManager } from "@/internal/domain/manager/provider/provider-model.manager.js";
import type { CloudSyncConfigManager, CloudSyncStorageProbe } from "@/internal/domain/manager/cloud-sync/cloud-sync-config.manager.js";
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
    /** 云同步的平台存储端口（负责人拍板新增条目；两端装配段装：desktop S3ObjectStorage+aws-sdk / mobile AwsRnS3Client 同款）。 */
    readonly cloudSyncStorage: { readonly createStorage: CloudSyncStorageFactory; readonly probeStorage: CloudSyncStorageProbe };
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
    /** 现状每次现造：行缓存的是「造的函数」，两次调用返回不同实例（同 vfsIo 口径）。 */
    readonly vfs: () => VfsService;
    /** 现状每次现造：行缓存的是「造的函数」，两次调用返回不同实例。 */
    readonly vfsIo: () => VfsIoService;
    /** 文件历史绑定面：conn 在 FileHistoryView 内经取值属性取当代连接，方法即 FileHistory 同一函数。 */
    readonly fileHistory: FileHistoryView;
    readonly skills: SkillService;
    /** 按根路径参数化，行缓存的是函数，每次调用现造。类型按产物写门面类：WorkplaceService 接口含 listDirRules / renderFileTree 两个只有管理器才有的成员，门面类有意不实现（与桌面契约字段同款）。 */
    readonly workplaceAt: (rootPath: string) => DefaultWorkplaceService;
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
    /** 家族计数器注册中心（常驻公开行：原模块级单例 TokenizerFamilyRegistry；两端驱动包装配把本行实例注入驱动 register，驱动包不再持模块单例）。类型按产物写实现类（mount 装配接缝在类上，同 agentStreamRegistry / prompt 行先例），消费面切片见 port。 */
    readonly tokenizerFamilyRegistry: FamilyRegistryContainer;
}

/**
 * 内部行：只给核心包行表里的其他行用，应用取不到（CoreServices 的取件口不认这些名字，
 * 见 core-services.ts）。
 */
export interface CoreInternalRows {
    /** 内部会话键值服务（类 SqliteSessionKkv，端口适配器；应用取不到）。 */
    readonly sessionKkv: SessionKkvPort;
    /** 批注草稿进程内 store（常驻内部行：状态与监听器集合跨 install 换代保留）。类型写实现类 ChatAnnotateDraftStoreImpl（类名带 Impl 后缀避开存储名单守卫）。 */
    readonly chatAnnotateDraftStore: ChatAnnotateDraftStoreImpl;
    /** 压缩执行服务（常驻内部行：原模块级单例 DefaultCompactionRunService，两参 runCompaction 兼容面）。 */
    readonly compactionRunDefault: CompactionRunService;
    /** Agent run 生命周期判定（常驻内部行：原模块级单例 DefaultAgentRunLifecycleService）。 */
    readonly runLifecycle: AgentRunLifecycleService;
    /** Agent 运行活动计数 tracker（常驻内部行：引用计数与订阅者集合跨 install 换代保留；agentActivity 行与 maintenance 守卫经它取同一实例）。 */
    readonly agentActivityTracker: AgentActivityTracker;
    /** 会话 prompt token 用量编排（常驻内部行：原模块级单例 PromptTokenUsage；promptOrchestration 行的 mountSessionDeps 挂载目标）。 */
    readonly promptTokenUsage: PromptUsageManager;
    /** 项目事务与复制链（原 ProjectLifecycle 静态对象补成类 ProjectManager）。 */
    readonly projectManager: ProjectManager;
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
    /** rollback reconcile 的事务内 VFS 装配工厂（RevisionAwareVfsService，source "rollback"）。行体「返回造实例的函数」（同 vfs 行口径）：事务回调内按回调 tx 现造，版本行 source 随实例装配定——manager/message-checkpoint 不直接 import manager/vfs 类（方向守卫 R3），装配经本行取。 */
    readonly rollbackVfs: (tx: TxRepositories) => RevisionAwareVfsService;
    // —— 以下为 manager/{maintenance,template} 域（运维线）新增（同上先例：原对象字面量 / create(conn) 工厂补成类，行名 = 原对象名小驼峰）——
    /** 数据库维护链：存储统计 + 孤儿行清理 → 缓存 GC → checkpoint → VACUUM（原 DbMaintenance 对象与 create(conn) 工厂补成类；conn 在类内经取值属性取）。 */
    readonly dbMaintenance: DbMaintenance;
    /** 数据库备份导入替换/回滚事务（R10；原 ImportDatabaseBackup 对象字面量补成类，平台依赖是调用方逐次传入的数据形参）。 */
    readonly importDatabaseBackup: ImportDatabaseBackup;
    /** 技能注册表孤儿行清理（原 SkillRegisterGc 对象字面量补成类；dbMaintenance 行的手动链调用）。 */
    readonly skillRegisterGc: SkillRegisterGc;
    /** 会话数据公共五步清（原 SessionDataPurge 对象字面量补成类；purge-deleted 任务与 chat 复制链共用）。 */
    readonly sessionDataPurge: SessionDataPurge;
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
    /** MCP 配置服务构造工厂（mcp 行类 McpRuntime 构造器装配 configService 用）。DefaultMcpConfigService 已随 mcp 行归位 manager/mcp 树（服务层边界守卫②清偿），构造仍经本行取工厂——行体「返回造实例的函数」（同 vfs 行口径）；晚绑定闭包（invalidate / connection 引 McpRuntime 自己的 connectionManager）由构造器作 deps 传入。 */
    readonly mcpConfigServiceFactory: (deps: DefaultMcpConfigServiceDeps) => DefaultMcpConfigService;
    // —— 以下为「管理器不碰连接守卫」（拍板⑨）清偿线新增：manager 树内现造仓储 / 取连接的依赖收进行，行名 = 类名小驼峰（类型标注端口，同 providerModelsAbortRegistry 口径）——
    /** agent 定义文件仓储链（revision-aware VFS + user source；agentRegistry 行的读写下层）。现状每次现造：行缓存的是「造的函数」（同 vfs 口径）。 */
    readonly fileAgentDefinitionRepository: () => AgentDefinitionRepository;
    /** kkv 模型建议仓储（providers 行的模型建议读写下层）。 */
    readonly kkvModelSuggestionRepository: ModelSuggestionRepository;
    /** 工作区指针状态（providerModels 行的 setCurrentModelId 指针下层）。 */
    readonly persistentState: PersistentState;
    /** workplace 评估链 L1 缓存槽（一行一代：install 换代清缓存即冷缓存，与原 WeakMap 以连接为键语义一致）。 */
    readonly workplaceViewCache: WorkplaceViewCacheSlot;
    /** 事务入口（方案红线「管理器不碰连接」：管理器开事务经 execute / executeForResult，事务外取仓储经 get；类 RepositoryManager，端口 RepositoryManagerPort）。 */
    readonly repos: RepositoryManagerPort;
}

/** 装配集合：条目 ∪ 内部行 ∪ 行（两端条目行名两两不同，交叉合并即全集）。 */
export type CoreSet = CoreEntries & CoreInternalRows & CoreRows;
