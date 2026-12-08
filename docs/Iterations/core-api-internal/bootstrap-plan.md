# core 包 bootstrap 整改方案：启动加载与装配分离（v2，按审查意见修订）

> 迭代：core-api-internal / bootstrap 拆分
> 工作区：D:/worktree/layout（分支 refactor/2.0-layout）
> 依据：负责人裁决两条——①「bootstrap 如果是自装配、类似启动加载，那它就不应该有对外暴露的有效方法，应该给一个 init() 就完事了」；②「nm 什么时候读文件了？只有 vfs」——所有持久化读写必须经 VFS/TDBC 接口，本方案不引入任何绕过 VFS 直接读写磁盘的做法（现状代码也确实无此类做法，全部经 `TdbcConnection` / VFS 仓储，见 §1.3 核对）。
>
> **v2 修订说明**：本版按审查意见修订四条阻断项与六条应改项。出口形态经负责人裁决定为 **C：新增 `@novel-master/core/factory` 子路径**，工厂符号只从该子路径转出，功能桶删除工厂符号，apps 启动调用点改引 /factory；守卫授权「改到与新结构一致」，每处守卫改动在 §5.2 逐项写明原断言与理由。初稿的「工厂符号并入根出口」路线及 A/B 两备选已删除。

## 0. 结论速览

`packages/core/src/internal/bootstrap`（38 个文件）拆成三堆：

| 去向 | 内容 | 数量 |
| --- | --- | --- |
| 留在 internal/bootstrap（只留启动加载） | `novel-master-bootstrap.ts`、schema-migrations 15 文件、schema-align 2 文件、四个种子文件（seed-general-agent / seed-builtin-providers / builtin-smart-sort-rules 的 seed 函数 / seed-builtin-skills 的 seed 函数） | **22** 个文件（builtin-smart-sort-rules、seed-builtin-skills 两个种子文件内容收缩） |
| 搬到 api/factory（造对象=装配） | 15 个 factory 文件整体 git mv，域子目录与文件名不变 | 15 |
| 下沉（业务/类型归 manager/model/repo） | `assemble-agent-runner-deps` 全文件（91 行 + `CreateAgentRunnerDeps` 接口）、`BUILTIN_SKILL_NAMES`、`BUILTIN_SMART_SORT_RULE_ROWS`、`CompactionConditionEvaluator` 接口 + 4 个 manager/repo 需要的纯装配函数本体 | 1 个文件 + 3 个常量/接口 + 4 个函数体 |

对外面：`NovelMasterBootstrap` 收缩为单方法对象 `{ init }`，是根出口唯一的启动入口；工厂符号只从新子路径 `@novel-master/core/factory` 出；功能桶与根出口删除工厂符号；`TemplatePullServiceFactory` 维持现状不新增公开面（负责人裁决）。api 桶不再从 internal/bootstrap 转出任何东西。

38 = 22 留 + 15 mv + 1 删（assemble），账目闭合。

## 1. 现状盘点（全部经本轮实读核实）

### 1.1 internal/bootstrap 的 38 个文件分型

**A. 启动加载（22 个）**：`novel-master-bootstrap.ts`（DDL 编排 + `SCHEMA_BOOT_VERSION=25` 版本合同 + `BASELINE_MIGRATION_IDS` 基线 + `assertMinimumBaseline` 基线校验 + `seedRootEntry` 根行种子 + 启动维护段，`novel-master-bootstrap.ts:193/239/299/379/487`）；`schema-migrations/` 15 文件；`schema-align/` 2 文件；4 个种子文件。

**B. 造对象（16 个文件）**：

| 文件 | 行数 | 本轮核实性质 |
| --- | --- | --- |
| agent/assemble-agent-runner-deps.ts | 91 | **含业务逻辑**：可见-only tool_use 查找源（`includeHidden:false` + Outcome→throw 转码 + assert，`assemble-agent-runner-deps.ts:67-73`）、对话轨/事件轨差异（:78-89）；:13 `import type { CreateAgentRunnerDeps } from "./agent-service-factory.js"`（下沉时的断链点，见 §3.1②） |
| agent/agent-service-factory.ts | 148 | 装配（createRunner 缺省填充三单例 :88、registry/abort/stream 装配）；`CreateAgentRunnerDeps` 接口声明 ：40-83（成员类型全部 internal 层，已逐字段核实） |
| chat/chat-service-factory.ts | 236 | 装配；内部两处乱码注释（:74、:183，历史编码事故，搬移不修） |
| compaction-conditions/compaction-factory.ts | 92 | **createEvaluator 含业务逻辑**（触发器组装、`preferEstimate:true` 用量接线，:51-91），**但不下沉**——:18 import 的 `PromptTokenUsage` 来自 `@/api/service/tokenizer/impl/prompt-usage.service.js`，:72 体内直调；:64-66 既有注释明记「用量读口接线只能在 bootstrap（装配）完成，domain-layer-direction 守卫拍板的注入形态」。处置见 §3.1① |
| kkv/create-kkv-service.ts | 22 | 纯装配（四域共用 KKV 工厂） |
| message-checkpoint/message-checkpoint-factory.ts | 83 | create 纯装配；**createTruncateTailDeps 即 ask 所指「截断到某条消息的依赖组装」**（:76-83）；createRepoDeps 装配（:62-68） |
| persistent-state/create-persistent-state.ts | 28 | 纯装配 |
| persistent-preferences/create-persistent-preferences.ts | 32 | 纯装配（`createPersistentPreferencesManager` 被 novel-master-bootstrap.ts:57,465 引用） |
| provider/provider-service-factory.ts | 81 | 纯装配 |
| session-fs/create-session-fs-service.ts | 56 | create 纯装配；**deleteData 是业务逻辑**（删锚点行 + 按前缀删 revision 行，:51-59；生产+测试双零消费，处置见 §3.3） |
| session-kkv/create-session-kkv-service.ts | 35 | 纯装配（repo→SessionKkvService 端口适配器，:24-33） |
| session-run-state/create-session-run-state-service.ts | 30 | 纯装配（settle 适配） |
| skills/create-skills-service.ts | 41 | 纯装配（createManager 被 seed-builtin-skills.ts:187 引用） |
| skills/seed-builtin-skills.ts | 212 | **启动加载**（判定见 §2.1），但 `BUILTIN_SKILL_NAMES`（:40）是业务常量，拆去 model |
| smart-sort-rule/create-smart-sort-rule.service.ts | 29 | 纯装配 |
| smart-sort-rule/builtin-smart-sort-rules.ts | 133 | seed 函数属启动加载；`BUILTIN_SMART_SORT_RULE_ROWS`（:50）+ 行类型是出厂常量，拆去 model |
| template/create-template-pull-service.ts | 21 | 纯装配；:15 注释自称「公共 barrel @novel-master/core/workplace 暴露」已过时（grep api/ 零命中，实际不在任何桶转出），随搬移修正注释为实况 |
| workplace/create-workplace-service.ts | 48 | 纯装配 |
| agent/seed-general-agent.ts、provider/seed-builtin-providers.ts | 47/31 | 启动加载（§2.2） |

### 1.2 api 转出面与出口守卫体系

**工厂符号现在的流出点**：功能桶 `api/agent.ts:6`、`api/chat.ts:43-44`、`api/compaction.ts:4`、`api/kkv.ts:11`、`api/message-checkpoint.ts:8`、`api/provider.ts:39-40`、`api/session-fs.ts:8`、`api/session-kkv.ts:10`、`api/session-run-state.ts:10`、`api/skills.ts:10,26`、`api/smart-sort-rule.ts:22`、`api/workplace.ts:16`（14 处转出行，逐行核实相符），以及 `api/service/session-kkv/port/session-kkv.port.ts:7`（port 文件里转出工厂，属错位）。`api/factory/index.ts` 已存在（自述「根出口的装配工厂归置点」），现转出 `NovelMasterBootstrap`、`PersistentStateFactory`、`createPersistentPreferences`（:9,14,15）；根出口 `api/index.ts:38,92` 经它转出。`TemplatePullServiceFactory` **不在任何 api 桶转出**（grep api/ 零命中），仅 2 个测试源路径直连。

**出口守卫体系四件套**（本轮逐一实读，初稿漏列、审查补齐）：
- `test/package-exports-t0.test.ts:30-35`：断言 `createKkvService` 不在 main entry；`:51-61`：断言 `AgentServiceFactory`/`ChatServiceFactory`/`CompactionFactory`/`ProviderServiceFactory`/`SessionFsServiceFactory`/`WorkplaceServiceFactory`/`PromptBuilder`/`VfsServiceFactory` 不在 main entry（负向泄漏守卫）。
- `test/package-exports/main-entry-allowlist.test.ts:8-10`：根出口 named exports 对 `snapshots/main-entry-allowlist.json`（25 符号，含 `NovelMasterBootstrap`/`PersistentStateFactory`/`createPersistentPreferences`，不含其它工厂）deepEqual 精确匹配。
- `test/package-exports/public-subpath-allowlist.test.ts:37-49`：对 `SUBPATHS` 数组每个桶逐一 deepEqual `public-*-allowlist.json`（如 public-kkv-allowlist.json 恰为 `["createKkvService"]`）。
- `test/package-exports/exports-resolve-api.test.ts:99`：**hard 断言 package.json exports 恰 36 键**（「新增/删除出口必须同步本守卫覆盖面与快照守卫」）；`:125-136`：dist 侧 `/kkv` 可解析且**必须导出 `createKkvService`**（正向断言，文本断言非快照）。

### 1.3 VFS 纪律核对（裁决②）

bootstrap 全部 38 文件的持久化读写都走 `TdbcConnection` / `TdbcTemplate` / 仓储（全树 grep 无 `node:fs`、无直连磁盘路径写；种子走 `LlmProviderSql.seedBuiltin` / `KkvSql` mapper，技能/agent 落 VFS——`seed-builtin-skills.ts:171-174` 明注「技能正文存 VFS，migration 事务内裸写等于重实现 VFS 写路径」）。整改不改变任何读写通道。

### 1.4 「因为业务原因调 bootstrap」的存量清单（整改必须清零的对象）

**api/service 反向引用（ask 点名，必须清掉）2 文件 4 处：**
- `api/service/agent/impl/run-agent-turn.service.ts:60`（type import CompactionConditionEvaluator）、`:77`（AgentServiceFactory）、`:80`（AgentRunnerDepsAssembler）；调用点 `:1035`（主对话轨 `createRunner(assemble({...includeCompactionOrchestrator:true}))`）与 `:1476`（子代理轨，false）。
- `api/service/chat/impl/message-transcript-effects.service.ts:12`（MessageCheckpointFactory）；调用点 `:37`（事务内 `TruncateTail.truncate(MessageCheckpointFactory.createTruncateTailDeps(tx), ...)`）。

**manager 层反向引用 7 文件 10 处（同一病灶，搬移后即触发层级守卫，同批清掉）：**
- `manager/chat/message.manager.ts:67,85`（SessionKkvServiceFactory.create）、`:300`（createTruncateTailDeps）
- `manager/chat/session.manager.ts:108`（ChatServiceFactory.createRepoDeps）、`:194,199`（TemplatePullServiceFactory.create）、`:263`（SessionKkvServiceFactory.create）
- `manager/message-checkpoint/message-checkpoint.manager.ts:51`（createRepoDeps）
- `manager/message-checkpoint/message-rollback.manager.ts:63,68`（SessionKkvServiceFactory.create）
- `manager/skills/skills.manager.ts:32`（BUILTIN_SKILL_NAMES；使用点 :373,492,665）
- `manager/template/template-pull.manager.ts:49`（SessionKkvServiceFactory.create）
- `manager/agent/agent-runner.manager.ts:49`（type import CompactionConditionEvaluator）

**启动加载对装配的引用 2 处（合规例外，登记白名单放行）**：`novel-master-bootstrap.ts:57`（createPersistentPreferencesManager，启动维护段 version-cleanup 读保留上限 :465）；`skills/seed-builtin-skills.ts:187`（SkillsServiceFactory.createManager）。负责人规矩「bootstrap 装配引用是唯一例外」正覆盖这两条。

### 1.5 守卫现状（改动必须「仍检查同一件事」）

`test/architecture/service-layer-boundary.test.ts`：
- 规则②：internal 全树禁引 `api/service`、`api/factory`（isApiFaceTarget :79-81）；放行条件 `rel.startsWith("internal/bootstrap/")`（:156）+ `BOOTSTRAP_ASSEMBLY_ALLOWED` 白名单 **30 条**边（:89-137）；**账内失效也红**（:336-341）。
- 规则①：api/service 跨域互引绝对禁止（:189-194 判定只认双方都在 api/service 下，:317-325）；规则③仓储禁引管理器/服务；规则④服务实现不得调用另一服务（isServiceFormDecl :215-221 不认 api/factory，账本空、账外即红）。

`test/architecture/domain-layer-direction.test.ts`：:572 断言文案「工厂/装配已落 bootstrap」；:620-621 桶→api/factory 属「内部组织引用」合法；R3 编排边账有既有条目 `"manager:chat -> manager:template"`（:94），且 `session.manager.ts:31` 引 `manager/template/initialize-session-workspace.manager` 已构成真实边（不 stale）。结构守卫要求 `manager/**` 只允许 `*.manager.ts`、非仓储实现留 repo 功能目录根部。

### 1.6 消费面（改引用路径的波及范围）

- **apps 生产/类型调用（13 文件，全量 grep 核实）**：
  1. `apps/mobile/src/bootstrap/create-mobile-runtime.ts:8,9,11,15,16,17,18,20,21,22,23`（11 个工厂值符号散装自功能桶）+ `:12`（`createPersistentPreferences`/`PersistentStateFactory` 从根出口）+ 类型行（CompactionConditionEvaluator/CompactionConditionsStore :9、ProviderModelService :15——类型留原桶不动）；
  2. `apps/desktop/src/main/runtime/create-desktop-runtime.ts:8,9,10,13,17,18,19,21,22,23,24` + `:14`（同构）；
  3. `apps/desktop/src/main/runtime/connection.ts:9-10`（NovelMasterBootstrap 从根 + ChatServiceFactory 从 /chat）+ `:65`（`.bootstrap(c)`）；
  4. `apps/mobile/src/lib/infra/db/connection.ts:5,79`（NovelMasterBootstrap + `.bootstrap(c)`）；
  5. `apps/desktop/src/main/runtime/types.ts:12`（`import type { AgentRegistryService, AgentServiceFactory }`）、`:29`（ProviderServiceBundle）、`:34,63`（MessageCheckpointFactory type + `ReturnType<typeof MessageCheckpointFactory.create>`）、`:78,79`（ProviderServiceBundle 索引）、`:94`（`ReturnType<typeof AgentServiceFactory.createStreamRegistry>`）；
  6. `apps/mobile/src/lib/manager/runtime.port.ts:13`（同 types.ts:12 形态）、`:31`、`:36,64`、`:91,92`、`:107`；
  7. `apps/mobile/src/lib/service/providers/port/providers.port.ts:10`（`ProviderModelService, ProviderService, ProviderServiceBundle` 全是类型，源留 /provider 不动）、`:81`；
  8. `apps/mobile/src/bootstrap/app-entry.ts:15,76`（createSessionRunStateService）；
  9. `apps/mobile/test-utils/core-shim.ts:45`（AgentServiceFactory，**直连 dist 窄文件**——根 barrel 有 yaml ESM 问题，shim 不能走聚合出口）；
  10. `apps/mobile/__tests__/connection.test.ts:23-26`：`jest.mock('@novel-master/core', () => ({ NovelMasterBootstrap: { bootstrap: ... } }))`——批次 3 改 `.init` 后 mock 键必须同步，否则生产调 `.init` 落空、测试红。
- **core 内部生产**：§1.4 清单（其余命中均为注释提及，无 import）。
- **测试**：大量测试经 `@novel-master/core/*` 桶取工厂符号（如 `test/agent/agent-runner.test.ts:6`）；少数直连源路径——`test/helpers/checkpoint-db.ts:19-20`、`test/skills/empty-state.test.ts:6`、`test/bootstrap/smart-sort-rule-seed.test.ts:21`、`test/bootstrap/seed-builtin-skills.test.ts:22`、`test/bootstrap/baseline-check.test.ts:5`、`test/service/template/push-session-workspace.test.ts:20`、`test/workplace/template-pull.test.ts:8`；`test/package-exports-t0.test.ts` 与 test/package-exports/ 三守卫锁公开面。**apps 的 rebootstrap / db-backup 无独立 NovelMasterBootstrap 调用**（全仓 `.bootstrap(` 仅 mobile connection.ts:79 与 desktop connection.ts:65 两处，均经 `DesktopDb.close()+get()` 收口）。

## 2. 归属判定

### 2.1 seed-builtin-skills：启动加载（判定 + 理由）

`BuiltinSkills.seed` 属**启动加载**，理由：
1. **调用位置**：唯一生产调用点在 `novel-master-bootstrap.ts:432-437`，是启动段事务后公共路径的组成部分（快/慢两分支共用出口），与 providers / smart-sort-rules 种子同段。
2. **负责人裁决原文**：「做完建表、迁移、基线校验、**种子数据**就结束」——种子数据明确列在 init 职责内。
3. **产物形态**：返回 `Result<void>`，不产出任何被他人持有的服务句柄；做的是「把出厂内容写进库」（版本台账 + 目录缺失补种）。
4. **事务边界**：必须留在事务外（`novel-master-bootstrap.ts:428-431` 注释：技能读写经 RevisionAwareVfsService 另起连接级装配，事务内嵌套冲突）。

同理 `BuiltinProviders.seed`、`BuiltinSmartSortRules.seed`（事务内 INSERT OR IGNORE，`novel-master-bootstrap.ts:393-394,421-422`）、`BuiltinGeneralAgent.seed`（:441-446）、`seedRootEntry` 全属启动加载。

**但要拆**：`BUILTIN_SKILL_NAMES` 是「新建拦截与 seed 共用的单一来源」，业务消费方在 manager（skills.manager.ts:373,492,665）与对外桶（api/skills.ts:26 → desktop shared/logic/skills.ts:15）——领域常量不是种子逻辑，搬 model 层。`BUILTIN_SMART_SORT_RULE_ROWS`（+行类型）同理搬 model（先例：`BUILTIN_PROVIDER_ROWS` 住 `internal/domain/model/provider/builtin-providers.ts`，`seed-builtin-providers.ts:11,26` seed 只管写入）。`AGENT_CONFIG_SKILL_MD` / `AGENT_CONFIG_SEED_VERSION` 唯一消费方是 seed 自身与其测试——跟 seed 留 bootstrap。

### 2.2 其余 38 文件归属

schema-migrations / schema-align / novel-master-bootstrap / 四个 seed 函数体 = 启动加载，留。其余 = 装配，走 api/factory（§4 搬移表）或下沉（§3）。

## 3. 下沉与不下沉清单（抽取阶段）

### 3.1 业务逻辑与类型的处置

**① createEvaluator 不下沉（审查阻断项 1 的修复，经复核采纳）**。初稿「createEvaluator 体搬 manager」在约束内不可能通过：`compaction-factory.ts:18` import 的 `PromptTokenUsage` 来自 `@/api/service/tokenizer/impl/prompt-usage.service.js`，`:72` 在体内直调 `PromptTokenUsage.resolve(...)`——逐字搬到 manager 后该文件必须字面引 api/service，触发 service-layer-boundary.test.ts:79-81 规则②（账外即红），且白名单放行条件 :156 只认 `internal/bootstrap` 来源；`:64-66` 既有注释「用量读口接线只能在 bootstrap 完成，domain-layer-direction 守卫拍板的注入形态」与注入化改写（违反逐字搬）双重排除。经 grep 实证 createEvaluator 生产调用方只有两端 apps（create-desktop-runtime.ts:165、create-mobile-runtime.ts:43），core 内部（manager/service）零调用——下沉无必要。**处置：createEvaluator 与 createConditionsStore 留在 CompactionFactory，随文件整体搬 api/factory**（factory→api/service 是白名单既有形态）；`CompactionConditionEvaluator` 接口（:28-36）照常抽取，落点见 §3.1③（**manager**，批次 1 执行时经负责人裁决从 model 改判），factory 文件改 `import type` 自 manager 落点并保留 `export type` re-export（api/compaction.ts:4 与既有消费面不断链，批次 2 再把桶转出源改指落点），`agent-runner.manager.ts:49` / `run-agent-turn.service.ts:60` 改引 manager 落点不受影响。

**② assemble-agent-runner-deps 整体下沉 manager，`CreateAgentRunnerDeps` 随行（审查阻断项 2 的修复）**。该文件 `:13` 有 `import type { CreateAgentRunnerDeps } from "./agent-service-factory.js"`——搬到 manager 落点后相对路径断链（typecheck 红），批次 2 后改指 api/factory 又触守卫②。修复：`CreateAgentRunnerDeps` 接口（agent-service-factory.ts:40-83，成员类型已逐字段核实全部是 internal 层：manager/model/repo/common）随 assemble 一起搬入 `internal/domain/manager/agent/agent-runner-deps.manager.ts`，:13 的相对 import 随之消失（同文件本地声明）；`agent-service-factory.ts` 删本地接口声明改 `import type { CreateAgentRunnerDeps } from "@/internal/domain/manager/agent/agent-runner-deps.manager.js"`（api/factory→manager 合法），`createRunner`（:87）签名引用不变。`AssembleAgentRunnerDepsInput.runtime` 的 `Pick<AgentTurnRuntimePort,...>` 八字段类型全部 internal 层（DefaultMessageCheckpointService=message-checkpoint.manager.ts:21、DefaultModelRequestService=model-request.manager.ts:153、SimpleEventBus=common/events.ts:20 等）——改就地窄接口可行，逐字段等价，零运行时行为。

**③ 领域常量抽 model、评估器契约落 manager（批次 1 执行裁决修订）**：`CompactionConditionEvaluator` 接口 → `internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.ts`——**v2 初稿定 model 是错的**：接口签名 `shouldRequestCompaction(session: AgentSession, ...)` 引用的 `AgentSession` 是 manager 层 union（chat-agent-session.manager.ts:105-108 既有裁决「引用 manager 类、不能下沉 model 层」），落 model 会造 model→manager 向上引用，domain-layer-direction 守卫（LAYER_ORDER model:1 < manager:4）账外即红；且 nm-code-style §6.1 判据前提不成立——该契约消费方是 agent-runner（manager）与 run-agent-turn（service），无低层消费方。负责人裁决改判 manager 落点，对 AgentSession 的引用按 R3 登记制落账（成对边 `manager:compaction-conditions -> manager:agent` + `manager:agent -> manager:compaction-conditions`，同 tool↔agent 编排对偶先例）；`BUILTIN_SKILL_NAMES` → `internal/domain/model/skills/builtin-skill-names.ts`；`BUILTIN_SMART_SORT_RULE_ROWS` + `BuiltinSmartSortRuleSeedRow` → `internal/domain/model/smart-sort-rule/builtin-smart-sort-rules.ts`。

### 3.2 manager/repo 需要的装配函数本体（「manager 不能引 api/factory」的改道落点）

| 现位置 | 落点 | 改道调用方 |
| --- | --- | --- |
| `MessageCheckpointFactory.createTruncateTailDeps`（:76-83） | `internal/domain/manager/message-checkpoint/checkpoint-repo-deps.manager.ts` 扩充，导出 `createTruncateTailDeps(tx)` | message.manager.ts:300、message-transcript-effects.service.ts:37 |
| `MessageCheckpointFactory.createRepoDeps`（:62-68） | 同上文件，导出 `createCheckpointRepoDeps(conn)` | message-checkpoint.manager.ts:51 |
| `ChatServiceFactory.createRepoDeps`（chat-service-factory.ts:152-159） | **manager**：`internal/domain/manager/chat/session-repo-deps.manager.ts`（新） | session.manager.ts:108 |
| `SessionKkvServiceFactory.create` 适配器体（:24-33） | **repo**：`internal/domain/repo/session-kkv/create-session-kkv-service.ts`（非仓储实现留功能目录根部），导出 `createSessionKkvService(conn)` | message.manager.ts:67,85、session.manager.ts:263、message-rollback.manager.ts:63,68、template-pull.manager.ts:49 |
| `TemplatePullServiceFactory.create` 的调用（session.manager.ts:194,199） | 不需要落点文件：session.manager 直接 `new DefaultTemplatePullService(conn)`。层级依据：`DefaultTemplatePullService` 住 `manager/template`（template-pull.manager.ts:23），chat→template 是**跨功能**编排，由 `domain-layer-direction.test.ts:94` R3 既有条目 `"manager:chat -> manager:template"` 放行（`session.manager.ts:31` 引 initialize-session-workspace.manager 已构成真实边，条目不 stale）——不是「同域例外」 | session.manager.ts 两处 |

**不下沉、随文件搬 api/factory 的其余方法**：`AgentServiceFactory.createRunner`（缺省填充 `PromptTokenUsage`/`LastPromptUsage`/`Compaction` 三个 api/service 单例 :88，manager 引它们违反守卫②、run-agent-turn 直引违反规则①跨域禁令，只能住 factory）、`CompactionFactory.createConditionsStore`（本体 new `DefaultCompactionConditionsStore(createKkvService(conn))`，DefaultKkvService 是 api/service 声明，repo/manager 引它违反②③）、`CompactionFactory.createEvaluator`（§3.1①）、其余 factory 方法无 internal 消费者。

### 3.3 SessionFsServiceFactory.deleteData 的处置

生产+测试双零消费（全仓 grep 仅 `purge-deleted.manager.ts:50`、`template-pull.manager.ts:40`、`initialize-session-workspace.manager.ts:31` 三处注释提及；test/ 零调用）。随文件搬 api/factory 原样保留（不删——不在本 ask 授权范围；不下沉——无调用方无下沉意义）。

### 3.4 两个 ask 点名反向引用的清法

- **run-agent-turn.service.ts**：`:60` 改引 model 的 CompactionConditionEvaluator；`:80` 改引 manager 落点 `AgentRunnerDepsAssembler`（批次 1）；`:77` 的 AgentServiceFactory 在批次 2 随文件搬移改引 `@/api/factory/agent/agent-service-factory.js`（批次 1 时文件还在 internal/bootstrap、路径暂不动——api 引 internal 方向合法）。引 api/factory 而非 manager 的原因见 §3.2。
- **message-transcript-effects.service.ts**：`:12` 改引 manager 落点 `createTruncateTailDeps`（service→manager 合规，它要的只是三个仓储，不涉及任何 api/service 声明）。

## 4. 搬移表与出口形态（负责人裁决 C）

### 4.1 搬移表（git mv 逐字保留，域子目录与文件名不变）

```
agent/agent-service-factory.ts          → api/factory/agent/agent-service-factory.ts
chat/chat-service-factory.ts            → api/factory/chat/chat-service-factory.ts
compaction-conditions/compaction-factory.ts → api/factory/compaction-conditions/compaction-factory.ts
kkv/create-kkv-service.ts               → api/factory/kkv/create-kkv-service.ts
message-checkpoint/message-checkpoint-factory.ts → api/factory/message-checkpoint/message-checkpoint-factory.ts
persistent-state/create-persistent-state.ts → api/factory/persistent-state/create-persistent-state.ts
persistent-preferences/create-persistent-preferences.ts → api/factory/persistent-preferences/create-persistent-preferences.ts
provider/provider-service-factory.ts    → api/factory/provider/provider-service-factory.ts
session-fs/create-session-fs-service.ts → api/factory/session-fs/create-session-fs-service.ts
session-kkv/create-session-kkv-service.ts → api/factory/session-kkv/create-session-kkv-service.ts
session-run-state/create-session-run-state-service.ts → api/factory/session-run-state/create-session-run-state-service.ts
skills/create-skills-service.ts         → api/factory/skills/create-skills-service.ts
smart-sort-rule/create-smart-sort-rule.service.ts → api/factory/smart-sort-rule/create-smart-sort-rule.service.ts
template/create-template-pull-service.ts → api/factory/template/create-template-pull-service.ts
workplace/create-workplace-service.ts   → api/factory/workplace/create-workplace-service.ts
```

搬移后 internal/bootstrap 只剩 22 个文件。

### 4.2 出口形态（裁决 C，唯一形态）

- **package.json** exports 新增键 `"./factory"` → `dist/api/factory/index.js`（36→37 键）。
- **api/factory/index.ts**：归置转出 14 个工厂值符号（15 个搬移文件中排除 `TemplatePullServiceFactory`——负责人裁决「维持现状，不新增到公开面」，它现不在任何桶转出，仅 2 个测试源路径直连，直连改新路径即可）；伴生类型不并入（类型留各功能桶原位，apps 类型 import 零改动）。
- **根出口 api/index.ts**：删除 `PersistentStateFactory`/`createPersistentPreferences` 转出（:92，挪 /factory），只留 `NovelMasterBootstrap`（:38——启动入口 init）与其直接需要的类型。main-entry 快照随之减 2 键。
- **12 个功能桶 + `api/service/session-kkv/port/session-kkv.port.ts`**：删除工厂值符号转出行（转出源改为 api/factory/** 的组织引用全部不存在——桶不再转出工厂）；类型转出（`ChatServicesSessionDeps`、`ProviderServiceBundle`、`CompactionConditionEvaluator` 源改 manager 契约落点（§3.1③ 裁决修订）、`CompactionConditionsStore`、`ProviderModelService` 等）留原桶；`api/skills.ts:26` 的 `BUILTIN_SKILL_NAMES` 转出源改 model（desktop shared/logic/skills.ts:15 经桶消费零改动）。
- 初稿的「工厂符号并入根出口」路线（A/B 备选）经审查与负责人裁决废弃，理由与守卫影响见 §5.2。

## 5. 分批执行步骤

硬约束贯穿：不 git add/commit；移动只用 `git mv`；批量改引用用 python 按字节读写（保留换行符）；单点修改用编辑工具；临时脚本用完即删。

### 批次 1：抽取（bootstrap 文件未动，守卫除一条清账外全程绿）

1. 建 model 落点 2 文件（§3.1③ 常量）+ manager 契约落点 1 文件（§3.1③ 裁决修订：`compaction-condition-evaluator.manager.ts`）。
2. 建 manager/repo 落点 4 处（§3.1② + §3.2）：`agent-runner-deps.manager.ts`（含 `CreateAgentRunnerDeps` 接口 + `AgentRunnerDepsAssembler`，函数体与接口声明逐字搬；`AgentTurnRuntimePort` 就地窄化时 skills / preferences 复用既有窄切片 `AgentRunnerSkills` / `AgentRunnerPreferences`——避免 agent 直引 manager/skills、manager/persistent-preferences 新增两条 R3 边，结构兼容 runtime 端口）、`compaction-evaluator` **不做**（§3.1①）、`checkpoint-repo-deps.manager.ts` 扩充、`session-repo-deps.manager.ts`（新）、`repo/session-kkv/create-session-kkv-service.ts`（新）；bootstrap 原方法/接口原地改单行转发或 `import type` 回指（re-export 保留给既有消费面），保持签名/返回值/错误通道逐位不变；assemble 原文件删除（:15 引 api/service，白名单条目随第 4 步清账，留着即账外红）。
3. 改道（只换 import 源/调用目标）：§1.4 清单中 manager 10 处 + `api/skills.ts:26` 与 desktop shared/logic/skills.ts:15 转出源改 model + `agent-runner.manager.ts:49` / `run-agent-turn.service.ts:60` 改引 manager 契约落点 + `run-agent-turn.service.ts:80` 改引 manager 落点 + `message-transcript-effects.service.ts:12` 改引 manager 落点。`run-agent-turn.service.ts:77` 本批次**不动**（文件还在 bootstrap，api→internal 合法）。此时 internal 对 bootstrap 的业务引用清零。
4. **删白名单失效账**（守卫设计要求的清账动作，条目修好不删键也红）：删除 `BOOTSTRAP_ASSEMBLY_ALLOWED` 中 `internal/bootstrap/agent/assemble-agent-runner-deps.ts -> @/api/service/agent/impl/run-agent-turn.service.js` 一条（下沉后该文件已删、边不存在，service-layer-boundary.test.ts:336-341 的 stale 检查会红）；其余 29 条边批次 1 全部仍真实存在，不动。
5. 验证：`npm run typecheck`（core）+ 两个架构守卫 + agent/chat/compaction/message-checkpoint 测试族。

### 批次 2：布局搬移 + 出口 C（git mv + 批量改路径 + 守卫对齐新结构）

1. §4.1 的 15 个 `git mv`；删除已搬空的 `internal/bootstrap/agent/assemble-agent-runner-deps.ts`。
2. 编辑 `api/factory/index.ts`（归置转出 14 个工厂符号，排除 TemplatePull）、`api/index.ts`（删 :92 两符号）、12 桶 + session-kkv port 删工厂值符号转出行、类型转出源改 model（`CompactionConditionEvaluator` 改 manager 契约落点，§3.1③ 裁决修订）；`create-template-pull-service.ts:15` 过时注释修正为实况。
3. **package.json** 加 `"./factory"` 键。
4. python 批量改 import 路径（按字节读写）：
   - core src：`@/internal/bootstrap/<域>/<文件>.js` → `@/api/factory/<域>/<文件>.js`；`novel-master-bootstrap.ts:57` 与 `seed-builtin-skills.ts:187` 两条装配边改指新路径（批次 2 第 7 步白名单登记）；`run-agent-turn.service.ts:77` 改 `@/api/factory/agent/agent-service-factory.js`。
   - core test：桶取工厂符号的 import 行 → `@novel-master/core/factory`；类型行不动；源路径直连行改 `../../src/api/factory/...`（checkpoint-db.ts:19-20、empty-state.test.ts:6、smart-sort-rule-seed.test.ts:21、seed-builtin-skills.test.ts:22、push-session-workspace.test.ts:20、template-pull.test.ts:8）。
   - apps：§6 清单 10 文件（7 生产 + 1 shim + 1 测试 mock + types/port 两文件的 type import 拆行）。
   - JSDoc：14 处 `{@link NovelMasterBootstrap.bootstrap}` → `init`（13 处 factory @param：agent-service-factory:103、chat-service-factory:88、create-kkv-service:15、persistent-preferences:16,26、persistent-state:21、provider-service-factory:32、create-session-kkv-service:19、create-session-run-state-service:17、create-skills-service:24,36、create-smart-sort-rule.service:18、create-workplace-service:26 + decoded-content-cache.ts:42）。
5. 守卫对齐新结构（§5.2 逐项）。
6. novel-master-bootstrap.ts:57 与 seed-builtin-skills.ts:187 的白名单登记（internal/bootstrap 树保留的两条 api/factory 装配边）。
7. 验证：typecheck、两个架构守卫、test/package-exports/ 全族 + t0、受影响测试族、apps 两端 typecheck。

### 批次 3：init 收口

1. `novel-master-bootstrap.ts`：`NovelMasterBootstrap` 收缩为 `{ init } as const`；`bootstrap` 改名 `init`（签名 `(conn, hooks?)` 不变）；`assertMinimumBaseline` / `seedRootEntry` 拆为模块级函数（保留源级导出供测试）；**对象内自调用同步 5 处**：`:390`、`:402` 的 `NovelMasterBootstrap.assertMinimumBaseline(tx)` → `assertMinimumBaseline(tx)`，`:392`、`:420` 的 `NovelMasterBootstrap.seedRootEntry(tx)` → `seedRootEntry(tx)`，`:11` JSDoc 的 `{@link NovelMasterBootstrap.assertMinimumBaseline}` 同步（typecheck 会挡，但方案写明免得执行者自作主张）。SCHEMA_BOOT_VERSION / NOVEL_MASTER_SCHEMA_STATEMENTS / BASELINE_MIGRATION_IDS 保持源级导出（:193/:196/:239），不进公开面。
2. apps 两处调用点：`apps/mobile/src/lib/infra/db/connection.ts:79`、`apps/desktop/src/main/runtime/connection.ts:65` `.bootstrap(c)` → `.init(c)`；**两处相邻注释（desktop :63-64「bootstrap 事务外段已挂…」、mobile :88「NovelMasterBootstrap 的平台异常」）均为流程描述、不含 `.bootstrap` 方法名引用，无需修改**。
3. `apps/mobile/__tests__/connection.test.ts:23-26`：jest.mock 的 `NovelMasterBootstrap: { bootstrap: ... }` 键改为 `init`（mock 跟随生产方法名，测试仍在断言「打开连接会跑启动入口」，断言语义不削弱）。
4. core 测试：所有 `NovelMasterBootstrap.bootstrap(conn)` 调用（baseline-check/bootstrap-ddl-smoke/file-cache-schema/message-content-compression-schema/bootstrap-no-migrate/project-soft-delete-schema/regex-table-drop/saved-model-enabled-schema/schema-align-columns/seed-builtin-skills/smart-sort-rule-seed 等全量 grep 替换）→ `.init(conn)` 与模块级 `assertMinimumBaseline`；断言体零改动。
5. 验证：core typecheck + 全量 `node scripts/run-tests.mjs`（bootstrap 目录全族必须绿）+ `nm-style check --changed` 循环到 0 再 `--all` + **apps 两端 typecheck + apps/mobile jest（含 connection.test）**。

### 5.2 守卫改动清单（每处写明原断言→新断言与理由）

授权边界：负责人裁决「只许改到与新结构一致，不许削弱」——以下是结构变化的机械跟随，每条仍检查同一职责面。

| # | 文件:位置 | 原断言 | 新断言与理由 |
| --- | --- | --- | --- |
| G1 | package-exports-t0.test.ts:30-61 | 工厂符号（createKkvService/AgentServiceFactory/ChatServiceFactory/CompactionFactory/ProviderServiceFactory/SessionFsServiceFactory/WorkplaceServiceFactory/PromptBuilder/VfsServiceFactory）不在 main entry | **原样保留**（C 下根出口仍不含工厂，仍成立）。**补加**同款负向断言：同一批工厂符号不得出现在 /agent /chat /compaction /kkv /message-checkpoint /provider /session-fs /session-kkv /session-run-state /skills /smart-sort-rule /workplace 各桶——新结构下工厂只从 /factory 出，这是同一「防泄漏」职责在新出口面上的延伸（加严，非削弱） |
| G2 | main-entry-allowlist.json | 25 符号 deepEqual（含 PersistentStateFactory/createPersistentPreferences） | 移除这两键（工厂挪 /factory），其余 23 键原样——根出口今后只留启动入口与直接需要的类型（裁决原文）；「不许多留一个符号」 |
| G3 | public-subpath-allowlist.test.ts:6 SUBPATHS + 27 个 public-*-allowlist.json | 每桶符号集 deepEqual | 受影响 12 桶快照移除工厂符号（不许多留）；**SUBPATHS 数组加 `"factory"`**、新增 `public-factory-allowlist.json`（恰为 /factory 转出的 14 个工厂符号）——新出口必须进快照体系，否则它成了无守卫面 |
| G4 | exports-resolve-api.test.ts:99 | `keys.length === 36` | 改 `37`——exports 键数漂移断言的本意是「新增/删除出口必须同步本守卫覆盖面与快照守卫」，本次正是同步动作；不同步它，新出口就绕过了「必须解析到 dist/api」的覆盖 |
| G5 | exports-resolve-api.test.ts:125-136 | dist /kkv 必须导出 createKkvService（正向） | 拆成两条：① /kkv **不再**导出 createKkvService（负向，锁「桶不转出工厂」的新结构）；② /factory 导出全部工厂符号且在 dist 解析到真实文件（正向）。原正向断言检查的职责「公共桶真实可用」由 /factory 版本继承，/kkv 侧反转为结构守卫 |
| G6 | service-layer-boundary.test.ts:156 放行条件 + :89-137 白名单 | internal 全树禁引 api/service、api/factory；`internal/bootstrap/` 前缀来源按 30 条白名单放行 | 批次 1 先删 assemble 条目（§批次 1 第 4 步）；批次 2 后 29 条边的来源文件已不在 internal 树（②不再扫描），白名单检查迁移为：**api/factory 树对 api/service 的引用逐条登记**（同一件事：装配面对服务声明的引用逐条可追溯、账外即红、失效也红），internal/bootstrap 树保留 2 条登记（novel-master-bootstrap.ts:57、seed-builtin-skills.ts:187 → api/factory 新路径）+ 既有 29 条中属 api/factory 内部的继续在 api/factory 账上；manager 引 api/factory 的夹具牙口（:398-429）不变——仍报红 |
| G7 | domain-layer-direction.test.ts:572 | 断言文案「工厂/装配已落 bootstrap」 | 文案改「工厂/装配已落 api/factory」（检查内容不变，描述跟随结构）；:620-621 桶→api/factory 组织引用合法的既有口径不动 |

## 6. apps 调用点改动清单（C 形态，逐文件）

| 文件 | 现状 | 改为 |
| --- | --- | --- |
| apps/mobile/src/bootstrap/create-mobile-runtime.ts:8,9,11,15,16,17,18,20,21,22,23 | 11 个工厂值符号散装自功能桶 | 合并为 `import {...13 个工厂符号...} from '@novel-master/core/factory'`（11 个 + :12 的 createPersistentPreferences/PersistentStateFactory）；类型行不动（:9 CompactionConditionEvaluator/CompactionConditionsStore 留 /compaction、:15 ProviderModelService 留 /provider） |
| apps/desktop/src/main/runtime/create-desktop-runtime.ts:8,9,10,13,17,18,19,21,22,23,24 | 同上 11 个 | 同上（:14 的两个工厂符号一并并入） |
| apps/desktop/src/main/runtime/connection.ts:10 | `ChatServiceFactory, ChatServicesSessionDeps` from /chat | 拆两行：ChatServiceFactory → /factory；ChatServicesSessionDeps（类型）留 /chat；`:65` `.bootstrap(c)` → `.init(c)` |
| apps/mobile/src/lib/infra/db/connection.ts:79 | `NovelMasterBootstrap.bootstrap(c)` | `.init(c)`（:5 不动，根出口保留启动入口） |
| apps/desktop/src/main/runtime/types.ts:12 | `import type { AgentRegistryService, AgentServiceFactory }` | 拆两行：AgentRegistryService（端口类型）留 /agent；AgentServiceFactory type → /factory（:94 `ReturnType<typeof AgentServiceFactory.createStreamRegistry>` 随 import 源生效）；:29/:78/:79 ProviderServiceBundle 类型留 /provider 不动；:34/:63 MessageCheckpointFactory type → /factory |
| apps/mobile/src/lib/manager/runtime.port.ts:13,36 | 同 types.ts:12/:34 形态 | 同上拆法；:31/:91,92 ProviderServiceBundle 不动；:64/:107 随 import 源 |
| apps/mobile/src/lib/service/providers/port/providers.port.ts:10 | 三个类型 from /provider | **不动**（类型留桶，无断链） |
| apps/mobile/src/bootstrap/app-entry.ts:15 | createSessionRunStateService from /session-run-state | → /factory（:76 调用不动） |
| apps/mobile/test-utils/core-shim.ts:45 | AgentServiceFactory from `dist/api/agent.js` | → `dist/api/factory/agent/agent-service-factory.js`（窄文件直连——shim 存在的理由是绕开根 barrel 的 yaml ESM，factory/index.js 聚合转出会拖入 chat 链；窄文件依赖闭包是现桶闭包子集，路径镜像成立） |
| apps/mobile/__tests__/connection.test.ts:23-26 | mock `NovelMasterBootstrap: { bootstrap }` | mock 键改 `init`（批次 3） |

两端 rebootstrap / db-backup 经 `DesktopDb.close()+get()` 收口，无独立调用点，零改动。

## 7. 行为不变核对表（每批次收口逐项过）

| 项 | 保证方式 |
| --- | --- |
| 事务边界 | 转发函数单行直返；`TruncateTail.truncate` 的 `conn.transaction` 包裹（message.manager.ts:299-301、message-transcript-effects.service.ts:36-38）语句逐字不动；createEvaluator 无事务；bootstrap 事务结构（PRAGMA→快路径分支→assertBaseline→DDL→runPending→align→索引→root seed→providers→smart-sort→[事务外 skills→general→maintenance]）一行不动 |
| 错误码与文案 | 零改错误码；`INFRA_BASELINE_TOO_OLD` 与 descriptor（novel-master-bootstrap.ts:269-272）不动；seed 失败「记日志不阻断启动」双通道（:432-437）不动 |
| 副作用顺序 | maintenance 装配顺序（五个任务 + version-cleanup 注入读口 + runAllAtStartup，:456-472）不动；transcript-effects 的「truncate→schedule→invalidate」三步（:36-42）不动 |
| 出厂种子数据 | `BUILTIN_PROVIDER_ROWS`/`BUILTIN_SMART_SORT_RULE_ROWS` 行内容逐字节不动（只挪文件）；skills 文案与 `AGENT_CONFIG_SEED_VERSION=4` 不动；general.yaml 补种不动 |
| 公开面 | C 形态下：根出口减 2 键（两工厂挪 /factory）、12 桶减工厂值符号、/factory 新增 14 符号、TemplatePull 不新增——每处变化都在 §5.2 守卫改法的快照与断言里逐符号锁定 |

## 8. 验证命令（执行阶段每批次必跑）

```bash
cd packages/core && npm run typecheck
cd packages/core && node --test test/architecture/service-layer-boundary.test.ts test/architecture/domain-layer-direction.test.ts
cd packages/core && node --test test/package-exports/ test/package-exports-t0.test.ts   # 批次 2 起必跑（先 npm run build -w @novel-master/core）
cd packages/core && node scripts/run-tests.mjs   # 批次 3 收尾全量；批次 1/2 跑受影响族
cd apps/desktop && npm run typecheck             # 批次 2 起必跑（含 main/renderer 双 tsconfig 时按 package.json 为准）
cd apps/mobile && npm test                        # jest（pretest 自建 core dist）；批次 2/3 必跑 connection.test
cd packages/core && npx eslint src test           # 改动文件
nm-style check --changed && nm-style check --all  # 循环到 0
```

初稿验证网只覆盖 core，是审查阻断项 4 的成因之一——apps typecheck 与 mobile jest 从批次 2 起进入每批次收口。

## 9. openQuestions

1. ~~apps 的工厂出口形态~~ **已裁决 C**（新增 `./factory` 子路径，工厂符号只从该子路径出，功能桶删除工厂符号，apps 改引 /factory；TemplatePullServiceFactory 维持现状不新增公开面；守卫授权改到与新结构一致，见 §5.2）。
2. **`NovelMasterBootstrap.init` 的形态**：方案取「保留 NovelMasterBootstrap 命名空间、唯一方法 init」（apps 改 `.bootstrap`→`.init` 两个词，装配根语义保留）；若「给一个 init()」指顶层裸导出 `init(conn)`，差异仅根出口转出行与两处调用点写法。
3. `SessionFsServiceFactory.deleteData` 生产+测试双零消费，且与 `initialize-session-workspace.manager.ts:31` 自述的「等价直造」重复——疑似死链，本 ask 不授权删除，建议下一轮按 nm-code-style 死链处置。
4. `chat-service-factory.ts:74,183` 两处 GBK 乱码注释为历史编码事故，布局搬移不修文本，建议随下一轮触碰该文件的迭代顺手修复。
