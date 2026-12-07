# mobile-boundary：界面层与核心包的边界收口方案（v3，2026-12-08 修订）

> 迭代目录：`docs/Iterations/mobile-boundary/`；工作分支 `refactor/2.0-mobile-api`（worktree `D:/worktree/mobile-api`）。
> v2 → v3 修订（评审复核上轮 A/B/D/E/F/G/H/I①③④⑤ 已解决；本轮新问题）：【新1】wave-2 内声明「片7 先于 片3」——skills.vfs() 窄化前消费端形参必须先窄（lib/hooks/vfs/types.ts:100、SkillDetailScreen:44 的 `vfs: VfsService`）；【新2】守卫测试改为**只在收尾（与片5 同批）一次性修订**，撤掉 v2 的 wave-1 注册步骤（它会被 ：982-987 双向精确 toEqual 与 ：995-1001 RUNTIME_TOKEN it.each 打红）；【新3】agents 的 providers/providerModels 是活消费（useAgentEditorFormState.ts:240,256,259），改为保留窄口，只有 state/sessions 零消费即删；【新4】wave-1 files.service 保留 `sessionSaveFile` 现签名（FileEditorScreen:135 零改动），形参收缩随片7；【新5】file-history.service.ts 归片7（FileHistoryScreen:58,84 传整个 runtime 首参），FileEditorScreen:85 / FileReferencePicker:69 两处调用点显式映射，归属核对改 79=75+4；【新6】usage-stats `service` 与 skills `vfsIo` 是普通成员，目标改「普通成员换窄类型」；【新7】删去 useVfsTransfer 的 vfsIo→handle 映射（vfs-io.port.ts:13,25 的 io 参数是 core 类型，hooks 经 holder 保留 core 值即合法）。
> 盘点基线：2026-12-07/08 在该 worktree 上的静态扫描与源码阅读；扫描中间产物在 `D:/tmp/core-scan.json`、`D:/tmp/usage-check.json`（工具产物，不入库）。

## 0. 负责人红线（已定，不得更改）

1. 界面层 = `apps/mobile/src/{screens,components,ui,shell}`，调用服务只能经由 `@/lib/**`。
2. 核心包只是 lib/service、lib/manager、lib/repository 依赖的外部库，带状态的可执行入口（服务对象、服务工厂、仓储、注册表、带状态的类）界面不能引。
3. 数据类型、纯函数、常量、`Result`、`AppError` 这类工具界面可以直接引。
4. `src/bootstrap` 是组装起点，允许直接用核心包工厂，但不应被界面组件直接消费。
5. lib 里把核心包服务对象原样交给界面的转发壳，改成手机端自己的接口加薄实现。
6. 不改任何运行行为；不删测试、不削弱断言；守卫只能加严。

## 1. 结论摘要

- 界面层直接引 `@novel-master/core` 的文件**实测 75 个**（screens 31、components 36、ui 7、shell 1），170 条 import、254 个符号。**带状态可执行入口违规 4 处**（§3.4）：`novel-master-context.tsx:21+207` 调核心工厂 `createSessionRunStateService`、`FileMarkdownPreview.tsx:118,142` 读写有状态单例 `chatAnnotateDraftStore`、`AgentEditorForm.tsx:142-143` 实例化 `new ToolRegistry()` 并 `BuiltinTools.register`、`FileEditorScreen.tsx:134` 读可变特性开关 `userVfsUnifiedToolTurnFlag`；hooks 层同款 3 文件（`useChatComposerController.ts:41,263,435,529,547`、`useChatTabMessageActions.ts:19,237,303`、`useAgentEditorFormState.ts:12,181-182`）随片收编。其余 71 个文件引的值符号全部是无状态 namespace / 纯函数 / 常量（逐个核对过 core 定义），**在红线 3 下全部合规**。
- `src/bootstrap` 3 文件引的全是核心工厂与仓储构造，属允许的组装形态，**不改**；问题在消费侧：`novel-master-context.tsx:10,14,21` 直接消费 bootstrap（`MobileRuntimeFactory`、`RebootWaiter`）并调核心工厂（§5）。
- lib 转发壳 **8 个域文件**（§4）：skills、providers、usage-stats、agents、smart-sort-rule、chat-config、mcp、`service-set.port.ts` 的 `search: SearchConfigStore`。改法统一为**「成员形状保留、成员类型换成手机端窄接口、实现为闭包薄委托」**——界面调用点零改动（审查 A/C 的跨片断链因此根除），UI 从此拿不到核心服务对象、也调不到窄接口之外的核心方法。
- runtime 通道有三条（§5）：① `useRuntime()`（10 个 UI 文件）；② **`ChatTabContext.runtime`**（`ChatTabProvider.tsx:170` 字段、`:202` 进 `useChatTabScope`、消费方 `ChatTabScreen.tsx:140,276` 与 `lib/hooks/chat/useChatTabController.ts:41,48,53,78`）；③ **服务首参直传**（`PromptPreviewService.buildRealTurns(runtime,…)`，`RealPromptScreen.tsx:110`）。加上 vfs/workplace 的 **props 通道**（`scope.vfs` → `ChatTabProvider.tsx:457` → `ChatConversationPanel.tsx:90-91`、`WorkspacePanel.tsx:18-19` → 片7 子组件）。
- 改造分 **8 片 3 波**（§7）：wave 1 = 片1（装配 + 共用封装：app-entry、runtime-holder、files.service、annotate-draft.service；files.service 保留现有成员签名，评审新4）；wave 2 = 片2、片4、片6、片7、片8 与 片3，**片内次序约束：片7 先于 片3**（评审新1——skills.vfs() 窄化前，消费端形参必须先窄化：`lib/hooks/vfs/types.ts:100` 与 `SkillDetailScreen.tsx:44` 的 `vfs: VfsService` 形参），片7 先窄化下游 props/形参类型（窄接口是子集，完整 core 服务值结构上可赋，typecheck 全程绿）；wave 3 = **片5 + 片1 收尾同批合入**（chat-stream 最后切上游 runtime 与 ChatTabContext，守卫修订与转换同批——评审新2，每个合入点守卫都绿）。每片独占自己的界面文件与 lib 文件；跨片只许消费 wave-1 共享文件或「形状保留」成员。
- 新守卫落在 `apps/mobile/__tests__/chat-sessions-static-guard.test.ts` 新 describe（§8），四条规则：①界面层 core 值符号必须在 44 符号纯工具白名单内；②bootstrap 只许经 `@/bootstrap/app-entry` 被唯一消费方引用；③`lib/manager/runtime-holder.ts` 界面不可 import；④界面层不许 import `@/lib/repository` 值出口（堵 `Repositories.get().sessions` 这类盲口，审查 H）。**预计零豁免**。守卫测试只在收尾修订一次（评审新2：v2 的 wave-1 注册步骤会打红 ：982-987 双向精确 toEqual 与 ：995-1001 的 RUNTIME_TOKEN it.each，已撤销）。

## 2. 盘点方法与证据

- 扫描：正则提取四目录 + `App.tsx` + `bootstrap/` 全部 `.ts/.tsx` 对 `@novel-master/core*` 的 import（模块名、具名符号、type 标记），得 78 文件 / 170 语句 / 254 符号（评审独立扫描逐项吻合）。
- 分类：import type 标记分出类型；值符号用值/类型上下文用法统计（`D:/tmp/usage-check.mjs`）+ 逐个读 core 公开面定义复核。关键定义：
  - 纯 namespace / 纯函数：`VfsRoots`（`packages/core/src/domain/component/vfs/vfs-roots.ts:38`）、`RequestAbort`（`infra/llm-protocol/logic/request-abort.ts:9`，对象字面量非类）、`McpSecretRefs`（`domain/repo/mcp/port/mcp-config-store.port.ts:14`）、`LogFactory`（`infra/log/logger.ts:72`）等。
  - 带状态：`ChatAnnotateDraftStore`（`domain/manager/chat/chat-annotate-draft-store.manager.ts:17` class，持 `Map`+`Set`，导出单例）、`UserVfsUnifiedToolTurnFlag`（`infra/config/user-vfs-unified-tool-turn.ts:20` class，持可变 `snapshot`）、`ToolRegistry`（`domain/component/tool/tool-registry.ts:18` class）、`createSessionRunStateService`（`public/session-run-state.ts:10` 工厂）。
- 界面调用面：grep `Services.get().<域>` 与 `runtime.<成员>` 链，逐域 uniq 计数；评审补充的 5 处 providers 调用点已全部亲验（`ProviderFetchModelsScreen.tsx:83,86,90,180`、`ProviderCreateScreen.tsx:39`、`ModelSamplingScreen.tsx:164`、`TokenUsageStatsScreen.tsx:240,250`、`ProfileTabScreen.tsx:109`）。

## 3. 盘点一：界面层 75 文件逐文件符号分类

分类口径：**类型** = 全部符号只以类型身份使用；**工具** = 引了无状态 namespace、纯函数或常量（红线 3 放行）；**带状态入口** = 红线 2 禁止（必须改）。

### 3.1 screens（31 个）

| 文件 | 分类 | 引用符号 |
|---|---|---|
| `screens/about/AboutScreen.tsx` | 工具 | 值 `Result`；类型 `UpdateCheckData` |
| `screens/chat/ChatConfigScreen.tsx` | 工具 | 值 `DEFAULT_HIDE_START_DEPTH`、`Result`；类型 `CompactionConditions` |
| `screens/chat/ChatTabScreen.tsx` | 类型 | `ChatSession` |
| `screens/chat/PromptEditorScreen.tsx` | 类型 | `ComposerDraftTokenRange` |
| `screens/chat/RealPromptScreen.tsx` | 类型 | `PromptPreviewTurn` |
| `screens/chat/SessionDetailScreen.tsx` | 工具 | 值 `ABORT_KEY` |
| `screens/chat/SubagentSessionScreen.tsx` | 工具 | 值 `ABORT_KEY`、`ChatLinkResolver`、`VfsRoots`；类型 `ChatMessageData`、`SkillToolRef` |
| `screens/cloud-sync/CloudSyncConfigScreen.tsx` | 工具 | 值 `Result` |
| `screens/cloud-sync/CloudSyncProgressScreen.tsx` | 工具 | 值 `RequestAbort`、`AppErrorOps` |
| `screens/files/FileEditorScreen.tsx` | **带状态入口** | 值 `userVfsUnifiedToolTurnFlag`（:134 `.isEnabled()`）；工具 `Path`、`Number`、`VfsRoots` |
| `screens/files/FileHistoryScreen.tsx` | 工具 | 值 `VfsRoots`、`Path`；类型 `FileHistoryEntry` |
| `screens/files/VfsMoveTargetScreen.tsx` | 工具 | 值 `Path`（:39 `Services.get().skills.vfs()` 不涉 core import，见 §4 #1） |
| `screens/mcp/McpServerDetailScreen.tsx` | 工具 | 值 `MCP_DEFAULT_TIMEOUT_MS`、`MCP_MIN_TIMEOUT_MS`、`McpSecretRefs`、`McpServerConfigOps`、`Result`、`LogFactory`；类型 `McpAuthConfig`、`McpServerConfig`、`McpServerStatus`、`McpToolSnapshot`、`SettingsMessageKey` |
| `screens/mcp/McpServersScreen.tsx` | 工具 | 值 `LogFactory`；类型 `McpServerConfig`、`McpServerStatus` |
| `screens/models/ModelSamplingScreen.tsx` | 工具 | 值 `SavedModelSettings`、`THINKING_LEVEL_SELECT_OPTIONS`、`TOKEN_COUNTER_MODE_SELECT_OPTIONS`、`Result`；类型 `ModelSamplingParams`、`SavedModel`、`SavedModelSettingsPatch`、`LlmProtocolKind`、`TokenizerOverride` |
| `screens/profile/ProfileTabScreen.tsx` | 工具 | 值 `Result` |
| `screens/providers/ProviderDetailScreen.tsx` | 工具 | 值 `SavedModelDisplayName`、`SavedModelSettings`、`Result`；类型 `EditProviderPatch`、`LlmProvider` |
| `screens/providers/ProvidersScreen.tsx` | 工具 | 值 `Result`、`AppError`；类型 `ProviderListItem` |
| `screens/search/SearchEngineDetailScreen.tsx` | 工具 | 值 `SearchEngine`、`Result`；类型 `SearchConfigPublic`、`SearchEngineTemplate`、`SettingsMessageKey` |
| `screens/search/SearchEnginesScreen.tsx` | 类型 | `SearchConfigPublic` |
| `screens/skills/SkillDetailScreen.tsx` | 工具 | 值 `SKILL_ENTRY_FILE`、`VfsRoots`、`Path`；类型 `SkillListItem`、`VfsService` |
| `screens/skills/SkillFormScreen.tsx` | 工具 | 值 `Path`、`VfsRoots`、`Result`、`NewSkillDoc`、`SkillName`；类型 `ChatProject`、`SkillDomain`、`SkillListItem` |
| `screens/skills/SkillPanelScreen.tsx` | 工具 | 值 `AppErrorOps`；类型 `EffectiveSkill` |
| `screens/skills/SkillsSettingsScreen.tsx` | 工具 | 值 `Path`、`VfsRoots`；类型 `ChatProject`、`SkillDomain`、`SkillListItem` |
| `screens/smart-sort/SmartSortRuleEditorScreen.tsx` | 工具 | 值 `PatternInput`、`SmartSortHighlight`、`SmartSortPattern`、`SmartSortRule`、`SmartSortRuleCompiler`、`Result`；类型 `MatchSmartSortPatternResult`、`SmartSortCaptureKind` |
| `screens/smart-sort/SmartSortRulesScreen.tsx` | 工具 | 值 `SmartSortRule` |
| `screens/storage/StorageConfigScreen.tsx` | 工具 | 值 `RequestAbort`、`Number`、`STORAGE_BYTES` |
| `screens/usage-stats/DetailTab.tsx` | 工具 | 值 `DateTime`、`TokenFormat`；类型 `UsageStatsBucket` |
| `screens/usage-stats/RequestsTab.tsx` | 工具 | 值 `TokenFormat`；类型 `UsageStatsRequestRow` |
| `screens/usage-stats/SummaryTab.tsx` | 工具 | 值 `TokenFormat`；类型 `UsageStatsModelRow`、`UsageStatsSummary` |
| `screens/usage-stats/TokenUsageStatsScreen.tsx` | 类型 | `UsageStatsBucket`、`UsageStatsFilter`、`UsageStatsModelRow`、`UsageStatsRequestRow`、`UsageStatsSummary` |

### 3.2 components（36 个）

| 文件 | 分类 | 引用符号 |
|---|---|---|
| `components/agents/AgentEditorForm.tsx` | **带状态入口** | 值 `BuiltinTools`、`ToolRegistry`（:142-143）；工具 `DefaultAgentDefinition`、`STORED_CONFIG_LABELS`、`StoredConfigLabels`、`Result`；类型 `AgentDefinition` |
| `components/agents/AgentList.tsx` | 工具 | 值 `Result`、`AppError`；类型 `AgentDefinition` |
| `components/agents/AgentPickerModal.tsx` | 工具 | 值 `AppError`；类型 `Result` |
| `components/agents/agent-editor/AgentEditorInvalidCard.tsx` | 工具 | 值 `STORED_CONFIG_LABELS` |
| `components/agents/agent-editor/DynamicBlocksCard.tsx` | 工具 | 值 `Result`；类型 `DynamicPromptBlock` |
| `components/agents/agent-editor/PersistBlocksCard.tsx` | 工具 | 值 `Result`；类型 `PersistPromptBlock`、`PersistTextPromptBlock` |
| `components/agents/agent-editor/PromptLayoutSection.tsx` | 工具 | 值 `DEFAULT_SKILLS_INDEX_PREFIX`、`Result` |
| `components/app/novel-master-context.tsx` | **带状态入口** | 值 `createSessionRunStateService`（:207） |
| `components/chat/AttachmentDraftChips.tsx` | 工具 | 值 `AttachmentChip`、`composerChips`；类型 `MessageAttachment` |
| `components/chat/ChatConversationPanel.tsx` | 工具 | 值 `VfsRoots`、`AttachmentChip`；类型 `VfsService`、`WorkplaceService` |
| `components/chat/ChatConversationWebView.tsx` | 工具 | 值 `LogFactory`；类型 `ChatMessageData` |
| `components/chat/ChatTabProvider.tsx` | 类型 | `ChatMessageData`、`VfsService`、`WorkplaceService` |
| `components/chat/SessionListPanel.tsx` | 类型 | `ChatSession` |
| `components/chat/SessionRow.tsx` | 类型 | `ChatSession` |
| `components/chat/ToolCallCard.tsx` | 类型 | `SkillToolRef` |
| `components/chat/ToolCallGroupCard.tsx` | 类型 | `SkillToolRef` |
| `components/chat/WorkspacePanel.tsx` | 类型 | `VfsService`、`WorkplaceService` |
| `components/chat/WorkspaceVfsBrowser.tsx` | 工具 | 值 `VfsRoots`；类型 `VfsService`、`WorkplaceService` |
| `components/projects/ProjectDrawer.tsx` | 类型 | `ChatProject` |
| `components/projects/ProjectRow.tsx` | 类型 | `ChatProject` |
| `components/prompt/PromptToolGroupCard.tsx` | 工具 | 值 `PromptPreviewTurns`；类型 `PromptToolGroupCardData` |
| `components/prompt/PromptTurnCard.tsx` | 类型 | `PromptPreviewTurn` |
| `components/prompt/PromptTurnLeafCard.tsx` | 类型 | `PromptTextCardData` |
| `components/prompt/PromptWorkplaceCard.tsx` | 类型 | `PromptWorkplaceCardData` |
| `components/provider/KeyValueListScreen.tsx` | 工具 | 值 `Result`；类型 `EditProviderPatch`、`LlmProvider` |
| `components/provider/ModelPickerModal.tsx` | 工具 | 值 `SavedModelDisplayName`、`Result`、`AppError` |
| `components/provider/ProviderConfigForm.tsx` | 类型 | `LlmProtocolKind`、`Result`、`LlmProvider` |
| `components/provider/SamplingForm.tsx` | 工具 | 值 `ANTHROPIC_SAMPLING_DEFAULTS`、`GEMINI_SAMPLING_DEFAULTS`、`OPENAI_SAMPLING_DEFAULTS`、`ProtocolSamplingDefaults`；类型 `LlmProtocolKind`、`ModelSamplingParams`、`Result` |
| `components/skills/SkillPicker.tsx` | 工具 | 值 `AppError`、`Result`；类型 `EffectiveSkill` |
| `components/updates/UpdateCheckHost.tsx` | 类型 | `UpdateCheckData` |
| `components/usage-stats/MetricDetailSheet.tsx` | 工具 | 值 `TokenFormat`；类型 `SessionUsageDetail` |
| `components/usage-stats/PieChart.tsx` | 工具 | 值 `TokenFormat` |
| `components/vfs/DirectoryRuleSheet.tsx` | 工具 | 值 `Path`、`DEFAULT_WORKPLACE_DIR_RULE`；类型 `FillPolicy`、`SetDirRuleInput`、`SortField`、`SortOrder` |
| `components/vfs/FileMarkdownPreview.tsx` | **带状态入口** | 值 `chatAnnotateDraftStore`（:118,142）；工具 `FrontMatter`、`Text`；类型 `AnnotateDraft` |
| `components/vfs/FileReferencePicker.tsx` | 工具 | 值 `VfsRoots`；类型 `WorkplaceListRow` |
| `components/vfs/VfsFileManager.tsx` | 工具 | 值 `Path`、`EntryNameValidator`、`WorkplaceLabels` |

### 3.3 ui（7 个）与 shell（1 个）——全合规，零改动

`ui/charts/StackedBars.tsx`（`TokenFormat`）、`ui/dialog/OptionPickerDialog.tsx`（`Result`）、`ui/dialog/PickerListModal.tsx`（`AppError` + 类型 `Result`）、`ui/preference-row/usePreferenceCommit.ts`（`Result`）、`ui/sheet/MonthRangePickerSheet.tsx`（`DateTime`）、`ui/theme/ThemeContext.tsx`（类型 `Result`）、`ui/vfs-file-manager/AnnotatePickModal.tsx`（类型 `AnnotateDraft`）、`shell/providers/ThemeProvider.tsx`（`Result`）。

### 3.4 带状态入口违规明细（4 处界面 + 3 文件 hooks 同款，必须改）

| # | 文件 | 违规符号与调用点 | 收编目标（归属片） |
|---|---|---|---|
| 1 | `components/app/novel-master-context.tsx:21+207`（另 :10,:14 直接消费 bootstrap 的 `MobileRuntimeFactory`、`RebootWaiter`） | `createSessionRunStateService(rt.conn)` 核心工厂在 UI 组件内调用 | 装配整体搬进 `src/bootstrap/app-entry.ts`（片1） |
| 2 | `components/vfs/FileMarkdownPreview.tsx:118,142`（`list`/`subscribe`）；hooks 同款：`useChatComposerController.ts:263(has),435(subscribe),529(list),547(clear)`、`useChatTabMessageActions.ts:237(add),303(clear)` | 有状态单例 `chatAnnotateDraftStore`（core class 持 `Map`+`Set`） | 片1 建 `lib/service/chat/annotate-draft.service.ts` 薄委托五口 `list / subscribe / has / add / clear`（评审 I① 补全），界面与 hooks 只调手机端方法（片7 / 片5 消费） |
| 3 | `components/agents/AgentEditorForm.tsx:142-143`（`new ToolRegistry()` + `BuiltinTools.register(probe)` + `probe.list()`）；hooks 同款 `useAgentEditorFormState.ts:12,181-182` | 实例化核心注册表 | 片4 在 agents 服务加 `builtinToolNames(): string[]`（同序 new+register+list，返回值不变） |
| 4 | `screens/files/FileEditorScreen.tsx:134`（`.isEnabled()`） | 可变特性开关 `userVfsUnifiedToolTurnFlag`（class 持可变 `snapshot`） | 片1 在 files 服务加 `unifiedToolTurnEnabled(): boolean` 薄委托（bootstrap 的 `.refresh` 装配原样保留在 app-entry）；FileEditorScreen（片7）改调 |

`LogFactory`（界面 3 文件：McpServerDetailScreen、McpServersScreen、ChatConversationWebView）按 §8 裁定收编进 `lib/common/app-log.ts`（片2 建），不算违规豁免。

### 3.5 bootstrap（单独说明，负责人允许，不改）

`bootstrap/create-mobile-runtime.ts`（`AbortRegistryFactory`、`AbortScopeFactory`、`ABORT_KEY`、`AgentServiceFactory`、`CompactionFactory`、`SimpleEventBus`、`ChatServiceFactory`、`createPersistentPreferences`、`PersistentStateFactory`、`SearchConfig`、`userVfsUnifiedToolTurnFlag.refresh`、`TokenizerFamilyRegistry`、`ProviderServiceFactory`、`SmartSortRuleServiceFactory`、`MessageCheckpointFactory`、`SessionFsServiceFactory`、`RevisionAwareVfsService`、`DefaultVfsService`、`DefaultVfsIoService`、`SqliteVfsEntryRepository`、`VfsRoots`、`WorkplaceServiceFactory`、`createKkvService`、`SessionKkvServiceFactory`、`SkillsServiceFactory`、`SkspFactory`、`SkspRegistry`、`Result`、`AppError`）；`bootstrap/mcp-slice.ts`（`McpConfigStoreFactory`、`McpConnectionManagerFactory`、`McpOAuthFactory`、`McpServerRename`、`MCP_DEFAULT_TIMEOUT_MS`、`LogFactory`、`Result`）；`bootstrap/setup-llm-fetch.ts`（`DebugFetch`、`LlmSseTransport`、`Registry`、`LogFactory`）。这正是「组装起点用核心工厂」形态；唯一问题在消费侧（§5）。

## 4. 盘点二：lib 三层的转发壳与目标接口（v2 改法）

**统一改法（评审 A/C 的结构性修正）**：每个壳**保留现有成员形状（成员名、分组、`() => 实例` 的惰性语义都不变）**，把成员的**类型**换成手机端窄接口（在 apps/mobile 的服务文件里声明的 interface，成员 = 界面与 hooks 实际调用过的核心方法并集），工厂体内用闭包薄委托实现。三个效果：(a) 界面调用点**零改动**——`Services.get().skills.vfs()`、`.service().listSkills(...)`、`.providers.providers.list()` 等写法原样保留，来源换成手机端对象；(b) 界面拿不到核心服务对象，也调不到窄接口之外的任何核心方法（新方法要加窄接口才可见，编译期封口）；(c) 跨片/wave 之间不断链——旧调用点代码不动，先换谁后换谁都编译绿。`XxxServiceDeps`（runtime 形状、lib 内部）与 `service-factory.ts` 对这些域的调用实参不动（唯一例外 search，见 #8）。

| # | 壳文件 | 现状（原样交出的核心对象） | 界面/hooks 实际调用面（已亲验行号） | 目标窄接口成员（手机端 interface，同名薄委托） |
|---|---|---|---|---|
| 1 | `lib/service/skills/skills.service.ts` | `service: () => SkillService`、`vfs: () => VfsService`、`vfsIo: VfsIoService`（普通成员）、`projects: ProjectService`（普通成员）、`exportZip`（已手机端） | `service().updateSkillInfo/listSkills(×4)/effectiveSkills(×2)/writeSkillFile/setDisabled(×2)/moveSkill/deleteSkill(×2)/assertSkillNameNotReservedForCreate`；`vfs()`（SkillDetailScreen 技能浏览器 + **VfsMoveTargetScreen.tsx:39**，评审 C）；`vfsIo.import`；`projects.list(×2)`；`exportZip` | `service: () => SkillServiceHandle`（**保持惰性工厂形状**，成员 = 上述 9 个方法）；`vfs: () => VfsServiceHandle`（**保持惰性工厂形状**，类型用 §6 片1 的共享 `VfsServiceHandle`，成员 = VFS 浏览器栈全链实际调用，实现时按调用点镜像）；`vfsIo: VfsIoServiceHandle`（**普通成员换窄类型**——现形状 `vfsIo: VfsIoService` :18,:28,:40，调用点 `skills.vfsIo.import` 不变，评审新6）；`projects: ProjectServiceHandle`（普通成员换窄类型，`list`）；`exportZip` 保留。**合入次序约束：wave-2 内片7 先于片3**（消费端 `vfs: VfsService` 形参先窄化，见 §7，评审新1） |
| 2 | `lib/service/providers/providers.service.ts` | `providers: ProviderService`、`providerModels: ProviderModelService`、`state: PersistentState`、`savedModelRepo`、`sessions: SessionService`（接口 extends Deps 全裸露） | `providers.list(×4，含 TokenUsageStatsScreen.tsx:240)/get(×3)/edit(×2)/create(ProviderCreateScreen.tsx:39)/delete`；`providerModels.fetch(ProviderFetchModelsScreen.tsx:83，评审 A 补)/suggestList(×2)/savedList(×4)/save(×3，含 :180)/updateSettings(×3)/deleteSaved/setEnabled/selectableList/resetContextWindowToDefault/getSavedById/**editSaved(ModelSamplingScreen.tsx:164，评审 A 补)**`；`state.getCurrentModelId(×3，含 ProfileTabScreen.tsx:109)/setCurrentModelId/resetCurrentProviderId/resetCurrentModelId/getCurrentProviderId`；`sessions.getSessionAgentConfig(×3)/updateSessionAgentConfig`；`savedModelRepo.listByProvider(×2，含 TokenUsageStatsScreen.tsx:250)`；`modelLabelText`（已手机端） | 五个成员保留原名，类型换成手机端窄接口，成员并集 = 上表全部方法（**必须含 `fetch` 与 `editSaved`**，评审 A）；`modelLabelText` 保留。**界面调用点零改动**——TokenUsageStatsScreen / ProfileTabScreen（片8）、ProviderCreateScreen / ProviderFetchModelsScreen（片2，零改动只归户）不受影响 |
| 3 | `lib/service/usage-stats/usage-stats.service.ts` | `service: UsageStatsService`（**普通成员**，:18 `return {service: deps.usageStats}`，评审新6） | `service.getSessionUsageDetail/listRequestUsage/getHourlyBuckets`（TokenUsageStatsScreen.tsx:119,187,289 等，直接成员访问） | `service: UsageStatsServiceHandle`（**普通成员换窄类型**，不做工厂化——保持成员访问形状，调用点零改动） |
| 4 | `lib/service/agents/agents.service.ts` | 返回对象裸露 `registry`、`state`、`sessions`、`providers`、`providerModels`（:192-203） | UI/hooks 链：`registry.delete(×2)`、`registry.getRawWire/upsert`（AgentEditorForm:137-146）、`createBlank/picker.isRowSelected/currentDisplayLabel/exportYaml/importYaml`（已手机端）；**`providers`/`providerModels` 是活消费**（useAgentEditorFormState 收 `agents: AgentsService` 形参，:240,:256 `agents.providers.list()`、:259 `agents.providerModels.selectableList(...)`；AgentEditorForm:92 传入，评审新3）；`state`/`sessions` 真零消费 | `registry` 保留、类型换 `AgentRegistryHandle`（成员 = `delete / getRawWire / upsert` + hooks 实际用到的读口）；**`providers`/`providerModels` 保留、类型换窄 handle**（成员 = `list` / `selectableList`，hook 调用点零改动；或 hook 改走 providers 域服务，二选一由实现按行为不变择一）；`state`/`sessions` **零消费即删**（nm-code-style §4.1）；新增 `builtinToolNames()`（§3.4 #3）；其余保留 |
| 5 | `lib/service/smart-sort-rule/smart-sort-rule.service.ts` | `return {rule, importRules, exportRules}`，`rule: SmartSortRuleService` | `rule.listRules(×2)/updateRule/setEnabledBatch/setEnabled/moveRule/deleteRule(×2)/createRule`；`importRules/exportRules`（已手机端） | `rule: SmartSortRuleHandle`（七方法同名），调用点零改动 |
| 6 | `lib/service/chat-config/chat-config.service.ts` | `preferences: PersistentPreferences`、`compaction: CompactionConditionsStore` 裸露 | `preferences.get/set{LlmStream,SubagentStream,ThinkingContext}Enabled`（6 处）；`compaction.getConditions/setConditions`（ChatConfigScreen:58,83）；`richText/notifications/versionRetentionLimit`（已手机端；**片5 将复用 `richText.read`**，见 §5.4） | 两个成员保留原名，类型换窄接口（`preferences` 句柄 = 6 个读写方法；`compaction` = `getConditions/setConditions`），调用点零改动 |
| 7 | `lib/service/mcp/mcp.service.ts` | `mcp: McpRuntimeSlice`、`secretStore: SecretStore` 裸露（:85-87） | `mcp.connectionManager.serverTools/serverStatuses(×3)/connectUnconnected`、`mcp.disabledTools(serverId)`、`mcp.oauth.start(×2)/authorized`（oauth 子对象已手机端闭包）；`secretStore.has/set/delete(McpSecretRefs.bearer(id))`（4 处） | `mcp` 成员类型换 `McpRuntimeHandle`（`connectionManager` 三方法 + `disabledTools`，oauth 走现有手机端 `oauth` 成员）；`secretStore` 换 `BearerSecretHandle`（`has/set/delete`）；调用点零改动 |
| 8 | `lib/service/service-set.port.ts:31-32` + `service-factory.ts:40` | `readonly search: SearchConfigStore`（注释自认「成员就是 core 的 SearchConfigStore」）；工厂 `search: runtime.searchConfig` | `search.readConfig/setEnabled/saveEngineKey/clearEngineKey/setEngineBaseUrl/createCustomEngine/updateCustomEngine/updatePresetOverride/resetPresetOverride/deleteCustomEngine`（12 处） | 新建 `lib/service/search/search.service.ts`：`createSearchService({store})` 返回**同方法名**手机端接口（纯委托）；`service-set.port.ts` 成员类型换 `SearchService`；`service-factory.ts` 该行改构造调用。**这是唯一要动 service-factory 的域** |

不是壳、保持不动：`appearance.service.ts`、`updates.service.ts`、`projects/projects.service.ts`、`cloud-sync/cloud-sync.service.ts`、`storage/storage.service.ts`、`chat/sessions.service.ts`（自有接口，hook 内联装配见 §10-5）、`repository/`（结构合规，但见 §8 规则四的盲口）。

## 5. runtime 三条通道的收编（装配与出口）

`lib/manager/runtime.port.ts` 携带 core 服务类型在 lib 内部合法；问题是它经三条路漏进界面，外加 vfs/workplace 的 props 通道：

**通道①：`useRuntime()`**（10 个 UI 文件，见各片清单）与 context 的 `NovelMasterContextValue.runtime`（`novel-master-context.tsx:37`）。装配内联也在 context effect 里（`ServiceFactory.create`、`Repositories.get().uiPref.create(runtime.kkv)` :219、`MobileScope.load` :214、`createSessionRunStateService` :207、`rt.sessions.listByProject` :290、`StartupCleanupManager`、重建/销毁）。收编：装配搬 `src/bootstrap/app-entry.ts`（新，唯一入口 `startMobileApp()` 返回手机端类型 `AppHandle`）；运行时进 `lib/manager/runtime-holder.ts`（新，模块级 holder，形态对齐 `services.ts`）；context 只留 React 状态机；UI 的 runtime 用法改道见各片；收尾删 `NovelMasterContextValue.runtime` 字段与 `useRuntime.ts`。

**通道②：`ChatTabContext.runtime`**（评审 D）：`ChatTabProvider.tsx:170` `readonly runtime: ReturnType<typeof useRuntime>` 进 context value（:202 又作为 `useChatTabScope({runtime, sessions: runtime.sessions, …})` 的入参）。消费方：`ChatTabScreen.tsx:140,276`（:276 `const runtime = ctx.runtime` 别名）、`lib/hooks/chat/useChatTabController.ts:41,48,53,78`（`sessionStreamUnitManager.requestStreamReset/loadSessionTailMessages`、`:53` 继续把 runtime 传给下游 hook、`:78 WorkplaceBlockService.clearSessionKkv(ctx.runtime,…)`）。收编：片5——ChatTabContext 删 `runtime` 字段，`useChatTabController` 改经 `RuntimeHolder`，`WorkplaceBlockService.clearSessionKkv` 改由 hook 经 holder 传（或服务内自取，行为不变）；`useChatTabScope` 的 runtime 形参改 holder 内取。

**通道③：服务首参直传**（评审 G）：`lib/service/chat/prompt-preview.service.ts` 的 `PromptPreviewService.buildRealTurns(runtime, scope)`（另 `budget()` 内有同款 `new ToolRegistry()+BuiltinTools.register` probe，lib 层合法保留或顺手改用 agents 服务口），`RealPromptScreen.tsx:110` 传 `runtime`。收编：片6——`prompt-preview.service.ts` 内部经 `RuntimeHolder` 取 runtime（签名去 runtime 参数或服务内自取，行为不变）；`PromptEditorScreen.tsx:79,108` 的 `runtime` 只作就绪判定（`runtime != null` → `canOpenPicker`），改用 context 的 `status === 'ready'`；:304 注释所指的 @/$ 选择器组件内部取 runtime 改经 lib（holder）。

**通道④：vfs/workplace props**（评审 F）：`useChatTabScope.ts:717,721,754` 产 `scope.vfs / scope.workplace` → `ChatTabProvider.tsx:457` `vfs: scope.vfs` → `ChatConversationPanel.tsx:90-91`、`WorkspacePanel.tsx:18-19`（props 直接是 core `VfsService`/`WorkplaceService`）→ `WorkspaceVfsBrowser` / `VfsFileManager` / `FileReferencePicker`（片7 文件）。收编：片1 的 files 服务定义共享窄接口 `VfsServiceHandle` / `WorkplaceHandle`（成员 = 浏览器栈全链实际调用：`relativePath`、列表/读写/统计等，实现时逐调用点镜像）；**波次关键（评审 F 的可执行解）**：窄接口是子集，完整 core 服务值结构上可赋给窄接口 prop——所以先把下游换成窄类型（wave 2，片7），上游仍传 core 值不红；片5（wave 3）再把上游换成手机端 handle 工厂（`RuntimeHolder` + files 服务），props 链上从此没有 core 对象。

**`sessionStreamUnitManager` 出口**（手机端类，非 core 泄漏，但取用通道要换）：`ChatTabScreen.tsx:140`、`ChatTabProvider.tsx:226`、`ChatStreamMetricsBarLive.tsx:59`、`SubagentSessionScreen.tsx:66`（评审 I③ 补）、`useChatTabScope.ts:549`、`useChatTabController.ts:41,48` → 片5 落成 chat 服务成员（如 `streamUnits`）统一出口。

**Repositories 值消费（评审 H 的现状面）**：界面现存 3 个消费方——`novel-master-context.tsx`（装配，片1 搬 app-entry）、`SubagentSessionScreen.tsx:141` 与 `ChatTabProvider.tsx:414`（`Repositories.get().uiPref.readBoolPref(appUi, APP_UI_KEY_CHAT_RICH_TEXT, false)`，与 `Services.get().chatConfig.richText.read()` 同键同默认，直接换调用，行为不变；richText 成员今天已存在，无跨波依赖）。归零后落 §8 规则四。

**hooks 是 lib 层**：hooks 经 `RuntimeHolder` 用 runtime 不违反本轮红线（红线钉界面四目录）；hooks 的 core **值**违规（annotate×2、ToolRegistry×1）随片收编，其余全是类型与纯工具（`ABORT_KEY`、`VfsRoots`、`ChatLinkResolver`、`Maintenance`、`Guards`、`RollbackConfirmView`、`ChatMessage`、`AttachmentXmlCodec`、`ComposerSendPolicy`、`AttachmentScanner`、`StreamMetricsLine`、`RollbackErrorGuards`、`SavedModelDisplayName`、`storedConfig` 等，已逐条 grep）。

## 6. 被多片共用的核心服务——wave 1 先建封装

1. **`src/bootstrap/app-entry.ts`**（新）：唯一装配入口，返回手机端类型 `AppHandle`（零 core 类型零 core 服务对象）；novel-master-context 只 import 这一个文件。
2. **`lib/manager/runtime-holder.ts`**（新）：模块级 holder（`set/get/clear`），app-entry 装配时 set；lib 层取 runtime 的唯一口，界面禁 import（守卫规则三）。
3. **`lib/service/files/files.service.ts`**（从片7 提为 wave-1 共享，评审 F/B/C 的解）：定义共享窄接口 `VfsServiceHandle` / `WorkplaceHandle`（props 通道与 skills.vfs() 通道共用同一类型）与新工厂成员（`sessionVfs / openWorkplace / unifiedToolTurnEnabled / sessionTemplatePull / sessionTemplatePush` 等，成员并集按全链调用点镜像）。**现有成员签名原样保留**（评审新4）：`sessionSaveFile` 现签名 `{runtime, sessionId, vfs, path, content, lastKnownContent}`（FileEditorScreen.tsx:135 调用）wave-1 不动，wave-1 合入点 typecheck 才能绿；**形参收缩（去 runtime/vfs、改经 holder）随片7 在 wave 2 与调用点同批改**。片5（通道②④上游）、片7（下游组件）、片3（`vfs: () => VfsServiceHandle` 的类型来源）都只消费这个 wave-1 文件。
4. **`lib/service/chat/annotate-draft.service.ts`**（从片5 提为 wave-1 共享，评审 I①）：薄委托 `chatAnnotateDraftStore` 五口 `list / subscribe / has / add / clear`；片5 两个 hooks 与片7 FileMarkdownPreview 消费。
5. **域壳即封装**：其余核心服务（Skill/Provider/UsageStats/AgentRegistry/SmartSortRule/PersistentPreferences/Compaction/MCP切片+SecretStore/SearchConfigStore）经 §4 的形状保留窄接口收编，`Services.get()` 是唯一共用口；`ServiceSet` 成员类型名不变，各片互不阻塞。

## 7. 分片、波次与文件归属（v2）

波次：**wave 1 = 片1**；**wave 2 = 片2、片3、片4、片6、片7、片8，片内次序约束：片7 先于 片3**（评审新1——`skills.vfs()` 窄化为 `VfsServiceHandle` 前，消费端形参必须先窄化：`lib/hooks/vfs/types.ts:100` 与 `SkillDetailScreen.tsx:44` 的 `vfs: VfsService`；片7 先合则窄类型吃 core 完整值结构可赋、片3 后合窄化产出，全程绿；反序则片3 合入点立即红）；**wave 3 = 片5 + 片1 收尾同批合入**（chat-stream 最后切上游，保证 wave 2 期间 panel→子组件 props 链 typecheck 全绿；守卫修订必须与片5 的 Services 转换同批——评审新2，否则 ：982-987 双向精确 toEqual 在中间合入点变红）。跨片只许消费 wave-1 共享文件（§6）或形状保留成员（§4）。每个界面/lib 文件只归一片；lib 文件可以被后波片的文件 import（消费≠归属）。

### 片1 bootstrap-runtime-encapsulations（wave 1 + 收尾）
- 界面文件：`components/app/novel-master-context.tsx`
- lib 文件：`src/bootstrap/app-entry.ts`（新）、`lib/manager/runtime-holder.ts`（新）、`lib/service/files/files.service.ts`（wave-1 共享，§6-3）、`lib/service/chat/annotate-draft.service.ts`（wave-1 共享，§6-4）、`lib/hooks/app/useRuntime.ts`（过渡改读 holder，收尾删除）、`__tests__/chat-sessions-static-guard.test.ts` 与 `__tests__/lib/placement-rules.test.ts`（**只在收尾修订一次，与片5 同批**，见 §8）
- 要点：§5 通道①装配搬入（含 `createSessionRunStateService`、`rt.sessions.listByProject`、`runtime.kkv` uiPref 构造、`userVfsUnifiedToolTurnFlag.refresh`）；收尾删 `NovelMasterContextValue.runtime` 字段、删 useRuntime。

### 片2 providers-search-mcp（wave 2）
- 界面文件：`screens/providers/ProvidersScreen.tsx`、`screens/providers/ProviderDetailScreen.tsx`、`screens/providers/ProviderCreateScreen.tsx`（评审 A 补户，零改动）、`screens/providers/ProviderFetchModelsScreen.tsx`（评审 A 补户，零改动）、`screens/models/ModelSamplingScreen.tsx`、`components/provider/ModelPickerModal.tsx`、`components/provider/SamplingForm.tsx`、`components/provider/ProviderConfigForm.tsx`、`components/provider/KeyValueListScreen.tsx`、`screens/search/SearchEngineDetailScreen.tsx`、`screens/search/SearchEnginesScreen.tsx`、`screens/mcp/McpServerDetailScreen.tsx`、`screens/mcp/McpServersScreen.tsx`
- lib 文件：`lib/service/providers/providers.service.ts`、`lib/service/search/search.service.ts`（新）、`lib/service/mcp/mcp.service.ts`、`lib/service/service-set.port.ts`、`lib/service/service-factory.ts`（仅 search 行）、`lib/common/app-log.ts`（新）
- 要点：§4 #2/#7/#8；providers 窄接口**必须含 `fetch`（ProviderFetchModelsScreen:83）与 `editSaved`（ModelSamplingScreen:164）**，全部界面调用点零改动；两个 MCP 屏 slice 链（connectionManager 三方法/disabledTools/oauth/secretStore bearer 三口）换窄 handle，调用点零改动；`LogFactory.create` 三处调用点换 `AppLog.create`（McpServerDetailScreen、McpServersScreen；片5 的 ChatConversationWebView 由片5 自改，消费本文件）。两个补户文件同时在现存守卫 `SETTINGS_SOURCES`（`chat-sessions-static-guard.test.ts:951-962`）清单内，无守卫冲突。

### 片3 skills（wave 2）
- 界面文件：`screens/skills/SkillDetailScreen.tsx`、`screens/skills/SkillFormScreen.tsx`、`screens/skills/SkillPanelScreen.tsx`、`screens/skills/SkillsSettingsScreen.tsx`、`components/skills/SkillPicker.tsx`
- lib 文件：`lib/service/skills/skills.service.ts`
- 要点：§4 #1——成员形状保留（`service()/vfs()` 保持惰性工厂形状、`vfsIo/projects` 保持普通成员，类型换窄 handle），**五个技能文件与 `VfsMoveTargetScreen.tsx:39`（片7）调用点文本零改动**；`vfs()` 返回类型用片1 的共享 `VfsServiceHandle`（type import，合法）。**合入前提：片7 已合入（wave-2 内片7 先于片3）**——否则 `vfs: VfsService` 形参（`lib/hooks/vfs/types.ts:100`、`SkillDetailScreen.tsx:44`）接不住窄 handle（评审新1）。`VfsRoots`/`Path`/`SkillName`/`NewSkillDoc` 纯工具不动。

### 片4 agents（wave 2）
- 界面文件：`components/agents/AgentEditorForm.tsx`、`components/agents/AgentList.tsx`、`components/agents/AgentPickerModal.tsx`、`components/agents/agent-editor/AgentEditorInvalidCard.tsx`、`components/agents/agent-editor/DynamicBlocksCard.tsx`、`components/agents/agent-editor/PersistBlocksCard.tsx`、`components/agents/agent-editor/PromptLayoutSection.tsx`
- lib 文件：`lib/service/agents/agents.service.ts`、`lib/hooks/agents/useAgentEditorFormState.ts`
- 要点：§3.4 #3（`builtinToolNames`）、§4 #4（registry 换窄 handle；**`providers`/`providerModels` 是活消费——useAgentEditorFormState.ts:240,:256 `agents.providers.list()`、:259 `agents.providerModels.selectableList(...)`，保留成员换窄口**；`state`/`sessions` 真零消费即删）。AgentEditorForm 的 `const {registry} = Services.get().agents` 调用点保留（registry 已是手机端 handle）。

### 片5 chat-stream（wave 3，最后切上游）
- 界面文件：`screens/chat/ChatTabScreen.tsx`、`screens/chat/SessionDetailScreen.tsx`、`screens/chat/SubagentSessionScreen.tsx`、`components/chat/ChatTabProvider.tsx`、`components/chat/ChatConversationPanel.tsx`、`components/chat/ChatConversationWebView.tsx`、`components/chat/ChatStreamMetricsBarLive.tsx`、`components/chat/AttachmentDraftChips.tsx`、`components/chat/SessionListPanel.tsx`、`components/chat/SessionRow.tsx`、`components/chat/ToolCallCard.tsx`、`components/chat/ToolCallGroupCard.tsx`、`components/chat/WorkspacePanel.tsx`
- lib 文件：`lib/service/chat/sessions.service.ts`（扩展界面调用面）、`lib/service/chat/messages.service.ts`（新：`listBySession/fork/updateContent/abortCompaction/streamUnits/backgroundConnectMcp`）、`lib/hooks/chat/useChatTabScope.ts`、`lib/hooks/chat/useChatTabMessageActions.ts`、`lib/hooks/chat/useChatComposerController.ts`、`lib/hooks/chat/useChatTabController.ts`（评审 D 补户）
- 要点：runtime 上游总切断——ChatTabContext 删 `runtime` 字段（:170），`useChatTabScope({runtime,…})`（:202）与 `useChatTabController` 的 ctx.runtime 改 holder；`scope.vfs`（:717）改产片1 `VfsServiceHandle`（props 链上游换手机端值，下游已在 wave 2 窄化）；`runtime.sessions/messages/abortRegistry`（SessionDetailScreen:65,104,203、SubagentSessionScreen:109）→ sessions/messages 服务成员；`sessionStreamUnitManager` 六处 → `streamUnits` 成员（含 SubagentSessionScreen:66，评审 I③）；`ChatTabProvider.tsx:432` `runtime.mcp.connectionManager.connectUnconnected()` → `backgroundConnectMcp()`；`Repositories.get().uiPref.readBoolPref` 两处（SubagentSessionScreen:141、ChatTabProvider:414）→ `Services.get().chatConfig.richText.read()`（成员今天已存在，零跨波依赖）；`chatAnnotateDraftStore` 三文件 → 片1 annotate 服务；`ChatConversationWebView` 的 `LogFactory` → `AppLog`（消费片2）。**出口形态**：sessions/messages 新服务用 namespace 直引（files 服务同款），不新增 `ServiceSet` 成员与 `Services.get()` 消费方——本片合入点 ：982-987 消费方双向 toEqual 才不会红；守卫登记随片1 收尾同批（§8）。

### 片6 chat-config-smart-sort-prompt（wave 2）
- 界面文件：`screens/chat/ChatConfigScreen.tsx`、`screens/chat/PromptEditorScreen.tsx`、`screens/chat/RealPromptScreen.tsx`、`screens/smart-sort/SmartSortRulesScreen.tsx`、`screens/smart-sort/SmartSortRuleEditorScreen.tsx`、`components/prompt/PromptToolGroupCard.tsx`、`components/prompt/PromptTurnCard.tsx`、`components/prompt/PromptTurnLeafCard.tsx`、`components/prompt/PromptWorkplaceCard.tsx`
- lib 文件：`lib/service/chat-config/chat-config.service.ts`、`lib/service/smart-sort-rule/smart-sort-rule.service.ts`、`lib/service/chat/prompt-preview.service.ts`（评审 G 补户）
- 要点：§4 #5/#6（形状保留，调用点零改动）；`PromptPreviewService.buildRealTurns(runtime,…)` 改服务内经 holder 取 runtime（RealPromptScreen:110 不再传）；`PromptEditorScreen.tsx:79,108` 的 runtime 就绪判定改 `status === 'ready'`；@/$ 选择器组件内部取 runtime 改经 lib（holder）。`PromptPreviewTurns`、`DEFAULT_HIDE_START_DEPTH`、`SmartSort*` 纯工具不动。

### 片7 files-vfs（wave 2，评审 F：先窄化下游；wave-2 内先于 片3，评审新1）
- 界面文件：`screens/files/FileEditorScreen.tsx`、`screens/files/FileHistoryScreen.tsx`、`screens/files/VfsMoveTargetScreen.tsx`、`screens/files/GlobalTemplateScreen.tsx`、`components/chat/WorkspaceVfsBrowser.tsx`、`components/vfs/DirectoryRuleSheet.tsx`、`components/vfs/FileMarkdownPreview.tsx`、`components/vfs/FileReferencePicker.tsx`、`components/vfs/VfsFileManager.tsx`、`ui/vfs-file-manager/AnnotatePickModal.tsx`
- lib 文件：`lib/service/files/file-history.service.ts`（评审新5①补户）、`lib/hooks/vfs/useVfsFileManager.ts`、`lib/hooks/vfs/useVfsTransfer.ts`、`lib/hooks/vfs/useVfsTemplateSync.ts`、`lib/hooks/vfs/useVfsDirNavigation.ts`、`lib/hooks/vfs/useVfsEntryActions.ts`
- 要点：**props 下游窄化**——`WorkspaceVfsBrowser`/`VfsFileManager`/`FileReferencePicker` 及 vfs hooks 的 `vfs`/`workplace` props 与形参类型换成片1 `VfsServiceHandle`/`WorkplaceHandle`（此刻上游仍传完整 core 值，结构可赋，typecheck 绿；wave 3 片5 切上游后才真正没有 core 对象流过）；`FileEditorScreen:134` flag → 片1 files 服务 `unifiedToolTurnEnabled()`、`:85` `runtime.vfs()` → files 服务 `sessionVfs`、`:135` `sessionSaveFile` 调用点随本片改（片1 wave-1 保留旧签名，形参收缩在这里同批做，评审新4）；`FileMarkdownPreview` annotate → 片1 annotate 服务；**`FileHistoryScreen` 无 `runtime.vfs()`**（评审新5①）——是 `:44 useRuntime` 后 `:58/:84` 把整个 runtime 作 `FileHistoryService.list/restoreToVersion` 首参，`file-history.service.ts:15,:25` 同吃 runtime 首参，改服务内经 holder 取（或调用点传口）；`GlobalTemplateScreen:32` 的 `runtime.vfs()` → files 服务 `sessionVfs`；`FileReferencePicker:69` `runtime.workplace(workplaceRoot)` → files 服务 `openWorkplace(workplaceRoot)`（评审新5②显式映射）；**useVfsTransfer 的 `runtime.vfsIo()`（:119,156,195）保留经 holder 取 core 值，不做 handle 映射**（评审新7——`vfs-io.port.ts:13,:25` 的 `io: VfsIoService` 是 core 类型，handle 传不进去；hooks 层经 holder 用 core 合法）。`VfsRoots`/`Path`/`EntryNameValidator`/`WorkplaceLabels`/`DEFAULT_WORKPLACE_DIR_RULE`/`FrontMatter`/`Text` 纯工具不动。`GlobalTemplateScreen` 与 `ChatStreamMetricsBarLive`（片5）无 core 引用、不在 75 清单，因 runtime 用法归片。

### 片8 usage-stats-misc（wave 2）
- 界面文件：`screens/usage-stats/TokenUsageStatsScreen.tsx`、`screens/usage-stats/DetailTab.tsx`、`screens/usage-stats/RequestsTab.tsx`、`screens/usage-stats/SummaryTab.tsx`、`components/usage-stats/MetricDetailSheet.tsx`、`components/usage-stats/PieChart.tsx`、`screens/about/AboutScreen.tsx`、`screens/profile/ProfileTabScreen.tsx`、`screens/cloud-sync/CloudSyncConfigScreen.tsx`、`screens/cloud-sync/CloudSyncProgressScreen.tsx`、`screens/storage/StorageConfigScreen.tsx`、`shell/providers/ThemeProvider.tsx`、`ui/charts/StackedBars.tsx`、`ui/dialog/OptionPickerDialog.tsx`、`ui/dialog/PickerListModal.tsx`、`ui/preference-row/usePreferenceCommit.ts`、`ui/sheet/MonthRangePickerSheet.tsx`、`ui/theme/ThemeContext.tsx`、`components/projects/ProjectDrawer.tsx`、`components/projects/ProjectRow.tsx`、`components/updates/UpdateCheckHost.tsx`
- lib 文件：`lib/service/usage-stats/usage-stats.service.ts`
- 要点：usage-stats 壳形状保留（`service` **普通成员**换窄类型，评审新6），五个统计文件调用点零改动；**`TokenUsageStatsScreen.tsx:240,250` 与 `ProfileTabScreen.tsx:109` 的 providers 成员调用同样零改动**（providers 窄接口已含 `list`/`listByProvider`/`getCurrentModelId`，评审 A 的跨片断链不存在）；其余 15 个文件（about/profile/cloud-sync/storage/ui 整层/shell ThemeProvider/projects/updates）core 引用全为类型与纯工具，零改动，列本片只为所有权完整（`ui/` 7 件与 `shell/` 1 件整层合规）。

归属核对：各片共列 **79 个界面文件 = §3 清单 75 + 4 个 runtime/服务通道文件（片7 `GlobalTemplateScreen.tsx`、片5 `ChatStreamMetricsBarLive.tsx`、片2 `ProviderCreateScreen.tsx`、`ProviderFetchModelsScreen.tsx`，均无 core 引用，评审 I②/新5③）**，一一对应、无遗漏无重叠。

## 8. 新守卫怎么写（含现存守卫的修订路径）

- **放哪**：`apps/mobile/__tests__/chat-sessions-static-guard.test.ts` 新 describe（复用 :503 `isTypeOnlyImport`、:507 specs 解析、:840 起 T-U1 基建）；lib 侧边界仍归 `__tests__/lib/placement-rules.test.ts`。两个守卫测试文件**归片1 所有**（唯一能改守卫的片），**只在收尾（wave 3，与片5 同批合入）修订一次**（评审新2：v2 的「wave-1 先注册转换名单」会两处打红现存守卫——:982-987「注册表的消费方全部在守卫清单内」是**双向精确 toEqual**（评审实跑绿，转换名单 10 文件今天 `rg -c "Services\.get\("` 全零匹配，加进清单即红）；:995-1001 的 `it.each(REGISTRY_CONSUMERS)` 把 RUNTIME_TOKEN/OLD_SOURCE_IMPORT 应用到清单全部文件（转换名单文件今天还在用 runtime，加进去即红）——「放名单又不动 RUNTIME_TOKEN」做不到，故撤掉。收尾单步之所以可行：此刻①转换文件的 runtime 用法已清零（RUNTIME_TOKEN 可加）②新消费方集合已定型（清单同步为新的真值即可）③四条新规则的违规已全部清零）：
  - **收尾修订清单（全绿为合入条件，与片5 同批）**：① 新 describe 四条规则（下）；② 转换后的聊天/文件界面文件登记进 `SETTINGS_SOURCES`（此时 `RUNTIME_TOKEN` 对它们已通过），`REGISTRY_CONSUMERS` 的双向精确 toEqual 同步为转换后的实际消费方集合——**断言语义（双向等值）不动，只是清单内容更新为新的真值**；③ **useRuntime 退役的存量断言修订**：:524 `MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT` 与 `placement-rules.test.ts:63` 的 debt 行、:591 `sources.toContain('…useRuntime.ts')`、:703 `readdir(lib/hooks/app) toEqual(['useRuntime.ts'])`——这四处的集合自身注释写明机制是「清掉一项删一项」「收口后从这里删掉」，useRuntime 删除即清账，按机制删行并把 :703 的目录断言改为新终态。与红线 6 的张力在此显式声明：改的是**落位清单与迁移债登记**（机制自带的退役通道），不是放边界规则，且新增的四条规则净加严；若负责人不认可，备选是保留空目录与 hook 文件壳——请拍板（§10-3）。
- **规则一（值符号白名单）**：界面四目录的 `@novel-master/core*` import：`import type`/inline `type` 放行；值符号必须 ∈ `CORE_UI_TOOLS`（44 符号，与 §3「工具」并集精确相等，评审已逐个读 core 定义确认均为无状态对象字面量）：`Result、AppError、AppErrorOps、Path、Number、DateTime、TokenFormat、Text、FrontMatter、VfsRoots、RequestAbort、ABORT_KEY、DEFAULT_HIDE_START_DEPTH、SKILL_ENTRY_FILE、DEFAULT_SKILLS_INDEX_PREFIX、MCP_DEFAULT_TIMEOUT_MS、MCP_MIN_TIMEOUT_MS、McpSecretRefs、McpServerConfigOps、THINKING_LEVEL_SELECT_OPTIONS、TOKEN_COUNTER_MODE_SELECT_OPTIONS、ANTHROPIC_SAMPLING_DEFAULTS、GEMINI_SAMPLING_DEFAULTS、OPENAI_SAMPLING_DEFAULTS、ProtocolSamplingDefaults、SavedModelSettings、SavedModelDisplayName、SkillName、NewSkillDoc、SmartSortRule、SmartSortRuleCompiler、SmartSortPattern、SmartSortHighlight、PatternInput、EntryNameValidator、WorkplaceLabels、DEFAULT_WORKPLACE_DIR_RULE、AttachmentChip、composerChips、PromptPreviewTurns、ChatLinkResolver、SearchEngine、DefaultAgentDefinition、STORED_CONFIG_LABELS、StoredConfigLabels`。白名单外值符号（新增服务/工厂/注册表/带状态类）一律红——封口清单，只增不改。
- **规则二（bootstrap 唯一入口）**：界面层 import `bootstrap/` 只允许 `@/bootstrap/app-entry`（含相对形态），消费方只有 `components/app/novel-master-context.tsx`。
- **规则三（holder 不外漏）**：`lib/manager/runtime-holder.ts` 不许被界面四目录 import（堵 props 通道之外的新口子）。
- **规则四（repository 值出口，评审 H）**：界面四目录不许 import `@/lib/repository/repositories`（值）。现状 3 个消费方（novel-master-context、SubagentSessionScreen:141、ChatTabProvider:414）在片1/片5 清零后此规则落地，堵住未来 `Repositories.get().sessions.*` 这类不经过 core import 的盲口。
- **现成违规与豁免**：**零豁免**。4 处带状态入口 + hooks 同款 + `LogFactory`（3 界面文件）在守卫落地前全部收编清零（片1/2/4/5/7）。新 describe 随收尾合入，合入时必须全绿；届时仍有违规按硬约束上报，不设豁免清单、不绕。
- **hooks 层不在本守卫范围**（开放问题 2）：本轮钉界面四目录；下一轮可把同一白名单规则扩到 `lib/hooks`（扩范围=加严）。

## 9. 行为不变性核对清单（每片交付前自查）

1. 窄接口成员 = 对核心服务的**同参委托**，返回值、错误通道（Result/AppError 形状与 code）、i18n 文案逐字不变；「薄适配」只换类型与来源，不增策略、不改调用点语义。
2. `XxxServiceDeps` 与 `service-factory.ts` 实参（除 search）不动；形状保留成员的调用点零改动。
3. 每波合入点 typecheck 必须绿（§5 通道④的先下游后上游次序即为此设计）；每片跑 typecheck → 相关 jest（先 `--maxWorkers=2` 防并发假红）→ lint 改动文件。
4. 测试替身改到包内/新接口形状（`__tests__` 29 个文件用 `Services.provide` 或 `jest.mock('@novel-master/...')`），断言意图不变。
5. 不删测试、不弱断言（守卫修订仅限 §8 声明的落位清单/债登记退役通道）、不 git 写操作、packages/core 只读。

## 10. 开放问题（需负责人裁定）

1. **LogFactory 收编 vs 豁免**：按收编走（`lib/common/app-log.ts`，3 个界面文件改一行）；若日志原语算「工具」可白名单豁免、省三处改动。都不改运行行为。
2. **hooks 层守卫范围**：本轮只拦界面四目录；下一轮是否把同一白名单规则扩到 `lib/hooks`（加严方向）。
3. **守卫收尾修订的授权**：§8 的收尾单步修订涉及三类现存断言改动——转换文件登记进 `SETTINGS_SOURCES`/`REGISTRY_CONSUMERS`（双向 toEqual 的清单内容更新为转换后的真值，语义不动）、useRuntime 的 :524/:591/:703 与 placement-rules:63 债行退役（机制自带的「清掉一项删一项」）、新 describe 四规则。是否接受「债清账删行」；不可接受则保留 `lib/hooks/app/` 空目录断言并改用文件壳。请拍板。
4. **`novel-master-context` 消费 `@/bootstrap/app-entry` 的定位**：若要求界面连这个入口也不碰，装配触发需另定归属（如 App.tsx 直接消费）。
5. **`useChatTabScope` 的内联装配**（`createSessionsService`/`createProjectsService` 在 hook 内用 runtime 成员构造，:110、:549）：方案让 hook 经 `RuntimeHolder` 自构造（行为不变、service-factory 除 search 外零改动）；若要求上收 `service-factory.ts`，波次不变但与「只 search 动工厂」的零冲突设计有取舍。
6. **`RepositorySet.projects/sessions` 成员收窄**（评审 H 延伸）：两成员是 core 服务类型且界面零消费（仅 lib/impl 内部用），可趁机从 RepositorySet 挪回工厂内部装配；本轮先以规则四堵界面，是否收窄请拍板。
