# 摸底报告：核心包服务形态、存储暴露路径、守卫基线与桌面端联动面（r2）

> 2026-12-10。口径唯一依据：`docs/Iterations/service-rules/rules.md`（已全文通读）。同目录 `spec.md`、`inventory-*.md` 是上一轮按旧口径写的产物，本文只把它们当「代码现状线索」用，其中的规则与改法一律不采信；本文全部结论按当前 HEAD（plan/service-rules @ 34b858934）实读代码重测。
> 风格依据：`nm-code-style/SKILL.md` 与 `nm-rn-style/SKILL.md` 已通读。
> 行号均为当前 HEAD 的行号。

---

## 一、packages/core/src/api/service 全部实现文件逐个形态（39 件 impl）

### 1.1 换名直接导出对象 / 对象字面量（rules §五禁形态「禁止换名直接导出」「服务统一用类」命中）

| # | 文件:行 | 形态 | 真实持有物 / 备注 |
|---|---|---|---|
| 1 | `api/service/chat/impl/annotate-draft.service.ts:16` | **纯换名**：`export const annotateDraftService: AnnotateDraftService = chatAnnotateDraftStore;` | 真实持有物是 manager 层进程内单例 `chatAnnotateDraftStore`（定义 `internal/domain/manager/chat/chat-annotate-draft-store.manager.ts:161`）。零新增实现、零参数化，是 rules 点名的违规样本 |
| 2 | `api/service/chat/impl/attachment-xml-codec.service.ts:12-16` | 对象字面量（单方法逐字转调） | 转调 `internal/domain/component/chat/attachment/attachment-xml-codec.ts` 本体 |
| 3 | `api/service/chat/impl/chat-parts.service.ts:15-28` | 对象字面量 | 转调 `ChatMessage`（component/chat/message）与 `AttachmentXmlCodec`（component）本体 |
| 4 | `api/service/chat/impl/composer-scan.service.ts:13-17` | 对象字面量 | 转调 `AttachmentScanner`——本体在 **`api/common/chat/attachment-scanner.ts`（公共层业务零件）**，收回时该服务随之改指向 |
| 5 | `api/service/chat/impl/presentation.service.ts:15-23` | 对象字面量 | 转调 `ToolSummary`（`api/model/chat/presentation/tool-summary.ts`）与 `ToolResultBlock`（`internal/domain/manager/tool/build-tool-result-block.manager.ts`） |
| 6 | `api/service/agent/impl/agent-run-lifecycle.service.ts:12-17` | 对象字面量，且名字带 `Default` 前缀但不是类 | 转调 `internal/domain/component/agent/agent-run-lifecycle-helpers.ts` 的 `RunLifecycle`；经 `api/service/agent/index.ts:24` 以实现名 `DefaultAgentRunLifecycleService` 直接导出 |
| 7 | `api/service/compaction-conditions/impl/run-compaction.service.ts:24-33` | `Compaction` namespace（:24-28）+ **换名对象字面量** `DefaultCompactionRunService = { runCompaction: Compaction.run }`（:31-33） | 本体在 `internal/domain/manager/compaction-conditions/run-compaction.manager.ts` |
| 8 | `api/service/maintenance/impl/maintenance.service.ts:20-40` | 对象字面量 `MaintenanceService` | 转调 `DatabaseBackupExport`（manager）、`ProviderTableSnapshotIo`（repo）、`DbMaintenance`（manager） |
| 9 | `api/service/mcp/impl/mcp-config.service.ts:15-52` | 对象字面量 `DefaultMcpConfigService` | normalize/buildSecretRef/renameServer 转调本体；**没有配置 CRUD 方法面**（CRUD 在 McpConfigStore 上，见三-2） |
| 10 | `api/service/prompt/impl/prompt.service.ts:25-41` | 对象字面量 `PromptService` | 转调 `PromptBuilder`（manager/prompt）、`PromptPreviewTurns`（component）、`PreviewThinkingContext`（同 impl 目录） |
| 11 | `api/service/prompt/impl/prompt-assemble.service.ts:13-17` | 对象字面量 `PromptAssemble` | 一行转调 `PromptAssembler.prepare`（manager/chat） |
| 12 | `api/service/prompt/impl/resolve-preview-thinking-context.service.ts:56-75` | namespace 对象 `PreviewThinkingContext` | **业务规则直接写在 impl 文件里**（savedModelId 解析优先级、协议推断），不是转调面——rules「纯规则归核心包内部零件层，经服务暴露」命中 |
| 13 | `api/service/search/impl/search-parts.service.ts:15-19` | 对象字面量 `SearchParts` | 转调 `SearchEngine.validateTemplate`（component/tool/search） |
| 14 | `api/service/smart-sort-rule/impl/smart-sort-parts.service.ts:14-21` | 对象字面量 `SmartSortParts` | 转调 `SmartSortRuleCompiler`（component/smart-sort-rule） |
| 15 | `api/service/tokenizer/impl/last-prompt-usage.service.ts:9-25` | namespace 对象 `LastPromptUsage` | 纯规则（usage 选取口径） |
| 16 | `api/service/tokenizer/impl/default-prompt-usage.service.ts:32-56` | 对象字面量 `DefaultPromptUsageService`（`satisfies` 端口） | 经 `factory/tokenizer/create-prompt-usage-service.ts:17` 的 `createPromptUsage()` 返回（裸函数工厂，`:16` 有 keep-bare 注记） |
| 17 | `api/service/tokenizer/impl/prompt-usage.service.ts:102` | namespace 对象 `PromptTokenUsage` | 模块级缓存经 `ChatTokenEstimateMemo`（记忆键构造 `buildMemoKey` :93-100）——**有状态的单例对象字面量** |
| 18 | `api/service/vfs/impl/vfs-parts.service.ts:16` | 对象字面量 `VfsParts` | 转调 manager/component 零件 |
| 19 | `api/service/workplace/impl/workplace-ops.service.ts:24-52` | 对象字面量 `WorkplaceOpsService` | 转调 `WorkplaceEval`（component）、`WorkplaceLabels`（component）、`WorkplaceDisplayAssembler`（manager）、`RuleSnapshot`（manager） |
| 20 | `api/service/provider/impl/resolve-token-counter-mode-for-model.service.ts:18-29` | namespace 对象 `TokenCounterMode` | 纯规则（就地窄切片读口） |
| 21 | `api/service/message-checkpoint/impl/integrity-repair.service.ts:70,134-176` | 类 `IntegrityRepairRegistry`（:70，无 port）+ namespace 对象 `IntegrityRepair`（:134） | 同文件混合两种形态；registry 自持 `operations: Map`（:71） |

### 1.2 类（有方法面）

| # | 文件:行 | 类名 | 字段类型 / 真实持有物 | 判定 |
|---|---|---|---|---|
| 22 | `api/service/chat/impl/message.service.ts:27` | `DefaultMessageService` | **谎报**：`:28` 字段 `manager: MessageService`（自家 port 类型），`:31` 实际 `new DefaultMessageManager(deps)`（manager 类） | 门面结构合规（逐方法转调），字段类型要改标管理器 |
| 23 | `api/service/chat/impl/session.service.ts:22` | `DefaultSessionService` | **谎报**：`:23` `manager: SessionService`，`:26` 实际 `new DefaultSessionManager(deps)` | 同上 |
| 24 | `api/service/skills/impl/skills.service.ts:21` | `SkillsService` | **谎报**：`:24` `manager: SkillService`（端口），实际构造注入 `SkillsManager`（`:22-23` 注释自认「裁决 4 三档：不标注实现类 SkillsManager」；构造在 `factory/skills/create-skills-service.ts:37`） | 同上 |
| 25 | `api/service/persistent-preferences/impl/persistent-preferences.service.ts:14` | `DefaultPersistentPreferences` | **谎报**：`:17` `manager: PersistentPreferences`（端口），实际 `PersistentPreferencesManager`（`:15-16` 注释自认；构造在 `factory/persistent-preferences/create-persistent-preferences.ts:19`） | 同上 |
| 26 | `api/service/chat/impl/message-transcript-effects.service.ts:30` | `DefaultMessageTranscriptEffectsService` | deps 字段：`:23` `messages: MessageRuntimeService`（runtime-slice.port 类型）——工厂实际注入 `new DefaultMessageManager(...)`（`factory/chat/chat-service-factory.ts:170`），**谎报**；`:24` `sessionKkv: SessionKkvService` 的类型 import 自 **`internal/domain/repo/session-kkv/port/session-kkv.port.js`**（`:15`）——「Service」名字、仓储落点 | 服务里还有真编排（事务 + `TruncateTail` + `Maintenance.schedule` + `SessionApiPromptTokenEntry.invalidate`，`:38-53`） |
| 27 | `api/service/chat/impl/project.service.ts:35` | `DefaultProjectService` | deps 如实标仓储（`projects/sessions/messages/vfs` 四个 repo port，`:24-30`） | 字段诚实；但 create/copy/delete 的事务编排直接住在服务（`:50-108`，调 `ProjectLifecycle` 静态方法）——按 rules 业务逻辑应住管理器 |
| 28 | `api/service/chat/impl/usage-stats.service.ts:25` | `DefaultUsageStatsService` | `aggregator: UsageStatsAggregator`（manager 类）**如实标注**（`:26-30`） | 合规样本 |
| 29 | `api/service/chat/impl/user-vfs-turn.service.ts:70` | `DefaultUserVfsTurnService` | deps（`:42-65`）：`messages: MessageService`（`:50`，工厂注入 `DefaultMessageService` 实例，`factory/chat/chat-service-factory.ts:191`，属实）；`sessionKkv: SessionKkvService`（`:49`，repo port 类型）；`toolRunner: ToolRunner`（`:59`，如实标 manager 类）；`chatMessages`/`checkpoints`/`entries`/`revisions` 均为 repo port（如实） | 编排逻辑在服务内（executeOp :73-140：collect→capture→runParallel→restore 补偿），业务判断住服务非管理器 |
| 30 | `api/service/agent/impl/agent-parts.service.ts:30,53,56` | `DefaultAgentRulesService`（类）+ 两个单例导出 | `:53` `agentRulesService = new DefaultAgentRulesService()`；`:56` `agentActivityService: AgentActivityService = new AgentActivityTracker()`——静态类型标端口，实际持有 **manager 层类实例**（`internal/domain/manager/agent/agent-activity-tracker.manager.ts`） | 类型=端口、实现=管理器类：与「字段类型如实标注（持有管理器就标管理器）」相悖的点在 `agentActivityService` |
| 31 | `api/service/cloud-sync/impl/cloud-sync.service.ts:20,32` | `DefaultCloudSyncService`（类）+ 单例 | `:32` 单例类型标端口 `CloudSyncService`、持有自家类实例（如实）；无字段 | 合规样本（syncNow 每次现造协调器 `:24`） |
| 32 | `api/service/kkv/impl/kkv.service.ts:15` | `DefaultKkvService` | `repo: KkvRepository` 如实（`:16`） | 合规样本 |
| 33 | `api/service/provider/impl/provider-model.service.ts:49` | `DefaultProviderModelService` | deps 如实：`:32` `providers: ProviderManager`（**直接标管理器类**）、三个 repo port、`:36` `secretStore: SecretStore`（`internal/domain/model/sksp/secret-store.ts`） | deps 诚实；服务内有真业务规则（updateSettings 的校验 :177-189） |
| 34 | `api/service/smart-sort-rule/impl/smart-sort-rule.service.ts:48` | `DefaultSmartSortRuleService` | deps：conn + `createRules` 仓储工厂 + 内置 seed（`:32-45`，如实）；`:62` `rootRules` 记忆化缓存 | 合规样本（业务在 repo 编排上，规则校验在 component） |
| 35 | `api/service/vfs/impl/vfs.service.ts:22` | `DefaultVfsService` | `manager: VfsManager` **如实标注**（`:23-27`） | 正面样本：门面 + 如实标管理器 |
| 36 | `api/service/vfs/impl/vfs-io.service.ts:44` | `DefaultVfsIoService` | 字段 `zip/card/batch` 三个 manager 类**如实标注**（`:46-48`）；`implements VfsIoService`，但端口类型 import 自 **`internal/domain/repo/vfs/port/vfs-io.port.js`**（`:15-28`）——服务端口住仓储层 | deps 诚实；端口落点与 rules §6.1「服务层对外稳定接口 → service/<功能>/port/」不符 |
| 37 | `api/service/workplace/impl/workplace.service.ts:24` | `DefaultWorkplaceService` | `manager: WorkplaceManager` **如实标注**（`:29-31`） | 正面样本 |
| 38 | `api/service/session-fs/impl/session-fs.service.ts:20` | `DefaultSessionFsService` | deps `messageRollback: MessageRollbackService`（`:13-15`，类型声明在**本域** port `session-fs/port/session-fs.port.ts`），实际注入 `DefaultMessageRollbackService`（manager 类，`factory/message-checkpoint/message-checkpoint-factory.ts:30-41`） | 与 22/23 同构的门面：字段标的是本域自声明的端口、持的是管理器——同属谎报面（该 port 不是 core 服务域的对外契约，是给注入收窄用的） |
| 39 | `api/service/agent/impl/run-agent-turn.service.ts:275` | **创建函数** `createTurnService(deps: AgentTurnDeps): AgentTurnService` | 函数体 1000+ 行闭包，末行 `return { run };`（:1333）——闭包工厂返回**对象字面量**，不是类。另有模块级裸导出 helper：`assembleSearchToolContext` :127、`applySearchToolAvailability` :170、`mapResolveError` :184、`assembleSkillsToolContext` :244 | rules「服务统一用类」命中的最大单体（1333 行）；`assembleSearchToolContext` 直接吃 `SearchConfigStore`（`:127` 参数类型）并读 `store.readConfig()`（:131）、`store.resolveEngineChain`（:157）——服务装配直连存储 |

另有两处**伪服务出口**（域有 service/index 但无 impl，index 换名转出仓储 port 类型）：

- `api/service/session-kkv/index.ts:9`：`export type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js"`——服务出口就是仓储读口（裁定三归位后的形态）。
- `api/service/persistent-state/index.ts:9`：同上，`PersistentState` 转出自 `internal/domain/repo/persistent-state/port/`。
- `api/service/session-run-state/`：无 impl；工厂 `factory/session-run-state/create-session-run-state-service.ts:22-29` 返回**内联对象字面量**（`upsert`/`listByStatuses` 绑 repo、`settle` 内联实现）。

### 1.3 谎报字段汇总（「持有管理器却标服务接口」）

| 位置 | 标注类型 | 真实持有物 |
|---|---|---|
| `chat/impl/message.service.ts:28` | `MessageService`（port） | `DefaultMessageManager`（:31 构造） |
| `chat/impl/session.service.ts:23` | `SessionService`（port） | `DefaultSessionManager`（:26 构造） |
| `skills/impl/skills.service.ts:24` | `SkillService`（port） | `SkillsManager`（注释 :22-23 自认） |
| `persistent-preferences/impl/persistent-preferences.service.ts:17` | `PersistentPreferences`（port） | `PersistentPreferencesManager`（注释 :15-16 自认） |
| `chat/impl/message-transcript-effects.service.ts:23`（deps 字段） | `MessageRuntimeService`（runtime-slice.port） | `DefaultMessageManager`（工厂 `chat-service-factory.ts:170` 注入） |
| `agent-parts.service.ts:56`（单例静态类型） | `AgentActivityService`（port） | `AgentActivityTracker`（manager 类实例） |
| `session-fs/impl/session-fs.service.ts:14` | `MessageRollbackService`（本域 port） | `DefaultMessageRollbackService`（manager 类，checkpoint-factory :30） |

装配面的同型谎报（返回对象字段标服务端口、装的是管理器）见二-2。

---

## 二、packages/core/src/api/factory

### 2.1 返回类型是管理器类或实现类（rules §五「工厂只返回服务接口，管理器类不出现在返回类型上」命中）

| 工厂方法 | 返回类型 | 证据 |
|---|---|---|
| `AgentServiceFactory.createRunner` | `DefaultAgentRunner`（manager 类） | `factory/agent/agent-service-factory.ts:30` |
| `AgentServiceFactory.createFileAgentDefinitionRepository` | `FileAgentDefinitionRepository`（repo 实现类） | `:49` |
| `AgentServiceFactory.createAbortRegistry` | `AgentAbortRegistry`（model 层类型；返回内联对象字面量 :75-95，包装 `AbortRegistryFactory.create()`） | `:73-96` |
| `AgentServiceFactory.createStreamRegistry` | `AgentStreamRegistry`（manager 层类型） | `:99-101` |
| `MessageCheckpointFactory.create` | `DefaultMessageCheckpointService`（manager 实现类） | `factory/message-checkpoint/message-checkpoint-factory.ts:25` |
| `MessageCheckpointFactory.createRollback` | `DefaultMessageRollbackService`（manager 实现类） | `:30` |
| `ProviderServiceFactory.createRetryPolicy` | `DefaultModelRetryPolicyService`（manager 实现类） | `factory/provider/provider-service-factory.ts:79` |
| `VfsRuntimeFactory.createTreeService` | `RevisionAwareVfsService`（manager 类） | `factory/vfs/vfs-runtime-factory.ts:39` |
| `VfsRuntimeFactory.createIoService` | `DefaultVfsIoService`（service impl 类，非端口；端口本身在 repo port） | `:44` |
| `WorkplaceServiceFactory.create` | `WorkplaceManager`（**管理器实例直接交给应用**，头注释自认「产出管理器实例（实现宿主）…三端 runtime 零改动」） | `factory/workplace/create-workplace-service.ts:39`（方法声明行） |
| `SkillsServiceFactory.createManager` | `SkillsManager`（manager 类专门开口；bootstrap 直调共用，消费方 `internal/bootstrap/skills/seed-builtin-skills.ts`） | `factory/skills/create-skills-service.ts:27` |
| `PersistentStateFactory.create` | `PersistentState`（repo port 类型，非服务接口） | `factory/persistent-state/create-persistent-state.ts:22-28` |
| `CompactionFactory.createConditionsStore` | `CompactionConditionsStore`（repo port 类型） | `factory/compaction-conditions/compaction-factory.ts:36` |
| `SearchConfigFactory.createStore` | `SearchConfigStore`（model 层 store 接口，见三-1） | `factory/search/search-config-factory.ts:15` |
| 转出件 re-export（internal 工厂名直通） | `McpConfigStoreFactory`（repo impl）、`McpConnectionManagerFactory`（manager）、`McpOAuthFactory`（repo）、`SkspFactory`（manager）、`AbortRegistryFactory`（component） | `factory/mcp-config-store/mcp-config-store-factory.ts:9`、`factory/mcp-connection-manager/…:9`、`factory/mcp-oauth/…:9`、`factory/sksp/sksp-factory.ts:9`、`factory/abort/abort-registry-factory.ts:9` |

合规样本（返回服务端口类型）：`createKkvService`（`factory/kkv/create-kkv-service.ts:17`）、`SessionFsServiceFactory.create`（`factory/session-fs/create-session-fs-service.ts:36`）、`SmartSortRuleServiceFactory.create`（`factory/smart-sort-rule/create-smart-sort-rule.service.ts:27`）、`createPersistentPreferences`（`:19`）、`createPromptUsage`（`factory/tokenizer/create-prompt-usage-service.ts:17`）、`ChatServiceFactory.createMessage`（`factory/chat/chat-service-factory.ts:142`）、`AgentServiceFactory.createTurnService`（`:35`）、`createRegistry`（`:60`，返回 `AgentRegistryService` 端口、持 `AgentRegistryManager`）、`SkillsServiceFactory.create`（`:37`）、`SessionKkvServiceFactory.create`（`factory/session-kkv/create-session-kkv-service.ts:20`）。

### 2.2 返回对象里带实现类类型字段 / 装配面谎报

| 位置 | 字段 | 标注类型 | 真实持有物 |
|---|---|---|---|
| `factory/provider/provider-service-factory.ts:25-26`（`ProviderServiceBundle`） | `providerRepo` / `savedModelRepo` | `SqliteProviderRepository` / `SqliteSavedModelRepository`（**repo 实现类直接交付两端 runtime**） | 同类型（如实标注，但形态违规：仓储出厂） |
| `factory/provider/provider-service-factory.ts:22` + `:42,:67` | `providers` | `ProviderService`（服务端口） | `new ProviderManager(...)`（**装配面谎报**） |
| `factory/chat/chat-service-factory.ts:45-47`（`ChatServiceBundle`）+ `:113,:123` | `sessions` / `messages` | `SessionRuntimeService` / `MessageRuntimeService`（端口切片） | `new DefaultSessionManager(...)` / `new DefaultMessageManager(...)`（**装配面谎报**，注释 :89-91 自认「实现由管理器实例承担…消费方零改动」） |
| `factory/chat/chat-service-factory.ts:170` | `messages`（transcript-effects deps） | `MessageRuntimeService` | `new DefaultMessageManager(...)` |
| `factory/agent/agent-service-factory.ts:75-95` | — | `AgentAbortRegistry` | 内联对象字面量（两端 runtime 均未用它，见三-5） |
| `factory/session-run-state/create-session-run-state-service.ts:22-29` | — | `SessionRunStateService`（port） | 内联对象字面量（repo 方法 bind + settle 内联） |

### 2.3 手机端 apps/mobile/src/lib/service 创建函数清单（要改成类的对象）

全部是 `export function createXxx(deps: XxxDeps): XxxPort` 形态的模块级裸函数（依赖一次性收 `deps` 对象）。构造签名按 文件:行 列出（deps 的字段形状未逐文件展开，展开属实现方案阶段）：

| 文件:行 | 创建函数（deps 类型 → 返回端口） |
|---|---|
| `lib/service/agents/impl/agent-run.service.ts:13` | `createAgentRunService(deps: AgentRunServiceDeps): AgentRunServicePort` |
| `lib/service/agents/impl/agents.service.ts:20` | `createAgentsService(deps: AgentsServiceDeps): AgentsService` |
| `lib/service/appearance/impl/appearance.service.ts:16` | `createAppearanceService(deps: AppearanceServiceDeps): AppearanceService` |
| `lib/service/chat-config/impl/chat-config.service.ts:13` | `createChatConfigService(deps: ChatConfigServiceDeps): ChatConfigService` |
| `lib/service/chat/impl/chat-prompt-tokens.service.ts:605` | `createChatPromptTokens(deps: ChatPromptTokensDeps): ChatPromptTokenLabel` |
| `lib/service/chat/impl/chat-prompt-tokens.service.ts:611` | `createPreciseUpgrade(deps: PromptUpgradeDeps): PreciseUpgrade` |
| `lib/service/chat/impl/chat-transcript-engine.service.ts:33` | `createChatTranscriptEngine(deps: ChatTranscriptEngineDeps): ChatTranscriptEnginePort` |
| `lib/service/chat/impl/manual-compaction.service.ts:27` | `createManualCompaction(deps: ManualCompactionServiceDeps): ManualCompactionServicePort` |
| `lib/service/chat/impl/message-rollback.service.ts:9` | `createMessageRollback(deps: MessageRollbackServiceDeps): MessageRollbackServicePort` |
| `lib/service/chat/impl/messages.service.ts:12` | `createMessagesService(deps: MessagesServiceDeps): MessagesServicePort` |
| `lib/service/chat/impl/prompt-preview.service.ts:46` | `createPromptPreview(deps: PromptPreviewServiceDeps): PromptPreviewServicePort` |
| `lib/service/chat/impl/session-lifecycle.service.ts:23` | `createSessionLifecycle(deps: SessionLifecycleManagerDeps): SessionLifecycleManagerPort` |
| `lib/service/chat/impl/session-prompt-input.service.ts:19` | `createSessionPromptInput(deps: SessionPromptInputServiceDeps): SessionPromptInputServicePort` |
| `lib/service/chat/impl/sessions-api.service.ts:12` | `createSessionsApi(deps: SessionsApiDeps): SessionsApiPort` |
| `lib/service/chat/impl/sessions.service.ts:21` | `createSessionsService(deps: SessionsServiceDeps): SessionsServicePort` |
| `lib/service/cloud-sync/impl/cloud-sync-config.service.ts:45` | `createCloudSyncConfigStore(deps: CloudSyncConfigDeps): CloudSyncConfigService` |
| `lib/service/cloud-sync/impl/cloud-sync-coordinator.ts:54` | `createCloudSyncFlow(deps: CloudSyncServiceDeps)`（无显式返回端口标注） |
| `lib/service/cloud-sync/impl/cloud-sync.service.ts:14` | `createCloudSyncService(deps: CloudSyncServiceDeps): CloudSyncService` |
| `lib/service/files/impl/file-history.service.ts:15` | `createFileHistoryService(deps: FileHistoryServiceDeps): FileHistoryPort` |
| `lib/service/files/impl/files.service.ts:12` | `createFilesService(deps: FilesServiceDeps): FilesPort` |
| `lib/service/files/impl/vfs-markdown-preview-engine.service.ts:13` | `createVfsMarkdownPreview(deps: VfsMarkdownPreviewEngineServiceDeps): VfsMarkdownPreviewEngineService` |
| `lib/service/mcp/impl/mcp-runtime.service.ts:31` | `McpRuntimeFactory`（对象字面量工厂，非函数；内部 `create` 见 `bootstrap/create-mobile-runtime.ts:113` 调用） |
| `lib/service/mcp/impl/mcp.service.ts:38` | `createMcpService(deps: McpServiceDeps): McpService` |
| `lib/service/projects/impl/project-composer-status.service.ts`（impl 目录；创建点在 registry） | —（行体在 `:5` 注释自认投影真源在 core） |
| `lib/service/projects/impl/projects.service.ts:19` | `createProjectsService(deps: ProjectsServiceDeps): ProjectsPort` |
| `lib/service/providers/impl/providers.service.ts:11` | `createProvidersService(deps: ProvidersServiceDeps): ProvidersService` |
| `lib/service/scope/impl/scope.service.ts:32` | `createScopeService(deps: ScopeServiceDeps): ScopeService` |
| `lib/service/search/impl/search.service.ts:11` | `createSearchService(deps: SearchServiceDeps): SearchService` |
| `lib/service/skills/impl/skills.service.ts:11` | `createSkillsService(deps: SkillsServiceDeps): SkillsService` |
| `lib/service/smart-sort-rule/impl/smart-sort-rule.service.ts:14` | `createSmartSortRuleService(deps: SmartSortRuleServiceDeps): SmartSortRuleDomainService` |
| `lib/service/storage/impl/db-backup.service.ts:38` | `createDbBackupService(deps: DbBackupServiceDeps): DbBackupService` |
| `lib/service/storage/impl/log-export.ts:15` | `createLogExport(deps: LogExportDeps): LogExport` |
| `lib/service/storage/impl/storage.service.ts:28` | `createStorageService(deps: StorageServiceDeps): StorageService` |
| `lib/service/updates/impl/updates.service.ts:20` | `createUpdatesService(deps: UpdatesServiceDeps): UpdatesService` |
| `lib/service/usage-stats/impl/usage-stats.service.ts:10` | `createUsageStatsService(deps: UsageStatsServiceDeps): UsageStatsDomainService` |
| `lib/service/vfs/impl/user-vfs-turn.service.ts:16` | `createUserVfsTurnManager(deps: UserVfsTurnManagerDeps): UserVfsTurnService` |
| `lib/service/vfs/impl/vfs-entry.service.ts:19` | `createVfsEntryManager(deps: VfsEntryServiceDeps): VfsEntryService` |
| `lib/service/vfs/impl/vfs-list.service.ts:16` | `createVfsListManager(deps: VfsListServiceDeps): VfsListService` |
| `lib/service/vfs/impl/vfs-repository.service.ts:16` | `createVfsRepositoryApi(deps: VfsRepositoryServiceDeps): VfsRepositoryService` |
| `lib/service/vfs/impl/workplace-block.service.ts:13` | `createWorkplaceBlock(deps: WorkplaceBlockServiceDeps): WorkplaceBlockPort` |

全部经 `lib/service/registry.ts` 登记表行体消费（`registry.ts:252` 的 `__rowEntries`/`RowFactory`）。**本轮实跑** `node tools/nm-style/bin/nm-style.mjs gate bare --baseline scripts/bare-exports-baseline.json` → FIND：当前红 9 处，全部是上表 `lib/service/*/impl` 的 `createXxx` 裸导出（agent-run / chat-transcript-engine / manual-compaction / message-rollback / messages / prompt-preview / session-lifecycle / session-prompt-input / sessions-api）——基线落后于合并，改类后 9 键消失、门自动转绿。

---

## 三、存储、登记表、有状态单例：定义层 → 暴露路径 → 两端直接读写点

两端 runtime 契约是总闸门：`DesktopNovelMasterRuntime`（`apps/desktop/src/main/runtime/desktop-runtime-singleton.ts:56-124`）与 `MobileNovelMasterRuntime`（`apps/mobile/src/lib/manager/runtime.port.ts:43-128`）把下面所有存储**作为字段直接交出去**。core 的 `AgentTurnDeps` 端口（`api/service/agent/port/agent-turn.port.ts`）同样直收仓储与存储：`savedModelRepo:198`、`providerRepo:199`、`sessionKkv:203`、`agentAbortRegistry:176`、`streamRegistry:183`、`searchConfig:230`、`mcp:240`。

### 3.1 SearchConfigStore（搜索引擎配置）
- **定义层**：接口住 **`api/model/search/search-config-store.ts:54`**（model 层，非 service port）；实现在 `internal/domain/manager/tool/search/search-config.manager.ts`（`SearchConfig.createStore`）。
- **暴露路径**：`SearchConfigFactory.createStore`（`api/factory/search/search-config-factory.ts:15`，返回 store 类型本身）→ 两端 runtime 字段 `searchConfig`（`desktop-runtime-singleton.ts:114`；`create-desktop-runtime.ts:57` 装配；`runtime.port.ts` `searchConfig: SearchConfigStore`；`create-mobile-runtime.ts:105`）。同时整只 store 经 `AgentTurnDeps.searchConfig`（agent-turn.port.ts:230）进 agent 装配（`run-agent-turn.service.ts:127,131,157` 直读 `readConfig()/resolveEngineChain()`）。
- **两端直接读写**：desktop `ipc/handlers/search.ts:37-160`——11 个 IPC 方法（readConfig / saveEngineKey / clearEngineKey / setEnabled / setEngineBaseUrl / setEngineOrder / createCustomEngine / updateCustomEngine / deleteCustomEngine / updatePresetOverride / resetPresetOverride）**全部直打 `rt.searchConfig.*`**；mobile 走自有服务薄转调（`lib/service/search/impl/search.service.ts:13-22`），另有 `lib/service/mcp/impl/mcp-runtime.service.ts` 引类型。
- **判**：store 的 11 个方法就是完整方法面，缺的只是「服务外壳」。desktop handler 是逐方法转调，结构可保留；要补的是 core 出一个搜索引擎配置**服务类**（持有 store、逐方法转调），desktop/mobile runtime 字段改标该服务，`AgentTurnDeps.searchConfig` 同步。

### 3.2 McpConfigStore（MCP 服务器配置）
- **定义层**：port `internal/domain/repo/mcp/port/mcp-config-store.port.ts`；实现 `internal/domain/repo/mcp/impl/mcp-config-store.repository.ts`（`McpConfigStoreFactory` 就在 impl 文件里，经 `api/factory/mcp-config-store/mcp-config-store-factory.ts:9` re-export）。
- **暴露路径**：desktop 在 **runtime 装配点自建 44 行读缓存包装对象**（`create-desktop-runtime.ts:64-108`：`mcpBaseStore` + `mcpServersCache/mcpDisabledCache` + 写后刷新闭包）；mobile 在 `lib/service/mcp/impl/mcp-runtime.service.ts:37` 用 `McpConfigStoreFactory.create` 自建。两端 runtime 字段：`mcpConfig`（desktop-runtime-singleton.ts:116）；mobile 走 `McpRuntimeSlice`（runtime.port.ts `mcp` 字段）。
- **两端直接读写**：desktop `ipc/handlers/mcp.ts`——`saveServer` 编排直写 `rt.mcpConfig.create/save/renameServer`（:134-150）+ **`rt.secretStore.set/delete` bearer 密钥**（:130-131）+ `rt.mcp.connectionManager.invalidate`（:145,153,166,267）；`toolList` 直读 `rt.mcpConfig.listDisabledTools()`（:217）；`setToolDisabled` 直写（:231）；`oauthStatuses` 直读 `rt.secretStore.get(oauth ref)` 并 JSON 解析判 authorized（:286-296）；mobile `mcp.service.ts` / `McpServerDetailScreen.tsx`（见 3.7）。
- **判**：core `DefaultMcpConfigService`（对象字面量，`mcp-config.service.ts:15`）只有 normalize/isValidId/buildSecretRef/renameServer 四方法，**没有 CRUD**；CRUD 与读缓存全在 store + 两端各写一遍的缓存/编排里。需补：`McpConfigService` 收 CRUD 方法面（list/save/create/rename/remove/listDisabledTools/setToolDisabled）并把「写后刷缓存」下沉 core 一份，desktop 的 44 行缓存包装（create-desktop-runtime.ts:64-108）与 mobile 的镜像逻辑收编；bearer/oauth 密钥读写补 `setBearerKey/clearBearerKey/oauthState` 一类方法（吃掉 mcp.ts:128-131、:286-296 与手机端界面 4 处直写）。

### 3.3 CompactionConditionsStore（压缩条件）
- **定义层**：port `internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.ts`；实现 `impl/compaction-conditions-store.repository.ts`。
- **暴露路径**：`CompactionFactory.createConditionsStore`（`factory/compaction-conditions/compaction-factory.ts:36`，返回 repo port 类型）→ 两端 runtime 字段 `compactionConditions`（`desktop-runtime-singleton.ts:75`；`create-desktop-runtime.ts:131`；mobile `create-mobile-runtime.ts:120`→runtime）。
- **两端直接读写**：desktop `ipc/handlers/compaction-conditions.ts:20,34`（`getConditions`/`setConditions` 直打）；mobile `lib/service/chat-config/impl/chat-config.service.ts:23-24`（自有服务薄转调，合规路径）。
- **判**：get/set 方法面已在 store 上，缺的同样是服务外壳；desktop handler 改打 core 服务方法即可。

### 3.4 AbortRegistry（泛化取消登记表）
- **定义层**：`internal/domain/component/abort/abort-registry.ts`（`AbortRegistryFactory`），类型 `api/model/abort/abort-registry.ts`。
- **暴露路径**：两端 runtime **各自 new**：`create-desktop-runtime.ts:137`、`create-mobile-runtime.ts:83`，字段 `abortRegistry`（desktop-runtime-singleton.ts:97；runtime.port.ts:92）。
- **两端直接读写**：desktop 8 个 handler 以 `RunScope.abortable({registry: rt.abortRegistry, key: ABORT_KEY.<域>…})` 注册长任务：`backup.ts:41,75`、`cloud-sync.ts:116,193`、`compaction.ts:68`、`db-maintenance.ts:40`、`provider-models.ts:88`、`run-abort.ts:48`、`usage-stats.ts:65`、`run-scope.ts:20,34`（类型）；mobile：`lib/service/chat/impl/chat-prompt-tokens.service.ts:549,559,588`、`manual-compaction.service.ts:33,72`、`messages.service.ts:18`、`session-stream-unit-manager.service.ts:109`（`ABORT_KEY`+类型 import）。
- **判**：这些键空间（backup/cloudSync/dbMaintenance/providerModels/usageStats/compaction）是**各端平台长任务的取消接缝**，core 无对应服务方法，也谈不上「业务服务替代」——规则说的「中断登记」在 agent 域（见 3.5）；泛化 registry 属于平台能力还是该收编，方案要拍板（写进 uncertainties 候选）。

### 3.5 AgentAbortRegistry（agent 运行在途登记）
- **定义层**：类型 `api/model/abort/agent-abort-registry.ts`；core 有现成工厂 `AgentServiceFactory.createAbortRegistry`（`factory/agent/agent-service-factory.ts:73-96`，**自建** registry、裸 sessionId 键）。
- **暴露路径**：**两端都没用 core 工厂**，各自内联 7 行对象字面量（共享同一个泛化 `abortRegistry` 实例 + `ABORT_KEY.agent(sessionId)` 命名空间）：desktop `create-desktop-runtime.ts:138-144`、mobile `create-mobile-runtime.ts:87-93`（**同一份代码两端各写一遍**）。runtime 字段 `agentAbortRegistry`（desktop-runtime-singleton.ts:104；runtime.port.ts:99）。
- **两端直接读写**：desktop `ipc/handlers/agent.ts:327`（`isDesktopSessionRunInFlight`→`has`）、`:365`（abort）、`:379`（runIsActive→has）；core 侧 `run-agent-turn.service.ts` run 入口注册 / finally 反注册（:1207 附近）与 `deps.agentAbortRegistry?.has`（子代理续用软闸）。
- **判**：core 工厂存在但语义不匹配（键空间不同）。需补：工厂收「共享 registry + 命名空间键」参数，或出 `isRunActive(sessionId)/abortRun(sessionId)` 服务方法吃掉 agent.ts:327/365/379 三处。

### 3.6 AgentStreamRegistry（流式部分结果登记）
- **定义层**：`internal/domain/manager/agent/agent-stream-registry.manager.ts`（`createAgentStreamRegistry`）。
- **暴露路径**：`AgentServiceFactory.createStreamRegistry`（`factory/agent/agent-service-factory.ts:99`，返回 manager 层类型）→ 两端 runtime 字段 `streamRegistry`（desktop-runtime-singleton.ts:106；create-mobile-runtime.ts:94）。同时进 `AgentTurnDeps.streamRegistry`（agent-turn.port.ts:183）。
- **两端直接读写**：desktop main **零直接消费**（grep `streamRegistry.` 在 desktop/src/main 仅 runtime 装配与契约命中）；mobile 经登记表行 `registry.ts:119` 直通行（partial 订阅消费在 session-stream-unit 链，`session-stream-unit-manager.port.ts:163` 注释）。
- **判**：desktop 字段闲置；mobile 是直接拿登记表行。核心包内 `run-agent-turn.service.ts` 经 deps 消费。收编方向：服务方法面（subscribe/unregister）或并入 agent turn 服务。

### 3.7 SecretStore（SKSP 密钥库）
- **定义层**：port `internal/domain/model/sksp/secret-store.ts`（model 层）；实例两端组装：desktop `create-desktop-runtime.ts:50-55`（SkspRegistry+env composite）、mobile `create-mobile-runtime.ts:96-98`。core 组合工厂 `SkspFactory` 经 `api/factory/sksp/sksp-factory.ts:9` 转出。
- **暴露路径**：runtime 字段 `secretStore`（desktop-runtime-singleton.ts:85；runtime.port.ts:99）；mobile 还塞进了自有 mcp 服务行（`Services.get('mcp').secretStore`，`registry.ts` 行体转出）。
- **两端直接读写**：
  - desktop `ipc/handlers/mcp.ts:130-131`（bearer set/delete）、`:287`（oauth raw get）；
  - desktop `services/cloud-sync-config.store.ts:152,177,200,210`（云同步密钥 has/set/get）、`services/cloud-sync.service.ts:67,315`（`CloudSyncConfigStore.create(runtime.kkv, runtime.secretStore)`）；
  - desktop `runtime/register-platform-drivers.ts`（组装期）；
  - mobile `lib/service/cloud-sync/impl/cloud-sync-config.service.ts:47,63,150`（**与 desktop cloud-sync-config.store 同一套云同步密钥逻辑两端各写一遍**）；
  - mobile `lib/service/mcp/impl/mcp.service.ts:97-99,156`（has/set/delete/get 封装）；
  - mobile **界面层直打**：`screens/mcp/McpServerDetailScreen.tsx:247,369,391,467`（`Services.get('mcp').secretStore.has/set/delete`）。
- **判**：mcp 域已有 `DefaultMcpConfigService.buildSecretRef`（mcp-config.service.ts:45-49），缺的是密钥读写方法面；云同步需要 core 出统一的 `CloudSyncConfigService`（吃掉两端 config store 各一份）；`McpServerDetailScreen` 4 处是界面直打存储的最重样本。

### 3.8 TokenizerFamilyRegistry（家族计数器注册中心，core 单例）
- **定义层**：`internal/domain/manager/tokenizer/family-registry.manager.ts:80` `export const TokenizerFamilyRegistry = new FamilyRegistryContainer()`（类 :27）；经 **`api/driver/nmtp.ts:14`** 转出（驱动包装配时 `mount`，端口 `internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.ts:38`）。
- **暴露路径**：两端 runtime 直接引用该单例：`create-desktop-runtime.ts:128`、`create-mobile-runtime.ts:103`，字段 `tokenCounters`（desktop-runtime-singleton.ts:108；runtime.port.ts `tokenCounters: typeof TokenizerFamilyRegistry`）。
- **两端直接读写**：desktop `services/chat-prompt-tokens.service.ts:202,315,522`（`forFamily("heuristic")` 兜底 + 当 `registry` 参数传进 core 读口）；mobile `lib/service/chat/impl/chat-prompt-tokens.service.ts:134,213,389`（含 `cancelSessionCounts` 直调）、port `chat-prompt-tokens.port.ts:20`、`registry.ts:178-179`（两行登记表的 pick 传递）。
- **判**：大半消费已被 `PromptUsageService.resolve/countApproximate` 覆盖（registry 只是 resolve 的 params 成员）；独立消费点是「heuristic 兜底计数」与「取消会话计数」两件事——可补成服务方法（如 `estimateText(text, savedModelId)` / `cancelSessionCounts(sessionId)`），两端就不必摸单例。

### 3.9 chatAnnotateDraftStore（批注草稿有状态单例）
- **定义层**：`internal/domain/manager/chat/chat-annotate-draft-store.manager.ts:161` 模块级单例。
- **暴露路径**：唯一对外名字是 `annotateDraftService`（`api/service/chat/impl/annotate-draft.service.ts:16` 换名，经 `api/service/chat/index.ts:49` 导出）。**两端已无任何文件 import store 本体**（grep 值引用 0；mobile/desktop 各自的 annotate-draft.service.ts 都是转调 `annotateDraftService`：mobile `lib/service/chat/impl/annotate-draft.service.ts:10-19`）。
- **两端直接读写（经换名单例）**：desktop `ipc/handlers/messages.ts:250`（`annotateDraftService.clear`）、`services/project-composer-status.service.ts:19`（`chips`）；mobile `lib/logic/chat/composer-draft.ts:218`（**logic 层直引 core 服务 `union`**）+ 上行转调。
- **判**：方法面完整（list/subscribe/has/union/chips/clear 都在 store 上），不需要补方法；要改的只是出口形态（换名导出 → 类）。改类后两端消费点调用名不变即不红。

### 3.10 PersistentState（工作区指针「state」）
- **定义层**：port `internal/domain/repo/persistent-state/port/persistent-state.port.ts`；实现 `impl/persistent-state.repository.ts`（实现类 `DefaultPersistentState` 在 repo，非服务）。工厂 `PersistentStateFactory.create`（`factory/persistent-state/create-persistent-state.ts:22-28`，内部自建 kkv + sessionKkv）。
- **暴露路径**：runtime 字段 `state`（desktop-runtime-singleton.ts:59；runtime.port.ts:46）；并经 `ChatServicesSessionDeps.state`（chat-service-factory.ts:55-59）进 session 管理器。
- **两端直接读写**：desktop `ipc/handlers/agent.ts:188,212,222,262`（currentAgent/currentModel 读写）、`providers.ts:117,128`、`scope.ts:19-85`（currentProject/currentSession 读写，6 处）、`sessions.ts:179`；mobile `lib/service/agents/impl/agents.service.ts:63,76,177`、`lib/service/chat/impl/chat-prompt-tokens.service.ts:294`、`sessions-api.service.ts:34`（均经自有服务转调，合规路径）。
- **判**：方法面已在 repo port 上（getCurrent*/setCurrent*）；缺服务外壳。desktop 的 scope/agent/providers handler 全是逐方法转调，改打 core 服务方法即可。

### 3.11 裸 KKV 句柄（`runtime.kkv`）
- **定义层/工厂**：`DefaultKkvService` 类 + `createKkvService`（`api/factory/kkv/create-kkv-service.ts:17`）。
- **暴露路径**：runtime 字段 `kkv`，契约注释自认「Internal KKV handle for `AppUiPreferences` only — prefer `preferences`/`state`」（desktop-runtime-singleton.ts:62；runtime.port.ts:62 同文）。
- **两端直接读写**：desktop `storage/app-ui-prefs.ts:36,46`（`AppUiPrefs.create(rt.kkv)`，桌面 UI 偏好，`ipc/handlers/app-ui.ts:21,36` 每请求现造）；desktop `services/cloud-sync-config.store.ts:168-239`（云同步 20+ 键直写）；mobile `lib/repository/ui-pref/impl/ui-pref.repository.ts:26-39`（手机端仓储层读 kkv——**手机端三层内的合规路径**）。
- **判**：桌面 UI 偏好属界面状态（规则边界内）；云同步配置键属业务配置，应随 3.7 的 core CloudSyncConfigService 收编。

### 3.12 SessionKkvService（会话级 KKV）
- **定义层**：repo port `internal/domain/repo/session-kkv/port/session-kkv.port.ts`（裁定三归位）；服务出口只是类型换名（`api/service/session-kkv/index.ts:9`）。工厂 `SessionKkvServiceFactory.create`（`factory/session-kkv/create-session-kkv-service.ts:20`）。
- **暴露路径**：runtime 字段 `sessionKkv`（desktop-runtime-singleton.ts:64；runtime.port.ts:96 附近）；并进 `AgentTurnDeps.sessionKkv`（agent-turn.port.ts:203）、各 chat 服务 deps（message-transcript-effects :24、user-vfs-turn :49、vfs-io options）。
- **两端直接读写**：desktop `services/chat-prompt-tokens.service.ts:320`（作 resolve options 传入 core 读口——合规形态）；mobile `lib/service/chat/impl/session-stream-unit-manager.service.ts:645,1469,1477`（**直接 `kkv.get/set/delete` 写 metrics final-rate**——直读写存储）。
- **判**：mobile 的 metrics 直写需要服务方法（final-rate 存取收进 core，或出 sessionRunState 类服务方法）。

### 3.13 仓储直出（savedModelRepo / providerRepo）
- **暴露路径**：`ProviderServiceBundle` 字段（`factory/provider/provider-service-factory.ts:25-26`，Sqlite 实现类）→ 两端 runtime 字段 `savedModelRepo`/`providerRepo`（desktop-runtime-singleton.ts:88-89；runtime.port.ts:100-101）；desktop 又注入 `AgentTurnDeps.savedModelRepo/providerRepo`（create-desktop-runtime.ts:207-208；port :198-199）。
- **两端直接读写**：desktop `services/chat-prompt-tokens.service.ts:315,522`（作 `params.savedModels` 传入 core 读口）；desktop agent 装配注入；mobile `lib/service/providers/impl/providers.service.ts:41`（**`deps.savedModelRepo.listByProvider` 直打仓储**——core 已有 `providerModels.savedList(providerId)` 等价方法，`api/service/provider/impl/provider-model.service.ts:111-117`，可替代）。
- **判**：mobile :41 一处可改走服务方法；desktop 两处是给 core 读口传参，core 收回仓储后 `AgentTurnDeps`/读口 params 的形状要一并改。

### 3.14 两端 runtime 之外的模块级有状态影子（发现即补记）
desktop main 自己持有：`activeRuns`/`sessionRunIds`（`ipc/handlers/agent.ts:43-45`）、`agentRuntime.lifecycleSubs`/`tokenStatsRefreshSlot`（:48-51,68-70）、`chatPromptTokenDebounceSlots`/`chatPromptTokenDebounceExecCounts`/`readWarmInflight`（`services/chat-prompt-tokens.service.ts:105,108,123`）、`syncBusy`（`services/cloud-sync.service.ts:48`）、`maintenanceBusy`（`services/db-maintenance-busy.ts`）。mobile 侧 `registry.ts` 登记表本身就是手机端服务登记处（合规位置）。

---

## 四、桌面端 apps/desktop/src/main 自写业务编排逐条

> 抽样通读了大头（agent.ts 496 行全读、chat-prompt-tokens 604 行全读、vfs.ts 626 行全读、mcp.ts 303 行全读、session-prompt-input 127 行全读、messages.ts 关键段、agent-run/cloud-sync/db-backup/app-ui-prefs 关键段）；其余小 handler（preferences/sessions/skills/smart-sort-rule/workplace/prompt/usage-stats/app-info 等）按体量与 grep 抽验为转调型，未逐行读（见 uncertainties）。

1. **`ipc/handlers/agent.ts`（最重）**
   - `run` :395-479：busy 判定（`agentActivity.isActive()` :396）→ 起跑前置两跳 resolve（:408）→ 登记 `activeRuns` + refcount `increment`（:415-416）→ 后台 fire-and-forget run（:427）→ `.finally` 早退兜底清理 + 递减（:437-470，含双递减不变式 :441-457）。
   - `resolveCurrent` :152-180：id 解析 → definition → 模型 label 解析（`resolveModelLabel` :78-88，含悬空引用三态判定 :81-83）。
   - `listPicker` :182-204：遍历 registry、**按 `mode === "subagent"` 过滤子代理**（:197）、拼 label 行。
   - `modelListPicker` :216-248：providers×selectableList 双循环拼行 + `localeCompare` 排序（:236）+ 悬空指针判定（:237-245）。
   - `modelSetCurrent` :250-264：**「已关闭的模型不允许被设为默认」业务校验**（:258-261）。
   - 终态事件链：`finishTrackedRun`（:90-111，含前奏终态 `runId===''` 放行判定 :101）+ run 结束后 token 读口补跑（:129-142 + 模块级注入槽 :68-70）。
   - `activeRuns`/`sessionRunIds` 模块级影子状态（:43-45）。
2. **`services/chat-prompt-tokens.service.ts`（604 行，整套读口编排）**：`computeStats` :167-212（build → sessionConfig → 模型解析链 agent pin→session.modelId（:182-186）→ 无模型 heuristic 兜底计数 :188-205）；`countWithWarm` :306-387（resolve + **两阶段后台暖机排程与在途去重** :333-374 + contextWindow）；`pushPreciseStatsIfReady` :257-298（模型变更判定 + 精确档直推/补读）；`isPreciseWarmStillCurrent` :226-237（读两处存储比对模型）；`load` :468-490（per-session 防抖 + 在途合并，模块级槽 :105）；`loadResilient`/`loadFallback` :549-561/:517-538（弃权哨兵与降级矩阵）；`bailInterrupt` :301-303。与 mobile `lib/service/chat/impl/chat-prompt-tokens.service.ts` 同一套四层防护**两端各写一遍**（desktop :12-21 头注释自认「对齐 mobile 四层防护」）。
3. **`services/session-prompt-input.service.ts`**：`buildAdapter` :42-125——resolve agent → 拉可见消息 → workplace 组装 → `PromptAssemble.assemble`（S0 hydrate）→ `PromptBuilder.llmInput`。**「拼发给模型的输入」的完整流程住在桌面 main**，与 mobile `lib/service/chat/impl/session-prompt-input.service.ts` 同名同流程两端各写一遍（rules §四明确禁止项）。workplace 段分段弃权、指纹透传等口径与 agent-runner 同源（:73-79 注释）。
4. **`ipc/handlers/vfs.ts`（626 行）**：
   - `write` :262-294：flag 判定 → `VfsRoots.sessionContextOfPath` 会话分支 → baseline 读 → 外部漂移检测（:275-281）→ `userVfsTurn.save` 与 `vfs.write` 双分支 → 推送变更。
   - `remove` :319-346：会话分支删除 + `workplace(...).deleteRules` 规则清理（:333-334）；否则 `VfsParts.deleteEntry(cleanupRules)`（:338）。
   - `rename` :348-392：`findEntryKindBeforeRename`（:107-115，先探类型再删）→ rename → **目录时迁移 workplace 规则**（:364-367、:383-386，注释 :362-363 明写「对齐 mobile 的 migrateWorkplaceDirRename 口径」——两端各写一遍的实锤）。
   - `ingestBatch` :160-238：宿主目录树递归展开（`walkDir` :130-152）→ `planBatchIngest` → needs_confirm 协议（:189-198）→ 会话子树 writer 适配器（:209-223，writeFile 内含 baseline→createFile/save 分叉）vs `applyBatchIngest` 分支（:227-231）。
   - `exportZip` 默认名推导链 :400-429（fileName > 子目录末段 > 项目名 :416-423 > 备用名）+ 保存对话框；`fileExport` :534-570（plan 单条目安全闸 :547-549、basename 推导）。
5. **`ipc/handlers/mcp.ts`**：`saveServer` :105-158——ID 正则校验（:111）、URL 校验（:113）、normalize、**bearer 明文写入时机三分支**（create 后写 :134-137 / 换 ID 走 `McpServerRename.withAfterStep` 回滚链 :138-145 / 原地先写后 save :146-150）、invalidate（:153）；`oauthStatuses` :278-302（list → 逐 server `rt.secretStore.get` + JSON 解析判 authorized :286-296）；`toolList` :211-224（`serverTools` ∪ `listDisabledTools` 合并判 disabled）。`oauthStart` :244-276 是 loopback server + 超时 + `shell.openExternal`——属平台能力（合规面）。
6. **`services/cloud-sync.service.ts` + `services/cloud-sync-config.store.ts`**：desktop 侧自建 `CloudSyncConfigStore`（kkv+secretStore 上的配置存取，:67/:315 现造）与 `testConnection` 的 S3 客户端拼装/探测（:93-120）；mobile `lib/service/cloud-sync/impl/cloud-sync-config.service.ts` 是同一套的另一半（kkv 键与密钥 ref 同构，见 3.7/3.11）——**云同步配置存取两端各写一遍**。同步执行本体已下沉 core `cloudSyncService`（desktop 只是组装协调器依赖，合规面）。
7. **`ipc/handlers/messages.ts`**：`toDto` :37-63（`MessageMetadata.read` + `MessageBodyText.fromBlocks` + content block 映射——展示 DTO 封装，属「结果封装初步处理」边界内）；`rollback` :232-254：rollback → `annotateDraftService.clear`（:250）→ 状态条推送（:252）三步编排。
8. **`services/agent-run.service.ts`** :23-97：日志钩子壳（onAfterResolveModel 内 provider 查询拼日志 :54-84）+ `OrThrow` 转码（:41-49）——薄壳/平台日志，合规面。
9. **`services/db-backup.service.ts`** :83-90（及 import 链）：busy 计数令牌 + 委托 core `MaintenanceService.exportBackup`（:87）——平台壳，合规面。
10. **`runtime/create-desktop-runtime.ts:64-108`**：MCP 配置读缓存包装（44 行闭包编排：写后重读刷新 servers/disabled 两张缓存 + 启动期首读）——**缓存编排住在 main**，与 mobile `mcp-runtime.service.ts` 各一份。
11. **`services/update-check.service.ts`**：应用更新检查（负责人边界案 2：留前端/桌面，不收）。
12. **`storage/app-ui-prefs.ts`** :32-50：桌面 UI 偏好（主题/富文本/更新检查开关）直读 `runtime.kkv`——界面层偏好，边界案内。

---

## 五、守卫与基线联动面

### 5.1 核心包（packages/core/test/architecture，node:test，均带「守卫有牙」夹具）

| 守卫 | 检查什么 | 公共层收回 / 两端改道后的红面 |
|---|---|---|
| `service-layer-boundary.test.ts`（569 行） | ① api/service 跨域互引绝对零（:379-387）；② internal 全树 + api/factory 对 `api/service`、`api/factory` 声明面的引用按账本 `ASSEMBLY_FACES_ALLOWED`（:96-162，34 条）放行——**账外即红、账内条目失效也红**（:389-404）；③ 仓储禁引管理器/服务，`REPO_DOWNWARD_DEBT` 空表绝对化（:234-239,:406-422）；④ 服务实现调另一服务按 `SERVICE_CALL_DEBT`（:331-345，2 键、带 ×次数），TS 编译器判「服务形态声明」= port 接口 + **impl 的类**（:244-257） | 改造主要红点：符号改类/搬文件 → ② 的 34 条边键逐条核对，失效即红；**④ 只认类**——对象字面量服务（一节 1.1 的 21 件）目前不被认作服务形态，改成类后若仍有服务调它们会冒出**新键→红**；把 `session-fs`、`compaction`、`maintenance` 等域撤并时 ② 里对应条目（如 `:134-135`）要删 |
| `domain-layer-direction.test.ts`（794 行） | R1-R5 层序（`LAYER_ORDER` :35）+ `MIGRATION_DEBT`（:293-333，14 键）；结构①-④（service/<功能> 一级只 port/impl :532-539、service/** 无 logic :541-548）；命名①-③（service impl 只 `*.service.ts` :571-582）；api 声明面引用守卫（:626-627）；generated/ 专区；sksp 归位 | 公共层符号收回（`api/common/chat|agent|skills|...` 搬 `internal/domain/component`）→ 文件移动会触发 MIGRATION_DEBT 键路径改写与结构/命名断言；`MIGRATION_DEBT` 里 6 条 session-kkv 相关键（:316-333）若抽窄读口要同步清账 |
| `api-factory-layout.test.ts`（54 行） | factory 根下除 index.ts 零平铺 .ts | 工厂改类/撤目录时新文件布局要继续守「一功能一子目录」 |
| `infra-entry-export-snapshot.test.ts`（324 行） | driver 出口快照锁形 | `TokenizerFamilyRegistry` 若换出口形态（driver/nmtp 转出撤掉），快照要同步重建 |
| `scripts/check-public-ownership.mjs`（`npm run check:public-ownership`） | api 四层出口文件（service/<域>/index、model/<域>/index、factory、driver、common/index）每个具名 re-export 的来源域归属；来源域≠出口域且不命中例外即 MISPLACED | **本轮实跑：PASS（439 个 re-export 符号，跨域 0）**。符号收回后各域 index 的 re-export 变化本身不红（按归属判定）；若把业务零件塞进不匹配的域出口会被抓 |

### 5.2 手机端（apps/mobile/__tests__，jest）

| 守卫 | 检查什么 | 红面 / 静默失效 |
|---|---|---|
| `chat-sessions-static-guard.test.ts`（1612 行，主守卫） | T-U0 落位清单（:594-826，components/screens 分拣「清单与预期完全相等」断言）；T-U0 ui 纯度（:827-913）；T-U1 层方向（:914-1020）；T-U2 仓储 impl 迁移债（:1021-1063）；服务组装守卫规则十~十三（:1182-1300）：规则十 界面/hooks/logic/model 深引 impl\|port 为零（:1193）、规则十一 具名 `Services.get` ⊆ `SERVICE_ROW_NAMES`（:1072）+ 一条文件锁白名单（:1074-1076）、规则十二 lib/service 跨域引 impl\|port 为零 + 引仓储 impl 只许 registry.ts + impl 内不取登记表、规则十三 零 `MobileNovelMasterRuntime` 标识符与 runtime 成员访问（`RUNTIME_EXEMPT` = registry.ts + service-set.port.ts，:1084）；**`CORE_UI_TOOLS` 界面层引用白名单**（:1355，56 符号，含 SmartSortParts/SearchParts/ChatParts/VfsParts/ChatPresentationService/PromptService/WorkplaceOpsService/ToolSummary/ChatLinkResolver/PatternInput/SmartSortPattern/SmartSortHighlight/composerAtPath/composerChips/BuiltinToolProbe 等将被收回的零件名） | 文件新增/移动 → T-U0 清单红；零件符号收回改名 → 老名字在白名单里变冗余**不红**（守卫只查「名单内名字的 import 是否越层」），但界面若改引新名字必须先入清单（注释 :1338-1341「只增不改」纪律与删除先例）。**静默失效点**：规则十~十三全部不扫 `@novel-master/core/*` 说明符——「mobile lib/service 引 core 服务」没有任何守卫（规则二落地的新守卫位）；别名导出（annotate-draft.service.ts:16 形态）无守卫 |
| `lib/placement-rules.test.ts`（158 行） | lib 零 .tsx/零 React 运行时值、老目录禁区、toast 真源、`ALLOWED_RN_API_FILES` 只减不增 | service impl 文件搬家/改名时按路径的登记要同步，否则悬空红 |
| `webview-asset-guard.test.ts`（285 行） | 四包资产管线三处锚点（`android/app/build.gradle`、`scripts/build-webview.mjs`、iOS pbxproj、`webview-asset-uri.ts` 类型）+ 产物目录退役包断言；「webview 层」另有 eslint 门 A（`apps/mobile/eslint.config.mjs:238-253`，扫 src/web 老浏览器构造） | 与本次收回**无联动面**（不红不失效） |
| `settings-copy-static-guard.test.ts` | CJK 文案豁免按 文件:片段 记键（含 service impl 路径条目） | impl 文件搬家 → 豁免条目悬空红，需随迁 |
| `tokenizer-driver-import-guard` / `vfs-path-usage-static-guard` / `chat-tab-provider-static-guard` | lib/service+lib/logic 零驱动包内部子路径；自拼根路径禁令；`Services.get('chatSessions'/'chatProjects')` 行名锁 | 行名与扫描面都不受符号收回影响（不红）；若登记行名变了 chat-tab-provider 会红 |

### 5.3 按路径基线账（scripts/ 与 tools/nm-style）

| 基线 | 键数（本轮实读） | 门禁命令 | 改造联动 |
|---|---|---|---|
| `scripts/throw-audit-baseline.json` | 257 站点键（`sites` 段，node 实读计数） | `npm run check:throw-audit`（`nm-style throw-audit --gate`） | 服务文件改类/搬家 → 站点文本键变化：旧键消失不拦、新键 gate 拦 → 重跑 `--write-baseline` 并人工复核 disposition（ALLOWED/BOUNDARY/KEEP）随迁 |
| `scripts/iife-baseline.json` | 15 键 | `npm run check:iife` | `desktop-runtime-singleton.ts` 的装配 IIFE（DesktopDb.get 等）若随 runtime 改造重写会换键，需重建 |
| `scripts/bare-exports-baseline.json` | 基线 0 文件；**本轮实跑 gate bare → FIND：当前红 9 处**（全是 mobile `lib/service/*/impl` 的 `createXxx`） | `nm-style gate bare` | mobile 创建函数改类后 9 键消失、门自动转绿；core 侧新增裸导出会拦（create-turn 类工厂若保持裸函数形态需 keep-bare 注记） |
| `scripts/dup-signatures-baseline.json` / `namespace-baseline.json` | namedGroups/shapedGroups；namespace 键=`<文件>#<限定名>` | `nm-style gate dup` / namespace gate | 对象字面量表改类后 namespace 键形态变化 → 重建 namespace 基线 |
| `tools/nm-style/known-false-positives.json` | 11 活跃条目 + 22 retired（suppressPrefixes 整路径跳过） | `nm-style check` 汇总层 | 服务 impl 路径在 suppressPrefixes 内的条目随文件搬家要同步 |

### 5.4 会红 / 静默失效一览

- **会红**：`service-layer-boundary` ②④（边键失效/新调用键）；`domain-layer-direction` 结构与命名断言（service impl 必须 `*.service.ts`、域目录只 port/impl）；mobile T-U0 落位清单；`check:throw-audit` / `check:iife`（站点键变化）；`check:public-ownership`（跨域塞桶）；placement-rules / settings-copy（文件搬家时按路径登记悬空）。
- **静默失效（现有守卫抓不到，需要新增）**：① 换名直接导出（rules §五禁形态）无任何守卫——`service-layer-boundary` ④ 抓调用不抓 `export const A = B`，hygiene 段按标识符计数也抓不到别名形态；② mobile `lib/service/**` 引 `@novel-master/core/service` 无守卫；③ 桌面端没有任何静态守卫锁「main 直引 core 单例/store」（agent.ts 直接 import `agentRulesService`/`agentActivityService`，`messages.ts` import `annotateDraftService`，均无拦）；④ 两端 runtime 字段暴露存储（`DesktopNovelMasterRuntime`/`MobileNovelMasterRuntime` 的字段清单）无静态锁——规则十三只管 mobile 界面层不摸 runtime，runtime 本身定义在 lib/manager 豁免面（`MIGRATION_DEBT_MANAGER_SERVICE` :576）。

---

## 六、测试联动面：将被收回符号的测试引用数量与分布

### 6.1 公共层业务零件（`core/common` 的 chat/agent/skills/search/smart-sort-rule/vfs/prompt/tool/cloud-sync/update-check/token-format 子路径）

- 按子路径 grep：三端 **0 个文件**按 `@novel-master/core/common/<业务段>` 直引（全部走 `@novel-master/core/common` 根 barrel 的具名 import）——命令 `grep -rln "core/common/chat\|core/common/agent\|…\|core/common/token-format" packages/core/test apps/desktop/test apps/mobile/__tests__ apps/mobile/src apps/desktop/src` → 0/0/0。
- 按符号名统计（PAT：`AttachmentScanner|ComposerAtPath|ComposerChips|ComposerSendPolicy|MessageBodyText|MessageMetadata|resolveChatLinkTarget|RollbackConfirm|SkillToolRef|AgentYamlCodec|BuiltinToolProbe|CurlImport|MatchSmartSortPattern|ParsePatternInput|SplitSmartSortHighlightSegments|VfsZipArchive|VfsZipPath|FormatVfsErrorForUser|ValidateEntryName|VfsToolFilePath|AgentPromptLayoutValidate|CloudSyncStatusParser`）：
  - desktop（src+test）：**10 个文件**（如 `main/ipc/handlers/agent-registry.ts`、`messages.ts`、`vfs.ts`、`services/cloud-sync.service.ts`、`vfs-zip.service.ts` + test 5 件）；
  - mobile（src+test+e2e）：**35 个文件**。
  - 命令：`grep -rlE "<PAT>" apps/desktop/src apps/desktop/test --include="*.ts" --include="*.tsx" | wc -l`（→10）；同款 mobile（→35）。

### 6.2 服务单例 / 对象字面量符号（改类/收回后测试要改道）

PAT：`annotateDraftService|agentRulesService|agentActivityService|ChatParts|ChatAttachmentScanService|ChatPresentationService|PromptTokenUsage|LastPromptUsage|DefaultPromptUsageService|createPromptUsage|DefaultAgentRunLifecycleService|DefaultCompactionRunService|DefaultMcpConfigService|SearchParts|SmartSortParts|VfsParts|WorkplaceOpsService|chatAnnotateDraftStore|cloudSyncService`；命令：`grep -rlE "<PAT>" <树> --include="*.ts"`。

| 仓段 | 文件数 | 分布 |
|---|---|---|
| `packages/core/test` | **9** | agent-runner-token-cache、chat-annotate-draft-store、sqlite-session.repository、compaction-conditions/token-ratio-trigger、infra/tokenizer/chat-token-estimate-memo、package-exports 三件（duplicate-export-consistency / exports-resolve-api / public-subpath-allowlist——公开面快照锁，符号改名必红）、service/tokenizer/prompt-usage.service |
| `apps/desktop/test` | **18** | agent-activity、agent-prelude-terminal、agent-run-early-exit、agent-run-lifecycle、chat-annotate-draft、cloud-sync-export-outcome、cloud-sync-pull-accounting、composer-at-path、db-maintenance-handlers、forward-agent-activity、ipc/smart-sort-rule-match、messages-rollback-annotate-clear、notify-composer-status-after-kkv-clear、preview-recogito-md、rollback-annotate-restore、rollback-composer、smart-sort-rules-view、use-agent-run-lifecycle |
| `apps/mobile/__tests__ + e2e` | **16** | agent-yaml.service、chat-annotate-draft、chat-composer-draft、chat-prompt-tokens、chat-sessions-static-guard（白名单含符号名）、cloud-sync.service、manual-compaction、mcp-config-store、mcp-oauth-service、mobile-prompt-token-counter、project-composer-status-clear、session-prompt-input-workplace-bail、session-stream-unit-pipeline、use-chat-tab-message-actions-compaction、use-chat-tab-message-actions-rollback、vfs-file.manager |
| mobile src 内 `*.test.ts` | 0 | — |

---

## 七、 uncertainties（没查清、需方案撰写者注意）

1. `run-agent-turn.service.ts`（1333 行）只读了导出结构、`createTurnService` 首尾与编排头注释（:1-21），中段约 1000 行编排体未逐行读；其编排步骤清单以文件头与 grep 到的装配点为准。
2. desktop `services/cloud-sync.service.ts`（522 行）只读了前 120 行（configStore/testConnection），pull/push 编排体与 `cloud-sync-config.store.ts`（244 行）未通读，只按 grep 键位引用。
3. core `tokenizer/impl/prompt-usage.service.ts`（424 行）读了结构与缓存段（:44-130），resolve 主编排未逐行读。
4. 手机端 `lib/service` 各 impl 的内部编排未逐文件审（本轮任务只要求创建函数清单与构造签名；deps 字段形状也未逐 port 展开）——那是 inventory-mobile 的地盘。
5. desktop 小 handler（preferences/sessions/skills/smart-sort-rule/workplace/prompt/usage-stats/app-info/backup/compaction 等）按体量与抽验归为转调型，未逐行通读；`sessions.ts:179` 有 state 读已记入 3.10。
6. 「webview 层白名单」按字面没有找到独立的「webview 层 core 引用白名单」测试；实测存在的是 `webview-asset-guard` 的四包清单锚点与 eslint 门 A（扫 src/web 老浏览器构造）。若负责人指的是另一份清单，请指认文件。
7. core `AgentServiceFactory.createAbortRegistry` 与两端自拼 `agentAbortRegistry` 的键空间差异（裸 sessionId vs `ABORT_KEY.agent` 前缀、共享/自建实例）是读两边代码得出的行为结论，未跑行为测试验证。
8. 泛化 `abortRegistry`（3.4）承载的多是各端平台长任务（备份/云同步/维护/模型拉取）的取消接缝——它算「中断登记内部状态」还是平台能力，rules 没有点名，需方案拍板。
