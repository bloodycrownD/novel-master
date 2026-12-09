# 服务组装摸底：packages/core/src 与 apps/desktop

- 摸底基线：worktree `D:/worktree/di`，分支 `refactor/2.0-di`，HEAD `07b511a8e`（工作树 clean，`git status` 确认）。本文只读不改。
- 证据一律 `文件:行号`，路径相对仓库根。引号内命令均为本次实跑。
- 同目录姊妹篇：`inventory-guards.md`（架构守卫）、`inventory-mobile.md`（移动端），本文不重复其内容。

## 1. api/factory 各功能目录的工厂

`api/factory` 共 23 个文件 + 1 个 barrel（`find api/factory -type f` 实测）。导出形态三种：**值转出**（把别处的工厂符号经 factory 段转出）、**object namespace**（`XxxFactory = {...} as const`）、**裸函数**（带 `nm-style: keep-bare` 注）。`factory/index.ts:2-5` 注明纪律：「工厂类符号统一从这里转出，功能桶不再转出工厂符号」。

| 目录/文件 | 导出符号（形态） | 装配方法（位置参数逐个列出） | 返回类型 |
|---|---|---|---|
| abort/abort-registry-factory.ts | `AbortRegistryFactory`（值转出，本体在 internal/domain/component/abort/abort-registry.ts） | —（工厂本体不在本文件） | — |
| agent/agent-service-factory.ts | `AgentServiceFactory`（namespace，:29） | `createRunner(deps: CreateAgentRunnerDeps)`（:31，deps 单对象，内部补默认 promptTokenUsage/lastPromptUsage/compaction :32）；`createTurnService()`（:36 无参，返回单例 AgentTurnService）；`createFileAgentDefinitionRepository(conn)`（:44）；`createRegistry(conn, state?)`（:55）；`createAbortRegistry()`（:68 无参）；`createStreamRegistry()`（:94 无参） | DefaultAgentRunner / AgentTurnServicePort / FileAgentDefinitionRepository / AgentRegistryService / AgentAbortRegistry / AgentStreamRegistry |
| chat/chat-service-factory.ts | `ChatServiceFactory`（namespace，:80）+ type `ChatServicesSessionDeps`（:54-62：`{state{getCurrentAgentId,getCurrentModelId}, agentRegistry{listAgentIds}}`） | `createBundle(conn, sessionDeps, options?: {yieldFn?})`（:94）；`createMessage(conn)`（:138）；`createRepoDeps(conn)`（:152）；`createMessageTranscriptEffects(conn)`（:161）；`createUserVfsTurnBundle(conn)`（:180） | `ChatServiceBundle {projects: ProjectService; sessions: DefaultSessionManager; messages: DefaultMessageManager; usageStats: UsageStatsService}`（:41-48，sessions/messages 是管理器实现宿主）；MessageService；MessageTranscriptEffectsService；`{userVfsTurn: UserVfsTurnService}`（:76-78） |
| compaction-conditions/compaction-factory.ts | `CompactionFactory`（namespace，:28） | `createConditionsStore(conn)`（:30）；`createEvaluator(deps: {conditionsStore, tokenCounters, providerModels})`（:35，deps 类型 :22-26） | CompactionConditionsStore / CompactionConditionEvaluator |
| kkv/create-kkv-service.ts | `createKkvService`（裸函数，keep-bare 注 :17） | `(conn)`（:19） | KkvService（internal/domain/model/kkv/kkv.js 的端口类型） |
| mcp-config-store/mcp-config-store-factory.ts | `McpConfigStoreFactory`（值转出，本体在 repo/mcp/impl） | — | — |
| mcp-connection-manager/mcp-connection-manager-factory.ts | `McpConnectionManagerFactory`（值转出，本体在 manager/mcp/create-mcp-connection-manager.manager.ts:105-107） | `create(deps)` — 闭包工厂，连接表/代际表收在闭包（:110-112），状态不写顶层 | McpConnectionManager |
| mcp-oauth/mcp-oauth-factory.ts | `McpOAuthFactory`（值转出，本体在 repo/mcp/mcp-oauth-provider.ts） | — | — |
| message-checkpoint/message-checkpoint-factory.ts | `MessageCheckpointFactory`（namespace，:17） | `create(conn)`（:25）；`createRollback(conn, options?: MessageRollbackServiceOptions)`（:30）；`createRepoDeps(conn)`（:44）；`createTruncateTailDeps(tx)`（:54） | DefaultMessageCheckpointService / DefaultMessageRollbackService / CheckpointRepoDeps / TruncateTailDeps（后两者是 deps 类型，本体在 checkpoint-repo-deps.manager.ts:35/:51） |
| persistent-preferences/create-persistent-preferences.ts | `createPersistentPreferences`（裸函数，keep-bare 注 :17） | `(conn)`（:19） | PersistentPreferences |
| persistent-state/create-persistent-state.ts | `PersistentStateFactory`（namespace，:14） | `create(conn)`（:23）— 内部自建 kkv + sessionKkv（:24-25），调用方不可注入 | PersistentState |
| provider/provider-service-factory.ts | `ProviderServiceFactory`（namespace，:28）+ type `ProviderServiceBundle`（:20-26） | `create(conn, secretStore)`（:35）；`createRetryPolicy(conn)`（:78） | ProviderServiceBundle `{providers, providerModels, modelRequests, providerRepo, savedModelRepo}` / DefaultModelRetryPolicyService |
| search/search-config-factory.ts | `SearchConfigFactory`（namespace，:19） | `createStore(deps: SearchConfigDeps)`（:20，逐字转调 `SearchConfig.createStore`，deps 即 `{kkv, secretStore}`） | SearchConfigStore |
| session-fs/create-session-fs-service.ts | `SessionFsServiceFactory`（namespace，:28） | `create(conn, options?: {probe?, yieldFn?})`（:30，options 类型本地定义 :20-25，不透出上层类型） | SessionFsService |
| session-kkv/create-session-kkv-service.ts | `SessionKkvServiceFactory`（namespace，:12） | `create(conn)`（:19）— 单行转发 `createSessionKkvService`（本体在 repo/session-kkv，注释自认 :16-18） | SessionKkvService |
| session-run-state/create-session-run-state-service.ts | `createSessionRunStateService`（裸函数，keep-bare 注 :19） | `(conn)`（:21）— 端口适配器：`settle` 在适配器里改写输入后落 settled 行（:25-27） | SessionRunStateService |
| skills/create-skills-service.ts | `SkillsServiceFactory`（namespace，:16） | `createManager(conn)`（:26）；`create(conn)`（:38） | SkillsManager（实现宿主）/ SkillService |
| sksp/sksp-factory.ts | `SkspFactory`（值转出，本体在 manager/sksp/sksp-factory.manager.ts） | — | — |
| smart-sort-rule/create-smart-sort-rule.service.ts | `SmartSortRuleServiceFactory`（namespace，:14） | `create(conn)`（:20）— 传「按连接造仓储」的函数而非实例（`createRules: (c) => new SqliteSmartSortRuleRepository(c)`，:25） | SmartSortRuleService |
| tokenizer/create-prompt-usage-service.ts | `createPromptUsage`（裸函数，keep-bare 注 :16） | `()` 无参（:17），返回服务单例 | PromptUsageService（即 DefaultPromptUsageService） |
| vfs/vfs-runtime-factory.ts | `VfsRuntimeFactory`（namespace，:37） | `createTreeService(conn)`（:39）；`createIoService(conn, sessionKkv?)`（:44，缺省内联自建 SessionKkv）；`createFileHistory(conn)`（:49） | RevisionAwareVfsService / DefaultVfsIoService / `VfsFileHistoryBound`（本地类型 :25-28，不转出——factory/index.ts:35 注明它曾是假公开） |
| workplace/create-workplace-service.ts | `WorkplaceServiceFactory`（namespace，:15） | `create(conn, rootPath)`（:30，rootPath 是工作区根绝对路径） | WorkplaceManager（实现宿主，注释 :19-24 说明按消费侧注入管理器） |
| factory/index.ts | barrel（:11-44） | — | — |

共性：入参几乎都是 `conn: TdbcConnection` 打头，附加参数最多 2 个（`conn, secretStore` / `conn, rootPath` / `conn, state`），符合 nm-code-style §2 的 ≤4 参豁免；只有 agent 的 `createRunner(deps)`、compaction 的 `createEvaluator(deps)`、search 的 `createStore(deps)` 走 params 对象。多个工厂返回的是 **manager 实现宿主**（WorkplaceManager/SkillsManager/DefaultSessionManager/DefaultMessageManager），靠结构化兼容顶住 port 类型——这是本仓「实现宿主 + 结构化赋值」的既定口径（workplace/create-workplace-service.ts:19-24 注释）。

## 2. api/index.ts 与 NovelMasterBootstrap.init

- `api/index.ts:16` 转出 `NovelMasterBootstrap`；同面还有 `ZlibAccelerator`（:26）、`DebugFetch`（:35）、`LlmProtocolBootstrap`（:46）。根面只放「启动入口与宿主注册钩子」，服务端口走 `@novel-master/core/service/*`（:2-10 注释）。
- `NovelMasterBootstrap` 是单方法对象：`{ init }`（internal/bootstrap/novel-master-bootstrap.ts:262-356）。
- **`init(conn, hooks?)` 返回 `Promise<void>`（:263），不返回任何服务集合**——「init 返回集合」这一问在代码里不成立，集合由各端 runtime 装配函数自建（见 §6）。init 做的事，按执行顺序：
  1. 清进程内解压缓存 `decodedContentCache.clear()`（:264，注释 :249-257 说明这是「整库被替换后」的唯一收口）；
  2. 事务外设 `PRAGMA busy_timeout=5000` / `journal_mode=WAL`（:268-269）；
  3. 事务内先读 `user_version`（:271）——**快路径**（≥ `SCHEMA_BOOT_VERSION=25`，:88）：`assertMinimumBaseline` → `SchemaMigrations.runPending` → `seedRootEntry` → `BuiltinProviders.seed` → `BuiltinSmartSortRules.seed` 后直接返回（:272-280）；**慢路径**：`assertMinimumBaseline`（:286）→ 16 段幂等 DDL `NOVEL_MASTER_SCHEMA_STATEMENTS`（:91-111，含两条 regex 残留表 DROP :109-110）→ `runPending`（:290）→ `SchemaColumnAlign.align`（:291）→ 4 条补索引（:295-303）→ `seedRootEntry`（:304，种 `/`、`/meta`、`/workplace`、`/projects` 四行 :371-377）→ `BuiltinProviders.seed`（:305）→ `BuiltinSmartSortRules.seed`（:306）→ 写 `user_version`（:308）；
  4. 事务后公共路径：`BuiltinSkills.seed`（:316）、`BuiltinGeneralAgent.seed`（:325）——失败只 warn 不阻断（:311-329）；
  5. 启动维护段：就地幂等注册 6 个内置 Maintenance 任务（:341-350）→ `Maintenance.runAllAtStartup(conn)`（:351），失败只 warn（:352-354）。
- desktop 侧的 init 调用点：`DesktopDb.get` 内 `await NovelMasterBootstrap.init(c)`（apps/desktop/src/main/runtime/desktop-runtime-singleton.ts:190）；驱动注册（better-sqlite3 / SKSP / tokenizer-node / ZlibAccelerator）在 init 之前的同一函数内（:173-184）。

desktop 的「服务集合」真身是 `DesktopNovelMasterRuntime`（desktop-runtime-singleton.ts:56-122），共 **37 个成员**：`conn: TdbcConnection`、`dbPath: string`、`state: PersistentState`、`preferences: PersistentPreferences`、`kkv: KkvService`、`sessionKkv: SessionKkvService`、`projects: ProjectService`、`sessions: SessionRuntimeService`、`messages: MessageRuntimeService`、`usageStats: UsageStatsService`、`messageTranscriptEffects: MessageTranscriptEffectsService`、`sessionFs: SessionFsService`、`messageCheckpoint`、`eventBus: SimpleEventBus`、`compactionConditions: CompactionConditionsStore`、`compactionConditionEvaluator: CompactionConditionEvaluator`、`vfs(): VfsService`、`vfsIo(): VfsIoService`、`workplace(rootPath): WorkplaceService`、`skills(): SkillService`、`secretStore: SecretStore`、`providers: ProviderService`、`providerModels: ProviderModelService`、`savedModelRepo`、`providerRepo`、`modelRequests`、`smartSortRule: SmartSortRuleService`、`agentRegistry: AgentRegistryService`、`abortRegistry: AbortRegistry`、`agentAbortRegistry: AgentAbortRegistry`、`streamRegistry`、`tokenCounters`、`userVfsTurn: UserVfsTurnService`、`searchConfig: SearchConfigStore`、`mcpConfig: McpConfigStore`、`mcp: {connectionManager}`、`mcpOAuth: McpOAuth`（逐项依据 :57-121）。其中 `sessions/messages` 的类型是端口文件里的「读口切片 ∪ 管理器独有方法」（api/service/chat/port/runtime-slice.port.ts:26-45）。

## 3. 「依赖当参数传」的完整清单与 A/B/C 分类

### 3.1 检索方法（本次实跑，非沿用粗筛）

```
grep -rn "(conn|tx|deps|repos|registry|runtime|kkv|sessionKkv|toolRunner|secretStore|tokenCounters|providerModels|conditionsStore):" api/service/*/impl internal/domain/manager --include=*.ts | grep "("   → impl 80 行 / manager 120+ 行
grep -rn ": *(AgentTurnRuntimePort|AgentRunRuntimePort|SessionKkvService|KkvService|SecretStore|ToolRegistry|...|Deps|Registry|Repository|Store)[,)>]" api/service/*/impl internal/domain/manager --include=*.ts | grep "("   → 补类型面命中
```

对每条命中读上下文去伪：剔除构造函数注入、工厂 create、纯语义参数（`sessionId`/`path`/`layout` 等不装依赖的），保留「签名里出现依赖对象 / 别的服务 / 运行时集合」的方法。完整重搜共 **66 组签名**（同一签名的接口声明与实现算一组）。粗筛的 27 处应是其中「方法 + 运行时集合/依赖对象」口径的子集；两数差异主要来自接口声明、私有 helper 与 tx 作用域方法是否计入（原清单未留存，无从逐条对账）。

**分类口径**：
- **A 纯函数/一次性编排**——收的是事务作用域对象（tx 及按 tx 现造的仓储）、平台注入点、装配期一次性入参，或依赖本身随调用变化（per-run 注册表、per-session 切片）。依赖随调用走是语义的一部分，收参数本来就对。
- **B 真违规候选**——调用方自己持有同一依赖（实例字段/闭包），却在每次调用把同一元组转手给无状态 namespace；或同一 deps 元组在族内多处重复（nm-code-style §9.4 ②「同一元组反复出现」信号）。这类可收成 `createXxxOps(deps)` 闭包或把方法并回持有者。
- **C 说不准**——无状态单例收 runtime 集合窄切片（单例没有「创建时」，core 也不能反向持有 app 的 runtime）；deps 袋混装语义参数与服务；单依赖单成员对象。

### 3.2 A 组（一次性编排/事务作用域/装配期/平台注入，收参数本来就对）

| # | 位置 | 签名 | 理由 |
|---|---|---|---|
| 1 | internal/domain/manager/chat/message-deletion-chain.manager.ts:29 | `deleteInTransaction(tx, params)` | tx 作用域；体内按 tx 现造三个仓储（:30-31），文件头 :6-8 写明「事务回调内必须用 tx 现造仓储——mutex 不可重入，否则死锁」 |
| 2 | internal/domain/manager/chat/project-lifecycle.manager.ts:41/49/73 | `createInTransaction/deleteInTransaction/copyInTransaction(tx, …)` | 同上，tx 作用域 |
| 3 | internal/domain/manager/chat/fork-copy-seeder.manager.ts:69/126 | `prepareTarget(tx, input)` / `seedMessages(tx, input)` | tx 作用域编排 |
| 4 | internal/domain/manager/chat/session-repo-deps.manager.ts:27 | `createSessionRepoDeps(conn)` | 按连接造仓储的工厂本体（session.manager 事务块直调） |
| 5 | internal/domain/manager/message-checkpoint/checkpoint-capture.manager.ts:18 | `captureInTransaction(tx, params)` | tx 作用域 |
| 6 | internal/domain/manager/message-checkpoint/checkpoint-repo-deps.manager.ts:35/51 | `createCheckpointRepoDeps(conn)` / `createTruncateTailDeps(tx)` | 仓储依赖底座的工厂本体（「manager 不能引 api/factory」的落点，:29-32 注） |
| 7 | internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.ts:41 | `truncate(deps, params)` | 前置条件「调用方必须已在事务内」（:33-35）；deps 由 `createTruncateTailDeps(tx)` 每次按 tx 现造（如 api/service/chat/impl/message-transcript-effects.service.ts:36-37） |
| 8 | internal/domain/manager/message-checkpoint/detect-missing-revisions.manager.ts:30 | `findPointers(deps: Pick<CheckpointRepoDeps,"revisionRepo">, params)` | 单成员 deps，是共享底座的有意收窄（底座设计声明见 checkpoint-repo-deps.manager.ts:3-6） |
| 9 | internal/domain/manager/maintenance/file-cache-gc.manager.ts:25 | `deleteOrphanBlobs(conn)` | `MaintenanceTask` 契约：任务收 conn 幂等跑 |
| 10 | internal/domain/manager/maintenance/purge-deleted.manager.ts:48/128/169 | `clear(tx, …)` / `purgeProject(conn, projectId)` / `listAllSessions(conn, projectId)` | 事务作用域 + 任务链内部函数 |
| 11 | internal/domain/manager/maintenance/skill-register-gc.manager.ts:26 | `purgeOrphanRows(conn)` | MaintenanceTask 契约 |
| 12 | internal/domain/manager/maintenance/version-cleanup.manager.ts:37 | `type ReadRetentionLimit = (conn) => Promise<number>` | 回调契约类型（装配时注入、run 时每次现读，novel-master-bootstrap.ts:345-350） |
| 13 | internal/domain/manager/provider/export-database-backup.manager.ts:49 | `toPath(conn, destPath, deps, checkpoint?)` | deps 是平台注入点（WAL checkpoint/库路径/文件拷贝三项，:22-29），desktop/mobile 各给不同实现——平台契约 |
| 14 | api/service/maintenance/impl/maintenance.service.ts:21 | `exportBackup(conn, destPath, deps, checkpoint?)` | 上一条的端口转调面，同理由 |
| 15 | internal/domain/manager/tool/register-builtin-tools.manager.ts:47/73 | `register(registry)` / `registerMcpTools(registry, snapshot, connectionManager)` | 装配期一次性编排；registry 是被装配对象（调用点如 chat-service-factory.ts:195-197、run-agent-turn 装配段） |
| 16 | internal/domain/manager/mcp/to-nm-tool.manager.ts:65 | `toNmTool(snapshot, deps: {call})` | 装配期逐工具调一次；`call` 是每 server 不同的调用通道闭包（:47-51），随装配点变化 |
| 17 | internal/domain/manager/tokenizer/family-registry.manager.ts:45 | `mount(deps)` | 单例注册口（生命周期信号 mount/clearForTests :71），不是每次业务调用传依赖 |
| 18 | internal/domain/manager/vfs/ensure-import-dir-rules.manager.ts:47 | `ensure(deps: {vfsRepo, workplaceRepo, directoryPath})` | deps 是事务级仓储（:30-36），只能在调用时按 tx 构造 |
| 19 | internal/domain/manager/tool/search/search-config.manager.ts:406 | `createStore(deps)` | 工厂本体（desktop/mobile 装配点各调一次；api/factory/search/search-config-factory.ts:16-17 注「工厂体逐字转调」） |
| 20 | internal/domain/manager/tool/search/search-config.manager.ts:133/136 | `writeSearchKkv(kkv, …)` / `writeEngineBaseUrls(kkv, …)` | 模块私有 helper，kkv 是模块名固定的写入句柄参数 |
| 21 | internal/domain/manager/mcp/create-mcp-connection-manager.manager.ts:107 | `create(deps)` | 闭包工厂本体，状态收闭包（:110-112） |

### 3.3 B 组（真违规候选：持有者转手 / 元组族内重复）

| # | 位置 | 签名 | 理由 |
|---|---|---|---|
| 1 | api/service/compaction-conditions/impl/run-compaction.service.ts:100 | `Compaction.run(deps: {sessionKkv, messages}, params)` | 两项依赖都是 runtime 级稳定件；对话轨调用方 `DefaultAgentRunner` 自己就持有同两项（agent-runner.manager.ts:163/:172），却在 ：565 每次压缩现拼转手；手动压缩链（desktop IPC）同样每次现拼。依赖可固定而每次传 |
| 2 | internal/domain/manager/agent/agent-runner.manager.ts:144 | `AgentRunnerCompaction.run(deps, params)`（端口切片声明） | 与上条同根：切片签名被迫照抄 Compaction 的 deps 形态 |
| 3 | internal/domain/manager/chat/message-floor-compensation.manager.ts:49 | `apply(deps: {messages 四成员切片, sessionKkv}, params)` | 调用方 `DefaultMessageTranscriptEffectsService` 构造时已持有同两项（api/service/chat/impl/message-transcript-effects.service.ts:20-24），:47 每次调用转手 |
| 4 | internal/domain/manager/chat/message-fork.manager.ts:43 | `fork(deps: {conn, sessions, messages}, params)` | `DefaultMessageManager` 持有完全相同的三项（deps 类型 message.manager.ts:48-54），:259 每次转手 |
| 5 | internal/domain/manager/chat/session-copy-machine.manager.ts:79 | `resume(deps: {conn, sessions})` | `DefaultSessionManager` 持有同两项，:379 每次转手；desktop 启动段经 `sessions.resumeCopies()` 间接进入（desktop-runtime-singleton.ts:193-194） |
| 6 | internal/domain/manager/message-checkpoint/backfill-baseline-checkpoints.manager.ts:123 | `decideShortCircuit(args: {sessionKkv, messageRepo, checkpointRepo, sessionId})` | 依赖与语义参数混在一袋；同族 `scanGap` / `writeGap` 三段各收一份相近元组（调用点 backfill-runner.manager.ts:51/:71/:81-84），元组族内三处重复 |
| 7 | internal/domain/manager/message-checkpoint/message-checkpoint.manager.ts:43 | `BackfillRunner.run({conn: this.deps.conn}, …)` 调用形态 | 服务构造时已持有 conn（deps :23），调用时再包成 `{conn}` 转手——单字段转手 |
| 8 | internal/domain/manager/message-checkpoint/restore-path.manager.ts:58 | `restoreToRevision(deps: RestorePathDeps, params)` | 回滚族的稳定底座（vfs/revisionRepo/entryRepo）在 `DefaultMessageRollbackService` 构造时已固定（message-rollback.manager.ts:62 + 工厂 message-checkpoint-factory.ts:30-40），调用时整袋转手 |
| 9 | internal/domain/manager/message-checkpoint/revive-deleted-entry.manager.ts:46 | `revive(deps, params)` | 同族第 9 条的元组再现（deps 类型 :23-25） |
| 10 | internal/domain/manager/message-checkpoint/rollback-flow.manager.ts:137/149/260/385 | `probeIfEnabled/resolveRollbackPlan/reconcileVfsPaths/toMessage(deps, …)` | `RollbackFlowDeps` 同一元组在族内 4 处重复——§9.4 ② 的典型信号 |
| 11 | internal/domain/manager/workplace/refresh-rule-snapshot.manager.ts:26 | `refresh(sessionId, deps: {sessionKkv Pick, workplace Pick})` | 两个切片都是 runtime 级稳定件，desktop handler 每次现拼转手（消费面 api/service/workplace/impl/workplace-ops.service.ts:49） |
| 12 | internal/domain/manager/tool/search/search-config.manager.ts:285/349 | `read(deps)` / `resolveEngineChain(deps, engine?)` | `deps` 即 `{kkv, secretStore}`（与 ：104 的 `SearchConfigDeps` 同款），runtime 级稳定；同文件另有 ：176 `readEngineState(kkv)` 收单参，依赖通道三种形态并存（单参/deps 袋/store 工厂），是元组不统一的痕迹 |

B 组共性：**依赖的真持有者（实例化的 service/manager）已存在，转手目标是 `as const` 无状态 namespace**——namespace 没有构造函数可固定依赖，只能收参数。修法方向是 nm-code-style §9.4 ② 的 `createXxxOps(deps)`（把元组收进闭包、按持有者构造一次），而不是「让 namespace 变有状态」。

### 3.4 C 组（说不准）

| # | 位置 | 签名 | 两可点 |
|---|---|---|---|
| 1 | api/service/agent/impl/run-agent-turn.service.ts:269/478 | `AgentTurnService.run(runtime: AgentTurnRuntimePort, scope, userContent, options?)` | **整包 runtime 集合当首参**的核心案例。`AgentTurnRuntimePort`（:96-174）是 run 时段集合的窄切片声明（含 sessions/messages/modelRequests/sessionKkv/vfs()/workplace()/skills()/searchConfig/mcp 等约 18 个成员）；`AgentTurnService` 是无状态 namespace 单例（:303），没有创建时可固定 runtime，core 也不应反向持有 app runtime。端口声明在 port 文件同签名（api/service/agent/port/agent-turn.port.ts:29） |
| 2 | run-agent-turn.service.ts:271/1125、:275/1167、:277/1183 | `safePublish(runtime, …)` / `publishPreludeRunFinished(runtime, …)` / `subscribeQuietly(runtime, …)` | 同上，且这三个成员只为了取 `runtime.eventBus`——事件总线一项被整包 runtime 转手 |
| 3 | run-agent-turn.service.ts:256/338、:261/405、:263/420 | `assembleSkillsToolContext(runtime Pick, projectId, registry)` / `applySearchToolAvailability(registry, searchCtx)` / `assembleMcpTools(runtime Pick, registry)` | registry 与 searchCtx 是本 run 装配产物（随 run 变，偏 A）；runtime 切片偏 C |
| 4 | api/service/agent/impl/agent-parts.service.ts:38/41/44/47 | `resolveCurrentId(runtime, …)` 等 4 个 | `DefaultAgentRulesService` 是模块单例（:53），收 `AgentRunRuntimePort` 窄切片；落点是 agent-run-shared.manager.ts:37/50/76 与 resolve-agent-for-project.manager.ts:38（同签名）。desktop 还另有一份经 `agentRulesService` 的 OrThrow 壳（apps/desktop/src/main/services/agent-run.service.ts:42-50） |
| 5 | api/service/maintenance/impl/maintenance.service.ts:33/37 | `storageStats(conn)` / `runMaintenance(conn)` | conn 稳定但 namespace 无创建时；每调用 `DbMaintenance.create(conn)` 现造（§9.4 ⑥ 形态，manager 落点 db-maintenance.manager.ts:52） |
| 6 | internal/domain/manager/maintenance/db-maintenance.manager.ts:27/102 | `readStorageStats(conn)` / `runStartupOnce(conn)` | 同上 |
| 7 | internal/domain/manager/message-checkpoint/backfill-runner.manager.ts:44 | `run(deps: {conn}, params)` | 单依赖 conn；体内现造 4+ 仓储是事务纪律（:48-51/:64/:81-83），但 conn 本可在创建时固定——namespace 形态所迫 |
| 8 | internal/domain/manager/message-checkpoint/restore-path.manager.ts:127 | `restoreToRevisionWithBackfill(deps + entryRepo + tx, params)` | 混合：底座稳定（偏 B）、`tx` 一次性（偏 A），同签名内两种性质并存 |
| 9 | internal/domain/manager/mcp/rename-mcp-server.manager.ts:23 | `withAfterStep(deps: {configStore}, oldId, config, afterRename?)` | deps 单成员且 runtime 级稳定；双端共用编排（desktop handlers/mcp.ts、mobile store）——收参数是双端共用代价 |
| 10 | internal/domain/manager/provider/resolve-provider-api-key.manager.ts:19 | `resolve(provider, secretStore)` | secretStore runtime 级稳定；namespace 单例 |
| 11 | internal/domain/manager/workplace/assemble-workplace-display.manager.ts:118 | `assemble(sessionId, deps, options?)` | deps{sessionKkv, workplace, vfs, layout}——前三项 runtime 级稳定、layout 每 turn 变，混装（deps 类型 :22-28） |
| 12 | internal/domain/manager/workplace/load-or-fill-file-cache.manager.ts:101/133/83 | `loadOrFill(deps)` / `fillFromVfs(deps, options?)` / `writeFileCache(deps, …)` | deps 混装语义（sessionId/path/status）与服务（sessionKkv/vfs）（类型 :22-28）；调用方（assemble、chat 域 attachment-hydrator）每次现拼 |
| 13 | internal/domain/manager/vfs/clear-session-prompt-caches.manager.ts:30 | `clear(sessionId, sessionKkv)` | sessionKkv runtime 级稳定，导入链路每次转手 |
| 14 | internal/domain/manager/vfs/file-history.manager.ts:39/68 | `listHistory(conn, path)` / `restoreToVersion(conn, path, version)` | conn 稳定；体内每调用现造 entry/revision 仓储（:42/:46/:75-76）。同族已有闭包绑 conn 的先例（api/factory/vfs/vfs-runtime-factory.ts:49-54 的 `createFileHistory(conn)`） |
| 15 | internal/domain/manager/vfs/read-user-vfs-save-baseline.manager.ts:16 | `read(vfs, path)` | vfs per-call（调用点是工具闭包）；单依赖两参数 |
| 16 | internal/domain/manager/tool/fs-command.manager.ts:77 | `execute(vfs, parsed)` | 同上 |
| 17 | internal/domain/manager/tool/overflow-sink.manager.ts:103/153/178 | `sink(ctx, input)` / `upsertFileCacheAfterWrite(ctx, …)` / `ensureDirRulesForNewPath(ctx, …)` | `ctx: OverflowSinkContext`（:61-69）混装语义（projectId/sessionId）与可选服务切片（vfs Pick / sessionKkv Pick / workplace）——工具链 ctx 契约（与 `BuiltinToolContext` 同族） |
| 18 | internal/domain/manager/tool/search/search-config.manager.ts:104/176 | `resolveOneEngine(state, deps, engineId)`（私有） / `readEngineState(kkv)` | 同文件内 deps 通道形态不一（见 B-12），单看每条都两可 |
| 19 | api/service/tokenizer/impl/prompt-usage.service.ts:151 | `lookupWholeCacheEntry(sessionId, params, serialized, sessionKkv)` | sessionKkv 可选（CLI/测试为 null），依赖可缺省是三端差异的一部分 |
| 20 | prompt-usage.service.ts:187/416/421 | `resolve(sessionId, params, options?: {sessionKkv?, preferEstimate?, shouldBail?})` / `recordUsage(…, sessionKkv?)` / `invalidate(…, sessionKkv?)` | `params: CountPromptLlmInputParams` 把 registry/savedModels 等依赖与语义数据混装；sessionKkv 可选同上 |
| 21 | internal/domain/manager/tokenizer/family-registry.manager.ts:60 | `forFamily(family, deps: TokenCounterFactoryDeps)` | deps 是计数器工厂的构造依赖，随调用方场景变化 |
| 22 | internal/domain/manager/workplace/workplace-view-cache.manager.ts:64/82 | `ensureEntry(conn, rootPath)` / `publish(conn, rootPath, sigs, value)` | 模块级缓存类收 conn per call；conn 稳定但缓存类设计为跨 conn 通用 |
| 23 | internal/domain/manager/prompt/render-prompt.manager.ts:119/232/270/284/556 | `buildXxx(layout, ctx, options?)` | `ctx: PromptRenderContext` 数据为主、含可选 `workplace`/`vfs` 服务（api/model/prompt/prompt-render-context.ts:36-41）；`filetree` 预渲染字符串优先于服务实时渲染（:38-39），服务字段在生产链路已趋闲置 |

C 组的两可根因只有一个：**「无状态 namespace 单例 + deps 首参」是本仓对无状态编排的既定形态**（nm-code-style §5.3 / §9.3），它天然无法「创建时固定依赖」；判 B 还是判 C，取决于该 deps 是否值得为它建一个按持有者构造的 `createXxxOps(deps)` 闭包——这正是本次 service-composition 迭代要拍的决策，本文只摆事实。

## 4. 端口文件的依赖声明 / impl 的依赖获取 / 跨域 impl 直引

### 4.1 端口文件声明依赖类型吗

声明，且**类型真源多数不在 port**，port 从 impl/manager type-import 后转出：

- `api/service/compaction-conditions/port/compaction-run.port.ts:10-12`：type-import `RunCompactionDeps/RunCompactionMessages` 等**自 `../impl/run-compaction.service.js`** 并 re-export；:16 端口签名 `runCompaction(deps, options)`。
- `api/service/agent/port/agent-turn.port.ts:14/29`：type-import `AgentTurnRuntimePort` 自 `../impl/run-agent-turn.service.js`；端口 `run(runtime, scope, userContent, options?)`。
- `api/service/workplace/port/workplace-ops.port.ts:16-17/32-34`：deps 类型直接从 manager 文件 import（`AssembleWorkplaceDisplayDeps`、`RefreshRuleSnapshotDeps`）。
- `api/service/prompt/port/prompt.port.ts:15`：`PromptAssemblyOptions` 自 manager/render-prompt.manager import。
- 反例：`AgentRunRuntimePort`（runtime 集合窄切片）**没有独立 port 文件**，住在 manager 层（internal/domain/manager/agent/agent-run-shared.manager.ts:19-32）。
- 不含依赖类型的端口是纯读口切片：`api/service/chat/port/runtime-slice.port.ts:26-45`（`SessionRuntimeService`/`MessageRuntimeService` = 端口面 ∪ 管理器独有方法），desktop runtime 契约直接引用它们（desktop-runtime-singleton.ts:34）。

### 4.2 impl 的依赖怎么拿到

三种形态，全部实查：

1. **class + 构造函数收 deps**（15 个）：`DefaultProjectService`（project.service.ts:36，deps 类型 :24-30）、`DefaultMessageService`（message.service.ts:30-32，直接复用 `MessageManagerDeps` 包一层 manager）、`DefaultSessionManager`/`DefaultMessageManager` 本体在 manager 层（session.manager.ts:77、message.manager.ts:74）、`DefaultMessageTranscriptEffectsService`（message-transcript-effects.service.ts:30，deps :20-24）、`DefaultUsageStatsService`（usage-stats.service.ts:28-30，只收 conn）、`DefaultUserVfsTurnService`（user-vfs-turn.service.ts:56，deps :27-50）、`DefaultKkvService`（kkv.service.ts:16，收 repo）、`DefaultPersistentPreferences`（persistent-preferences.service.ts:16，收 manager）、`DefaultProviderModelService`（provider-model.service.ts:50）、`DefaultSessionFsService`（session-fs.service.ts:22）、`SkillsService`（skills.service.ts:23，收 manager）、`DefaultSmartSortRuleService`（smart-sort-rule.service.ts:64，deps 内含 `createRules` 工厂字段 :43）、`DefaultWorkplaceService`（workplace.service.ts:27，收 manager）、`DefaultVfsIoService`（vfs-io.service.ts:49，收 conn+repo）、`DefaultVfsService`（vfs.service.ts:25，收 repo）。
2. **无状态 object namespace 单例**（不持依赖，依赖全走参数）：`AgentTurnService`（run-agent-turn.service.ts:303）、`Compaction`（run-compaction.service.ts:91）、`MaintenanceService`（maintenance.service.ts:20）、`WorkplaceOpsService`（workplace-ops.service.ts:24）、`PromptTokenUsage`（prompt-usage.service.ts:102）、`DefaultPromptUsageService`（default-prompt-usage.service.ts:32）、`LastPromptUsage`（last-prompt-usage.service.ts:9）、`PromptService`（prompt.service.ts:25）、`PromptAssemble`（prompt-assemble.service.ts:13）、`PreviewThinkingContext`（resolve-preview-thinking-context.service.ts:48）、`DefaultMcpConfigService`（mcp-config.service.ts:15）、`DefaultAgentRunLifecycleService`（agent-run-lifecycle.service.ts:12）、`ChatParts`/`ChatPresentationService`/`ChatAttachmentScanService`（chat-parts.service.ts:15、presentation.service.ts:15、composer-scan.service.ts:13）、`SearchParts`/`VfsParts`/`SmartSortParts`/`AttachmentXmlCodec`（search-parts.service.ts:15、vfs-parts.service.ts:16、smart-sort-parts.service.ts:14、attachment-xml-codec.service.ts:12）、`IntegrityRepair`（integrity-repair.service.ts:134）。
3. **模块级单例实例**：`agentRulesService`（agent-parts.service.ts:53）、`agentActivityService = new AgentActivityTracker()`（:56）、`annotateDraftService = chatAnnotateDraftStore`（annotate-draft.service.ts:16——**直接把 manager 层单例当 service 导出**）、`cloudSyncService`（cloud-sync.service.ts:32，其 `syncNow` 每次调用现造协调器 `new CloudSyncCoordinator(request.deps)` :23-26——依赖从**请求体**里来）。

### 4.3 impl 直接 import 另一个域 impl 的值吗

**没有。** 验证命令与结果：

```
grep -rn 'from "@/api/service' api/service/*/impl --include=*.ts   → 0 命中
grep -rn "service/[a-z-]*/impl/" api/service/*/impl --include=*.ts → 34 命中，全部是 @module 文档注释行，无 import
```

impl 连本域 port 类型都走相对路径（`../port/...`，如 message.service.ts:22、agent-parts.service.ts:27）。跨 impl 复用实际经两条合法通道：**factory**（agent-service-factory.ts:23-27 值引 `PromptTokenUsage`/`LastPromptUsage`/`Compaction`/`AgentTurnService` 作默认依赖）与 **internal manager**。反向一条特例：run-agent-turn.service.ts:78 值引 `AgentServiceFactory`（service impl → api/factory，装配与编排同居一个文件的产物）。

## 5. internal/domain 的全局持有者、单例、函数体现取依赖

### 5.1 全局持有者 / 模块级单例（manager + repo + infra/component）

| 位置 | 符号 | 形态 |
|---|---|---|
| internal/domain/manager/tokenizer/family-registry.manager.ts:80 | `TokenizerFamilyRegistry = new FamilyRegistryContainer()` | 单例容器：factories 表（:29）、identity、能力槽（:42-43）；`mount`（:45）/`clearForTests`（:71） |
| internal/domain/manager/chat/chat-annotate-draft-store.manager.ts:161 | `chatAnnotateDraftStore = new ChatAnnotateDraftStore()` | bySession Map（:23）+ listeners Set（:24）；`resetForTests`（:155） |
| internal/domain/manager/tokenizer/chat-token-estimate-memo.manager.ts:52/71 | `memo` / `workplaceEstimateByFp` | 模块顶层 Map 两个（估算读数记忆缓存） |
| internal/domain/manager/chat/session-copy-machine.manager.ts:38 | `resumeSlot` | 模块顶层单飞守卫槽（in-flight Promise） |
| internal/domain/manager/workplace/load-or-fill-file-cache.manager.ts:54 | `pendingBackfills` | 模块顶层 Set（在途后台回填，测试观测把手） |
| internal/domain/repo/llm/registry.ts:18 | `adapters = new Map<LlmProtocolKind, LlmProtocolAdapter>()` | LLM 协议适配器登记处（api/index.ts:40-44 注释里的 `Registry`，宿主经 `LlmProtocolBootstrap.configureLlmFetch` 注入） |
| internal/domain/repo/tokenizer/prompt-whole-cache.ts:74/84/181 | `buckets` / `persistedItems` / `promptWholeCache` | 模块 Map 两个 + 导出的单例集合（`clearForTests` :301） |
| internal/domain/repo/tokenizer/token-chunk-cache.ts:136/247/371 | `TokenChunkCache` / `tokenChunkCache` / `clearForTests` | 三代块缓存单例（`setMaxTotalEntriesForTests` :386） |
| internal/domain/repo/tokenizer/seed-once-kkv.ts:14 | `SeedOnceKkv` | 模块级「只 seed 一次」登记集合 |
| internal/infra/content-cache/logic/decoded-content-cache.ts:183 | `decodedContentCache` | 解压产物池单例（`NovelMasterBootstrap.init` 第一步清它，novel-master-bootstrap.ts:264） |
| internal/infra/tdbc/logic/registry.ts:12 | `TdbcRegistry` | 驱动注册容器（`createDriverRegistry`） |
| internal/domain/component/sksp/registry.ts:18 | `SkspRegistry` | SKSP 驱动注册容器 |
| internal/infra/config/user-vfs-unified-tool-turn.ts:45 | `userVfsUnifiedToolTurnFlag` | 全局功能开关单例（desktop 装配时 `refresh`，create-desktop-runtime.ts:45） |
| internal/infra/task-scheduler/maintenance-registry.ts:47/50/52 | `tasks` Map / `inFlight` Set / `Maintenance` | 维护任务注册表与调度器（bootstrap 启动段就地注册，novel-master-bootstrap.ts:341-351） |
| internal/domain/manager/agent/agent-activity-tracker.manager.ts:12-14 | `AgentActivityTracker`（class，listeners Set + refCount） | 实例以模块单例挂在 service 层（agent-parts.service.ts:56） |

这些单例多数带 `clearForTests/resetForTests`——即 nm-code-style §9.4 ③ 说的「模块级可变状态强信号」，但每一个都有明确的存在理由注释（进程级缓存/注册表/单飞守卫），不是无主全局。

### 5.2 函数体里现取依赖（每调用现造仓储/服务）

- **事务纪律要求型（合理）**：`MessageDeletionChain.deleteInTransaction` 体内 `new` 三个 tx 仓储（message-deletion-chain.manager.ts:30-31）；`BackfillRunner.run` 体内现造 4+ 仓储并在事务回调内重造（backfill-runner.manager.ts:48-51/:64/:81-83，注释 ：78-80 写明「事务回调里所有 repo 都必须用 tx 构造，用外层 conn 会死锁」）；`SessionCopyMachine.purgeSessionData` 体内 `new SqliteSessionRunStateRepository(tx)`（session-copy-machine.manager.ts:68）；`FileHistory.restoreToVersion` 事务回调内现造（file-history.manager.ts:75-76）。
- **conn 级现造（§9.4 ⑥ 形态信号）**：`DefaultMessageManager.invalidatePromptTokens` 每调用 `createSessionKkvService(this.deps.conn)`（message.manager.ts:83-85，注释自述「本类只持有 conn：就地建一个 SessionKkvService」）；`maintenance.service.ts:34/38` 每调用 `DbMaintenance.create(conn)`；`FileHistory.listHistory` 每调用现造 entry/revision 仓储（file-history.manager.ts:42/46）。
- 工厂链内自建（装配语义，正常）：`PersistentStateFactory.create` 内自建 kkv + sessionKkv（create-persistent-state.ts:24-25）；`CompactionFactory.createConditionsStore` 内 `createKkvService(conn)`（compaction-factory.ts:31）；`VfsRuntimeFactory.createIoService` 缺省自建 SessionKkv（vfs-runtime-factory.ts:45）。

## 6. apps/desktop：服务集合的获取、保存与传递

### 6.1 主进程

- **init 调用点**：`DesktopDb.get()`（desktop-runtime-singleton.ts:164-204）——首次调用时注册平台驱动（BetterSqlite3Register :174、DesktopSksp :175-176、TokenizerNodeRegister :177、ZlibAccelerator :182），`TdbcOpen.open` 后 `await NovelMasterBootstrap.init(c)`（:190），连接存进模块级 `connectionSlot`（:144-151）。init 之后不等待地续做异步复制（:193-199）。
- **集合装配**：`DesktopRuntimeFactory.create()`（create-desktop-runtime.ts:33-205）——先 `DesktopDb.get()`（:35），然后按依赖序逐工厂拼装：state/kkv/preferences → smartSortRule → SKSP secretStore（:48-55）→ searchConfig（:57）→ MCP 三件（:64-122，含读缓存包装的 mcpConfig :67-106）→ providerBundle（:124）→ eventBus/compaction/agentRegistry/abort 双注册表/streamRegistry（:130-145）→ `ChatServiceFactory.createBundle(conn, {state, agentRegistry}, {yieldFn})`（:152）→ sessionKkv/userVfsTurn（:155-156）→ compactionConditionEvaluator（:158-162），最终 `Result.ok({...37 成员})`（:164-204）。`tokenCounters` 直接引用 core 单例 `TokenizerFamilyRegistry`（:128）。
- **保存**：模块级 `runtimeSlot` holder（desktop-runtime-singleton.ts:224-229）+ `DesktopRuntimeSingleton`（:231-288）——`get()` 双检装配、`getOrThrow()`（:254，同步访问器）、`peek()`（:263）、`rebootstrap()`（:268-271，备份导入/换库走 close + 重建）、`clearHandle/resetForTest`（:278-287）。文件头声明边界：「main 进程其余代码只许 import 本文件（守卫：test/runtime-boundary.test.ts）」（:6-8）。
- **传给 IPC**：`main.ts` 的 `whenReady` 里先 `HandlerRegistry.register()`（main.ts:162-163）**再** `await DesktopRuntimeSingleton.get()`（:163-176，失败只落日志窗口仍在）。`handler-registry.ts` 用裸函数引用注册 channel（:67-293），**注册时不传 runtime**——每个 handler 体内自行取：实查 `grep -rn "DesktopRuntimeSingleton" apps/desktop/src/main -l` → **33 个文件**引用；`grep "DesktopRuntimeSingleton.get("` → **148 处**、`getOrThrow()` → 2 处。样例：handlers/messages.ts:32 import + 各 handler 方法内 `await DesktopRuntimeSingleton.get()`；handlers/agent.ts:154/184/208/218/252/359/375/401。
- **整包集合当参数层层传**：`grep -rn "runtime: DesktopNovelMasterRuntime|rt: DesktopNovelMasterRuntime"` → **32 处参数签名**（另有 1 处字段：services/cloud-sync.service.ts:61）。分布：services/chat-prompt-tokens.service.ts（11 处）、agent-run.service.ts（3 处）、cloud-sync.service.ts（3 处 + 字段）、ipc/handlers/provider-models.ts（3 处）、ipc/handlers/agent.ts（3 处，含 `isDesktopSessionRunInFlight(runtime…)` :326）、db-backup.service.ts（2 处）、vfs-zip / vfs-character-card / vfs-batch / session-prompt-input / prompt-preview / compaction.ts / backup.ts / usage-stats.ts / workplace.ts 各 1-2 处。最完整的一条传递链：
  `handlers/agent.ts`（取 runtime）→ `AgentRunService.run(runtime, scope, content)`（services/agent-run.service.ts:52-53）→ **core** `AgentTurnService.run(runtime, scope, userContent, options)`（run-agent-turn.service.ts:478）——desktop runtime 以结构化兼容顶住 `AgentTurnRuntimePort`。即：**整包服务集合确实是「层层当参数传」的主形态**，核心链路一路传到 core 的发送编排。
- 主进程还有一层 `src/main/services/*`（agent-run、chat-prompt-tokens、prompt-preview、db-backup 等 16 个文件），它们不持 runtime、按 `runtime` 首参收——与 3.4 的 C 组同构：desktop 侧把「每方法收 runtime」当作默认 DI 形态。

### 6.2 渲染层

- preload 桥只暴露 `invoke/on` 两个通道（src/preload/preload.ts:8-21 类型 + 实现 ：45-58），文件头注释钉死纪律：「Renderer must not import @novel-master/core; all domain access goes through invoke」（:2-3）；contextIsolation + sandbox（main.ts:66-72）。
- renderer 经 `renderer/ipc/client.ts` 取桥：`getDesktopBridge()`（:12-21，缺桥时 throw 平台错误）+ `createInvokeClient((channel, arg) => getDesktopBridge().invoke(channel, arg))`（:23）生成具名 IPC 函数（:25 起的解构清单）。渲染层拿不到任何服务对象，只有 IPC DTO。

## 7. uncertainties

1. **粗筛 27 处的原始清单没有留存**（工作区内未找到该列表文件），本次按自定口径全量重搜得到 66 组签名；27 与 66 的差 = 接口声明、私有 helper、tx 作用域方法、工厂函数的口径差，无法逐条对账。
2. **api/factory/chat/chat-service-factory.ts:75 与 :178 两行注释是真实的 mojibake**（`od -c` 验证：UTF-8 文件里存着「杩斿洖鍊笺€?」这类 GBK 双重转码残留；`file` 判定文件本体是 UTF-8）。哪一轮改动引入未查（未跑 git blame）。
3. `BuiltinToolContext` / `ToolRunner.call(name, input, ctx)`（tool-runner.manager.ts:79）这类「per-run 工具上下文」也携带服务切片（vfs/workplace/sessionKkv），算不算「运行时集合当参数」取决于口径——本文归入 C-17 一并呈现，未单独计数。
4. `CountPromptLlmInputParams`（token 计数入参）同样混装依赖（registry/savedModels）与语义数据，本文在 C-20 提及；其完整字段清单未逐项展开。
5. apps/mobile 侧的同名 runtime 装配（create-mobile-runtime）不在本次范围，仅在 desktop 侧提到「镜像 mobile」的注释（create-desktop-runtime.ts:2-3），未实地核对。
6. desktop 148 处 `DesktopRuntimeSingleton.get(` 中部分可能在测试文件（apps/desktop/test）之外的同名 helper 内，本文统计口径是 `apps/desktop/src/main` 下全部 .ts；未按「handler vs service」再细分。
