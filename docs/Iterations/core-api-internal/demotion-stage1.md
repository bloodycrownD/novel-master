# 服务层降级 · 阶段一执行方案（裁定一至四）

> 迭代：core-api-internal ｜ 前置：api 与 internal 重组已合并 ｜ 工作目录：D:/worktree/core
> 依据：`docs/Iterations/core-api-internal/demotion-decisions.md`（下称「裁定文档」）。
> 性质：**层级归位**。只改东西放在哪一层、调用方引哪一层；不改任何方法的逻辑、参数、返回值、错误码、事务边界、文案；方法体原样搬家。
> 本文全部数字与调用方结论来自 2026-12-08 对当前工作区的实测盘点（方法见 §0）。

## §0 盘点方法（可复核）

1. **符号级引用盘点**：用 TypeScript 编译器 API（`ts.FindAllReferences.findReferencedSymbols`）对 31 个服务形态接口的 **229 个成员**逐个跑引用查询，编译范围 = apps/ + packages/ + examples/ + tools/ + scripts/ 全部 .ts/.tsx（2716 个文件），`@novel-master/core/*` 经 paths 映射到 `packages/core/src/api/*.ts` 源码。每个引用按「core 生产 / core 测试 / apps 生产 / apps 测试 / 兄弟包」分桶。
2. **结构化窄切片反验（编译器盲区补偿）**：apps 与 core 内部大量用**本地结构化窄接口**承接 core 服务（如 mobile `session-stream-unit-manager.service.ts:266` 的 `SessionStreamRunStateStore`、`builtin-tool-context.manager.ts:35` 的 `SubagentMessagesSlice`），属性访问解析到本地符号，编译器引用查询看不见。因此对全部死方法候选又按方法名做了**原始文本 grep 反验**（`.方法名(` 全生产树），逐条看接收方形态定案。
3. **实现内部自用核对**：引用分类区分 `this-call`（实现内自用）与外部调用。

**31 个接口与 229 个方法**：`AgentRunner`(1)、`AgentRegistryService`(7)、`AgentAbortRegistry`(5)、`AgentStreamRegistry`(6)、`MessageService`(16)、`SessionService`(15)、`MessageTranscriptEffectsService`(2)、`ProjectService`(8)、`UsageStatsService`(7)、`UserVfsTurnService`(1)、`MessageCheckpointService`(3)、`MessageRollbackService`(1)、`ModelRequestService`(1)、`ModelRetryPolicyService`(3)、`ProviderModelService`(14)、`ProviderService`(5)、`TemplatePullService`(2)、`SessionKkvService`(7)、`SessionFsService`(1)、`SessionRunStateService`(8)、`PersistentPreferences`(15)、`SkillService`(9)、`SmartSortRuleService`(14)、`KkvService`(4)、`VfsService`(14)、`WorkplaceService`(16)、`AgentSession`(4 方法+3 只读属性)、`SearchConfigStore`(12)、`PersistentState`(15)、`CompactionConditionsStore`(3)、`VfsIoService`(7)。与裁定文档「31 接口 / 225 方法」的口径一致，方法数差 4 属底账后的正常漂移。

---

## §1 裁定一核实：无生产调用点的方法（逐个）

裁定文档记 **27** 个；当前实测为 **28 个命中**（22 删 + 2 降内部函数 + 3 随端口消失 + 1 冲突保留，见下）。与底账的出入来自 mobile 2.0 API 合并后一批方法长出了结构化调用（`listBySessionTailOfRole`、`listBySessionPage`、`clearSession`、`upsert`/`settle`/`listByStatuses` 等），核对结论以当前代码为准。

### §1.1 从接口与实现一并删除（22 个）

| # | 方法 | 生产调用点核实 | 测试跟随 |
|---|---|---|---|
| 1 | `MessageService.hide` | 全生产树 `.hide(` = 0；仅 core 测试 | 4 个测试文件以 hide/show 作 setup（message-visibility、message-fork-upper-bound、usage-stats.service、prompt-token-invalidation）→ 改 `hideRange(sid, seq, seq)`；hide 单条专属断言删 |
| 2 | `MessageService.show` | 同上（13 个 `.show(` 命中全是 `window.show()`/`AppToast.show()`） | 同上 |
| 3 | `ProjectService.getAgentConfig` | 唯一「生产调用」是 `project.service.ts:126` 的 this-call，且调用方 `updateAgentConfig` 本身死 → 连带删 | `project.service.agent-config.test.ts` 整文件专属 → 删 |
| 4 | `ProjectService.updateAgentConfig` | 生产命中 2 处均为**仓储形态**（`project.service.ts:150`、`project-lifecycle.manager.ts:94`，三参 JSON 签名），服务形态 0 调用 | 另 4 个测试以它作 setup → 改为直写仓储 JSON |
| 5 | `ModelRetryPolicyService.setPolicy` | `.setPolicy(` 生产 = 0 | `model-request-saved-model-settings.test.ts:122` setup → 直写 KKV |
| 6 | `ModelRetryPolicyService.clearPolicy` | 同上 = 0 | 2 处测试 mock 字段删除 |
| 7 | `ProviderModelService.create` | `providerModels.create(` 生产 = 0（save/saveList 等均活） | desktop `providers-delete-current-model.test.ts:46` setup → 改 `save()`；core 5 个测试文件同改 |
| 8 | `SessionRunStateService.get` | 管理器全走 `SqliteSessionRunStateRepository`（`session-tree-deletion.manager.ts:53` 等）；mobile 窄切片不含 get | `session-run-state.service.test.ts` 相关用例改打仓储 |
| 9 | `SessionRunStateService.deleteBySession` | 服务形态 0；`session-tree-deletion.manager.ts:68` 打的是仓储 | 同上 |
| 10 | `SessionRunStateService.deleteByProject` | 服务形态 0；`project-lifecycle.manager.ts:65`、`purge-deleted.manager.ts:146` 打仓储 | 同上 |
| 11 | `SessionRunStateService.countActiveByProject` | 服务形态 0；`project-lifecycle.manager.ts:58` 打仓储 | 同上 |
| 12 | `SessionRunStateService.countActiveBySessionIds` | 服务形态 0；`session-tree-deletion.manager.ts:47` 打仓储 | 同上 |
| 13–16 | `PersistentPreferences.resetLlmStreamEnabled / resetSubagentStreamEnabled / resetThinkingContextEnabled / resetUserVfsUnifiedToolTurn` | 生产 = 0（IPC 五件套不含 reset 通道，`preferences-handlers.test.ts:52` 注释自证） | persistent-preferences.test 的 reset setup → 改 set 反值；reset 行为专属用例删；desktop `preferences-handlers.test.ts:52-57`「reset 后恢复默认」用例删（专属） |
| 17 | `PersistentPreferences.list` | `preferences.list(` 生产 = 0（`nm preferences list` CLI 已不存在） | persistent-preferences.test.ts:27 专属用例删 |
| 18 | `SmartSortRuleService.previewSort` | `.previewSort(` 生产 = 0 | smart-sort-rule.service.test.ts:149-163 两个专属用例删 |
| 19 | `WorkplaceService.materialize` | 唯一命中是无关类 `AgentMaterializer.materialize`；本接口 0 调用、0 自用 | workplace-materialize.test.ts 的 materialize 用例删（liveView 用例保留） |
| 20 | `WorkplaceService.renderDisplay` | 生产 = 0、自用 = 0（裁定文档预言的「实现内部自用」已不成立，现为全死） | 11 个测试 mock 字段删；`workplace-list-order.test.ts`（整文件经 renderDisplay 断言排序）删；workplace-materialize.test.ts:233 用例删 |
| 21 | `PersistentState.setCurrentProviderId` | 全仓生产 = 0（`nm provider use` CLI 已不存在；apps 只调 reset/读口） | persistent-state.test.ts:24 专属用例删；desktop `providers-delete-current-model.test.ts:50` setup 改经 `rt.kkv.set` 直写 `nm-workspace-state` 指针键（键名内联字符串），断言意图不变 |
| 22 | `CompactionConditionsStore.clearConditions` | 全仓 0 引用（连测试都没有） | 无 |

### §1.2 降为实现内部函数、不再出现在接口上（2 个）

| 方法 | 核实 | 处理 |
|---|---|---|
| `WorkplaceService.materializeLiveView` | 外部生产调用 0；仅 `workplace.service.ts:130/165/234` 三处 this-call（materialize/renderFileTree 链内部自用）——与裁定文档示例一致 | 实现体留原类（或抽同文件内部函数），从 `internal/domain/model/workplace/workplace.ts:90` 接口删除 |
| `WorkplaceService.materializePersistBlock` | 同上，仅 `workplace.service.ts:130/228` this-call | 同上，接口 `workplace.ts:93` 删除 |

### §1.3 随裁定二的端口一起消失、实现保留（3 个）

`AgentStreamRegistry.get/has`（实现注释自证「当前为内部/测试用途（无生产调用方）」，`agent-service-factory.ts:195`）、`AgentSession.truncateAfterMessage`（生产 0，`agent-runner-abort-rollback.test.ts:594` 等测试打实现）。端口删除后这两个/这批方法留在管理器实现上，测试照常打实现，不删测试。

### §1.4 冲突保留（1 个，需主代理确认）

`SessionKkvService.listKeys`：生产 = 0，但 desktop 测试 3 个文件 10 处以它做断言助手（`apps/desktop/test/compaction-handler.test.ts:125,128,151,156,268,273`、`vfs-delete-handler.test.ts:69,76`、`workplace-handlers.test.ts:98,129`）。删它必须改写**非专属**测试的断言助手，与「不许削弱断言」硬约束冲突。**方案按保留处理**（应用测试属于应用消费面，裁定三的「应用要用的方法由门面转出」覆盖它）；若主代理拍板删，则上述 3 个 desktop 测试文件改用 `getMany` 遍历已知键断言。

### §1.5 曾在底账死名单、现已复活的方法（不删）

`MessageService.listBySessionTailOfRole`（`subagent-tool.manager.ts:266` 经 `SubagentMessagesSlice` 窄切片调用）、`MessageService.listBySessionPage`（mobile `session-stream-unit-manager.service.ts:1108`、`session-stream-unit.ts:1285`）、`SessionKkvService.clearSession`（mobile `workplace-block.service.ts:20`）、`SessionRunStateService.upsert/settle/listByStatuses`（mobile `session-stream-unit-manager.service.ts:503/715/766/1823/1847` 经窄切片 + RunStateWritethrough）。这 6 个保留，动都不动。

---

## §2 裁定二核实：8 个接口整体降级为管理器

去向统一为 `internal/domain/manager/<功能>/`，文件名改 `*.manager.ts`，**去掉端口接口，类与逻辑原样**（实现类名、方法体、错误通道全部不动）。

### 2.1 `TemplatePullService`
- 端口：`api/service/template/port.ts`（删）；实现：`api/service/template/impl/template-pull.service.ts`（DefaultTemplatePullService）→ `internal/domain/manager/template/template-pull.manager.ts`。
- 生产调用方：仅 `session.service.ts:200/205`（SessionService 门面转出，经 `TemplatePullServiceFactory.create(conn)` 就地构造，**无类型导入，调用行不用改**）。工厂 `internal/bootstrap/template/create-template-pull-service.ts` 返回类型改管理器类，工厂留在 bootstrap（它不经任何 api 桶导出，api 无 `template.ts` 桶）。
- 应用：无任何 apps 引用（grep 全 apps = 0）。测试：`test/service/template/push-session-workspace.test.ts`、`test/workplace/template-pull.test.ts` 改 import 路径。

### 2.2 `MessageCheckpointService` / 2.3 `MessageRollbackService`
- 端口：`api/service/message-checkpoint/port.ts`（删，文件整体消失）；实现：`api/service/message-checkpoint/impl/message-checkpoint.service.ts` → `manager/message-checkpoint/message-checkpoint.manager.ts`；`impl/message-rollback.service.ts` → `manager/message-checkpoint/message-rollback.manager.ts`。契约类型 `RollbackOptions/RollbackProbe` 本体已在 `manager/message-checkpoint/rollback-flow.manager.ts`，桶改从那里转出。
- 生产调用方（全部是服务调服务违规点，降级后为服务→管理器合法下引）：
  - capture：`agent-runner.service.ts:787`、`run-agent-turn.service.ts:840`；
  - backfillMissingBaselines：`run-agent-turn.service.ts:655`；release：`run-agent-turn.service.ts:847`；
  - rollbackToMessage：`session-fs.service.ts:26`（唯一调用方，SessionFsService 一行门面）。
- **message-rollback 对存活服务的值依赖（缺口 D 处置）**：`:20-21` import `DefaultVfsService`/`RevisionAwareVfsService`（vfs 服务保留），`:53` 在方法体内内联构造 `createVfs: (tx) => new RevisionAwareVfsService(tx, new DefaultVfsService(new SqliteVfsEntryRepository(tx)), { source: "rollback" })`——搬入 manager 即成 manager→service 值依赖，架构守卫 R4 必红。处置：把该 lambda 上移为 `MessageCheckpointFactory.createRollback`（bootstrap，引 api/service 合法）注入的 dep，实现体直用 `this.deps`（RollbackFlow 契约不变），`:20-21` import 删除；方法体改动仅此一处，参数与行为不变（§7 白名单）。
- 装配：`MessageCheckpointFactory`（bootstrap/message-checkpoint/message-checkpoint-factory.ts）的 create/createRollback 返回类型改管理器类；`SessionFsServiceFactory`（bootstrap/session-fs/create-session-fs-service.ts:34-43）经 createRollback 装配，改 import 即可。
- **应用面**：desktop/mobile 以 `MessageCheckpointService` 类型注解 runtime 字段（`apps/desktop/src/main/runtime/types.ts:38,67`、`apps/mobile/src/lib/manager/runtime.port.ts:40,68`），值经 `MessageCheckpointFactory.create(conn)` 构造（`create-desktop-runtime.ts:18`、`create-mobile-runtime.ts:17`）。类型从 api 桶移除后，注解改 `ReturnType<typeof MessageCheckpointFactory.create>`；mobile 另引 `RollbackOptions` 类型（`useChatTabMessageActions.ts:22`）——该类型继续由 `@novel-master/core/message-checkpoint` 桶导出，**导入不用改**。
- **core 内注解方**：`api/service/chat/impl/user-vfs-turn.service.ts:19` import 端口类型、:47 `deps.messageCheckpoint` 注解——归 S3 修（改指 manager 落点）；该文件在 S5 的 session-kkv import 修正（:20）也由 S3 一并完成。
- **chat-agent-session 对存活服务的类型依赖**：`chat-agent-session.service.ts:10` import `MessageService`（chat 服务本轮保留）——搬入 manager 后在文件内手写本地结构化类型（只含用到的成员，签名照抄 chat port），不 import api/service。归 S1。

### 2.4 `ModelRequestService` / 2.5 `ModelRetryPolicyService`
- 端口：`api/service/provider/port.ts` 内的两组声明删（同文件还有裁定一的 setPolicy/clearPolicy/create 删除与 `ModelRequestOptions` 接口随迁）。
- 实现：`api/service/provider/impl/model-request.service.ts` → `manager/provider/model-request.manager.ts`；`impl/model-retry-policy.service.ts` → `manager/provider/model-retry-policy.manager.ts`。
- 生产调用链（单链）：`agent-runner.service.ts:579` 调 `modelRequests.request` → `model-request.service.ts:177` 调 `retryPolicies.getPolicy`。装配：`ProviderServiceFactory`（bootstrap/provider/provider-service-factory.ts:25,50,60-70,80-82）bundle 内联构造，返回类型注解改管理器类。
- **应用面**：desktop/mobile runtime 以 `ModelRequestService` 注解（`types.ts:31,84`、`runtime.port.ts:33`），值来自 ProviderServiceBundle。注解改 `ReturnType<typeof ProviderServiceFactory.create>["modelRequests"]`（工厂方法是 `create`，provider-service-factory.ts:37；`createBundle` 是 ChatServiceFactory 的方法名，勿混用）。
- `ProviderServiceBundle` 导出类型内的字段类型随实现类变化，桶签名不变。

### 2.6 `AgentRunner`
- 端口：`api/service/agent/port.ts:50`（删；`AgentRunOptions` 随迁管理器文件）。
- 实现：`api/service/agent/impl/agent-runner.service.ts`（DefaultAgentRunner，1028 行）→ `manager/agent/agent-runner.manager.ts`。
- 生产调用方：仅 `run-agent-turn.service.ts:1088/1518`。装配：`AgentServiceFactory.createRunner`（bootstrap/agent/agent-service-factory.ts:81-83）返回类型改类。
- **管理器对存活服务的依赖（缺口 D 处置，审查第三轮补）**：`agent-runner.service.ts` 现从 api/service import 十行，其中六行指向**保留在服务层**的东西，直接搬家即成 manager→service（守卫 R4 必红）。处置全在 S1 已有文件内：
  - **值依赖改注入**（3 个无状态单例，bootstrap 注入）：`PromptTokenUsage`（:25 import；:250/:283/:859/:862/:898 调用）、`LastPromptUsage`（:24；:856 pick）、`Compaction`（:47；:484 run）——manager 文件内手写本地结构化类型（成员签名照抄），`CreateAgentRunnerDeps` 增 `promptTokenUsage`/`lastPromptUsage`/`compaction` 三字段，**在 createRunner 内以 `deps.x ?? 单例` 默认填充**（bootstrap 引 api/service 合法且守卫不扫 bootstrap；调用链 run-agent-turn:1040/1481 → assembler → createRunner 全在 S1 手里，调用方零改动）；7 处调用行改 `this.deps.*` 前缀（§7 白名单）。
  - **类型依赖改本地结构化**（3 个类型 import 删除）：`SkillService`（:32→:81）、`MessageService`（:48→:92）、`PersistentPreferences`（:50→:98，Pick 改手写单成员）——签名照抄 port。
  - **指向 S2/S3 新落点的类型 import**（:26 ModelRequestService/Options、:22 MessageCheckpointService）成 manager:agent→manager:provider / manager:message-checkpoint 跨管理器边——按 R3 登记制处理，两条边由 S7 在 `R3_CROSS_MANAGER_ALLOWED` 落账（why：run 内模型请求与 checkpoint 编排，同既有 manager:chat→manager:message-checkpoint 理由）；登记制优于本地窄类型（ModelRequestOptions 十余字段，复制易漂移）。
  - `ephemeral-overlay-agent-session.service.ts` 已核实无 api/service import（grep = 0），无需处理。
- 应用：无 apps 引用（grep = 0）。

### 2.7 `AgentStreamRegistry`
- 端口：`api/service/agent/port.ts:234`（删，连带 `AgentStreamPartial`/`AgentStreamRegistryHandle` 随迁）。
- 实现：不是类，是 `agent-service-factory.ts:153-215` 里的对象字面量 → 抽到 `manager/agent/agent-stream-registry.manager.ts` 导出 `createAgentStreamRegistry()`（字面量原样剪切），工厂方法转调；内部消费方类型用 `ReturnType<typeof createAgentStreamRegistry>` 别名（不再是 service 端口接口）。
- 生产调用方：`run-agent-turn.service.ts` register :1062/:1335（主 run / 子 run）、unregister :1113/:1535；`agent-runner.service.ts:674`（reset）、:974/983（append）。apps 两端**只装配不调用**（desktop `create-desktop-runtime.ts:152`、mobile `create-mobile-runtime.ts:98`，方法调用 grep = 0）。
- 应用面注解（`types.ts:15,98`、`runtime.port.ts:16,111`）改 `ReturnType<typeof AgentServiceFactory.createStreamRegistry>`（AgentAbortRegistry 的 mobile import 行是 :14，:16 是 AgentStreamRegistry）。

### 2.8 `AgentSession`
- 端口：`internal/domain/model/agent/agent-session.ts`（删文件）。实现三处：`api/service/agent/impl/chat-agent-session.service.ts` → `manager/agent/chat-agent-session.manager.ts`；`impl/ephemeral-overlay-agent-session.service.ts` → `manager/agent/ephemeral-overlay-agent-session.manager.ts`；`internal/domain/component/agent/in-memory-agent-session.ts` **位置不动**（component 层测试/运行时垫片），但须去掉 :13 的 `import type { AgentSession }` 与 :18 的 `implements AgentSession`（纯类型层面改动，类形状与方法体零变化；union 结构兼容覆盖该类）。
- 统一类型：需要 union 的上层（agent-service-factory 的 `CreateAgentRunnerDeps.session`、assemble-agent-runner-deps、compaction-factory `shouldRequestCompaction(session)`）在 `manager/agent/agent-session.types.ts` 定义 `type AgentSession = ChatAgentSession | EphemeralOverlayAgentSession | InMemoryAgentSession`（类型别名，非端口接口）。
- 不能上引 manager 的低层消费方，一律**文件内本地结构化参数类型**（只含用到的成员，既有窄切片模式）：component 层 `component/compaction-conditions/composite-trigger.ts`、`visible-floor.trigger.ts:19`（用 `session.list()`）；**model 层 `model/compaction-conditions/compaction-condition-trigger.ts`（:9 import、:52 `shouldTrigger(session: AgentSession, …)`）同样处理**；manager 层 `manager/compaction-conditions/token-ratio-trigger.manager.ts` 的 `_session` 参数实未使用（:40），**同样用文件内本地类型**（零成本，避免新增 manager:compaction-conditions→manager:agent 的 R3 边）。AgentSession 的 import 方实测 **10 个**（assemble-agent-runner-deps.ts 不直接引 agent-session.js，其 :14 引的是 ChatAgentSession），全部归 S1 修。
- 生产调用方：run-agent-turn / agent-runner / subagent 链（session.list/append/hideRange）；`AgentSession` 类型本就不对外导出（plan.md「不再导出」清单），apps 零影响。
- 生产零调用方法 `truncateAfterMessage` 随端口消失但三个实现类保留方法体（§1.3）。

---

## §3 裁定三核实：归位成仓储端口

### 3.1 `SessionKkvService`
- 现状：接口在 `internal/domain/model/session-kkv/session-kkv.ts`（服务形态 7 方法），实现在 `repo/session-kkv/impl/sqlite-session-kkv.repository.ts`（实现的是另一套 `SessionKkvRepository` 端口，`get` 返回行、`delete` 返回 bool），工厂 `bootstrap/session-kkv/create-session-kkv-service.ts:25-38` 做两处适配（get 解包 `.value`、delete 丢 bool）。
- 归位动作：接口整体搬到 `internal/domain/repo/session-kkv/port/session-kkv.port.ts`（与 SessionKkvRepository 并列，文件内保留服务形态 7 方法签名；`internal/domain/model/session-kkv/session-kkv.ts` 删除）。**方法签名一概不动**，工厂适配体原样。该类型全部 29 个 import 方（grep `domain/model/session-kkv/session-kkv.js` 实测）中，4 个归其它片修（`agent-runner.service.ts`、`run-agent-turn.service.ts`、`bootstrap/agent/agent-service-factory.ts` 归 S1；`api/service/chat/impl/user-vfs-turn.service.ts` 归 S3——文件已在各自片手里，import 修正随片做），其余 24 个归 S5：`api/service/session-kkv/port.ts`、`api/session-kkv.ts`、`bootstrap/session-kkv/create-session-kkv-service.ts`、`repo/persistent-state/impl/persistent-state.repository.ts`、`repo/tokenizer/{prompt-whole-cache,token-chunk-cache,session-api-prompt-token-store}.ts`、`repo/tool/{curl-tool,overflow-sink}.ts`、`manager/chat/{attachment-hydrator,message-floor-compensation}.manager.ts`、`manager/tool/builtin-tool-context.manager.ts`、`manager/vfs/clear-session-prompt-caches.manager.ts`、`manager/workplace/{assemble-workplace-display,load-or-fill-file-cache,refresh-rule-snapshot}.manager.ts`、`component/chat/attachment/render-dir-attach-tree.ts`、`api/service/chat/impl/message-transcript-effects.service.ts`、`api/service/compaction-conditions/impl/run-compaction.service.ts`、`api/service/tokenizer/impl/prompt-usage.service.ts`、`api/service/vfs/impl/{character-card-import,vfs-batch-io,vfs-io,vfs-zip-io}.service.ts`。`api/session-kkv.ts` 桶的类型来源改新 repo port 路径——**对外子路径名不变**。
- 应用消费面（核实）：mobile `session-stream-unit-manager.service.ts:782/1650/1658`（get/set/delete，经本地窄切片）、`workplace-block.service.ts:20`（clearSession，经 runtime）；desktop runtime 持有并转递（`types.ts:44,58`、`create-desktop-runtime.ts:162,196`），desktop 生产不调用方法。desktop 测试用 `listKeys`（§1.4 保留）。
- 应用注解：desktop `types.ts:44` 的 import 路径经桶不变（桶内来源变），**apps 不用改这行**。

### 3.2 `PersistentState`
- 现状：接口已在 `internal/domain/repo/persistent-state/port/persistent-state.port.ts`（就是仓储端口形态），实现 `repo/persistent-state/impl/persistent-state.repository.ts`。归位=只做裁定一的 `setCurrentProviderId` 删除（接口 + 实现 + 测试），类型经根桶 `api/index.ts` 的转出保持不变，apps 零改动（除 desktop 测试 setup，§1.1 #21）。
- 应用消费面核实：desktop `agent.ts:132/156/166/206`、`providers.ts:117-134`、`scope.ts:19-52`；mobile `agents.service.ts:114/127/235`、`providers.service.ts:111-115`、`scope.service.ts:37-57`、`useChatTabScope.ts:432`、`chat-prompt-tokens.service.ts:342`。除 setCurrentProviderId 外全部存活。

### 3.3 `CompactionConditionsStore`
- 现状：接口已在 `internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.ts`，实现同域 impl。归位=只删 `clearConditions`（0 引用）。`api/compaction.ts:5` 桶转出不变；apps（desktop `handlers/compaction-conditions.ts:20,34`、mobile `chat-config.service.ts:57,58`）零改动。

---

## §4 裁定四核实：AgentAbortRegistry 进基础设施

- 现状：接口在 `api/service/agent/port.ts:142`；**实现有两处**——core 工厂 `AgentServiceFactory.createAbortRegistry()`（`agent-service-factory.ts:111-151`，scope 薄包装对象字面量）与 apps 自建适配器（desktop `create-desktop-runtime.ts:145-151` 包装通用 AbortRegistry + `ABORT_KEY.agent` 命名空间；mobile `create-mobile-runtime.ts:91` 同款）。生产调用点：desktop `handlers/agent.ts:294/370/384`（has/abort/has）、mobile 同构；core 内 run-agent-turn/agent-runner 注册反注册。
- 动作：接口搬 `internal/infra/abort/agent-abort-registry.ts`；经 **`api/abort.ts`** 对外（该桶本就转出 `internal/infra/abort/create-abort-error.js`，域归属一致；裁定文档给的备选是 api/driver 或 api/common，abort 桶更贴，见 openQuestions）；`api/agent.ts:13` 移除该类型转出。
- 应用改动（强制引用变更）：desktop `create-desktop-runtime.ts:8`、`types.ts:13` 与 mobile `create-mobile-runtime.ts:8`、`runtime.port.ts:14` 的 `AgentAbortRegistry` import 源从 `@novel-master/core/agent` 改 `@novel-master/core/abort`。行为零变化。

---

## §5 对外出口面变化（子路径名字全部不变）

| 桶 | 变化 | 快照影响 |
|---|---|---|
| `api/agent.ts` | 删类型转出：`AgentAbortRegistry`、`AgentStreamRegistry`（`AgentRunner`/`AgentSession` 本就不导出） | 无——两者是纯类型，runtime allowlist 快照不含类型符号 |
| `api/abort.ts` | 增类型转出：`AgentAbortRegistry`（来自 internal/infra/abort） | 无（同上） |
| `api/message-checkpoint.ts` | 删 `MessageCheckpointService` 类型转出；`RollbackOptions`/`RollbackErrorGuards`/`MessageCheckpointFactory` 保留（RollbackOptions 来源改 manager 路径） | 无 |
| `api/provider.ts` | 删 `ModelRequestService` 类型转出（`ModelRequestOptions` 本就不导出）；其余不动 | 无 |
| `api/session-kkv.ts` | `SessionKkvService` 类型来源改 repo port 路径；值导出（工厂/域常量）不变 | 无 |
| `api/compaction.ts`、根 `api/index.ts` | 不变（两端口类型本就从 repo port 转出） | 无 |
| `package.json` exports | **36 个键一个不动**（值都指 `dist/api/*`，桶文件名不变） | — |
| 快照/允许清单 | `test/package-exports/snapshots/*.json` 全部零改动；`public-subpath-allowlist.test.ts` 的 SUBPATHS 清单不变 | 验收时照跑确认 |

桶归属守卫 `scripts/check-public-ownership.mjs`：`api/abort.ts` 新增来源 `internal/infra/abort` 判域为 abort，与门面同名，不触发 MISPLACED，无需加例外。

---

## §6 并行片划分（片与片不共用文件）

共用文件归属原则：**谁拥有文件，谁修这个文件里的全部改动**（含跨裁定 import 修正）。S1 的文件引用 S2/S3/S5 产出的新路径，**七片须同一波合并**；片内自洽、片间只有「目标路径先建好」的顺序依赖，无文件交集。

### S1 agent 域降级 + abort 归位（裁定二 agent 四件 + 裁定四 + template 降级）
文件（core）：`api/service/agent/port.ts`、`api/agent.ts`、`api/abort.ts`、`api/service/template/port.ts`（删）、`api/service/template/impl/template-pull.service.ts`（搬）、`internal/infra/abort/agent-abort-registry.ts`（新）、`internal/domain/manager/agent/{agent-runner,agent-stream-registry,chat-agent-session,ephemeral-overlay-agent-session}.manager.ts`、`internal/domain/manager/agent/agent-session.types.ts`（新）、`internal/domain/model/agent/agent-session.ts`（删）、`internal/domain/manager/template/template-pull.manager.ts`（搬）、`api/service/agent/impl/run-agent-turn.service.ts`、`api/service/agent/impl/agent-registry.service.ts`（如涉 import，编译器说了算）、`internal/bootstrap/agent/agent-service-factory.ts`、`internal/bootstrap/agent/assemble-agent-runner-deps.ts`、`internal/bootstrap/template/create-template-pull-service.ts`、`internal/bootstrap/compaction-conditions/compaction-factory.ts`、`internal/domain/component/compaction-conditions/{composite-trigger,visible-floor.trigger}.ts`、`internal/domain/manager/compaction-conditions/token-ratio-trigger.manager.ts`、`internal/domain/model/compaction-conditions/compaction-condition-trigger.ts`（自 S5 移入：AgentSession 本地结构化类型 + session-kkv import 随手改）、`internal/domain/component/agent/in-memory-agent-session.ts`（去 implements 与端口 import，位置不动）。
- 缺口 D 处置（§2.6）：agent-runner 的 3 个值依赖改注入（createRunner 内 `deps.x ?? 单例` 默认填充，调用方零改动）、3 个类型依赖改文件内本地结构化；chat-agent-session 的 MessageService 改本地结构化；in-memory 去 implements；token-ratio 用本地类型（不登记 R3）
- 两条 R3 跨管理器边（manager:agent→manager:message-checkpoint、manager:agent→manager:provider）的落账在 S7 的守卫账本文件（同波合并生效）
测试：`test/service/agent/*`（含 run-agent-turn 系列 mock 的端口 import 改管理器路径；`cli-run-agent-turn-parity / resolve-agent-for-project / run-agent-turn-project-agent` 三个文件另做 updateAgentConfig setup 改写）、`test/agent/*`、`test/compaction-conditions/*`、`test/service/template/push-session-workspace.test.ts`、`test/workplace/template-pull.test.ts`。

### S2 provider 域降级 + provider port 死方法（裁定二 model-request/retry-policy + 裁定一 #5/6/7）
文件：`api/service/provider/port.ts`、`api/provider.ts`、`api/service/provider/impl/model-request.service.ts`（搬）、`impl/model-retry-policy.service.ts`（搬）、`impl/resolve-token-counter-mode-for-model.service.ts`（如涉 import）、`internal/domain/manager/provider/model-request.manager.ts`（新落点）、`model-retry-policy.manager.ts`（新落点）、`internal/bootstrap/provider/provider-service-factory.ts`。
测试：`test/provider/{model-request-retry,model-request-saved-model-settings,model-request-thinking,model-request-tool-use-session,provider-model.service,provider-service,infer-llm-protocol-from-model-id}.test.ts`（create→save、setPolicy setup 改直写 KKV、provider-model.service.test.ts:313 的 updateAgentConfig setup 改直写仓储）。

### S3 message-checkpoint 域降级 + session-fs 接线（裁定二 checkpoint/rollback）
文件：`api/service/message-checkpoint/port.ts`（删）、`api/message-checkpoint.ts`、`api/service/message-checkpoint/impl/message-checkpoint.service.ts`（搬）、`impl/message-rollback.service.ts`（搬）、`api/service/session-fs/port.ts`、`api/service/session-fs/impl/session-fs.service.ts`、`internal/bootstrap/message-checkpoint/message-checkpoint-factory.ts`、`internal/bootstrap/session-fs/create-session-fs-service.ts`、`internal/domain/manager/message-checkpoint/{message-checkpoint,message-rollback}.manager.ts`（新落点）、`api/service/chat/impl/user-vfs-turn.service.ts`（自 S5 移入：:19 端口类型 import 与 :47 deps 注解改 manager 落点；:20 的 session-kkv import 随手改指 S5 新路径）。integrity-repair.service.ts 不属 8 接口，本轮不动。
- 缺口 D 处置（§2.3）：message-rollback 的 createVfs lambda 上移为 createRollback 注入 dep，实现体一处重接（§7 白名单），:20-21 import 删除
测试：`test/message-checkpoint/*`、`test/session-fs/*`。

### S4 裁定一：存活服务死方法（chat/workplace/preferences/run-state/smart-sort）
文件：`api/service/chat/port.ts`（hide/show/getAgentConfig/updateAgentConfig 删 + JSDoc 顺修）、`api/service/chat/impl/message.service.ts`、`impl/project.service.ts`、`api/service/persistent-preferences/port.ts`、`impl/persistent-preferences.service.ts`、`api/service/session-run-state/port.ts`、`internal/bootstrap/session-run-state/create-session-run-state-service.ts`、`api/service/smart-sort-rule/port.ts`、`impl/smart-sort-rule.service.ts`、`internal/domain/model/workplace/workplace.ts`、`api/service/workplace/impl/workplace.service.ts`、`internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.ts`（clearConditions 删）、`internal/domain/repo/compaction-conditions/impl/compaction-conditions-store.repository.ts`。
测试：`test/chat/{chat.services,message-visibility,message-fork-upper-bound,usage-stats.service}.test.ts`（chat.services.test.ts 的改动点是 SessionRunStateService.get 的 runStates.get 断言 :583/:591/:724 改打仓储，非 hide/show）、`test/chat/project.service.agent-config.test.ts`（删）、`test/infra/tokenizer/prompt-token-invalidation.test.ts`、`test/workplace/{workplace-materialize,workplace-list-order,workplace-materialize-engine}.test.ts`（materialize/renderDisplay 用例删；materializeLiveView 用例改打实现内部函数，覆盖不丢）、`test/persistent-preferences/persistent-preferences.test.ts`、`test/session-run-state/session-run-state.service.test.ts`（死方法用例改打 `SqliteSessionRunStateRepository`）、`test/smart-sort-rule/smart-sort-rule.service.test.ts`。

### S5 裁定三：仓储端口归位（session-kkv / persistent-state / compaction-conditions 确认）
文件：`internal/domain/model/session-kkv/session-kkv.ts`（删）、`internal/domain/repo/session-kkv/port/session-kkv.port.ts`（并入服务形态端口）、`api/session-kkv.ts`、`api/service/session-kkv/port.ts`、`internal/bootstrap/session-kkv/create-session-kkv-service.ts`、`internal/domain/repo/persistent-state/port/persistent-state.port.ts`、`internal/domain/repo/persistent-state/impl/persistent-state.repository.ts`，以及 §3.1 列明的 24 个类型 import 方（manager/repo/component/api-service 各文件；`compaction-condition-trigger.ts` 移归 S1、`user-vfs-turn.service.ts` 移归 S3，其余不变）。
测试：`test/session-kkv/*`（mock 的接口 import 路径）、`test/persistent-state/persistent-state.test.ts`（setCurrentProviderId 用例删）、`test/helpers/prompt-layout-test-helpers.ts`（mock 形状 import）。
注：`SessionKkvService.listKeys` 按 §1.4 保留，desktop 三个用它的测试**不在本片改动范围**。

### S6 apps 引用改写（应用侧只动被迫改的引用）
文件：`apps/desktop/src/main/runtime/types.ts`、`apps/desktop/src/main/runtime/create-desktop-runtime.ts`、`apps/mobile/src/lib/manager/runtime.port.ts`、`apps/mobile/src/bootstrap/create-mobile-runtime.ts`、`apps/desktop/test/providers-delete-current-model.test.ts`（create→save、setCurrentProviderId→rt.kkv 种指针）、`apps/desktop/test/preferences-handlers.test.ts`（reset 专属用例删）。行为零变化，全部是类型注解/import 源/测试 setup。

### S7 收口者（共用面 + 守卫 + 验收，不与 S1–S6 共用文件）
- 守卫加严（带反例，加进 `test/architecture/domain-layer-direction.test.ts` 或新文件）：① `api/service` 不同域互引禁止；② `internal/domain/{manager,repo,component,model}` 与 `internal/infra` 禁引 `api/service`、`api/factory`；③ 仓储禁引管理器/服务；④ 服务实现方法体不得出现对另一服务的调用——④ 按 MIGRATION_DEBT 账本模式落地（存量违规逐条记账、新增即红），与「守卫只能加严」一致。每条配一个临时目录夹具反例（照该文件既有 T-L3/T-L4/T-L5 模式）。
- `R3_CROSS_MANAGER_ALLOWED` 落账两条（S1 的 manager:agent 新边）：`manager:agent -> manager:message-checkpoint`、`manager:agent -> manager:provider`，why：run 内 checkpoint capture/backfill/release 与每步模型请求编排（同既有 manager:chat→manager:message-checkpoint 条目的理由）；token-ratio 走本地类型不登记
- 出口复核：`test/package-exports/*` 照跑（快照预期零 diff）、`scripts/check-public-ownership.mjs`、`duplicate-export-consistency`。
- `knip.json` 复核（导出删除可能新增 unused 项）。
- 验收：core build + 全量测试、生成一致性、风格门禁、desktop 两个 tsc、mobile tsc；独立复核「服务不再调服务」「行为不变」（对每个降级接口 diff 前后方法体字节一致，搬家文件用字节级比较确认除 import/导出行外无改动）。

### 文件级冲突核对（已验，含审查修订）
跨片 import 修正随文件归属片做：S1 修 4 个文件（`agent-runner.service.ts`、`run-agent-turn.service.ts`、`agent-service-factory.ts`、`compaction-condition-trigger.ts`——分别指向 S2/S3/S5 的新落点），S3 修 1 个（`user-vfs-turn.service.ts`，checkpoint import 指 S3 自身落点、session-kkv import 指 S5 落点）；目标文件不含这五个文件。`chat-service-factory.ts` 只 import 工厂值不 import 端口类型，无改动；`message.service.ts`/`message-rollback.service.ts` 经 `SessionKkvServiceFactory.create(conn)` 就地构造、无类型导入，session-kkv 迁移零改动（grep 证实）。AgentSession 的 import 方实测 10 个（assemble-agent-runner-deps 不直接引 agent-session.js），全部在 S1 文件清单内。缺口 D 的依赖重接全部落在已归属文件内（S1：agent-runner/chat-agent-session/agent-service-factory/assemble-agent-runner-deps；S3：message-checkpoint-factory/message-rollback），无文件增删。

---

## §7 执行纪律（对每片生效）

- 搬家用 `git mv` 或 python 字节级读写脚本（不改换行符）；批量 import 路径用 python 脚本按字节替换；单点逻辑改动用 Edit。
- 方法体逐字节原样：搬家前后对文件做「剥掉 import/export 行后字节一致」比对。**唯一白名单**（缺口 D 依赖重接，参数与调用目标不变、仅接收表达式加 `this.deps.` 前缀）：S1 `agent-runner` 的 7 处（:250/:283/:484/:856/:859/:862/:898）与 deps 接口增字段；S3 `message-rollback` 的 createVfs 一处（:53 上移工厂）。白名单之外一律零改动。
- S7 收口补登白名单（2026-12-08，独立复核发现未申报、经主代理逐条认可后补记）：① S2 裁定一 #5/#6 删 setPolicy/clearPolicy 后，`model-retry-policy.manager` 的 validatePolicy 失去第二个调用方，按「单点私有函数内联」纪律内联进 getPolicy——布尔等价（三数值 finite 且 ≥0、maxDelayMs ≥ baseDelayMs、jitterRatio finite 且 ∈ [0,1] 的德摩根取反；getPolicy 旧 `valid.ok ? policy : null` = 新 `policyInvalid ? null : policy`），错误构造 invalidPolicy（PROVIDER_INVALID_ARGUMENT）只属于已删的 setPolicy，随内联删除；② updateHidden 死链删除（裁定一 hide/show 删除的下游，全仓 prod/test 0 引用）：chat-message.mapper.xml 摘语句 → 重新生成 mapper（gen --check 过）→ `message.port.ts` 端口声明 → `sqlite-message.repository.ts` 实现；③ `workplace.service` materializePersistBlock 加 keep-public 指令（非死码：S4 把 workplace-materialize / workplace-list-order 两份行为测试改打到它，agent-runner-captured-block 钉 callCount=0；风格豁免另见 demotion-style-allowlist.txt）。
- 不删测试、不削弱断言；死方法专属测试随方法删；其余测试改走新位置、断言意图不变。
- apps 只改本方案 §6 列出的被迫引用；发现还要改别的，停下上报。
- 守卫只能加严；快照若出现非预期 diff，停下上报而不是重生成。

## §8 openQuestions（需主代理裁定）

见提交结果 openQuestions 字段（session-kkv listKeys 保留与否、setCurrentProviderId 的 desktop 测试 setup 方案、AgentAbortRegistry 出口桶选择、AgentSession union 落点与 in-memory 去 implements 的处理方式、SessionKkvService 门面形态、结果 schema 中 core2 路径笔误）。

## §9 审查修订记录（2026-12-08 第二轮）

1. `compaction-condition-trigger.ts`（model 层，:9 import、:52 shouldTrigger 参数）原漏在 §2.8 与 S1 清单——已移归 S1，文件内声明本地结构化类型（model 层不可上引 manager union）；S5 的 import 方清单相应 26→25。
2. `user-vfs-turn.service.ts`（:19 端口类型 import、:47 deps 注解）原漏在 S3 清单——已移归 S3（其 session-kkv import :20 随手改指 S5 新路径）；S5 清单 25→24。
3. `in-memory-agent-session.ts`「原地不动」与端口删除自相矛盾——已修订为：位置不动，去掉 :14 import 与 :18 `implements AgentSession`（纯类型层面，类形状零变化），union 结构兼容覆盖；归 S1。
4. §2.4 应用注解写法 `ProviderServiceFactory.createBundle` 更正为 `ProviderServiceFactory.create`（provider-service-factory.ts:37；createBundle 是 ChatServiceFactory 的方法名，chat-service-factory.ts:85）。
5. §2.7 调用行更正：register :1062/:1335、unregister :1113/:1535（原误把 1062/1335 写成 register/unregister 一对）；`get` 的「无生产调用方」注释行号 :186 更正为 :195。
6. §1.1 #1 hide/show setup 文件数 5→4（message-visibility、message-fork-upper-bound、usage-stats.service、prompt-token-invalidation）；chat.services.test.ts 留在 S4 清单的真实原因是 SessionRunStateService.get 的 runStates.get 断言（chat.services.test.ts:576/583/591/716/724，经 createSessionRunStateService 构造）需改打仓储。
7. mobile `runtime.port.ts` AgentAbortRegistry import 行号 :16→:14（:16 是 AgentStreamRegistry）。

## §10 审查修订记录（2026-12-08 第三轮，缺口 D）

**阻塞级缺口 D**：搬去 manager/agent 的实现类对存活服务层有真实依赖，方案原稿零覆盖，S7 全量测试在既有架构守卫（domain-layer-direction.test.ts，R4: domain→service；IMPORT_RE 连 type import 也算边；基线 25 pass/0 fail——本机以 `cd packages/core && node scripts/run-tests.mjs test/architecture/domain-layer-direction.test.ts` 复跑一致）上必红。处置（全部落在已归属文件内，无文件增删）：

| 依赖 | 形态 | 处置 |
|---|---|---|
| agent-runner：PromptTokenUsage（:25；:250/:283/:859/:862/:898）、LastPromptUsage（:24；:856）、Compaction（:47；:484） | api/service 值单例 | 注入：CreateAgentRunnerDeps 增三字段，createRunner 内 `deps.x ?? 单例` 默认填充；manager 内手写本地结构化类型；7 处调用行加 `this.deps.` 前缀（§7 白名单） |
| agent-runner：SkillService（:32→:81）、MessageService（:48→:92）、PersistentPreferences（:50→:98） | api/service 类型 | 删 import，manager 文件内手写本地结构化类型（签名照抄 port） |
| chat-agent-session：MessageService（:10） | api/service 类型 | 同上，文件内本地结构化类型 |
| message-rollback：DefaultVfsService/RevisionAwareVfsService（:20-21；:53 内联构造） | api/service 值 | createVfs lambda 上移为 createRollback（bootstrap）注入 dep，实现体一处重接 |
| agent-runner：ModelRequestService/Options（:26）、MessageCheckpointService（:22） | S2/S3 新落点类型（跨管理器） | R3 登记制：S7 在 R3_CROSS_MANAGER_ALLOWED 落账两条带 why |
| token-ratio：AgentSession（:40 `_session` 未使用） | manager:agent union | 改文件内本地类型，不登记 R3（零成本无新边） |

裁定五（阶段二）的「管理器调服务」拆解不在本轮：注入是机制性重接（保持逻辑/参数/返回值不变），下沉留给阶段二按盘点定。次要不一致同轮修正：AgentSession import 方 11→10（assemble-agent-runner-deps 不直接引 agent-session.js）、in-memory import 行 :14→:13、S5 计数 25→24（4 S1 + 1 S3 + 24 = 29 与 grep 总数吻合）。
