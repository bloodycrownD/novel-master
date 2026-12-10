# 核心包服务层摸底（service-rules）

> 调查基线：worktree `D:/worktree/di`，分支 `plan/service-rules`，HEAD `366b9bc3b`（与主线合并提交一致）。全部结论都在本会话实读/实跑过，证据带 `文件:行号`；脚本只读（按 utf8 读、不改任何源码）。工作目录主仓 `D:/Dev/Js/novel-master` 未被触碰。
>
> 分类口径（与负责人规则一对齐）：
> **A 直接别名导出** = `export const 某服务 = 某对象`；
> **B 壳类全转手** = 类的每个方法体都是一行转调（构造期 new 管理器类、或注入管理器实例、或转手给别的服务）；
> **C 全部方法一行转手（对象字面量/namespace）** = 整个文件没有类，导出对象的所有方法逐字转调零件本体；此类即规则三分支「纯规则不是服务」的候选，已逐个核实有无状态；
> **D 多数转手少量有逻辑** = 个别方法自带分支/校验/错误构造，其余转手；
> **E 有实质逻辑** = 编排、事务、缓存等自身逻辑为主。

---

## 1. api/service 下 39 个实现文件逐个分类

文件全集：`find packages/core/src/api/service -name "*.service.ts" -path "*/impl/*"` = **39 个**（合计 4294 行）。

### 1.1 A 类：直接别名导出（1 个）

| 文件 | 证据 | 说明 |
|---|---|---|
| `packages/core/src/api/service/chat/impl/annotate-draft.service.ts` | `annotate-draft.service.ts:16`：`export const annotateDraftService: AnnotateDraftService = chatAnnotateDraftStore;` | 规则一反例本体。被换名导出的对象是管理器单例 `chatAnnotateDraftStore`（定义 `internal/domain/manager/chat/chat-annotate-draft-store.manager.ts:161`，类声明 :22，状态字段 `bySession` Map :23、`listeners` Set :24）。该 store 类**不声明** `implements AnnotateDraftService`（端口在 `api/service/chat/port/annotate-draft.port.ts:21`），靠结构兼容充当服务。 |

> 注意抓形态：nm-code-style §4.1 的别名正则（`export const A = B.c;`）在本目录**命中 0**——annotate-draft 的 RHS 是裸标识符不是 `B.c`，要用宽口径 `^export const A(: T)? = b;` 才抓得到（本轮实测，见 §6 数字核对）。

### 1.2 B 类：壳类全转手（8 个）

| 文件 | 转手目标（管理器类） | 证据 |
|---|---|---|
| `chat/impl/message.service.ts` | `DefaultMessageManager`（`internal/domain/manager/chat/message.manager.ts:73`，构造期 new） | 构造 `message.service.ts:30-32`；11 个方法体全是 `return this.manager.X(...)`（:34-72）。 |
| `chat/impl/session.service.ts` | `DefaultSessionManager`（`internal/domain/manager/chat/session.manager.ts:76`） | 构造 `session.service.ts:25-27`；14 个方法全转手（:29-83）。文件头注释自认「门面……方法体只剩转调」（:2-3）。 |
| `chat/impl/usage-stats.service.ts` | `UsageStatsAggregator`（`internal/domain/manager/chat/usage-stats.manager.ts`） | 构造 `usage-stats.service.ts:28-30`；7 个方法全转手（:32-58）。 |
| `vfs/impl/vfs.service.ts` | `VfsManager`（`internal/domain/manager/vfs/vfs.manager.ts`） | 构造 `vfs.service.ts:25-27`；8 个方法全转手（:29-59）。**生产零消费**：全仓没有任何 `new DefaultVfsService`（grep 实测 0 处），`DefaultVfsService` 只被 10 个 core 测试文件 import（`grep -rln DefaultVfsService packages/core/test` 实测；`apps` 0 处）。VfsRuntimeFactory 也不构造它（`api/factory/vfs/vfs-runtime-factory.ts:39-54` 只有 createTreeService/createIoService/createFileHistory）。 |
| `session-fs/impl/session-fs.service.ts` | 注入的 `MessageRollbackService`（别的服务，`MessageCheckpointFactory.createRollback` 产 `DefaultMessageRollbackService`） | 依赖声明 `session-fs.service.ts:13-15`；唯一方法 `rollbackFilesToMessage` 一行转手（:24-26），注释自认「Thin facade」「只做分层门面」（:18、:23）。 |
| `skills/impl/skills.service.ts` | 注入的 `SkillsManager`（`internal/domain/manager/skills/skills.manager.ts`），字段类型收成了端口 `SkillService` | 构造 `skills.service.ts:24`；注释自认「字段类型收端口（裁决 4 三档）」（:22-23）——这正是规则三点名不许当整改完成的「只换标注」形态；9 个方法全转手（:26-60）。真身构造在 `api/factory/skills/create-skills-service.ts:38-40`（`new SkillsService(createManager({conn}))`）。 |
| `persistent-preferences/impl/persistent-preferences.service.ts` | 注入的 `PersistentPreferencesManager`（`internal/domain/manager/persistent-preferences/persistent-preferences.manager.ts`），字段类型收成了端口 | 构造 `persistent-preferences.service.ts:17`；裁决 4 注释（:15-16）；10 个方法全转手（:19-68）。真身构造在 `internal/bootstrap/create-persistent-preferences-manager.ts:19-21`。 |
| `workplace/impl/workplace.service.ts` | 注入的 `WorkplaceManager`（`internal/domain/manager/workplace/workplace.manager.ts`），**字段类型直接就是管理器类**（连标注都没换） | 构造 `workplace.service.ts:27`；`rootPath` 转手（:28）；11 个方法全转手（:31-77），其中 `materializeLiveView`/`materializePersistBlock` 不在端口上、注释自认「测试接缝」（:51-59）。 |

规则三点名的三个类形态实例在本仓的落点：`DefaultSessionService`→`DefaultSessionManager`、`DefaultMessageService`→`DefaultMessageManager`（上表前两行）；`SkillsService`→注入的 `SkillsManager`（上表 skills 行）。

**壳类的生产接线现状（重要）**：`ChatServiceFactory.createBundle` **不经过壳**，直接 `new DefaultSessionManager(...)` / `new DefaultMessageManager(...)` 塞进 runtime（`api/factory/chat/chat-service-factory.ts:113、:123`；`createMessageTranscriptEffects` 里还有第三处 :170），字段类型是放宽切片 `SessionRuntimeService`/`MessageRuntimeService`（`api/service/chat/port/runtime-slice.port.ts:26-45`，管理器独有的 `createSubSession`/`listMessageHeadersBySession` 等就挂在这两个切片上）。因此：
- `DefaultSessionService` **全仓 import = 0**（core-src/core-test/desktop/mobile 都 0，本轮 grep 实测）——纯死码；
- `DefaultMessageService` 唯一生产引用是 `ChatServiceFactory.createMessage`（`chat-service-factory.ts:142`），而 `createMessage` **没有任何调用方**（grep `createMessage(` 实测 0 处，排除定义自身）——生产不可达，另有一个测试 import。
- 「管理器只给内部用的方法要给出去处」的现状答案：`createSubSession` 等已经以 `SessionRuntimeService`/`MessageRuntimeService` 切片的形式被 run 链消费（`runtime-slice.port.ts:28、:38-44`）。

### 1.3 C 类：全部方法一行转手、对象字面量/namespace 形态（14 个）

规则三named-9 全部落在此类，另发现 5 个同形态文件。状态列 = 是否有模块级/单例可变状态（本轮逐文件扫描结论）。

| 文件 | 方法数 | 转手目标 | 状态核实 |
|---|---|---|---|
| `agent/impl/agent-run-lifecycle.service.ts` | 4 | `RunLifecycle`（`internal/domain/component/agent/agent-run-lifecycle-helpers.ts`）:13-16 | 无状态。导出名是 `DefaultAgentRunLifecycleService` 但**是对象字面量不是类**（:12） |
| `chat/impl/attachment-xml-codec.service.ts` | 1 | `AttachmentXmlCodec` 组件（`internal/domain/component/chat/attachment/attachment-xml-codec.ts`）:14 | 无状态 |
| `chat/impl/chat-parts.service.ts`（named-9） | 4 | `ChatMessage.from(...)` 实体方法 :16-24、`AttachmentXmlCodec.decodeAnnotateDrafts` :26 | 无状态 |
| `chat/impl/composer-scan.service.ts` | 1 | `AttachmentScanner.scanAtPaths + scanSkills`（`api/common/chat/attachment-scanner.ts`）:15 | 无状态 |
| `chat/impl/presentation.service.ts` | 2 | `ToolSummary.summarizeInput`（`api/model/chat/presentation/tool-summary.ts`）:17、`ToolResultBlock.resolveOk`（`internal/domain/manager/tool/build-tool-result-block.manager.ts`）:21 | 无状态 |
| `maintenance/impl/maintenance.service.ts` | 5 | `DatabaseBackupExport.toPath`（manager/provider）:22、`ProviderTableSnapshotIo.dump/restore`（repo/provider）:26/:30、`DbMaintenance.create(conn)...`（manager/maintenance）:34/:38 | 无状态（conn 全部入参） |
| `prompt/impl/prompt-assemble.service.ts`（named-9） | 1 | `PromptAssembler.prepare`（`internal/domain/manager/chat/prompt-assembler.manager.ts`）:15 | 无状态 |
| `prompt/impl/prompt.service.ts` | 4 | `PromptBuilder.llmInput/previewTurns`（`internal/domain/manager/prompt/render-prompt.manager.ts`）:27/:31、`PromptPreviewTurns.formatToolUsePreviewJson`（component/prompt）:35、`PreviewThinkingContext.resolve`（同目录）:39 | 无状态 |
| `search/impl/search-parts.service.ts`（named-9） | 1 | `SearchEngine.validateTemplate`（`internal/domain/component/tool/search/types.ts`）:17 | 无状态 |
| `smart-sort-rule/impl/smart-sort-parts.service.ts`（named-9） | 2 | `SmartSortRuleCompiler.compile/validateDraft`（`internal/domain/component/smart-sort-rule/compile-smart-sort-rule.ts`）:15-20 | 无状态 |
| `tokenizer/impl/default-prompt-usage.service.ts` | 6 | `PromptTokenUsage.resolve`（同目录，D/E 类）:34、`PromptLlmInputCount.count/countApproximate`（manager/tokenizer）:38/:42、`TokenizerTextCount.count`（infra/tokenizer）:46、`OpenAiStyleMessageCount...`（api/common）:50、`serializePromptLlmInput`（manager/prompt）:54 | 无状态 |
| `vfs/impl/vfs-parts.service.ts`（named-9） | 5 | `UserVfsSaveBaseline.read`（manager/vfs）:18、`VfsMove.move`（component/vfs）:21、`VfsEntryOps.createFile/createDirectory/deleteEntry`（component/vfs）:24-31 | 无状态 |
| `workplace/impl/workplace-ops.service.ts` | 7 | `WorkplaceEval.sortDirPaths/sortFilesForDir`（component/workplace）:26/:30、`WorkplaceLabels.*`（component/workplace）:34/:38/:42、`WorkplaceDisplayAssembler.assemble`（manager/workplace）:46、`RuleSnapshot.refresh`（manager/workplace）:50 | 无状态 |
| `compaction-conditions/impl/run-compaction.service.ts`（named-9） | 1 + namespace | `Compaction.run` → `createCompactionOps(deps).run(params)`（`internal/domain/manager/compaction-conditions/run-compaction.manager.ts`）:24-28；`DefaultCompactionRunService.runCompaction = Compaction.run` 一行别名成员 :31-33；文件还重导出 5 个 manager 层类型 :18 | **无状态（核实完）**：deps 全部是入参，逐次现造 ops，无模块级可变变量 |

named-9 之外的 5 个同形态文件：composer-scan、presentation、maintenance、workplace-ops、prompt.service + default-prompt-usage（共 6 个文件，上表含）。它们与 named-9 形态完全一致（无状态、成员全是转调），但**不在负责人点名的 9 个清单里**——撰写者决定纯规则收口范围时需要裁决是否一并处理。

### 1.4 C/D 类边缘：单例类全转手（2 个）

| 文件 | 形态 | 证据 |
|---|---|---|
| `agent/impl/agent-parts.service.ts` | 类 `DefaultAgentRulesService` 6 方法全转手 + **第二个导出直接把管理器类实例当服务**：`agentActivityService = new AgentActivityTracker()` | 转手：`AgentDefinitionValidator.validate`（component/agent）:32、`AgentTools.resolveRegistry`（manager/agent）:36、`AgentRunShared.*`（manager/agent）:38-45、`AgentProjectResolver.resolve`（manager/agent）:48；单例 `agentRulesService` :53；`agentActivityService` :56（`AgentActivityTracker` 定义 `internal/domain/manager/agent/agent-activity-tracker.manager.ts`，持有 `listeners` Set :14——**有状态**）。一个 impl 文件出两个服务、且其一就是管理器实例本身 |
| `cloud-sync/impl/cloud-sync.service.ts` | 类（不导出）`DefaultCloudSyncService`，`syncNow` 每次现造 `CloudSyncCoordinator` 再按方向调 pull/push；`remotePaths` 即零件对象 | `cloud-sync.service.ts:23-26`（`new CloudSyncCoordinator(request.deps)` :24，`internal/infra/cloud-sync/impl/cloud-sync-coordinator.ts`）；`remotePaths = CloudSyncPaths`（`internal/infra/cloud-sync/logic/paths.ts`）:28；单例导出 `cloudSyncService` :32。无自有状态 |

### 1.5 D 类：多数转手少量有逻辑（3 个）

| 文件 | 有逻辑的部分 | 转手的部分 | 证据 |
|---|---|---|---|
| `kkv/impl/kkv.service.ts` | `get`/`delete` 的 not-found 错误构造 | `listKeys`/`set` 纯转手 `KkvRepository`（repo/kkv） | 类 :15-16；`get` :22-28、`delete` :34-40、`listKeys` :18-20、`set` :30-32 |
| `mcp/impl/mcp-config.service.ts`（named-9，负责人要求核实状态） | `normalizeServerConfig` 自带 transport/auth 解析 + timeout 钳制（:16-41） | `isValidId`→`McpServerConfigOps`（api/model/mcp）:43、`buildSecretRef` 分支→`McpSecretRefs`（repo/mcp/port/mcp-config-store.port.ts）:45-49、`renameServer`→`McpServerRename.withAfterStep`（manager/mcp/rename-mcp-server.manager.ts）:51 | **无状态（核实完）**：整文件无模块级可变状态。它比 named-9 其他成员多一段真实逻辑，归 D 类 |
| `vfs/impl/vfs-io.service.ts` | `import`（:63-106：确认协议、两段体积闸、错误构造）与 `export`（:108-119：plan→单文件字节）有实质分支 | 其余 5 方法（exportZipOfPaths/planBatchIngest/applyBatchIngest/applyBatchIngestWithWriter/planBatchExport）纯转手 | 类 :44；构造 new 三个管理器类 `VfsZipIoManager`/`CharacterCardImportManager`/`VfsBatchIoManager`（manager/vfs/*）:50-60 |

### 1.6 小逻辑纯规则（2 个，named-9 之外）

| 文件 | 说明 | 证据 |
|---|---|---|
| `tokenizer/impl/last-prompt-usage.service.ts` | `LastPromptUsage.pick`：倒序扫 rounds 取末个有限 promptTokens，纯函数无依赖 | namespace :9，方法体 :16-24 |
| `provider/impl/resolve-token-counter-mode-for-model.service.ts` | `TokenCounterMode.resolveForModel`：空→`"auto"`，否则透传端口读口 | namespace :18，方法体 :23-28 |

### 1.7 E 类：有实质逻辑（10 个）

| 文件 | 逻辑概要 | 证据 |
|---|---|---|
| `agent/impl/run-agent-turn.service.ts` | `createTurnService(deps)` 闭包工厂（:275-1333）：`runChildAgent`（:379-）、`run` 主编排（:695-）等约 1000 行；模块级还导出 helper：`assembleSearchToolContext` :127、`applySearchToolAvailability` :170、`mapResolveError` :184、`assembleSkillsToolContext` :244、`assembleMcpTools` :264 | 转调大量 manager 零件（AgentRunnerDepsAssembler :62、ChatAgentSession :60、AgentRunShared :63、AgentProjectResolver :64、AgentTools :23 等），但编排本身住在本文件 |
| `chat/impl/message-transcript-effects.service.ts` | `truncateMessagesAfter`：事务 + `TruncateTail.truncate` + `Maintenance.schedule` + `SessionApiPromptTokenEntry.invalidate`；`setMessageFloorAtMessage` 转手 `MessageFloorOps`（构造期 `createMessageFloorOps(deps)` :34） | :38-48、:51-53 |
| `chat/impl/project.service.ts` | create（事务+错误收口 :50-72）、rename 转手 `ChatEntity.rename`（:74-85）、delete（事务+维护调度 :87-97）、copy 转手 `ProjectLifecycle.copyInTransaction`（:99-108）；`list` 纯转手仓储 :38-40 | `ProjectLifecycle`（manager/chat/project-lifecycle.manager.ts :14）、`ChatEntity`（component/chat/rename-chat-entity.ts :17）、`Maintenance`（:16） |
| `chat/impl/user-vfs-turn.service.ts` | `executeOp`：校验→会话解析→`MutatingPaths.collectFromCalls`→`MutatingPathHeads.captureSnapshots`→`toolRunner.runParallel`→失败逆序回滚 restore→`Maintenance.schedule`；5 个会话操作经 `UserVfsTurnOps` 构造 op 后转 executeOp | :73-140、:145-164（`UserVfsTurnOps` manager/chat/build-user-vfs-turn-op.manager.ts :23） |
| `message-checkpoint/impl/integrity-repair.service.ts` | `IntegrityRepairRegistry` 类持 `operations` Map（:71），register/detectAll/runAll/runOnly 有实质逻辑（:74-130）；`IntegrityRepair` namespace（safeDetect/run，:134-175）。**注意**：本文件不对应任何 service port（message-checkpoint 域的端口实现是 `DefaultMessageCheckpointService`，住 manager 层，见 §4）——它是个「注册表 + 执行集合」的实现件，生产暂无构造（`IntegrityRepairRegistry` 仅 1 个测试 import，grep 实测 `packages/core/test/service/integrity-repair.test.ts`） | |
| `prompt/impl/resolve-preview-thinking-context.service.ts` | `PreviewThinkingContext.resolve`：偏好/档位/协议三源编排 | :56-74 |
| `provider/impl/provider-model.service.ts` | suggestList/fetch（适配器调用+upsert+markStale :60-87）/save/editSaved/updateSettings（校验+合并 :172-199）等全带业务规则 | 类 :49，deps 含 `ProviderManager`（:31-37） |
| `smart-sort-rule/impl/smart-sort-rule.service.ts` | 12 个方法全部带事务/校验/撞号防御/renumber 编排；`rootRules` 记忆化仓储字段（**实例级状态**） | 类 :48，`rootRules` :62，`rules()` :78-85，事务编排 :179-184、:213-230、:258-264、:279-284、:306-314、:328-355 |
| `tokenizer/impl/prompt-usage.service.ts` | `PromptTokenUsage.resolve` 多分支编排（API 命中/估算/精确三路 + 弃权检查点 + 缓存回写），`estimateAnchoredDelta` :121-141、`lookupWholeCacheEntry` :151-177、`recordUsage` :416-418、`invalidate` :421-423 | namespace :102；自身无字段，但直接读写三个**模块级有状态缓存**（见 §2.2） |
| `agent/impl/run-agent-turn.service.ts` | 见本表首行 | |

**分类小计**：A 1 + B 8 + C 14 + C/D 边缘 2 + D 3 + 小逻辑 2 + E 10 = 40 项——因为 agent-parts 同文件两个导出各算一类（DefaultAgentRulesService 算 C 类全转手、agentActivityService 是管理器实例直出），按文件数仍是 39。

---

## 2. 被转手的管理器零件：定义、消费者、状态

消费者口径 = import 语句分布（区分注释误报），区域：`core-src`（packages/core/src）、`core-test`（packages/core/test）、desktop（apps/desktop/src）、mobile（apps/mobile/src）。两端应用没有任何 import internal 路径的行（§6 核对 6），所以 apps 列的命中都来自公共 barrel。

### 2.1 类形态管理器（壳服务构造期 new 或注入的「真身」）

| 零件 | 定义 | 消费者 | 状态 |
|---|---|---|---|
| `DefaultSessionManager` | `internal/domain/manager/chat/session.manager.ts:76` | core-src：`chat-service-factory.ts:113`（createBundle 直接 new，生产主路径）、`session.service.ts:26`（壳）、`session-copy-machine.manager.ts`、`session-repo-deps.manager.ts`；core-test 7 文件；apps 0 | 实例持 deps；无模块级状态。类不声明 implements，靠结构兼容充当 `SessionRuntimeService`（`runtime-slice.port.ts:26`） |
| `DefaultMessageManager` | `internal/domain/manager/chat/message.manager.ts:73` | core-src：`chat-service-factory.ts:123`（createBundle）与 :170（createMessageTranscriptEffects）、`message.service.ts:31`（壳）、`message-fork.manager.ts`；core-test 4 文件；apps 0 | 同上；结构兼容 `MessageRuntimeService`（`runtime-slice.port.ts:36`） |
| `UsageStatsAggregator` | `internal/domain/manager/chat/usage-stats.manager.ts` | **唯一消费者** `usage-stats.service.ts:29`；test 0；apps 0 | 实例持 conn |
| `VfsManager` | `internal/domain/manager/vfs/vfs.manager.ts` | core-src 9 文件（各工厂 + rollback 链）；core-test 11；apps 0 | 实例持 repo |
| `SkillsManager` | `internal/domain/manager/skills/skills.manager.ts` | core-src：`create-skills-service.ts:26/39`、`skills.service.ts:24`（注入）、`internal/bootstrap/skills/seed-builtin-skills.ts`；core-test 1；apps 0 | 实例持 conn+vfs |
| `PersistentPreferencesManager` | `internal/domain/manager/persistent-preferences/persistent-preferences.manager.ts` | core-src：`persistent-preferences.service.ts:17`（注入）、`internal/bootstrap/create-persistent-preferences-manager.ts:19`；core-test 1（架构守卫测试）；apps 0 | 实例持 kkv |
| `WorkplaceManager` | `internal/domain/manager/workplace/workplace.manager.ts` | core-src：`create-workplace-service.ts:34`、`workplace.service.ts:27`（注入）；core-test 7；apps 0 | 实例持 deps（conn/vfs/workplace repo/smartRules 闭包） |
| `VfsZipIoManager` / `VfsBatchIoManager` / `CharacterCardImportManager` | `internal/domain/manager/vfs/vfs-zip-io.manager.ts` 等 | 唯一生产构造点 `vfs-io.service.ts:50-60`；core-test 7/4/6；apps 0 | 实例持 conn+repo+options |
| `AgentActivityTracker` | `internal/domain/manager/agent/agent-activity-tracker.manager.ts`（字段 `listeners` Set :14） | **唯一构造点** `agent-parts.service.ts:56`（即 `agentActivityService` 单例）；apps 经 barrel 消费服务：desktop 6 文件、mobile 1 文件（`apps/mobile/src/lib/manager/agent-activity.ts`） | **有状态**（监听器集合） |
| `CloudSyncCoordinator` | `internal/infra/cloud-sync/impl/cloud-sync-coordinator.ts` | 生产唯一构造点 `cloud-sync.service.ts:24`（每次现造）；core-test 2；apps 经 `cloudSyncService` 单例（desktop 1、mobile 1 文件） | 实例级（租约锁/etag 闭包变量，函数局部） |
| `DefaultAgentRunner` | `internal/domain/manager/agent/agent-runner.manager.ts` | 生产唯一构造点 `AgentServiceFactory.createRunner`（`agent-service-factory.ts:30-31`）；apps 0 | 实例持 deps；run 期状态全在函数局部 |
| `AgentRegistryManager` | `internal/domain/manager/agent/agent-registry.manager.ts` | 生产唯一构造点 `AgentServiceFactory.createRegistry`（`agent-service-factory.ts:60-61`），**返回类型是端口** `AgentRegistryService`（`api/service/agent/port/agent-registry.port.ts:28`）；apps 经 runtime.agentRegistry | 实例持 repository+state；无模块级集合 |
| `DefaultMessageCheckpointService` / `DefaultMessageRollbackService` | `internal/domain/manager/message-checkpoint/message-checkpoint.manager.ts` / `message-rollback.manager.ts` | 生产构造点 `MessageCheckpointFactory.create/createRollback`（`message-checkpoint-factory.ts:25-26/:30-41`），**返回类型是实现类**；apps 经 `runtime.messageCheckpoint`（desktop/desktop-runtime-singleton.ts:73、mobile runtime.port.ts:58）与 session-fs 服务 | 实例持 deps |
| `FamilyRegistryContainer`（即 `TokenizerFamilyRegistry` 单例） | `internal/domain/manager/tokenizer/family-registry.manager.ts:27`（类）、**:80（模块级单例导出）** | core-src 3、core-test 8；desktop 2、mobile 3（见 §3） | **有状态**（mount 的家族工厂表） |
| `ChatAnnotateDraftStore` | `internal/domain/manager/chat/chat-annotate-draft-store.manager.ts:22`，模块级单例 :161 | 生产唯一消费 `annotate-draft.service.ts:12`（别名导出）；core-test 2；apps 0（两端文件里出现的都是注释） | **有状态**（bySession Map :23、listeners Set :24） |
| `RevisionAwareVfsService` | `internal/domain/manager/vfs/revision-aware.manager.ts` | 生产构造点：`vfs-runtime-factory.ts:39-40`（createTreeService）、`agent-service-factory.ts:50`、`message-checkpoint-factory.ts:39`、`create-skills-service.ts:29`；apps 经 `runtime.vfs()` | 实例持 conn+inner |

### 2.2 对象表 / 静态零件形态（被逐字转调的 namespace/静态对象）

格式：定义 → 生产消费者（impl 服务之外）→ 测试 → 状态。

**无模块级/单例可变状态（函数内局部变量不算）：**

| 零件 | 定义 | core-src 生产消费（impl 外） | core-test | apps |
|---|---|---|---|---|
| `AgentDefinitionValidator` | `internal/domain/component/agent/validate-agent-definition.ts` | agent-registry.manager.ts | 3 | 0 |
| `AgentTools` | `internal/domain/manager/agent/resolve-agent-tools.manager.ts` | run-agent-turn.service.ts、builtin-tool-context/register-builtin-tools/curl-tool/search-tool/subagent-tool 等 manager | 5 | 0 |
| `AgentRunShared` | `internal/domain/manager/agent/agent-run-shared.manager.ts` | run-agent-turn.service.ts | 1 | 0 |
| `AgentProjectResolver` | `internal/domain/manager/agent/resolve-agent-for-project.manager.ts` | run-agent-turn.service.ts | 2 | 0 |
| `RunLifecycle` | `internal/domain/component/agent/agent-run-lifecycle-helpers.ts` | 仅 impl | 1 | 0 |
| `AttachmentXmlCodec`（组件） | `internal/domain/component/chat/attachment/attachment-xml-codec.ts` | attachment-hydrator.manager.ts + 2 个 impl（chat-parts、attachment-xml-codec.service）+ agent impl | 5 | 0 |
| `ChatMessage`（实体类） | `internal/domain/component/chat/message/chat-message.ts` | 按模块路径 13 文件（含 render-prompt.manager、attachment 链） | — | 0 |
| `ToolSummary` | `api/model/chat/presentation/tool-summary.ts` | 仅 impl | 1 | mobile 2（`components/chat/ToolCallCard.tsx`、`web/chat-transcript/.../ToolGroup.tsx`，公共 barrel 引用） |
| `ToolResultBlock` | `internal/domain/manager/tool/build-tool-result-block.manager.ts` | core-src 8（多个 tool manager） | 6 | mobile 1 |
| `AttachmentScanner` | `api/common/chat/attachment-scanner.ts` | core-src 6 | 5 | mobile 1 |
| `TruncateTail` | `internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.ts` | message.manager.ts、rollback-flow.manager.ts | 1 | 0 |
| `createMessageFloorOps`/`MessageFloorOps` | `internal/domain/manager/chat/message-floor-compensation.manager.ts` | 仅 effects impl（:34） | 0 | 0 |
| `PromptAssembler` | `internal/domain/manager/chat/prompt-assembler.manager.ts` | 1 个其他 core-src 文件 | 5 | 0 |
| `PromptBuilder` | `internal/domain/manager/prompt/render-prompt.manager.ts` | 2 个其他 core-src 文件 | 12 | 0 |
| `PromptPreviewTurns` | `internal/domain/component/prompt/prompt-preview-turns.ts` | 仅 impl | 1 | 0 |
| `LlmProtocol` | `internal/domain/manager/provider/infer-llm-protocol-from-model-id.manager.ts` | agent-runner.manager.ts | 1 | 0 |
| `SearchEngine` | `internal/domain/component/tool/search/types.ts` | core-src 6（search 工具链） | 2 | 0 |
| `SmartSortRuleCompiler` | `internal/domain/component/smart-sort-rule/compile-smart-sort-rule.ts` | smart-sort-rule.service.ts（impl） | 1 | 0 |
| `UserVfsSaveBaseline` | `internal/domain/manager/vfs/read-user-vfs-save-baseline.manager.ts` | 仅 impl | 2 | 0 |
| `VfsMove` | `internal/domain/component/vfs/vfs-move.ts` | vfs-copy.ts、ensure-directory-chain.manager.ts、fs-command.manager.ts | 1 | 0 |
| `VfsEntryOps` | `internal/domain/component/vfs/vfs-entry-ops.ts` | 仅 impl | 0 | 0 |
| `WorkplaceEval` | `internal/domain/component/workplace/workplace-eval.ts` | workplace-file-tree.ts、workplace-rule-engine.manager.ts | 1 | 0 |
| `WorkplaceLabels` | `internal/domain/component/workplace/workplace-labels.ts` | workplace-file-tree.ts | 1 | 0 |
| `WorkplaceDisplayAssembler` | `internal/domain/manager/workplace/assemble-workplace-display.manager.ts` | 1 个其他 core-src 文件 | 6 | 0 |
| `RuleSnapshot` | `internal/domain/manager/workplace/refresh-rule-snapshot.manager.ts` | 仅 impl | 2 | 0 |
| `PromptLlmInputCount` | `internal/domain/manager/tokenizer/count-prompt-llm-input.manager.ts` | 2 个 impl（default-prompt-usage、prompt-usage） | 2 | 0 |
| `TokenizerTextCount` | `internal/infra/tokenizer/logic/count-text-with-tokenizer.ts` | core-src 4 | 2 | 0 |
| `OpenAiStyleMessageCount` | `api/common/tokenizer/count-openai-style-message.ts` | 仅 impl | 0 | 0 |
| `serializePromptLlmInput` | `internal/domain/manager/prompt/serialize-prompt-llm-input.manager.ts` | 2 个其他 core-src 文件 | 4 | 0 |
| `SessionApiPromptTokenEntry` | `internal/domain/repo/tokenizer/session-api-prompt-token-store.ts` | core-src 9（effects impl、agent-runner、count manager 等） | 6 | 0 |
| `UserVfsTurnOps` | `internal/domain/manager/chat/build-user-vfs-turn-op.manager.ts` | 仅 impl | 2 | 0 |
| `MutatingPaths` | `internal/domain/manager/tool/extract-mutating-paths.manager.ts` | 仅 impl | 0 | 0 |
| `MutatingPathHeads` | `internal/domain/manager/vfs/restore-mutating-path-heads.manager.ts` | 仅 impl | 1 | 0 |
| `ProjectLifecycle` | `internal/domain/manager/chat/project-lifecycle.manager.ts` | 仅 impl | 0 | 0 |
| `ChatEntity` | `internal/domain/component/chat/rename-chat-entity.ts` | session.manager.ts | 0 | 0 |
| `ProviderApiKey` | `internal/domain/manager/provider/resolve-provider-api-key.manager.ts` | model-request.manager.ts | 1 | 0 |
| `SavedModelUuid` | `internal/domain/manager/provider/assert-saved-model-uuid.manager.ts` | model-request.manager.ts | 0 | 0 |
| `DefaultSavedModelSettings` | `internal/domain/manager/provider/default-saved-model-settings.manager.ts` | 仅 impl | 6 | 0 |
| `DatabaseBackupExport` | `internal/domain/manager/provider/export-database-backup.manager.ts` | 仅 impl | 1 | 0 |
| `ProviderTableSnapshotIo` | `internal/domain/repo/provider/provider-table-snapshot.ts` | export-database-backup.manager.ts | 1 | 0 |
| `DbMaintenance` | `internal/domain/manager/maintenance/db-maintenance.manager.ts` | 仅 impl | 2 | 0（desktop 的 `DbMaintenance` 是它自己的同名 handler 文件 `apps/desktop/src/main/ipc/handlers/db-maintenance.ts`，非核心包零件） |
| `McpSecretRefs` | `internal/domain/repo/mcp/port/mcp-config-store.port.ts` | mcp-config-store.repository.ts、mcp-oauth-provider.ts | 2 | 0 |
| `McpServerRename` | `internal/domain/manager/mcp/rename-mcp-server.manager.ts` | 仅 impl | 1 | 0（mobile 写路径直接调它，见 `apps/mobile/src/lib/service/mcp/impl/mcp-runtime.service.ts:6` 注释——经 core factory 间接） |
| `createCompactionOps` | `internal/domain/manager/compaction-conditions/run-compaction.manager.ts` | agent-runner.manager.ts | 1 | 0 |
| `LastPromptUsage` | impl 文件自身 | `agent-service-factory.ts:24/31`（工厂默认注入） | 1 | 0 |
| `TokenCounterMode` | impl 文件自身 | provider-model.service.ts:232 | 1 | 0 |
| `PreviewThinkingContext` | impl 文件自身 | prompt.service.ts:39 | 1 | 0 |

**有模块级/单例可变状态（规则三搬迁时要连状态一起安置）：**

| 零件 | 定义 | 状态证据 | 消费者 |
|---|---|---|---|
| `promptWholeCache` | `internal/domain/repo/tokenizer/prompt-whole-cache.ts` | 模块级 `buckets` Map :74、`persistedItems` Map :84、`seededSessions` Set :99 | core-src 2（count manager + prompt-usage impl）；core-test 3；apps 0 |
| `tokenChunkCache`（+`TokenChunkCache` 类） | `internal/domain/repo/tokenizer/token-chunk-cache.ts` | 模块级 `seededSessions` Set :134；`generationRing`（模块级代际环，:169 引用） | core-src 2；core-test 4；apps 0 |
| `ChatTokenEstimateMemo` | `internal/domain/manager/tokenizer/chat-token-estimate-memo.manager.ts` | 模块级 `memo` Map :52、`workplaceEstimateByFp` Map :71 | 仅 prompt-usage impl；core-test 2；apps 0 |
| `Registry`（LLM 协议适配器表） | `internal/domain/repo/llm/registry.ts` | 模块级 `adapters` Map :18 | provider-model impl、model-request.manager、llm-protocol-bootstrap；core-test 4；apps 0 |
| `AbortRegistry` | `internal/domain/component/abort/abort-registry.ts:14` | 实例字段 `scopes` Map :15；工厂 `AbortRegistryFactory.create` :51（经 `api/factory/abort/abort-registry-factory.ts:10` 转出） | 见 §3 |
| `SimpleEventBus` | `api/common/events.ts:20` | 实例字段 `handlers` Map :21 | 见 §3 |

---

## 3. 应用拿得到的、不是服务的有状态对象（全量清单）

装配根：desktop `apps/desktop/src/main/runtime/create-desktop-runtime.ts`（`DesktopRuntimeFactory.create` :33）与 `desktop-runtime-singleton.ts` 的 `DesktopNovelMasterRuntime` 契约（:56-124）；mobile `apps/mobile/src/bootstrap/create-mobile-runtime.ts`（`MobileRuntimeFactory.create` :71）与 `apps/mobile/src/lib/manager/runtime.port.ts` 的 `MobileRuntimeCore`（:43-111）。两端字段一一镜像，下表「接口/类型定义位置」即应用拿到的类型，「产出」即工厂或导出，「两端使用」是 import 该名字的文件（grep 实测清单）。

| # | 对象（runtime 字段） | 类型定义位置 | 产出 | 两端使用（src 内 import 名字的文件） |
|---|---|---|---|---|
| 1 | `abortRegistry`（进程内取消注册表） | 类型别名指到实现类：`api/model/abort/abort-registry.ts:8`（`export type AbortRegistry = import(".../component/abort/abort-registry.js").AbortRegistry`）；类 `internal/domain/component/abort/abort-registry.ts:14`（scopes Map :15，**有状态**） | `AbortRegistryFactory.create()`（:51；经 `api/factory/abort/abort-registry-factory.ts:10` 从 `@novel-master/core/factory` 出口） | desktop：`main/ipc/run-scope.ts:20`、`main/runtime/desktop-runtime-singleton.ts:31,97`；mobile：`lib/manager/runtime.port.ts:92`、`lib/service/chat/impl/session-stream-unit-manager.service.ts:109`、`lib/service/chat/port/` 4 个 port 文件、`lib/service/cloud-sync/` 2 个文件、`lib/service/storage/port/db-backup.port.ts`（mobile 共 9 文件） |
| 2 | `agentAbortRegistry`（agent 命名空间门面） | 接口 `api/model/abort/agent-abort-registry.ts:24`（应用拿接口 ✓，但**它是模型层接口不是服务端口**；规则四点名对象） | **两端各自手写适配对象**：desktop `create-desktop-runtime.ts:138-144`、mobile `create-mobile-runtime.ts:87-93`（包同一 `abortRegistry` 实例）；core 也有同形态工厂 `AgentServiceFactory.createAbortRegistry`（`agent-service-factory.ts:73-88`），两端 runtime 用的是自己那份 | desktop：create-desktop-runtime.ts:7,138、desktop-runtime-singleton.ts:31,104；mobile：create-mobile-runtime.ts:7,87、lib/manager/runtime.port.ts:99 |
| 3 | `streamRegistry`（run 流句柄登记） | `AgentStreamRegistry = ReturnType<typeof createAgentStreamRegistry>`（`internal/domain/manager/agent/agent-stream-registry.manager.ts:180`；闭包 `map` Map :117、`nextSeq` :119，**有状态**）——类型真源在 manager 层，应用只能拿 `ReturnType` | `AgentServiceFactory.createStreamRegistry()`（`agent-service-factory.ts:99`） | desktop：create-desktop-runtime.ts:145、desktop-runtime-singleton.ts:106（`ReturnType<typeof AgentServiceFactory.createStreamRegistry>`）；mobile：create-mobile-runtime.ts:94、runtime.port.ts:101（同 ReturnType 写法） |
| 4 | `tokenCounters`（tokenizer 家族注册中心） | 端口 `internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.ts:38`；应用引用的是**模块级单例的类型**：`@novel-master/core/driver/nmtp` 转出（`api/driver/nmtp.ts:14`），desktop 字段类型写 `typeof TokenizerFamilyRegistry`（desktop-runtime-singleton.ts:28,108） | **模块级单例**：`TokenizerFamilyRegistry = new FamilyRegistryContainer()`（`family-registry.manager.ts:80`，**有状态**） | desktop：create-desktop-runtime.ts:11,128、desktop-runtime-singleton.ts:28；mobile：create-mobile-runtime.ts:15,103、runtime.port.ts:110、`lib/service/chat/port/chat-prompt-tokens.port.ts` |
| 5 | `searchConfig`（搜索引擎配置 store） | `api/model/search/search-config-store.ts:54`（**模型层接口**；规则四点名） | `SearchConfigFactory.createStore({kkv, secretStore})`（`api/factory/search/search-config-factory.ts:20`，逐字转调 `SearchConfig.createStore`，manager 在 `internal/domain/manager/tool/search/search-config.manager.ts`；impl 无模块级状态，持久在 KKV） | desktop：create-desktop-runtime.ts:57,216、desktop-runtime-singleton.ts:32,114；mobile：create-mobile-runtime.ts:105、runtime.port.ts:103、`lib/service/search/port/search.port.ts` |
| 6 | `compactionConditions`（压缩条件 store） | `internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.ts:12`（**repo 端口**，经 `@novel-master/core/service/compaction-conditions` barrel 转出；规则四点名） | `CompactionFactory.createConditionsStore({conn})`（`compaction-factory.ts:30`，impl `DefaultCompactionConditionsStore`） | desktop：create-desktop-runtime.ts:131,159、desktop-runtime-singleton.ts:35,75；mobile：create-mobile-runtime.ts:10,120、runtime.port.ts:60、`lib/service/chat-config/port/chat-config.port.ts` |
| 7 | `mcpConfig`（MCP 配置 store） | `internal/domain/repo/mcp/port/mcp-config-store.port.ts:26`（repo 端口，经 `@novel-master/core/service/mcp` barrel 转出；规则四点名） | `McpConfigStoreFactory.create`（`internal/domain/repo/mcp/impl/mcp-config-store.repository.ts:50-59`）；desktop 在 runtime 里**现包一层读缓存**（`create-desktop-runtime.ts:64-108`，闭包持 `mcpServersCache`/`mcpDisabledCache` :65-66，**有状态**）；mobile 在自己的 service impl 里包（`apps/mobile/src/lib/service/mcp/impl/mcp-runtime.service.ts:36-50`，`state` 镜像 :38-41） | desktop：create-desktop-runtime.ts:15,64,229、desktop-runtime-singleton.ts:37,116；mobile：mcp-runtime.service.ts:24（工厂） |
| 8 | `mcp.connectionManager`（MCP 连接管理器） | `internal/domain/repo/mcp/port/mcp-connection.port.ts:17` | `McpConnectionManagerFactory.create(deps)`（`internal/domain/manager/mcp/create-mcp-connection-manager.manager.ts:105-107`；闭包 `connections` Map :110、`generations` Map :112，**有状态**） | desktop：create-desktop-runtime.ts:121,230、desktop-runtime-singleton.ts:37,121；mobile：`lib/service/mcp/impl/mcp-runtime.service.ts:24`、`lib/service/mcp/port/mcp-runtime.port.ts` |
| 9 | `mcpOAuth` | `internal/domain/repo/mcp/port/mcp-connection.port.ts:41` | `McpOAuthFactory.create`（`internal/domain/repo/mcp/mcp-oauth-provider.ts`，`McpOAuthProvider` 类 :66） | desktop：create-desktop-runtime.ts:122,231、desktop-runtime-singleton.ts:37,123；mobile：mcp-runtime.service.ts:24、mcp-runtime.port.ts |
| 10 | `secretStore`（SKSP 组合密钥库） | `internal/domain/model/sksp/secret-store.ts:8`（模型层接口；经 `@novel-master/core/driver/sksp` 转出，desktop-runtime-singleton.ts:27；规则四点名） | `SkspFactory.createCompositeSecretStore({db, env?})`（`internal/domain/manager/sksp/sksp-factory.manager.ts:47`） | desktop：desktop-runtime-singleton.ts:27,85、`main/services/cloud-sync-config.store.ts`；mobile：runtime.port.ts:82、`lib/service/cloud-sync/port/cloud-sync-config.port.ts`、`lib/service/mcp/port/mcp-runtime.port.ts`、`lib/service/mcp/port/mcp.port.ts` |
| 11 | `state`（持久状态服务） | `internal/domain/repo/persistent-state/port/persistent-state.port.ts`（经 `@novel-master/core/service/persistent-state` barrel——**该 barrel 只转出类型**：`api/service/persistent-state/index.ts:9`；规则四点名 PersistentState） | `PersistentStateFactory.create({conn})`（`api/factory/persistent-state/create-persistent-state.ts:23`；impl `internal/domain/repo/persistent-state/impl/persistent-state.repository.ts`） | desktop：desktop-runtime-singleton.ts:39,59；mobile：runtime.port.ts:44、port 文件 8 个（agents/chat/providers/scope 各 port + logic/chat/chat-agent-meta.ts） |
| 12 | `eventBus` | `api/common/events.ts:20`（`SimpleEventBus` 类，handlers Map :21，**有状态**） | 两端直接 `new SimpleEventBus()`（desktop create-desktop-runtime.ts:130、mobile create-mobile-runtime.ts:119） | desktop：`main/ipc/forward-event-bus.ts`、`main/ipc/handlers/agent.ts`、runtime 两文件；mobile：create-mobile-runtime.ts、runtime.port.ts、session-stream-unit-manager 两文件 |
| 13 | `messageCheckpoint` | **实现类类型** `ReturnType<typeof MessageCheckpointFactory.create>` = `DefaultMessageCheckpointService`（desktop-runtime-singleton.ts:73、mobile runtime.port.ts:58——应用契约上写的是 manager 实现类） | `MessageCheckpointFactory.create`（`message-checkpoint-factory.ts:25-26`） | desktop：create-desktop-runtime.ts:167,205、desktop-runtime-singleton.ts:30,73；mobile：create-mobile-runtime.ts:179、runtime.port.ts:58 |
| 14 | `savedModelRepo` / `providerRepo`（provider 域仓储） | **仓储实现类**：`SqliteSavedModelRepository` / `SqliteProviderRepository`（`ProviderServiceBundle`，`provider-service-factory.ts:21-27`） | `ProviderServiceFactory.create`（:36-71） | desktop：desktop-runtime-singleton.ts:88-89；mobile：runtime.port.ts:85-86 |
| 15 | `modelRequests` | 端口 `ModelRequestService`（`api/service/provider/port/model-request.port.ts`）但实现住 manager 层（`DefaultModelRequestService`，`internal/domain/manager/provider/model-request.manager.ts`），运行时拿到的字段类型是 bundle 的 `ReturnType` 写法（desktop-runtime-singleton.ts:90） | `ProviderServiceFactory.create`（:59-64） | desktop：desktop-runtime-singleton.ts:90；mobile：runtime.port.ts:87 |
| 16 | `compactionConditionEvaluator` | manager 层接口 `internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.ts:23`（不是服务端口） | `CompactionFactory.createEvaluator`（`compaction-factory.ts:35`，返回对象字面量闭包）；mobile 包了懒求值单槽（create-mobile-runtime.ts:133-141，**有状态**） | desktop：create-desktop-runtime.ts:158,181、desktop-runtime-singleton.ts:76；mobile：create-mobile-runtime.ts:134,162、runtime.port.ts:61 |
| 17 | `kkv`（裸 KKV 读口，注释自认只给 `AppUiPreferences` 用） | `internal/domain/model/kkv/kkv.ts:18`（**模型层接口**，不在服务端口目录） | `createKkvService({conn})`（`api/factory/kkv/create-kkv-service.ts:19`，返回 `KkvService`；impl `DefaultKkvService`） | desktop：desktop-runtime-singleton.ts:62、`main/services/cloud-sync-config.store.ts`、`main/storage/app-ui-prefs.ts`；mobile：runtime.port.ts:47、`lib/repository/ui-pref/impl/ui-pref.repository.ts`、cloud-sync/mcp port 文件 |
| 18 | （模块级旗标，不在 runtime 字段上）`userVfsUnifiedToolTurnFlag` | `internal/infra/config/user-vfs-unified-tool-turn.ts:45`（**模块级单例** `new UserVfsUnifiedToolTurnFlag()`；经 `@novel-master/core/common` 转出） | 两端 runtime 装配期 `refresh(...)`：desktop create-desktop-runtime.ts:45、mobile create-mobile-runtime.ts:79 | desktop：create-desktop-runtime.ts、`main/ipc/handlers/vfs.ts`；mobile：create-mobile-runtime.ts、`lib/service/files/impl/files.service.ts` |

附注：`conn`（TdbcConnection 平台连接句柄）也只在装配根出现（两端 runtime 字段 :57/:43），按既有口径属组装根，不在本清单展开。

---

## 4. api/factory 与 internal/bootstrap 全部工厂的公开方法返回类型

### 4.1 api/factory（22 个工厂文件；`index.ts` 是 barrel）

**返回类型不是服务端口的（规则五审查重点）：**

| 工厂成员 | 返回类型 | 类型真源 | 证据 |
|---|---|---|---|
| `AgentServiceFactory.createRunner` | `DefaultAgentRunner` | manager 实现类 | `agent-service-factory.ts:30` |
| `AgentServiceFactory.createFileAgentDefinitionRepository` | `FileAgentDefinitionRepository` | repo 实现类 | `agent-service-factory.ts:49` |
| `AgentServiceFactory.createAbortRegistry` | `AgentAbortRegistry` | **模型层接口**（非服务端口） | `agent-service-factory.ts:73`；接口 `api/model/abort/agent-abort-registry.ts:24` |
| `AgentServiceFactory.createStreamRegistry` | `AgentStreamRegistry` | manager 层 `ReturnType`（非接口） | `agent-service-factory.ts:99`；`agent-stream-registry.manager.ts:180` |
| `AgentServiceFactory.mapResolveError` | helper 转出（非构造方法） | — | `agent-service-factory.ts:43` |
| `ChatServiceFactory.createBundle` | `ChatServiceBundle` | bundle 接口（projects 是 `ProjectService` 端口 ✓；sessions/messages 是放宽切片 `SessionRuntimeService`/`MessageRuntimeService`，值是 manager 实例） | `chat-service-factory.ts:98、42-49` |
| `ChatServiceFactory.createMessage` | `MessageService`（端口 ✓）但 **该方法全仓无调用方** | — | `chat-service-factory.ts:142`；grep `createMessage(` 实测 0 调用 |
| `ChatServiceFactory.createRepoDeps` | 内联仓储元组类型 | — | `chat-service-factory.ts:156` |
| `ChatServiceFactory.createUserVfsTurnBundle` | `UserVfsTurnServiceBundle` | bundle 接口 | `chat-service-factory.ts:184` |
| `CompactionFactory.createConditionsStore` | `CompactionConditionsStore` | **repo 端口**（`internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.ts:12`，规则四点名） | `compaction-factory.ts:30` |
| `CompactionFactory.createEvaluator` | `CompactionConditionEvaluator` | **manager 层接口** | `compaction-factory.ts:35`；`compaction-condition-evaluator.manager.ts:23` |
| `createKkvService` | `KkvService` | **模型层接口**（`internal/domain/model/kkv/kkv.ts:18`） | `create-kkv-service.ts:19` |
| `MessageCheckpointFactory.create` | `DefaultMessageCheckpointService` | **manager 实现类**（规则五形态） | `message-checkpoint-factory.ts:25` |
| `MessageCheckpointFactory.createRollback` | `DefaultMessageRollbackService` | **manager 实现类** | `message-checkpoint-factory.ts:30` |
| `MessageCheckpointFactory.createRepoDeps` / `createTruncateTailDeps` | `CheckpointRepoDeps` / `TruncateTailDeps` | manager 层依赖类型 | `message-checkpoint-factory.ts:44/54` |
| `PersistentStateFactory.create` | `PersistentState` | **repo 端口**（经 `api/service/persistent-state` barrel 转类型，`persistent-state/index.ts:9`；规则四点名） | `create-persistent-state.ts:23` |
| `ProviderServiceFactory.create` | `ProviderServiceBundle` | bundle 接口，其中 **`providerRepo: SqliteProviderRepository`、`savedModelRepo: SqliteSavedModelRepository` 是仓储实现类** | `provider-service-factory.ts:21-27,36` |
| `ProviderServiceFactory.createRetryPolicy` | `DefaultModelRetryPolicyService` | **manager 实现类** | `provider-service-factory.ts:79`；实现 `internal/domain/manager/provider/model-retry-policy.manager.ts` |
| `SearchConfigFactory.createStore` | `SearchConfigStore` | **模型层接口**（`api/model/search/search-config-store.ts:54`，规则四点名） | `search-config-factory.ts:20` |
| `SkillsServiceFactory.createManager` | `SkillsManager` | **manager 实现类（规则五点名反例）** | `create-skills-service.ts:26` |
| `VfsRuntimeFactory.createTreeService` | `RevisionAwareVfsService` | **manager 实现类** | `vfs-runtime-factory.ts:39` |
| `VfsRuntimeFactory.createIoService` | `DefaultVfsIoService` | **服务实现类**（该域没有独立 port 接口，`VfsIoService` 类型住 `internal/domain/repo/vfs/port/vfs-io.port.ts`） | `vfs-runtime-factory.ts:44` |
| `VfsRuntimeFactory.createFileHistory` | `VfsFileHistoryBound` | 文件内联绑定面类型 | `vfs-runtime-factory.ts:25-28,49` |
| `WorkplaceServiceFactory.create` | `WorkplaceManager` | **manager 实现类（规则五点名反例）** | `create-workplace-service.ts:30` |

**返回类型已是服务端口的**：`AgentServiceFactory.createRegistry`→`AgentRegistryService`（:60）、`ChatServiceFactory.createMessageTranscriptEffects`→端口（:165）、`SessionFsServiceFactory.create`→`SessionFsService`（:30）、`SessionKkvServiceFactory.create`→`SessionKkvService`（repo 端口 :19）、`createSessionRunStateService`→`SessionRunStateService`（:21）、`SkillsServiceFactory.create`→`SkillService`（:38）、`SmartSortRuleServiceFactory.create`→端口（:20）、`createPersistentPreferences`→`PersistentPreferences` 端口（:19）、`createPromptUsage`→`PromptUsageService` 端口（:17）。

**纯转出型工厂文件**（re-export 转发，方法在真身文件）：`abort/abort-registry-factory.ts:10`（`AbortRegistryFactory`，create 返回实现类 `AbortRegistry`）、`mcp-config-store/mcp-config-store-factory.ts:9`、`mcp-connection-manager/mcp-connection-manager-factory.ts:9`（create 返回 repo 端口 `McpConnectionManager`）、`mcp-oauth/mcp-oauth-factory.ts:9`、`sksp/sksp-factory.ts:9`（`createCompositeSecretStore` 返回 `SecretStore` 模型层接口，`sksp-factory.manager.ts:47`）。

### 4.2 internal/bootstrap

| 文件 | 公开面 | 返回类型 | 说明 |
|---|---|---|---|
| `novel-master-bootstrap.ts` | `NovelMasterBootstrap.init` :262-356（唯一公开方法）；模块级 `assertMinimumBaseline` :178、`seedRootEntry` :371、`SCHEMA_BOOT_VERSION` :88、`NOVEL_MASTER_SCHEMA_STATEMENTS` :91、`BASELINE_MIGRATION_IDS` :121 | `Promise<void>` / `Result<void, AppError>` | schema 引导，不产服务对象 |
| `create-persistent-preferences-manager.ts` | `createPersistentPreferencesManager(conn)` :19 | **`PersistentPreferencesManager`（manager 实现类）** | 被 bootstrap 维护段 :347 与工厂链消费 |
| `llm-protocol-bootstrap.ts` | `LlmProtocolBootstrap.configureLlmFetch` :15-17 | `Registry.configureLlmFetch` 成员引用 | 出口通道契约（文件内注释自辩非别名，:14） |
| 其余（`agent/seed-general-agent.ts`、`provider/seed-builtin-providers.ts`、`skills/seed-builtin-skills.ts`、`smart-sort-rule/builtin-smart-sort-rules.ts`、`schema-align/*`、`schema-migrations/*`） | seed / DDL / migration 装配函数 | — | 不产运行时服务对象 |

---

## 5. 上一轮方案（docs/Iterations/service-composition/spec.md）相关章节

撰写者可直接引用的章节号（spec.md v10，行号为本仓实测）：

- **§2 范式定义（六件套）**：§2.1 端口与域出口（:42）、§2.2 依赖类型（:54）、§2.3 工厂（:67）、§2.4 无状态对象（:87）、§2.5 登记表与组装根（:91）、**§2.6 核心包侧的同构范式（:95，明确「核心包实现是类或无状态 namespace 不强求统一」——本轮规则三/六正是对这句的翻案收敛）**。
- **§3 静态登记表**：§3.2 全貌 35 条目 + 49 行（:109）、§3.3 get 与懒解析 deps（:180）、**§3.4 行工厂硬规则（裁决 8，:231——规则六「登记表行从调函数改成 new」的对接点）**。
- **§4 运行时重建**：§4.3 旧对象释放与跨代存活单例（:293——`chatAnnotateDraftStore`/`TokenizerFamilyRegistry`/`userVfsUnifiedToolTurnFlag` 这批模块单例的换代语义在这里）。
- **§5 手机端逐域改造清单**：§5.1 注册表内 14 成员（:304）、§5.2 注册表外（:323）。
- **§6 手机端仓储按功能分包落位表（决定 7，:358——规则二「包装核心包服务是仓储层职责」的既有落点）**。
- **§7 RuntimeHolder 退役**：§7.1（:389）、§7.2（:409）、§7.3（:417）。
- **§8 核心包对齐清单**：**§8.1 工厂入参收具名依赖对象（裁决 5，:443）**；**§8.2 签名归类整改（:454——其中「实现类引用清零（裁决 4）」正是本轮规则三点名的「字段类型从实现类名换成端口接口」那批标注（skills.service.ts:22-23、persistent-preferences.service.ts:15-16 的注释都引用了它），撰写者引用时注意：规则三要求的是把实现搬回服务，标注只是当时的过渡档**；§8.3 core 不建懒创建登记表（:514，内含上一轮 inventory 的「16 构造注入类 + 20 无状态 namespace + 4 模块单例」口径）；§8.4 桌面端最小改动清单（:518）。
- **§9 守卫**：§9.1 四条新守卫（:532）、§9.2 旧守卫改动（:552）。
- **§16 裁决记录**：§16.1 负责人已裁决 9 条（:656）、§16.2 待确认清单（:670）。

---

## 6. 已知现状数字逐条核对（全部本轮实跑）

| 已知口径 | 核对命令（摘） | 实测结果 | 结论 |
|---|---|---|---|
| 核心 api/service 39 个服务实现文件 | `find packages/core/src/api/service -name "*.service.ts" -path "*/impl/*" \| wc -l` | 39 | ✓ |
| 其中直接别名导出只有 1 个 | nm-style §4.1 正则（`A = B.c` 形态）命中 0；宽口径 `^export const A(:T)? = b;` 命中 1 | 唯一命中 `annotate-draft.service.ts:16` | ✓（该别名是「RHS 裸标识符」形态，§4.1 正则抓不到，要用宽口径） |
| 手机端 44 个服务实现文件 | `find apps/mobile/src/lib/service -path "*/impl/*.ts" \| wc -l` = 44；`-name "*.service.ts"` = 39 | 44（impl 目录全部 .ts）/ 39（仅 *.service.ts） | ✓，44 的口径是 impl 目录全部 .ts（含 5 个非 *.service.ts 辅助文件） |
| 其中 14 个直接引用核心包服务（chat 5、vfs 2、storage 2、mcp 2、projects、cloud-sync、agents 各 1） | `grep -l "@novel-master/core/service" apps/mobile/src/lib/service/*/impl/*.ts` | **16 个文件**出现；其中 2 个只含 `import type {…}` 关键字形态（`session-stream-unit-manager.service.ts:106-108`、`vfs-repository.service.ts:10`），排除后恰好 **14**：chat 5（annotate-draft、manual-compaction、prompt-preview、session-prompt-input、chat-prompt-tokens）、vfs 2（user-vfs-turn、vfs-entry）、storage 2、mcp 2、projects 1、cloud-sync 1、agents 1 | ✓（口径 = 排除纯 `import type` 文件；注意 chat-prompt-tokens 的唯一引用是花括号内 type：`import {type PromptUsageService}`，:30——按这个口径它被计入）。另值引用口径是 13 |
| 手机端 8 个仓储实现、2-3 个包装核心包服务 | `find apps/mobile/src/lib/repository -path "*/impl/*.repository.ts" \| wc -l` = 8；逐文件 grep | 8 ✓；把核心包服务作为 deps 注入并转调的有 **5** 个：project（`project.repository.ts:14-25`，deps 是 core `ProjectService`/SessionReader）、session（`session.repository.ts:9-19`）、ui-pref（kkv 读写 ：26/:35）、vfs（`vfs.repository.ts:8-9,15-57`）、vfs-io（`vfs-io.repository.ts:14`）；按「运行时值引用核心包服务对象」口径是 2（vfs、vfs-io 的 `VfsParts`/`WorkplaceOpsService` import） | 「2 到 3 个」对应值引用口径（2 个）或值引用+1（project/session 之类按需计入）；实测上限 5，撰写者按方案口径挑明即可 |
| 两端源码引用核心包 internal 路径行数 = 0 | `grep -rn "core/internal\|@/internal" apps/desktop/src apps/mobile/src` | 0 / 0 | ✓ |

---

## 7. 摸底中发现的、方案需要消化的额外事实

1. **两个壳服务已无生产链路**：`DefaultSessionService` 全仓 import 0；`DefaultMessageService` 唯一引用 `ChatServiceFactory.createMessage`（:142）无调用方；`DefaultVfsService` 仅 10 个 core 测试文件 import、生产构造 0 处。规则三搬逻辑回服务实现时，这三处的「服务实现类」没有生产消费者可对接（测试直连的是 manager 或工厂），删除/合并时测试改道是主要工作量。
2. **createBundle 已经绕开壳直接 new 管理器**（`chat-service-factory.ts:116-131`），且 runtime 的 `sessions`/`messages` 字段类型是放宽切片（`runtime-slice.port.ts:26/36`）——规则三「管理器独有方法给出去处」在 chat 域的现有答案就是这个切片；搬完逻辑后切片的宿主类名会变，切片本身可保留为端口。
3. **`annotate-draft.service` 的别名把「有状态单例」当服务出口**，而两端消费的是别名（`annotateDraftService`：desktop 2 文件、mobile 3 文件，见 §1.1）；store 本体没有独立出口——规则一修法对消费面影响小（改名直引 store 或把状态收进服务类）。
4. **`agent-parts.service.ts` 一文件两服务**，其一（`agentActivityService`）就是管理器实例本身（:56），且 `AgentActivityTracker` 持监听器集合——规则三对象表形态处理时要给这个监听器集合找宿主。
5. **模块级状态零件共 5 组**（promptWholeCache、tokenChunkCache、ChatTokenEstimateMemo、Registry adapters、userVfsUnifiedToolTurnFlag）+ 模块单例类实例 4 个（chatAnnotateDraftStore、TokenizerFamilyRegistry、AbortRegistry 由工厂 new、SimpleEventBus 由两端 new）——规则四「登记表必须作为服务暴露」与规则三「逻辑搬进服务」都会碰到它们，§3/§2.2 已逐一标注。
6. **工厂返回非服务接口共 24 处**（§4.1 表），其中规则五点名的两个反例（`SkillsServiceFactory.createManager`→SkillsManager、`WorkplaceServiceFactory.create`→WorkplaceManager）属实；desktop runtime 契约类型里还有三处把实现类/ReturnType 写进应用可见字段（`messageCheckpoint` :73、`streamRegistry` :106、`tokenCounters` :108——mobile runtime.port.ts:58/:101/:110 同款）。
7. **desktop 的 MCP 配置读缓存（create-desktop-runtime.ts:64-108）与 mobile 的 MCP 镜像（mcp-runtime.service.ts:36-50）是同一职责的两份手写实现**，都包在核心包 `McpConfigStore` 之外——规则四把 store 收进服务时，这层缓存归谁（服务内 or 仓储）需要方案明确。
8. **named-9 之外还有 6 个文件与纯规则同形态**（composer-scan、presentation、maintenance、workplace-ops、prompt.service、default-prompt-usage，见 §1.3），另有 2 个小逻辑纯规则（last-prompt-usage、resolve-token-counter-mode）——纯规则收口范围是否扩展到它们，方案需拍板。
9. **`Compaction` namespace 与 `DefaultCompactionRunService` 同文件双导出**（run-compaction.service.ts:24-33），desktop IPC handler 与 mobile manual-compaction 分别消费两个名字（`apps/desktop/src/main/ipc/handlers/compaction.ts`、`apps/mobile/src/lib/service/chat/impl/manual-compaction.service.ts:15`）——按规则三分支删服务时两头的消费点要一起改。
10. **上轮 spec §8.3 引用的「16 构造注入类 + 20 无状态 namespace + 4 模块单例」是上轮 inventory 的口径**，本轮按文件级重新分类（§1），两套数字不可直接混用。
