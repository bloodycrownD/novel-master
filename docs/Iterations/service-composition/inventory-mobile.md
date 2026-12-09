# 手机端服务组装现状摸底（inventory-mobile）

- 工作区：`D:/worktree/di`（分支 `refactor/2.0-di`），摸底日期 2026-12-09。
- 范围：`apps/mobile/src` 的 lib/service、lib/repository、lib/manager、lib/hooks、lib/logic、lib/model 与 bootstrap 重建链。
- 口径：所有 grep 排除 `__tests__`；行号以本工作区当前文件为准。风格依据 `.agents/skills/nm-code-style/SKILL.md` 与 `.agents/skills/nm-rn-style/SKILL.md`（rn-style §6 定了「仓储分 port/impl、使用方只经工厂取」「依赖方向 shell → screens → components → hooks → service → manager → repository/port」）。
- 方法说明：结论均来自本会话实际读过的文件与跑过的 grep（grep 命令与计数在正文各节给出）；没查到的写进文末 uncertainties。

---

## 0. 总骨架

三条全局取用通道（都是模块级 holder + provide/get）：

| 通道 | 文件 | 写入方（唯一） | 读取形态 |
|---|---|---|---|
| `Services` | `apps/mobile/src/lib/service/services.ts:13-28` | `bootstrap/app-entry.ts:103` | `Services.get().<域>.<方法>` |
| `Repositories` | `apps/mobile/src/lib/repository/repositories.ts:27-37` | `bootstrap/app-entry.ts:102` | `Repositories.get().<仓储>` |
| `RuntimeHolder` | `apps/mobile/src/lib/service/runtime-holder.ts:17-39` | `bootstrap/app-entry.ts:104` | `RuntimeHolder.get()` |

关键结构事实：**`ServiceSet` 注册表只有 14 个成员（service-set.port.ts:22-40），而 lib/service 目录下有 17 个域、42 个 impl 文件**。chat、files、projects、scope、vfs 五个域共 28 个服务**不在注册表里**，界面与 hooks 以「直接 import `impl/*.service.ts` 的静态对象」或「在调用点自己跑工厂」的方式消费（见 §3.5）。`lib/service/README.md:49` 的守卫口径解释了这个现状：守卫测试只放行 `services.ts` 与 `service-set.port.ts`，但「聊天树的 `files`/`chat`/`projects` 老式服务暂不拦」。

---

## 1. lib/service 十七个域总表

### 1.1 注册表内成员（ServiceFactory 构造，14 个）

`ServiceFactory.create(runtime, store): ServiceSet` 是唯一 import 各域 `createXxxService` 的地方（service-factory.ts:23-43）；签名收 `runtime: MobileNovelMasterRuntime` 与 `store: UiPrefStore`（service-factory.ts:25）。

| # | ServiceSet 成员 | 端口（interface 名 @ 文件:行） | 实现（构造形态 @ 文件:行） | 创建时注入的 deps（service-factory.ts 行号） | 方法体内另外取的外部东西 | 生产调用方（经 `Services.get().<成员>`） |
|---|---|---|---|---|---|---|
| 1 | `appearance` | `AppearanceService` @ appearance/port/appearance.port.ts:15 | 工厂 `createAppearanceService(deps)` @ appearance/impl/appearance.service.ts:26 | `{store}`（:27） | 方法内现取 `Repositories.get().appearancePref`（appearance.service.ts:16,30）；`Scheme`（@/ui/theme/scheme，:9,34） | ServiceFactory:27；ThemeProvider.tsx（5 处 Services.get()，域归属未逐行验证）、设置类屏幕（见 §3.2 分布） |
| 2 | `chatConfig` | `ChatConfigService` @ chat-config/port/chat-config.port.ts:38 | 工厂 `createChatConfigService(deps)` @ chat-config/impl/chat-config.service.ts:14 | `{preferences: runtime.preferences, compaction: runtime.compactionConditions, store}`（:28） | 方法内现取 `Repositories.get().uiPref`（chat-config.service.ts:16-17）；`APP_UI_KEY_CHAT_RICH_TEXT`/`APP_UI_KEY_MESSAGE_NOTIFICATION`（@/lib/repository/app-ui-keys，:8） | ServiceFactory:28；novel-master-context.tsx:219,252（notifications 开关）、ChatConfigScreen（5 处 Services.get()） |
| 3 | `updates` | `UpdatesService` @ updates/port/updates.port.ts:34 | 工厂 `createUpdatesService(deps)` @ updates/impl/updates.service.ts:21 | `{store}`（:29） | **工厂体内**取 `Repositories.get().uiPref`（updates.service.ts:23，构造期求值）；`CheckForUpdates`（@/lib/logic/updates/check-for-updates，:13）、`AppMeta`（@/lib/model/updates/app-meta，:12）、`APP_UI_KEY_UPDATES_*`（:10） | ServiceFactory:29；AboutScreen（9 处 Services.get()）、lib/hooks/updates/useAutoUpdateCheck.ts:41,53 |
| 4 | `storage` | `StorageService` @ storage/port/storage.port.ts:18 | 工厂 `createStorageService(deps)` @ storage/impl/storage.service.ts:29 | `{conn: runtime.conn, abortRegistry, kkv, secretStore}`（:30） | 内部 `createDbBackupService(deps)`（:88）、`LogExport`（:23→成员 ：94）；`agentActivity`（@/lib/manager/agent-activity，:19,43,61）；`Repositories.get().fileIo`（:33）；core `MaintenanceService`（:12）；`maintenanceBusy`（@/lib/logic/storage/db-maintenance-busy，:22） | ServiceFactory:30；StorageConfigScreen（8 处 Services.get()） |
| 5 | `agents` | `AgentsService` @ agents/port/agents.port.ts:63 | 工厂 `createAgentsService(deps)` @ agents/impl/agents.service.ts:21 | `{registry: runtime.agentRegistry, state: runtime.state, sessions: runtime.sessions, providers: runtime.providers, providerModels: runtime.providerModels}`（:31） | core 单例 `agentRulesService`（agents.service.ts:10,114,157）、core 纯件 `AgentYamlCodec`/`BuiltinToolProbe`（:9）、`YamlDocumentManager`（@/lib/manager，:16）、`AgentEditorState`/`AllocateAgentDisplayName`（@/lib/logic/agents，:13,15） | ServiceFactory:31；AgentList（7）、AgentEditorForm（5）、AgentPickerModal（3）、AgentsSettingsScreen（1）（Services.get() 处数） |
| 6 | `cloudSync` | `CloudSyncService` @ cloud-sync/port/cloud-sync.port.ts:18 | 工厂 `createCloudSyncService(deps)` @ cloud-sync/impl/cloud-sync.service.ts:14 | `{conn, abortRegistry, kkv, secretStore}`（:32） | 内部 `createCloudSyncConfigStore(deps)`（:8→17）、`CloudSyncProgressUi`（:10→19）、展开 `createCloudSyncFlow(deps)`（:9→22，见 §1.3 cloud-sync 行） | ServiceFactory:32；CloudSyncConfigScreen（6）、CloudSyncProgressScreen（6）、CloudSyncStorageScreen（3）；pull/push 的 `onRebootstrap` 回调链（见 §4） |
| 7 | `usageStats` | `UsageStatsDomainService` @ usage-stats/port/usage-stats.port.ts:37 | 工厂 `createUsageStatsService(deps)` @ usage-stats/impl/usage-stats.service.ts:10 | `{usageStats: runtime.usageStats}`（:33） | 无（纯闭包薄委托 core `UsageStatsService`，:11-21） | ServiceFactory:33；TokenUsageStatsScreen（5）、MetricDetailSheet（2） |
| 8 | `smartSortRule` | `SmartSortRuleDomainService` @ smart-sort-rule/port/smart-sort-rule.port.ts:33 | 工厂 `createSmartSortRuleService(deps)` @ smart-sort-rule/impl/smart-sort-rule.service.ts:15 | `{rule: runtime.smartSortRule}`（:34） | `YamlDocumentManager`（@/lib/manager，:8,30,47）、core `Errors`/`SerializationParseText`/`SerializationStringifyText`（:5-7） | ServiceFactory:34；SmartSortRulesScreen（9）、SmartSortRuleEditorScreen（3） |
| 9 | `providers` | `ProvidersService` @ providers/port/providers.port.ts:70 | 工厂 `createProvidersService(deps)` @ providers/impl/providers.service.ts:11 | `{providers, providerModels, state: runtime.state, savedModelRepo: runtime.savedModelRepo, sessions: runtime.sessions}`（:35） | `ModelDisplayLabel`（@/lib/logic/providers，:6,47） | ServiceFactory:35；ProvidersScreen（9）、ProviderDetailScreen（8）、ModelPickerModal（8）、ModelSamplingScreen（7）、KeyValueListScreen（4）、ProviderFetchModelsScreen（4）、ProviderCreateScreen（1） |
| 10 | `search` | `SearchService` @ search/port/search.port.ts:28 | 工厂 `createSearchService(deps)` @ search/impl/search.service.ts:12 | `{store: runtime.searchConfig}`（:36） | 无（core `SearchConfigStore` 的同名闭包薄委托，:14-23） | ServiceFactory:36；SearchEngineDetailScreen（9）、SearchEnginesScreen（3） |
| 11 | `mcp` | `McpService` @ mcp/port/mcp.port.ts:39 | 工厂 `createMcpService(deps)` @ mcp/impl/mcp.service.ts:38 | `{mcp: runtime.mcp, secretStore}`（:37） | `Linking`（react-native，:22）、`AppToast`（:25）、core 单例 `DefaultMcpConfigService`（:24,106-108,156）；模块级 `pendingAuthorization`（:34，进程内 OAuth 待回调槽） | ServiceFactory:37；novel-master-context.tsx:272（`oauth.listen()`）、McpServerDetailScreen（10）、McpServersScreen（2） |
| 12 | `skills` | `SkillsService` @ skills/port/skills.port.ts:71 | 工厂 `createSkillsService(deps)` @ skills/impl/skills.service.ts:11 | `{skills: runtime.skills, vfs: runtime.vfs.bind(runtime), vfsIo: runtime.vfsIo(), projects: runtime.projects}`（:38，注意 `vfs`/`vfsIo` 在装配期求值一次） | `Repositories.get().vfsIo.exportBytes`（:42） | ServiceFactory:38；SkillFormScreen（11）、SkillsSettingsScreen（5）、SkillPanelScreen（2）、SkillDetailScreen（2）、SkillPicker（1） |
| 13 | `notifications` | 无独立 port——成员类型就是 `typeof AgentFinishedNotification`（service-set.port.ts:37） | 模块级单例直露：manager/agent-finished-notification.manager.ts:225（`export const AgentFinishedNotification`） | 不构造（service-factory.ts:39 直传单例） | 自持模块级状态（notificationState :35-40、tapSlot :43-54、keepAliveState :62-81、keepAliveLabels :84） | novel-master-context.tsx:257（`setResidentEnabled`）；session-lifecycle.service.ts:71（stopKeepAliveService）；session-stream-unit-manager.service.ts:112 |
| 14 | `agentActivity` | 无独立 port——`Pick<typeof agentActivity,'isActive'\|'subscribe'>`（service-set.port.ts:39） | manager/agent-activity.ts:11（`export const agentActivity = agentActivityService`，core 单例引用别名） | 不构造（service-factory.ts:40 直传） | 无 | SessionDetailScreen、CloudSyncStorageScreen、StorageConfigScreen、ChatTabProvider（符号 grep 命中）；storage.service:43,61、db-backup.service:214,259、cloud-sync-coordinator.ts:30,176、session-stream-unit-manager.service.ts:109 |

### 1.2 注册表外的静态服务（22 个）

这些服务**不进 ServiceSet**，界面/hooks 直接 import `impl/` 文件里的静态对象（构造形态 `export const XxxService: XxxPort = {...}`），或经别的服务转发。依赖获取方式分三类：调用处 `RuntimeHolder.get()`、方法参数收 runtime/deps、模块顶层直引。

| 域 | 服务（导出名） | 端口 | 实现文件:行（形态） | 外部依赖与获取方式 | 生产调用方（import 行） |
|---|---|---|---|---|---|
| chat | `MessagesService` | `MessagesService` @ chat/port/messages.port.ts:14 | chat/impl/messages.service.ts:16（静态对象） | `RuntimeHolder.get()` 7 处（:17,18,19,21,23,24,25）；同域 `ManualCompactionService`（:10,23） | ChatTabScreen.tsx:25、SessionDetailScreen.tsx:25、SubagentSessionScreen.tsx:42、ChatStreamMetricsBarLive.tsx:22、ChatTabProvider.tsx:59、useChatComposerController.ts:48、useChatTabController.ts:17、useChatTabMessageActions.ts:24 |
| chat | `SessionsApi` | `SessionsApi` @ chat/port/sessions-api.port.ts:13 | chat/impl/sessions-api.service.ts:13（静态对象） | `RuntimeHolder.get()` 5 处（:14,15,16,18,20）；`ChatComposerDraft`/`ChatAgentMeta`（@/lib/logic/chat，:8,9） | novel-master-context.tsx:13、ChatTabScreen.tsx:26、SessionDetailScreen.tsx:26 |
| chat | `AnnotateDraftService` | `AnnotateDraftService` @ chat/port/annotate-draft.port.ts:8 | chat/impl/annotate-draft.service.ts:16（静态对象） | core 进程级单例 `annotateDraftService`（:10，import 后直呼） | FileMarkdownPreview.tsx:15、useChatComposerController.ts:47、useChatTabMessageActions.ts:18 |
| chat | `ChatPromptTokenLabel` + `PreciseUpgrade` | 同名 @ chat/port/chat-prompt-tokens.port.ts:67 / :103 | chat/impl/chat-prompt-tokens.service.ts:48 / :402（静态对象） | **runtime 走方法参数**（`rt`/`runtime` 首参，见 §3.3）；模块级 `promptUsage = createPromptUsage()`（:41）；同域 `SessionPromptInputService`（:30）；core `TokenFormat`（:29） | useChatTabScope.ts:16（`import * as promptTokens`，全仓唯一消费文件） |
| chat | `ChatTranscriptEngine` | `ChatTranscriptEngine` @ chat/port/chat-transcript-engine.port.ts:14 | chat/impl/chat-transcript-engine.service.ts:34（静态对象，键照读值丢弃的退役开关） | `Repositories.get().uiPref.readEnumPref`（:47） | ChatTabProvider.tsx:58（全仓唯一消费点） |
| chat | `ManualCompactionService` | `ManualCompactionService` @ chat/port/manual-compaction.port.ts:41 | chat/impl/manual-compaction.service.ts:28（静态对象） | **`run(runtime, scope, hooks)` 方法参数收 runtime**（:29）；core `DefaultCompactionRunService`（:15） | messages.service.ts:10,23（`MessagesService.runManualCompaction` 转发；无 UI 直引） |
| chat | `MessageRollbackService` | `MessageRollbackService` @ chat/port/message-rollback.port.ts:11 | chat/impl/message-rollback.service.ts:8（静态对象，单行薄委托） | **`rollback(runtime, scope, ...)` 方法参数收 runtime**（:9） | useChatTabMessageActions.ts:23 |
| chat | `PromptPreviewService` | `PromptPreviewService` @ chat/port/prompt-preview.port.ts:15 | chat/impl/prompt-preview.service.ts:49（静态对象） | `RuntimeHolder.get()`（:51）；core `agentRulesService`/`PromptService`/`ThinkingContext`（:5-11）；同域 `SessionPromptInputService`（:14,55） | RealPromptScreen.tsx:21 |
| chat | `SessionPromptInputService` | `SessionPromptInputService` @ chat/port/session-prompt-input.port.ts:29 | chat/impl/session-prompt-input.service.ts:21（静态对象） | **`build(runtime, scope, ...)` 方法参数收 runtime**（:22）；core `agentRulesService`/`PromptAssemble`/`PromptService`/`WorkplaceOpsService`（:8-14） | prompt-preview.service.ts:14、chat-prompt-tokens.service.ts:30（仅 lib 内部） |
| chat | `SessionLifecycleManager` | 同名 @ chat/port/session-lifecycle.port.ts:19 | chat/impl/session-lifecycle.service.ts:25（静态对象） | `AgentFinishedNotification`（@/lib/manager，:10,71）、`SessionViewCache`/`ChatComposerDraft`（@/lib/logic/chat，:8,9）；repo/evict 闭包**方法参数注入**（:33,51,67） | sessions.service.ts:9（同域）、useChatTabScope.ts:27 |
| chat | `SessionsService`（会话管理域服务） | `SessionsService` @ chat/port/sessions.port.ts:31 | chat/impl/sessions.service.ts:21（工厂 `createSessionsService(deps)`，deps 型 `SessionsServiceDeps` @ sessions.port.ts:17） | `RepositoryFactory.session(deps.sessions)`（:22）；同域 `SessionLifecycleManager`（:9）；`SessionDefaultTitle`（@/lib/logic/chat，:11）；进程级 `copyLocks`（:15，跨工厂实例共享） | **唯一生产调用点在 hook**：useChatTabScope.ts:31 import、:111 构造（deps 全部取自 `runtime.sessionStreamUnitManager`） |
| chat | `SessionStreamUnitManager`（class） | 同名 @ chat/port/session-stream-unit-manager.port.ts:371 | chat/impl/session-stream-unit-manager.service.ts:179（class，`constructor(params: SessionStreamUnitManagerParams)` @ :277） | `params.runtime: SessionStreamManagerRuntime`（port :205，`Pick<MobileNovelMasterRuntime,'eventBus'\|'abortRegistry'\|'sessions'\|'projects'\|'messages'> & {sessionKkv?}`）构造注入；`AgentRunService`（:110，:280 作为默认 `runAgentTurn`）、`AgentFinishedNotification`（:112）、`agentActivity`（:109）、`SessionStreamUnit`（:113）、`AppState`（react-native，:123）、lib/logic 五件（:114-119） | 唯一构造点 bootstrap/app-entry.ts:25,75；消费走 `runtime.sessionStreamUnitManager`（runtime.port.ts:122）与 `MessagesService.streamUnits()`（messages.service.ts:24）；类型消费者：ChatStreamMetricsBarLive.tsx:23、ChatTabProvider.tsx:50、SubagentSessionScreen.tsx:47、lib/logic/chat/transcript-stream-projection.ts:14-15、session-stream-webview-adapter.ts:20 |
| chat | `SessionStreamUnit`（class） | 无独立 port（类型并进 manager port） | chat/impl/session-stream-unit.ts:161（class） | 由 manager 构造并路由；模块常量 `SESSION_STREAM_MESSAGES_PAGE_SIZE`（:76）、`STREAM_ROW_IDS_LIMIT`（:152）、`isSettled`（:1499） | session-stream-unit-manager.service.ts:113；ChatStreamMetricsBarLive.tsx:24（用 `isSettled` 静态） |
| files | `FilesService` | `FilesService` @ files/port/files.port.ts:62（含窄句柄 `VfsServiceHandle` :22、`WorkplaceHandle` :44） | files/impl/files.service.ts:14（静态对象） | `RuntimeHolder.get()` 5 处（:18,31,47,70,75）；`Repositories.get().vfsIo.pickImportBytes`（:11,25）；跨域 impl `UserVfsTurnManager`（:10,19）；core 开关 `userVfsUnifiedToolTurnFlag`（:7,64） | SubagentSessionScreen.tsx:41、FileEditorScreen.tsx:15、GlobalTemplateScreen.tsx:19、FileReferencePicker.tsx:17、useChatTabScope.ts:17、use-skill-zip-pick.ts:9、useVfsFileManager.ts:17、useVfsTemplateSync.ts:11 |
| files | `FileHistoryService` | `FileHistoryService` @ files/port/file-history.port.ts:11 | files/impl/file-history.service.ts:15（静态对象） | `RuntimeHolder.get().conn`（:12,19,29）——每次调用现拼 `VfsRuntimeFactory.createFileHistory(conn)`（:10） | FileHistoryScreen.tsx:17 |
| files | `VfsMarkdownPreviewEngine` | `VfsMarkdownPreviewEngineService` @ files/port/vfs-markdown-preview-engine.port.ts:10 | files/impl/vfs-markdown-preview-engine.service.ts:17（静态对象） | `Repositories.get().uiPref.readEnumPref`（:23，store 由方法参数传入） | FileMarkdownPreview.tsx:14 |
| projects | `ProjectsService`（侧边栏域服务） | `ProjectsService` @ projects/port/projects.port.ts:17 | projects/impl/projects.service.ts:20（工厂 `createProjectsService(deps)`，deps 型 `ProjectsServiceDeps` @ projects.port.ts:10） | `RepositoryFactory.project(deps.projects, deps.sessions)`（:21）；`ProjectLifecycleManager`（:8,36）；`SessionViewCache`/`ChatTranscriptScrollCache`（:6,7）；进程级 `copyLocks`（:14） | **唯一生产调用点在 hook**：useChatTabScope.ts:30 import、:551 构造 |
| projects | `ProjectComposerStatusService` | 同名 @ projects/port/project-composer-status.port.ts:7 | projects/impl/project-composer-status.service.ts:14（静态对象） | core 单例 `annotateDraftService`（:9,17）；`ChatComposerDraft`（@/lib/logic/chat，:11,26,38） | SessionDetailScreen.tsx:36、useChatComposerController.ts:52、useChatTabMessageActions.ts:21、vfs/impl/user-vfs-turn.service.ts:12、vfs/impl/workplace-block.service.ts:8 |
| scope | `MobileScope` | `ScopeService` @ scope/port/scope.port.ts:10 | scope/impl/scope.service.ts:29（静态对象） | **`load(runtime)`/`setMobileProject(runtime, ...)`/`setMobileSession(runtime, ...)` 方法参数收 runtime**（:35,84,98） | bootstrap/app-entry.ts:16,84、novel-master-context.tsx:11,200,238,245,290,306 |
| vfs | `VfsRepositoryApi` | `VfsRepositoryService` @ vfs/port/vfs-repository.port.ts:13 | vfs/impl/vfs-repository.service.ts:16（静态对象） | `RuntimeHolder.get()` 3 处（:20,30,35）现拼 `sessionKkv`/`vfsIo()`/`workplace(rootPath)`；`Repositories.get()` 4 处（:20,25,30,35） | useVfsDirNavigation.ts:11、useVfsTransfer.ts:19 |
| vfs | `VfsEntryManager` | `VfsEntryService` @ vfs/port/vfs-entry.port.ts:75 | vfs/impl/vfs-entry.service.ts:19（静态对象） | **四个 Params 类型携 `runtime`/`vfs`/`workplace` 字段**（port :16,31,46,58）；`Repositories.get().vfs` 3 处（:37,69,79）；跨域 impl `UserVfsTurnManager`（:16） | useVfsEntryActions.ts:15（:219,:230 另直传 `RuntimeHolder.get().workplace(...)`） |
| vfs | `VfsListManager` | `VfsListService` @ vfs/port/vfs-list.port.ts:23 | vfs/impl/vfs-list.service.ts:14（静态对象） | `reloadRows(p: ReloadRowsParams)` 参数携 `vfs`/`workplace`（port :14-21）；`VfsRowMapper`/`VfsDirectChildrenOrder`（@/lib/logic/vfs，:9,11） | useVfsDirNavigation.ts:13 |
| vfs | `UserVfsTurnManager` | `UserVfsTurnService` @ vfs/port/user-vfs-turn.port.ts:41 | vfs/impl/user-vfs-turn.service.ts:15（静态对象） | **`executeSessionOp(runtime, ...)`/`sessionCreateFile(runtime, ...)` 等方法参数收 runtime**（:23,46,52；`sessionRenameFile`/`sessionSaveFile` 的 params 携 runtime，port :22,33）；跨域 impl `ProjectComposerStatusService`（:12,40） | files.service.ts:10、vfs-entry.service.ts:16（仅 lib 内部） |
| vfs | `WorkplaceBlockService` | `WorkplaceBlockService` @ vfs/port/workplace-block.port.ts:12 | vfs/impl/workplace-block.service.ts:11（静态对象） | **`clearSessionKkv(runtime, scope)` 方法参数收 runtime**（:16）；跨域 impl `ProjectComposerStatusService`（:8,18） | useChatTabController.ts:16,28 |

### 1.3 cloud-sync 域内部件（4 文件）

- `createCloudSyncService(deps)` @ cloud-sync/impl/cloud-sync.service.ts:14：组装 `config`（:17）、`progressUi`（:19）、`cancel`（:20）、并展开 `createCloudSyncFlow(deps)`（:22）。
- `createCloudSyncConfigStore(deps)` @ cloud-sync-config.service.ts:45：deps `{kkv, secretStore}`（类型 `CloudSyncConfigDeps` @ cloud-sync/port/cloud-sync-config.port.ts:15）；键常量 `CLOUD_SYNC_KKV_MODULE`/`CLOUD_SYNC_SECRET_REF`（:17,20）。**pull 换代后用新 runtime 的 kkv 重绑一份**（cloud-sync-coordinator.ts:379,395,428 `createCloudSyncConfigStore({...deps, kkv: (await onRebootstrap()).kkv})`）。
- `createCloudSyncFlow(deps)` @ cloud-sync-coordinator.ts:58：deps 型 `CloudSyncServiceDeps = CloudSyncConfigDeps & {conn, abortRegistry}`（:55）。内部：core 单例 `cloudSyncService`（:9）、`S3ObjectStorage`+`AwsRnS3Client`（:24-26）、`ReactNativeBlobUtil`（:27）、`agentActivity`（:30）、跨域 impl `createDbBackupService`（:31，**相对路径 import**）、`maintenanceBusy`（:32）、模块级 `syncBusy`（:49）。`pull(onRebootstrap, options)`（:305）与 `push`（:455）；`onRebootstrap: Rebootstrap` 是「重建 runtime」的回调（类型住 @/lib/model/cloud-sync/cloud-sync-transfer）。
- `CloudSyncProgressLog` @ cloud-sync-progress-log.ts:70（静态对象）：域内进度追踪，无外部服务依赖（`AppLog` + `CloudSyncProgressUi`）。

### 1.4 storage 域其余件

- `createDbBackupService(deps)` @ storage/impl/db-backup.service.ts:39：`Repositories.get()` 7 处（:56,88,100,187,196,242,278）；`MobileDb`（@/lib/infra/db/connection，:25；`pauseReopen`/`closeMobileConnection`/`registerMobileOpSqliteDriver` :104-124）；core `MaintenanceService`/`TdbcOpen`（:15,17,125）；`agentActivity`（:27,214,259）。生产调用方：storage.service.ts:21,88、cloud-sync-coordinator.ts:31,60。
- `LogExport` @ storage/impl/log-export.ts:14（静态对象）：`Repositories.get().fileIo`/`documentIo`（:18,51）。调用方 storage.service.ts:23,94；**port 反向 type 引 impl**：storage/port/storage.port.ts:11。
- `LogSinkMobile` @ storage/impl/log-sink.mobile.ts:24（静态对象）：**直引仓储 impl** `RnFileIo`（:18,34）；生产接线在 `apps/mobile/index.js:13,18,19`（JS 入口，不在 TS 引用扫描面）。

---

## 2. lib/repository

### 2.1 九个功能（8 个仓储成员 + 1 个集合契约）

`RepositorySet` 8 成员（port/repositories.port.ts:15-24）：`project`、`session`、`vfs`、`vfsIo`、`documentIo`、`fileIo`、`appearancePref`、`uiPref`。`StatelessRepositories` = 前 6 个之外的 6 个无状态仓储（:27，即 vfs/vfsIo/documentIo/fileIo/appearancePref/uiPref）。`RepositoryDeps = {projects: ProjectService; sessions: SessionService}`（:30-33）。

| 仓储成员 | 端口 | 实现（形态 @ 文件:行） | 依赖 | 谁在用 |
|---|---|---|---|---|
| `project` | project.port.ts:16（`ProjectPort`） | 工厂 `createProjectRepository(projects, sessions)` @ impl/project.repository.ts:14（sessions 收窄为 `Pick<SessionService,'listByProject'\|'listByParentSession'>` :6-9） | 只收 core 两个服务对象，「不持整个 runtime」（:13） | RepositoryFactory.project（repository-factory.ts:41-43）→ RepositorySet；projects.service.ts:21、app-entry:101 |
| `session` | session.port.ts:15（`SessionPort`） | 工厂 `createSessionRepository(sessions)` @ impl/session.repository.ts:9 | core `SessionService`（:9） | RepositoryFactory.session（repository-factory.ts:47-49）；sessions.service.ts:22、projects.service.ts:21、app-entry:101、StartupCleanupManager（经 app-entry:105 传入 repositories.session） |
| `vfs` | vfs.port.ts:15（`VfsPort`） | 静态对象 `VfsRepository` @ impl/vfs.repository.ts:21 | **方法参数收 core 对象**：`deleteEntry(vfs, path, options)` :27、`createFile(vfs, path)` :37、`createDirectory(vfs, path)` :48、`refreshRuleSnapshot({sessionId, sessionKkv, workplace})` :59-64 | `Repositories.get().vfs`：vfs-entry.service.ts:37,69,79、vfs-repository.service.ts:20 |
| `vfsIo` | vfs-io.port.ts（`VfsIoPort`） | 静态对象 `VfsIoRepository` @ impl/vfs-io.repository.ts（含 `VfsSingleFileDocumentPick` :50） | 同 impl `DocumentIo`（:17）、`RnFileIo`（:19）；core `VfsParts`/`VfsZipArchive`（:9,10） | `Repositories.get().vfsIo`：vfs-repository.service.ts:25,30,35、files.service.ts:25、skills.service.ts:42 |
| `documentIo` | document-io.port.ts:69（`DocumentIoPort`，另 `DocumentPickPort`） | 静态对象 `DocumentIo` + `DocumentPick` @ impl/document-io.repository.ts | `@react-native-documents/picker`（:10）、`AppToast`（:14）、同 impl `RnFileIo`（:17） | `Repositories.get().documentIo`：db-backup.service.ts:242,278、log-export.ts:51、yaml-document.manager.ts:28,67 |
| `fileIo` | file-io.port.ts:10（`FileIoPort`） | 静态对象 `RnFileIo` @ impl/rn-file-io.repository.ts:13 | `react-native-blob-util`（:8） | `Repositories.get().fileIo`：storage.service.ts:33、db-backup.service.ts:88,100,187,196、log-export.ts:18、yaml-document.manager.ts:31、startup-cleanup.manager.ts:34；**impl 直引**：log-sink.mobile.ts:18,34 |
| `appearancePref` | appearance-pref.port.ts:24（`AppearancePrefPort`） | 静态对象 `AppearancePrefRepository` @ impl/appearance-pref.repository.ts:29 | **方法参数收 `store: UiPrefStore`**（:31,41,43,46,50）；`Scheme`（@/ui/theme/scheme，:10） | `Repositories.get().appearancePref`：appearance.service.ts:16,30 |
| `uiPref` | ui-pref.port.ts:23（`UiPrefPort`，含 `UiPrefStore`） | 静态对象 `UiPrefRepository` @ impl/ui-pref.repository.ts:15 | `create(kkv)`（:23-44）产出绑定 KKV `nm-mobile-ui` 的 `UiPrefStore` 闭包；`APP_UI_DEFAULTS`（:10,24） | `uiPref.create(runtime.kkv)`：app-entry.ts:88；`readBoolPref`/`writeBoolPref`/`readEnumPref`：chat-config.service.ts:16-17、updates.service.ts:23,62,126,138、chat-transcript-engine.service.ts:47、vfs-markdown-preview-engine.service.ts:23 |

### 2.2 根下三个文件

| 文件 | 职责 | 使用方 |
|---|---|---|
| `repositories.ts` | holder + `provide(next)`/`get()`（:27-37）；未注入时回退 `STATELESS`（:13-23），其中 `project`/`session` 一访问即 `AssertionError`（:15-22） | `Repositories.provide` 唯一调用方 bootstrap/app-entry.ts:102；`Repositories.get()` 全仓 33 处 / 15 文件（grep `Repositories\.get()` 排除 __tests__）：lib/service 25 处（db-backup 7、vfs-repository 4、vfs-entry 3、yaml-document 4 在 lib/manager、log-export 2、chat-config 2、appearance 2、updates 1、storage 1、skills 1、vfs-markdown-preview 1、files 1、chat-transcript-engine 1）、app-entry 2、repositories.port.ts 1（注释）。**界面与 hooks 零处**。import repositories.ts 的文件 14 个（bootstrap 1 + lib/manager 1 + lib/service 12，grep `from '@/lib/repository/repositories'`） |
| `repository-factory.ts` | 唯一 import `impl/` 的地方（:2 注释）：`stateless()`（:18-29）、`create(deps)`（:32-38）、`project(projects, sessions)`（:41-43）、`session(sessions)`（:47-49） | bootstrap/app-entry.ts:101、chat/impl/sessions.service.ts:22、projects/impl/projects.service.ts:21（grep `RepositoryFactory\.` 排除 lib/repository 目录后仅 3 处） |
| `app-ui-keys.ts` | 手机端 UI 偏好的 KKV 模块名 `nm-mobile-ui`（:8）与 13 个键常量、默认值表 `APP_UI_DEFAULTS`（:41-50） | importers 4 个服务 impl：chat-config.service.ts:8、chat-transcript-engine.service.ts:26、vfs-markdown-preview-engine.service.ts:6、updates.service.ts:10（grep `repository/app-ui-keys`） |

---

## 3. 运行时

### 3.1 `MobileNovelMasterRuntime` 全部成员（lib/manager/runtime.port.ts:42-123）

35 项（行号为声明行）：

`conn`:43、`state`:44、`preferences`:45、`kkv`:47、`sessionKkv`:49、`projects`:50、`sessions`:51、`messages`:52、`usageStats`:54、`messageTranscriptEffects`:56、`sessionFs`:57、`messageCheckpoint`:58、`eventBus`:59、`compactionConditions`:60、`compactionConditionEvaluator`:61、`vfs()`:63、`vfsIo()`:65、`workplace`（函数 + `forProject`/`forSession`）:74-79、`skills()`:81、`secretStore`:82、`providers`:83、`providerModels`:84、`savedModelRepo`:85、`providerRepo`:86、`modelRequests`:87、`smartSortRule`:89、`agentRegistry`:90、`abortRegistry`:92、`agentAbortRegistry`:99、`streamRegistry`:101、`searchConfig`:103、`mcp`:109、`tokenCounters`:110、`userVfsTurn`:111、`sessionStreamUnitManager`:122（**唯一非 readonly 成员**，工厂阶段不实例化，由 app-entry 补挂）。

`MobileRuntimeCore = Omit<MobileNovelMasterRuntime, 'sessionStreamUnitManager'>`（:126-129）。契约反向依赖两个 service port：`McpRuntimeSlice`（:38 ← mcp/port/mcp-runtime.port.ts:17）、`SessionStreamUnitManager`（:39 ← chat/port/session-stream-unit-manager.port.ts:371）。

### 3.2 `RuntimeHolder.get()` 全部 37 处（grep `RuntimeHolder\.get()` 排除 __tests__）

界面层（screens/components/shell/ui/App.tsx）：**0 处**（守卫规则三成立）。

lib/hooks（6 文件 14 处）：

| 文件 | 处数 | 行号 |
|---|---|---|
| lib/hooks/vfs/useVfsEntryActions.ts | 8 | 109, 154, 189, 219, 230, 255, 345, 367 |
| lib/hooks/chat/useChatTabMessageActions.ts | 2 | 83, 370 |
| lib/hooks/chat/useChatComposerController.ts | 1 | 234 |
| lib/hooks/chat/useChatTabController.ts | 1 | 28 |
| lib/hooks/chat/useChatTabScope.ts | 1 | 82 |
| lib/hooks/vfs/useVfsDirNavigation.ts | 1 | 62 |

lib/service（6 文件 23 处）：messages.service.ts 7、files.service.ts 5、sessions-api.service.ts 5、vfs-repository.service.ts 3、file-history.service.ts 2、prompt-preview.service.ts 1（行号见 §1.2 表）。

其余层为 0：lib/manager、lib/logic、lib/model、lib/repository、bootstrap、shell 均无（grep 结果文件清单只有上两类）。

`RuntimeHolder` 的 import 方共 13 文件（grep `from '@/lib/service/runtime-holder'`）：hooks 6 + lib/service 6 + bootstrap/app-entry.ts。`set` 唯一调用方 app-entry.ts:104；**`clear()` 无生产调用**（grep `RuntimeHolder\.set\|RuntimeHolder\.clear` 仅命中定义文件与 app-entry:104）。

对照 `Services.get()`：全仓 201 处（排除 __tests__），分布 screens 27 文件 144 处、components 9 文件 37 处、shell/providers/ThemeProvider.tsx 5 处、lib/hooks/updates/useAutoUpdateCheck.ts 2 处、lib/service 内 12 文件 13 处（**全部是注释/文档引用**，已抽查 messages.port.ts:7 与两个 impl 文件头）；实际运行时调用点集中在界面与 useAutoUpdateCheck。

### 3.3 runtime / deps 当方法参数的签名全集（port 层）

**收整个 `MobileNovelMasterRuntime` 的方法：**

| 端口 | 签名（文件:行） |
|---|---|
| agents/port/agent-run.port.ts | `run(runtime, scope, userContent, options?)` :26 |
| chat/port/chat-prompt-tokens.port.ts | `countFallback(rt, text)` :73、`load(runtime, scope)` :85、`loadWithFlag(runtime, scope, preferEstimate, shouldBail?)` :90、`loadResilient(runtime, scope, options?)` :92、`loadFallback(runtime, scope)` :95、`cancel(runtime, sessionId)` :121；`UpgradeRequest.runtime` 字段 :37 |
| chat/port/manual-compaction.port.ts | `run(runtime, scope, hooks?)` :54 |
| chat/port/message-rollback.port.ts | `rollback(runtime, scope, messageId, options?)` :12 |
| chat/port/session-prompt-input.port.ts | `build(runtime, scope, definition?, options?)` :36 |
| chat/port/session-stream-unit-manager.port.ts | `SessionStreamManagerRuntime`（runtime 窄切片 `Pick<…5 成员…> & {sessionKkv?}`）:205；`SessionStreamUnitManagerParams` :328 |
| scope/port/scope.port.ts | `load(runtime)` :16、`setMobileProject(runtime, projectId)` :22、`setMobileSession(runtime, projectId, sessionId)` :25 |
| vfs/port/user-vfs-turn.port.ts | `executeSessionOp(runtime, sessionId, run, options?)` :49、`sessionCreateFile(runtime, sessionId, path, content?)` :53、`sessionCreateDirectory(runtime, sessionId, dirPath)` :55；`SessionSaveFileParams.runtime` :22、`SessionRenameFileParams.runtime` :33 |
| vfs/port/workplace-block.port.ts | `clearSessionKkv(runtime, scope)` :17 |
| vfs/port/vfs-entry.port.ts | `DeleteEntryParams.runtime` :16、`RenameEntryParams.runtime` :31、`CreateEntryParams.runtime` :46、`MoveBatchParams.runtime` :58（四个 Params 同时携 `vfs`/`workplace`） |

**收窄依赖对象/仓库（deps / repo / handle）的方法与工厂：**

- `SessionLifecycleManager`：`deleteFlow(repo, evictSession, ids, activeIds)` @ session-lifecycle.service.ts:33、`startCopy(repo, id)` :51、`evict(sessionId, deps: SessionEvictContext)` :67（context 型 @ chat/port/session-lifecycle.port.ts:13）。
- `ProjectLifecycleManager.deleteFlow(repo, ctx: ProjectEvictContext, ids)` @ project-lifecycle.manager.ts:59（ctx 型 :19-23）。
- `StartupCleanupManager.run(sessions, appUi, fileIo)` @ startup-cleanup.manager.ts:21。
- `VfsEntryManager.cycleFileInclusion(workplace, path, currentMode)` @ vfs-entry.port.ts:94、`toggleDirRuleEnabled(workplace, dirPath, currentlyEnabled)` :96。
- `VfsListManager.reloadRows({vfs, workplace, path, labelByPath})` @ vfs-list.port.ts:14-21。
- `VfsRepository` 四方法收 `vfs`/`sessionKkv`/`workplace` @ lib/repository/impl/vfs.repository.ts:27,37,48,59-64。
- `AppearancePrefRepository` 全方法收 `store: UiPrefStore` @ appearance-pref.repository.ts:31-50；`UiPrefRepository.create(kkv)` @ ui-pref.repository.ts:23。
- 工厂注入口：`ServiceFactory.create(runtime, store)` @ service-factory.ts:25；`RepositoryFactory.create(deps)` @ repository-factory.ts:32、`.project(projects, sessions)` :41、`.session(sessions)` :47；`McpRuntimeFactory.create(deps: McpRuntimeFactoryDeps)` @ mcp/port/mcp-runtime.port.ts:44；`createSessionsService(deps)`/`createProjectsService(deps)`（deps 型 sessions.port.ts:17、projects.port.ts:10）；`createDbBackupService(deps)`（db-backup.port.ts:11）。
- 窄句柄出口：`FilesService.sessionVfs(): VfsServiceHandle` @ files.port.ts:70、`openWorkplace(rootPath): WorkplaceHandle` :73（`VfsServiceHandle` :22、`WorkplaceHandle` :44——props 通道与 `skills.vfs()` 通道共用同一类型，files.port.ts:4）。

### 3.4 四个根文件现状

- `service-set.port.ts`（:22-40）：`ServiceSet` 14 成员 + 页面用类型 re-export（:43-45）。注释 :36 自述 notifications 是「模块级单例（带不能按 runtime 重建的模块状态）」，:38-39 自述 agentActivity 是「factory 直传同一 manager 单例」。
- `service-factory.ts`（:23-43）：唯一 import 各域 `createXxxService` 的地方；「全部同步、无 IO」（:3 注释）。两个 manager 单例直传（:39-40）。
- `services.ts`（:13-28）：模块级 holder；未注入时 `AssertionError`（:24），**没有 STATELESS 回退**（对比 repositories.ts:13-23 有回退）。
- `runtime-holder.ts`（:17-39）：`set`/`get`/`clear`；未注入 `AssertionError`（:31）；:11 把 `MobileNovelMasterRuntime` 类型 re-export 给 hooks 层（hooks 禁直引 lib/manager）。
- `README.md` 两处滞后：:14 说「ServiceSet 十三个域」并列表 13 行（实际 14 成员，`agentActivity` @ service-set.port.ts:39 未列）；:36 说装配在 `runtime/novel-master-context.tsx`（已搬 `bootstrap/app-entry.ts`）。:39 的口径「port→impl 反向引用不允许，`agent-run.port.ts` 是唯一例外」与现状不符——`storage/port/storage.port.ts:11` 也 type-only 引了 impl 的 `LogExport`。

### 3.5 界面与 hooks 直引 `lib/service/<域>/impl/` 的计数

grep `from '@/lib/service/[a-z-]*/impl/'`（排除 __tests__）：**50 条 import 语句 / 30 个文件**，分布：

| 层 | 文件数 | import 条数 | 明细 |
|---|---|---|---|
| screens | 7 | 11 | ChatTabScreen 2（:25,:26）、SessionDetailScreen 3（:25,:26,:36）、SubagentSessionScreen 2（:41,:42）、RealPromptScreen 1（:21）、FileEditorScreen 1（:15）、FileHistoryScreen 1（:17）、GlobalTemplateScreen 1（:19） |
| components | 5 | 9 | novel-master-context 2（:11,:13）、ChatStreamMetricsBarLive 2（:22,:24）、ChatTabProvider 2（:58,:59）、FileMarkdownPreview 2（:14,:15）、FileReferencePicker 1（:17） |
| lib/hooks | 10 | 21 | useChatTabScope 5（:16,:17,:27,:30,:31）、useChatTabMessageActions 4（:18,:21,:23,:24）、useChatComposerController 3（:47,:48,:52）、useChatTabController 2（:16,:17）、useVfsDirNavigation 2（:11,:13）、其余 5 文件各 1（use-skill-zip-pick:9、useVfsEntryActions:15、useVfsFileManager:17、useVfsTemplateSync:11、useVfsTransfer:19） |
| bootstrap | 2 | 3 | app-entry.ts 2（:16 scope、:25 session-stream-unit-manager）、create-mobile-runtime.ts 1（:27 mcp-runtime） |
| lib/service 内部 | 6 | 6 | storage/port/storage.port.ts:11（type-only，跨 port→impl）、session-stream-unit-manager.service.ts:110（→agents impl）、files.service.ts:10（→vfs impl）、storage.service.ts:23（同域 log-export）、user-vfs-turn.service.ts:12 与 workplace-block.service.ts:8（→projects impl） |

另有 1 处相对路径形态的跨域 impl 引用未被上面别名 grep 计入：cloud-sync-coordinator.ts:31（`from '../../storage/impl/db-backup.service'`）。

**界面 + hooks 合计：22 文件 / 41 条。** `ui/` 层零直引。

---

## 4. 重建流程（bootstrap/app-entry.ts + create-mobile-runtime.ts 逐段）

### 4.1 什么时候重建

重建的唯一开关是 `NovelMasterProvider` 的 `bootToken`（components/app/novel-master-context.tsx:110）：

- `retry()`（:121-129）：`bootToken + 1` 并 rebind 等待者代号，触发 boot effect（:182-194，deps `[bootToken]`）重跑 `runAppBootstrap`（:86-98）。
- `retryAndWait()`（:145-159）：可等待形态，挂 waiter 后同样推进 bootToken；60s 超时兜底（:27,165-180）。生产触发方是云同步 pull / 备份导入的 `onRebootstrap` 回调（cloud-sync-coordinator.ts:379,395,428、db-backup.service.ts:258,284-293）。
- `startMobileApp({rebuild: bootToken > 0, previous: runtimeRef.current, ...})` @ novel-master-context.tsx:87——`rebuild` 就是「boot 代号 > 0」。

### 4.2 重建时收掉什么、换掉什么

`startMobileApp`（bootstrap/app-entry.ts:55-107）rebuild 分支（:56-65）按「先 detach」收旧资源：

1. `p.previous?.sessionStreamUnitManager.dispose()`（:60）——退订事件总线、清零模块级 refcount、停前台保活、在途写通尽力落盘；
2. `p.previous?.mcp.connectionManager.closeAll()`（:63）；
3. `await MobileDb.closeMobileConnection()`（:64）。

随后全程新建：`MobileRuntimeFactory.create()`（:66 → create-mobile-runtime.ts:71-198）产出**全新一束 core 对象**（conn:72、state:74、kkv:75、preferences:76、smartSortRule:81、agentRegistry:82、abortRegistry:83、agentAbortRegistry:87-93、streamRegistry:94、secretStore:96-98、providerBundle:99、searchConfig:105、mcp:113-117、eventBus:119、compactionConditions:120、chat bundle 的 projects/sessions/messages/usageStats:128-129、messageTranscriptEffects:131、sessionKkv:132、userVfsTurn:133、lazy evaluator:135-143、workplace:151-155、sessionFs:177-181、messageCheckpoint:181、`vfs()`/`vfsIo()`/`skills()` 每调用新建:185-188）。然后 `Object.assign(rt, {sessionStreamUnitManager: new SessionStreamUnitManager({runtime: rt, runStateService: createSessionRunStateService(rt.conn), tokenEstimatorFactory})})`（:74-83）补挂 manager——注意 manager 拿到的是 core 束 `rt` 本身（`SessionStreamManagerRuntime` 窄切片）。

**每次重建被整体换掉**：三张注册表的 current（Repositories/Services/RuntimeHolder）、新 `UiPrefStore`（`uiPref.create(runtime.kkv)` :88，绑定新 kkv）、新 `SessionStreamUnitManager`、新 MCP 切片与连接管理器、新 eventBus。

**跨代存活的模块级单例**（重建不换）：`agentActivity`（= core `agentActivityService`，agent-activity.ts:11；app-entry.ts:59 注释「模块级 agent-activity 不随 runtime 重建归零，必须 dispose 显式清零」）、`AgentFinishedNotification` 的四个模块状态槽（agent-finished-notification.manager.ts:32-84，:56-60 注释「retry 重建 runtime 会换 Manager 实例，但 notifee 前台服务是进程级的」）、core 单例 `chatAnnotateDraftService`/`annotateDraftService`、进程级锁槽 `copyLocks`（projects.service.ts:14、sessions.service.ts:15）、`pendingAuthorization`（mcp.service.ts:34）、`syncBusy`（cloud-sync-coordinator.ts:49）、`maintenanceBusy`、`requestFnCache`（mcp-runtime.service.ts:61）、`promptUsage`（chat-prompt-tokens.service.ts:41）、`AgentRunService` 的模块级 `turnService`（agent-run.service.ts:9）。仓储的 6 个无状态成员也是同一批模块单例（repositories.ts:13-23），重建只换 `project`/`session` 两个带状态成员。

### 4.3 注册顺序（app-entry.ts:101-105）

```
repositories = RepositoryFactory.create(runtime)   // :101
Repositories.provide(repositories)                  // :102  ← 先仓储
Services.provide(ServiceFactory.create(runtime, ui))// :103  ← 再服务（闭包持同一 runtime/ui）
RuntimeHolder.set(runtime)                          // :104  ← 最后 runtime
StartupCleanupManager.run(repositories.session, ui, repositories.fileIo).catch(...) // :105 fire-and-forget
```

三步连续同步执行、中间无 await；`isCancelled` 命中时（:93-100）在注册**之前**收尾（dispose manager + 关连接）并返回错误。取消检查特意放在 manager 构造之后（:93-96 注释：此刻事件订阅已生效，直接返回会泄漏）。

### 4.4 重建期间界面怎么拿新旧两套

- **React state 换代**：`runAppBootstrap` 成功后 `setRuntime/setAppUi/setRichRenderEpoch/setScope/setStatus('ready')`（novel-master-context.tsx:92-96）；失败走 `failBootstrap`（:69-77）置 error 屏并 reject 等待者。
- **同步镜像 ref**：`runtimeRef.current = runtime`（:116-119），React 外闭包（桥注入 :217-248、token 预热 :278-283）读到的永远是最新 runtime。
- **等待者拿到新 runtime**：`RebootWaiter.settle(..., {kind:'resolve', runtime})` 在 `setRuntime` 之后（:97），`retryAndWait` 的 promise resolve 出新 runtime（:47 注释：云同步 pull 换库后必须用新 runtime 记账）；代号归属判定防旧 effect 误 settle（:135-143 注释）。
- **窗口期（新 provide 之前）**：三张 holder 都还没被替换，`Services.get()`/`Repositories.get()`/`RuntimeHolder.get()` 返回的仍是**上一代**对象；旧 ServiceSet 无 dispose，被 `provide(next)` 直接覆盖（services.ts:16-18 `holder.current = next`）后靠 GC 回收。
- **hooks 的换代方式**：`useChatTabScope.ts:82` 在 render 体内 `const runtime = RuntimeHolder.get()`，注释明说「重建（retry）后 holder 换新实例，下面以 runtime 为依赖的 useMemo/useCallback 随之重建」（:80-82）；`createSessionsService`/`createProjectsService` 的 useMemo deps 都是 `[runtime]`（:111,:550-551）——即 hook 内服务装配跟着 holder 换代整体重建。
- **桥注入重挂**：novel-master-context.tsx:212-262 的 effect deps `[runtime, refreshScope]`，runtime 换代后对新 manager 重注 uiBridge/prefBridge/scopeBridge（:209 注释）；MCP OAuth 监听 effect deps `[runtime]`（:267-273）先解绑旧监听再重挂。

---

## 5. lib/manager、lib/hooks、lib/logic、lib/model 的相关引用

### 5.1 lib/manager（6 文件）

| 文件 | 形态 | 与服务/仓储/运行时的关系 |
|---|---|---|
| runtime.port.ts | 契约 | 见 §3.1；:38-39 反向 type 引两个 service port |
| agent-activity.ts | `export const agentActivity = agentActivityService`（:11） | core 单例引用别名，无运行时依赖 |
| agent-finished-notification.manager.ts | `export const AgentFinishedNotification`（:225） | **不依赖 runtime/仓储**；自持模块级状态（:32-84）与进程级注册（:473-502 notifee 前台服务 runner、后台事件、AppState 监听） |
| project-lifecycle.manager.ts | `export const ProjectLifecycleManager`（:55） | 依赖**以参数注入**的 `ProjectPort` + `ProjectEvictContext`（:59；ctx 型 :19-23）；进程级 `deletingIds`（:26）；不持 runtime |
| startup-cleanup.manager.ts | `export const StartupCleanupManager`（:20） | `run(sessions: Pick<SessionPort,'resumeCopies'>, appUi, fileIo)`（:21）全参数注入，不持 runtime；调用方 app-entry.ts:105 |
| yaml-document.manager.ts | `export const YamlDocumentManager`（:17） | **直取 `Repositories.get()` 4 处**（:28,31,51,67 的 documentIo/fileIo）；调用方 agents.service.ts:16、smart-sort-rule.service.ts:8 |

### 5.2 lib/hooks（与「服务、仓储、运行时」有关的编排）

- **hook 自己做 service 装配**：useChatTabScope.ts:82 取 runtime，:110-122 `createSessionsService({sessions: runtime.sessions, activeSessionIds: () => runtime.sessionStreamUnitManager.activeSessionIds(), ...})`、:549-551 `createProjectsService({projects: runtime.projects, sessions: runtime.sessions, forgetSession: id => runtime.sessionStreamUnitManager.forgetSession(id)})`——`sessionStreamUnitManager` 的四个口（activeSessionIds/interruptedSessionIds/subscribe/stop/forgetSession）由 hook 闭包转接进服务 deps。
- **hook 直调 runtime 成员**：useChatTabMessageActions.ts:370 `RuntimeHolder.get().messageTranscriptEffects.setMessageFloorAtMessage(...)`（置位直连 core 效果服务，绕过所有域服务）。
- **hook 给参数收 runtime 的服务喂 runtime**：useVfsEntryActions.ts 8 处（:109,:154,:189,:255,:345,:367 取整个 runtime 传给 `VfsEntryManager` 的 Params；:219,:230 直传 `RuntimeHolder.get().workplace(...)`）；useVfsDirNavigation.ts:62、useChatTabScope.ts:82、useChatTabController.ts:28（传 `RuntimeHolder.get()` 给 `WorkplaceBlockService.clearSessionKkv`）、useChatComposerController.ts:234（取 runtime 供 token 标签链）。
- **经注册表消费**：useAutoUpdateCheck.ts:41,53 `Services.get().updates`（hooks 层唯一一处）。
- 其余 hooks（useAgentStreamMetrics、useChatTabMessages 等）只通过 props/`MessagesService.streamUnits()` 拿投影，不直接触 manager impl（grep 确认两文件仅注释提及 SessionStreamUnitManager：useAgentStreamMetrics.ts:3、useChatTabMessages.ts:5）。

### 5.3 lib/logic（纯函数区）

零运行时值引用：无 `RuntimeHolder`/`Services.get()`/`Repositories.get()`（grep 全目录仅命中 2 处 **type** 引用 chat port——transcript-stream-projection.ts:14-15、session-stream-webview-adapter.ts:20；被 lib/service 反向消费的纯件包括 SessionViewCache、ChatComposerDraft、ChatTranscriptScrollCache、CheckForUpdates、CloudSyncProgressUi、maintenanceBusy、StreamTokenEstimator、YieldQuantum 等，见 §1 各行）。

### 5.4 lib/model

零运行时值引用；仅 1 处 type 引用 service port：model/vfs/vfs-file-manager.ts:8（`VfsServiceHandle`/`WorkplaceHandle`，来自 files/port/files.port.ts）。

---

## 6. uncertainties（没查清 / 需方案作者注意）

1. **`Services.get()` 的 201 处没有逐处标注域归属**。grep 只能给「文件 × 次数」（§3.2 清单）；表 1.1 里「哪些屏幕用了哪个域」是从屏幕名与成员名对应的推断（如 SearchEnginesScreen ↔ search），未逐行验证每一处调用。写方案时若要按域盘点迁移面，需对目标域单独 grep `Services\.get\(\)\.<成员>`。
2. **storage.port.ts:11 的 port→impl type-only 引用**（`import type {LogExport} from '@/lib/service/storage/impl/log-export'`）与 README.md:39「port→impl 反向引用不允许（唯一例外 agent-run.port）」冲突——是第二个现存例外，方案若要收紧 port 纪律需一并处理。
3. **updates.service.ts:23 在工厂体内（构造期）取 `Repositories.get().uiPref`**，与其他域「方法内现取」形态不一致；因 uiPref 是无状态模块单例（repositories.ts:13-23 的 STATELESS 含 uiPref），重建不换实例，行为无差异，但 DI 形态上是混的。
4. **useVfsFileManager 内部如何把 vfs/workplace 句柄装进 `VfsEntryManager` 的 Params** 没有逐行读（只确认了它的 `FilesService` 导入 :17 与 `useVfsEntryActions` 的 `VfsEntryManager` 导入 :15）；vfs Params 链上的 `useUserVfsTurn` 标志的赋值来源（`FilesService.unifiedToolTurnEnabled()` :63-65）是推断，未逐点核对。
5. **ThemeProvider 的 5 处 `Services.get()` 用的是哪个域**未验证（文件名与职责推测为 appearance/chatConfig）。
6. **README.md 两处滞后**（§3.4 末条）：ServiceSet 成员数 13→14、装配位置 `runtime/novel-master-context`→`bootstrap/app-entry`。方案引用 README 口径时应以代码为准。
7. `session-stream-unit.ts`（1540 行）与 `session-stream-unit-manager.service.ts`（1838 行）只读了结构（类声明、constructor、imports、RuntimeHolder 无出现），**没有逐行核对全部事件路由与 deps 使用**；若方案要动流式单元的依赖面，需要再细读。
