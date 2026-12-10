# 服务六规则整改方案（service-rules spec）v3

> 基线：worktree `D:/worktree/di`，分支 `plan/service-rules`，HEAD `366b9bc3b`（= 主线合并提交）。
> v3：吸收第三轮审查全部阻断项（9 条，逐条实证后修订）与中等项（15 条，逐条处理；不采纳的 0 条——本轮审查项全部采纳或有据修正）。v1→v2 修订记录见 §17，v2→v3 见 §18；三轮复核证据见 §19。
> 依据：三份摸底底账 + 三轮会话实读实跑。六条规则为负责人已拍板的设计决定，本文只落实不翻案。

---

## 0. 白话：这次要改成什么样

这套代码里有三样东西长得像「服务」但其实不是：一种是**空壳**——类或者对象，每个方法都只有一行「转手给别处」的代码，真正的逻辑住在它背后那个叫「管理器」的东西里；一种是**别名**——`export const 某服务 = 别的那个对象`，连壳都算不上，就是换个名字；还有一种是**纯规则**——一堆无状态的纯函数转调，被硬塞进了服务的名字和目录。这次整改把它们全部归位：**有逻辑的，逻辑搬进服务实现本身，背后的管理器删掉**（方向反转：上一轮「服务降级、实现下沉到管理器」，这一轮搬回去）；**纯规则的，搬进公共零件层 `api/common`**，服务端口和实现文件删掉，两端直接用零件（落点符号名尽量逐字保留，消费面零改动；本体已是带名大零件的，本体整体迁移、服务名消亡）；**别名导出消灭**。同时，凡是运行时有状态、被应用读写的存储和登记表（搜索引擎配置、MCP 配置、压缩条件、取消注册表、密钥库、分词器注册中心这些）一律立成正式服务：端口文件放在服务层端口目录（形态 = 转引 internal/model 真源，不把 internal 实现逼着向上引服务层），应用拿到的类型是服务接口，工厂只准返回接口、不准把管理器类漏出去。手机端再收两件事：所有 `createXxx(deps)` 工厂函数改成类（构造函数收依赖），登记表行从「调函数」改成「new」；手机端服务实现与仓储实现不再直接 import 核心包服务——需要包装的核心包服务（批注草稿那个有状态单例）由手机端仓储层来包，core 服务实例经 runtime 条目注入。改完之后，判断标准很简单：**每个服务自己长着逻辑；零件住零件层；存储住服务层；工厂只出接口；手机端一行到底全是类。** 行为一律不变；被测试供养的工厂成员（createMessage / createRollback / createAbortRegistry）保留——它们返回的本就是接口，删了只会打穿活行为测试。

---

## 1. 现状对账：已知数字逐条核对（含口径拍板与底账勘误）

| # | 已知口径 | 实测 | 结论与口径拍板 |
|---|---|---|---|
| 1 | 核心 `api/service` 39 个 impl，别名导出仅批注草稿 1 个 | 39 ✓；宽口径命中 1（`annotate-draft.service.ts:16`） | ✓。**G1/R1 拍板双形态口径**：`api/service/*/impl` 顶层 `export const A = <裸标识符>;` 与 `export const A = B.c;` **都算红**（成员访问别名是 nm-style §4.1 假 export 同族；两形态在 impl 目录内不存在 §4.1 的合法豁免例），正则宽口径 `= *[A-Za-z_][A-Za-z0-9_.]* *;` |
| 2 | 手机端 44 个服务实现文件 | 44 ✓（38 个 createXxx 函数分属 **37 文件**（chat-prompt-tokens 双函数）+ **2 个 class 文件** + **5 个 export const 对象**：annotateDraftService:16、ProjectComposerStatusService:14、McpRuntimeFactory:31、CloudSyncProgressLog:70、LogSinkMobile:24） | ✓（v2「6 个 const」误把登记表本体 Services 计入，修正） |
| 3 | 其中 14 个直引核心包服务 | 值 13 + 花括号 type 1 = 14；另 2 个整句 type 文件 | ✓。G3a（impl 全形态禁）+ G3b（非 impl 值禁）；type 面处置见 §4.4/Q4 |
| 4 | 8 仓储、包装 core 服务 2~3 个 | 值引 1 + 死 import 1；deps 注入 5 | ✓。方案采用 deps 注入口径 = 5 |
| 5 | 两端引 internal = 0 | ✓（`test-utils/core-shim.ts` 相对路径直连 dist 30+ 处） | ✓。搬家同批改 shim |
| 6 | 工厂返回非服务接口 24 处 | ✓ | 处置见 §7（含测试供养成员保留） |

**底账勘误（累计，均已实证）**：
- `createMessage` 非零调用：core-test 4 处真实调用（usage-stats.service.test.ts:1476/:1563/:1830/:1844）+ package-exports-t0.test.ts:113 断言 → **保留**。
- `createRunner` 生产消费 2 处（run-agent-turn.service.ts:616/:1248）+ core-test 13 文件 → **补端口不撤成员**。
- `createRollback` core-test 5 文件 20 处 + checkpoint-db.ts:94 → **保留、返回端口**。
- `createFileAgentDefinitionRepository` 非零消费：`agent-service-factory.ts:61` createRegistry 体内 1 处生产内部消费（v2「grep = 0」误判，修正）→ **仍删成员，:61 内联构造为必改项**（§7）。
- 壳类 `DefaultSessionService`/`DefaultMessageService` 的测试消费是**壳名**（session.agent-config.test.ts:82/:103、create-message-service-direct.test.ts:34），合并保留类名 → **零改动**；真正要改道的是**直接构造被删管理器**的测试（§10 第一组，10 文件 + 1 helper，本轮实抓）。
- mobile 常量对象 5 个（非 6）：CloudSyncProgressLog 与 LogSinkMobile 是域内部件、非登记行，规则六字面不涉，处置见 Q20/§8.2。

---

## 2. 目标形态：三端「现在 → 之后」对照表

### 2.1 核心包（packages/core）

| 维度 | 现在 | 之后 |
|---|---|---|
| 服务实现形态 | 39 个 impl 混装 | 只剩**真服务 20 个文件**（18 存量保留/合并 + 2 新增：agent-activity.service.ts、message-rollback.service.ts；判定表 §5.2）；**21 个文件删除/迁出**（named-9 9 + 扩展 8 + resolve-preview-thinking-context 迁零件 1 + integrity-repair 迁 manager 1 + session-fs 删 1 + agent-parts 拆分删 1），api/service/impl 文件数 **39 → 20** |
| 管理器层 | 16 类形态 + 45 对象表零件 | 「仅服务消费」的管理器类/对象表消失（并入服务实现或 api/common 零件）；共享零件留原层或整体迁 api/common；退役文件由 G4 台账锁定 |
| 纯规则零件 | 占着服务名 | 迁 `api/common/<域>/*.ts`；同名吸收优先（消费面零改动）；本体大零件整体迁（服务名消亡） |
| 存储/登记表 | 散在 api/model、repo port、component、driver | 服务层端口目录出**转引端口文件**（真源留原层，R4 不红，§6 总则）；应用类型全经 service barrel |
| 工厂返回类型 | 24 处非服务接口 | 公开工厂只返回端口接口或纯数据依赖对象；createManager 删除；测试供养三成员保留改标端口（§7） |
| 出口 barrel | 转出 9+ 纯规则符号 | 纯规则符号撤出改 common；真服务单例名保留；AGENT_RUN_RESOLVE_KEYS 随 agent 零件迁 common |

### 2.2 手机端（apps/mobile）

| 维度 | 现在 | 之后 |
|---|---|---|
| 服务实现 | 38 createXxx（37 文件）+ 2 class 文件 + 5 const 对象 = 44 | **登记行与 createXxx 全类**：38 工厂改类；仓储 5 工厂 + UiPrefRepository 静态工厂改类；annotateDraft/projectComposerStatus 常量改类；McpRuntimeFactory 随 Q8 退役；**CloudSyncProgressLog 与 LogSinkMobile 是域内部件（非登记行、非 createXxx），维持对象表形态**（Q20）；登记表行全 `new`（§8） |
| 登记表 | 49 行 = 41 服务行 + 8 仓储行 | 服务行 41 行名不变（SERVICE_ROW_NAMES 守卫零改动）；仓储行 8 → **9**（新增 `annotateDraftRepo`，仅登记行内部消费）；fake-services 服务槽名零改动 |
| 对核心包服务引用 | 16 service impl + 5 repo impl | **impl 全形态零 import**：零件改引 common；core 服务实例经 runtime 三条目注入（§4.3）；端口类型经本域 port；跨域类型经 service-set.port.ts 根枢纽（规则十二①） |
| 界面层 | 14 文件值引 + 约 18 文件 type 引 | 值引用改道 common + composer-draft 参数化；type 引用统一改 `@novel-master/core/model/<域>` barrel（Q4，§4.4） |
| 仓储 | 8 个 | 9 个功能目录（新增 annotate-draft）；mobile annotate-draft **服务端口扩为 10 成员**（§4.3-2） |

### 2.3 桌面端（apps/desktop）

| 维度 | 现在 | 之后 |
|---|---|---|
| 分层 | main 平铺 services + IPC handlers | 不变 |
| 对核心包纯规则引用 | main 19 文件 + shared/logic 5 文件 + renderer 消费 | **零改动 5 文件**（forward-agent-activity、handler-registry、services/project-composer-status、services/cloud-sync.service、services/vfs-zip 注释）；`ipc/handlers/messages.ts` **annotateDraftService 引用不变但 :244 sessionFs 方法名改**（§5.2 session-fs 行，不属零改动）；**改道 12 文件**（§5.3-③）；shared 转出 5 处改 from；**renderer 8 文件符号必改**（§5.3-③，含 rollback-annotate-restore.ts:49） |
| runtime 契约 | store 字段住模型层接口/管理器派生类型 | 类型全换服务接口；字段名全部不变；`sessionFs` 字段类型换 `MessageRollbackService` 端口（Q23 确认字段名保持） |

---

## 3. 规则一整改：禁止 `export const 某服务 = 某对象`

**反例（唯一）**：`annotate-draft.service.ts:16` —— `export const annotateDraftService: AnnotateDraftService = chatAnnotateDraftStore;`（真身 `chat-annotate-draft-store.manager.ts:22` 类、:23 bySession Map、:24 listeners、:161 单例）。

**改法（store 真身并入服务实现）**：
1. 重写 impl：`export class AnnotateDraftService implements AnnotateDraftServicePort`，store 全部实现内容（bySession Map、listeners Set、10 成员方法体）搬进 private 字段与方法；模块尾 `export const annotateDraftService = new AnnotateDraftService();` —— 构造自己的单例，非别名。
2. 删除 manager 文件（G4 台账）。
3. 行为不变：进程级单例跨 runtime 换代保留；mobile `annotateDraft` 行语义不变。
4. **端口零改动**：core `annotate-draft.port.ts:21-42` 已含 10 成员（subscribe/list/has/chips/union/add/update/remove/clear/resetForTests）；core-test 2 个壳名消费文件（session.agent-config.test.ts:82/:103、create-message-service-direct.test.ts:34）**零改动**（类名保留）；真正改 import 的是 annotate-draft store 本体的 2 个测试文件（§10 第一组注）。

**消费面**：desktop 2 文件、mobile 3 文件经 barrel 引 `annotateDraftService`，名字不变 → 零改动。

**验收（§12-R1）**：双形态宽口径 grep = 0 + G1 绿。

---

## 4. 规则二整改：手机端链路 界面 → 服务 → 仓储 → 核心包服务

### 4.1 口径拍板

- **G3a（impl 全形态禁）**：`lib/service/**/impl/**` 与 `lib/repository/**/impl/**` 对 `@novel-master/core/service` **任何形态 import（值、花括号 type、整句 type）禁止**；类型从**本域 port 文件**取（port 文件豁免，允许 from core barrel 取 type 转出）；跨域取类型走 **service-set.port.ts 根枢纽**（规则十二①：域间不许直引别域 port）。
- **G3b（非 impl 层值禁）**：screens/components/hooks/logic 对 core service 的**值引用**清零；type 面按 §4.4/Q4。
- **不受限**：`@novel-master/core/common`、`@novel-master/core/model`；`@novel-master/core/factory` 仅 registry.ts 与 bootstrap/ 组装面。
- **lib/manager 豁免（Q5）**：`agent-activity.ts:9` 一枚装配转出，建议豁免（G3 扫描面不含 lib/manager）。
- **deps 注入消费 core 服务对象合法**（Q3）：runtime 条目注入、impl 类型经本域 port；1:1 转发仓储不回填（`vfs.repository.ts:5` 先例）。

### 4.2 逐文件改法（service impl 16 + repository impl 5）

| # | 文件（行） | 现引用 | 改法 |
|---|---|---|---|
| ① | `chat/impl/annotate-draft.service.ts`（:10） | core 有状态单例 | 常量改类（§8）；成员改经 `annotateDraftRepo`（§4.3）；**mobile 本域 port 扩 10 成员**（§4.3-2） |
| ② | `chat/impl/manual-compaction.service.ts`（:15） | 零件 | 改引 common `Compaction`（符号不变） |
| ③ | `chat/impl/prompt-preview.service.ts`（:5、:7、:75） | 壳单例 + 零件 | `agentRules.`（common）、`PromptBuilder.`（common）、`PreviewThinkingContext.resolve`（本体迁 common） |
| ④ | `chat/impl/session-prompt-input.service.ts`（:8、:9、:11） | 同上 + WorkplaceOpsService | `agentRules.`、`PromptBuilder.`、`PromptAssemble.assemble` 与 WorkplaceOpsService 符号不变改引 common |
| ⑤ | `chat/impl/chat-prompt-tokens.service.ts`（:30 type、:31 工厂值引） | 端口类型 + 工厂 | 类型从本域 port 取；:31 删，runtime 条目 `promptUsage` 注入（§4.3-1），`chatPromptTokens`/`promptUpgrade` 行 pick 增 `'promptUsage'` |
| ⑥ | `vfs/impl/user-vfs-turn.service.ts`（:7 type、:8 值引） | 端口类型 + 零件 | :7 改从本域 port（port 文件补 `export type {UserVfsTurnExecuteResult}`）；:8 改引 common `VfsParts` |
| ⑦ | `vfs/impl/vfs-entry.service.ts`（:10） | 零件 | 改引 common `VfsParts`（符号不变） |
| ⑧ | `storage/impl/db-backup.service.ts`（:15） | 零件 | 改引 common `MaintenanceService`（符号不变；Q1 联动） |
| ⑨ | `storage/impl/storage.service.ts`（:12） | 同上 | 同 ⑧ |
| ⑩ | `mcp/impl/mcp.service.ts`（:24） | D 类零件 | 改引 common `DefaultMcpConfigService`（四成员符号不变） |
| ⑪ | `mcp/impl/mcp-runtime.service.ts` | 零件 + 三工厂 | **整文件退役**（Q8）：镜像下沉 core store（§6.3），装配并入 `bootstrap/create-mobile-runtime.ts` 的**命名导出函数 `buildMcpSlice(deps)`**（导出供测试构造切片，见 §10 mcp 行；T-U0 bootstrap 清单 :734 不新增文件不破） |
| ⑫ | `projects/impl/project-composer-status.service.ts`（:9、:17） | core 有状态单例 | 常量改类；deps 增 `annotateDraft`（服务行实例），`forSession` → `deps.annotateDraft.chips(sessionId)`（mobile port 扩面后可用，§4.3-2）；applyComposerStatusAttachmentsReplace 调用点（:26/:38）传 `deps.annotateDraft` |
| ⑬ | `cloud-sync/impl/cloud-sync-coordinator.ts`（:9） | core 真服务单例 | deps 增 `coreCloudSync`；registry `cloudSync` 行 pick 增 `'cloudSyncService'` |
| ⑭ | `agents/impl/agents.service.ts`（:10） | 壳单例 | `agentRulesService.` → `agentRules.`（common） |
| ⑮ | `chat/impl/session-stream-unit-manager.service.ts`（:106-108） | 端口类型 | 类型从本域 port / `@/lib/manager/runtime.port` 取 |
| ⑯ | `vfs/impl/vfs-repository.service.ts`（:10） | 端口类型 | 类型从 `vfs/port/` 取 |
| R1 | `repository/project/impl/project.repository.ts`（:2） | 端口类型 | 类型从 `project/port/`（port 增 re-export）；工厂改类 |
| R2 | `repository/session/impl/session.repository.ts`（:2） | 同上 | 同 R1 |
| R3 | `repository/ui-pref/impl/ui-pref.repository.ts`（:8） | KkvService 类型 | 类型从 `ui-pref/port/`（port 增 re-export）；改构造注入（§8） |
| R4 | `repository/vfs-io/impl/vfs-io.repository.ts`（:14 值 + type） | 死 import + 类型 | :14 死 import 删；类型从 `vfs-io/port/` |
| R5 | `repository/vfs/impl/vfs.repository.ts`（:8-9 值） | 零件 | 改引 common（符号不变）；类型已从本域 port 取 ✓ |

### 4.3 runtime 条目、新仓储与 composer-draft 参数化

1. **runtime 新条目三枚**（install 只从 runtime 对象灌 entries，registry.ts:83-88；getEntry 查不到即抛 `AssertionError`，三处必须同改）：
   - `lib/manager/runtime.port.ts` 增字段：`annotateDraftService: AnnotateDraftService`（core 端口类型）、`cloudSyncService: CloudSyncService`、`promptUsage: PromptUsageService`；service-set.port.ts `RuntimeEntries` 由 `Omit<MobileNovelMasterRuntime,...>` 派生自动获得三键。
   - `bootstrap/create-mobile-runtime.ts`：import 三符号（组装面合法）+ 返回字面量增三字段；`promptUsage: createPromptUsage()`（零参工厂，create-prompt-usage-service.ts:17-19 实证）。
2. **`lib/repository/annotate-draft/`（新功能目录）**：
   - `port/annotate-draft.port.ts`：`AnnotateDraftRepositoryPort` = core 端口 10 成员逐字（含 chips/union/resetForTests，resetForTests 注明测试支持成员）；本 port 文件从 core service/chat barrel 转出 `AnnotateDraftService` **类型**（仓储 impl 的 core 类型唯一来源，G3a）。
   - `impl/annotate-draft.repository.ts`：`class AnnotateDraftRepository` 构造收 `core: AnnotateDraftRepositoryPort`，10 成员同参薄委托。
   - registry 第 9 仓储行：`annotateDraftRepo: get => new AnnotateDraftRepository(get('annotateDraftService'))`——仅被 annotateDraft 与 projectComposerStatus 两服务行消费，不进界面取用面。
   - `service-set.port.ts`：`ServiceRows` 增 `annotateDraftRepo` 键（49 → 50）；**增转出 `AnnotateDraftService`（mobile 本域 port 类型）**——`user-vfs-turn.port.ts` 与 composer-draft 族消费方经根枢纽取类型（规则十二①禁跨域直引别域 port）。
   - **mobile 本域服务端口扩面**（v2 缺，审查补）：`lib/service/chat/port/annotate-draft.port.ts` 现仅 7 成员（list/subscribe/has/add/update/remove/clear，实读 :8-30），**扩为与 core 端口同 10 成员**（增 chips/union/resetForTests）——projectComposerStatus 调 chips、composer-draft 形参要 union、测试要 resetForTests；mobile impl 类对 repo 逐字委托，扩面零逻辑成本。`annotateDraft` 行（:175）改 `get => new AnnotateDraftService({repo: get('annotateDraftRepo')})`；`projectComposerStatus` 行（:191）改 `get => new ProjectComposerStatusService({annotateDraft: get('annotateDraft')})`。
3. **composer-draft 参数化（全 10 个调用点——v2 漏 `useChatComposerController.ts:448`，本轮 grep 实抓 10 处）**：
   - `composer-draft.ts:6` 删 core 值 import；形参类型**不用** core 端口名（core 端口实名是 `AnnotateDraftService`，`AnnotateDraftServicePort` 在 core 不存在），**在本文件定义本地结构化类型**（引 `@novel-master/core/model/chat` 的 `MessageAttachment` 合法）：
     `type AnnotateDraftChipsSource = { union(projected: readonly MessageAttachment[], sessionId: string | undefined): MessageAttachment[]; chips(sessionId: string | undefined): MessageAttachment[] };`
     ——本地结构化类型不撞 Q4 豁免面、不撞规则十（logic 禁深引 port）、不违反「删 core import」，三约束同时满足（Q15 拍板此路）。
   - `applyComposerStatusAttachmentsReplace`（:211-226，:218 调 union）与 `refreshComposerAnnotateChips`（:236）增形参 `drafts: AnnotateDraftChipsSource`。**10 个调用点**：
     - hooks 4 处传 `Services.get('annotateDraft')`（结构化满足形参）：`useChatComposerController.ts:91`、**:448**（annotateDraft.subscribe 回调内，实抓补列）、`:568`、`useChatTabMessageActions.ts:239`；
     - 服务 impl 3 处经构造 deps 注入（禁 impl 内 Services.get，规则十二④）：`project-composer-status.service.ts:26`、`:38`、`user-vfs-turn.service.ts:45`（`UserVfsTurnManagerDeps` 增 `annotateDraft` 键 + 类型经 service-set 根枢纽取 + registry `userVfsTurnManager` 行（:208）pick 增 `'annotateDraft'`）；
     - 组件 3 处传 `Services.get('annotateDraft')`：`FileMarkdownPreview.tsx:179/:206/:226`。
   - fake-services：`annotateDraft` 槽已存在，组件树测试零改动；直测这族函数的测试补传替身。

### 4.4 界面层与 logic 层的 core 类型引用（Q4）

- **数据契约类型**（UsageStatsBucket、SkillListItem、EditProviderPatch、ProviderListItem、RollbackOptions、VfsImportFormat、StoredConfigInvalidCode 等）→ 真源在或上移 `api/model/<域>`，import 说明符改 `@novel-master/core/model/<域>`。清单：`screens/usage-stats/{DetailTab,RequestsTab,SummaryTab,TokenUsageStatsScreen}.tsx`、`screens/skills/SkillDetailScreen.tsx` 等 3 文件、`screens/providers/{ProviderDetailScreen,ProvidersScreen}.tsx`、`hooks/agents/useAgentEditorFormState.ts:18`、`hooks/chat/useChatTabMessageActions.ts:21`、`hooks/vfs/useVfsTransfer.ts:14`、`logic/providers/model-display-label.tsx:5`、`logic/usage-stats/format.ts:8`、`components/provider/KeyValueListScreen.tsx:15`、`components/usage-stats/MetricDetailSheet.tsx:12`。
- **服务端口形状 type**（chat-agent-meta.ts:13-16 四处）→ 建议类型引用豁免（Q4(a)）；全禁方案需 logic 本地结构化类型，波及签名。

---

## 5. 规则三整改：壳服务消灭 + 纯规则降零件

### 5.1 判定依据与落点总原则

判定两条：**有业务逻辑（合法服务）**= 至少一方法携带自身逻辑或持有状态；**纯规则（非法服务）**= 无状态 + 无依赖注入 + 全成员单行转调纯函数零件。

落点三档：① **同名吸收**（目标仅本服务消费 → 内容并入零件 namespace，沿用消费符号名，消费面零改动）；② **本体整体迁**（目标是有名、被内部共享的大组件/manager → 文件迁 api/common，本体符号不变、服务名消亡，不造 1:1 转手 namespace）；③ **薄适配特例**（逻辑长在实体方法上且实体被广泛共享 → 零件保留薄适配成员并注释真源，仅 ChatParts 三谓词与 VfsParts.moveEntry→VfsMove 两枚）。

### 5.2 判定表：39 个 impl 文件逐个判定

| 文件（域/impl） | 类 | 判定 | 去向与改法 |
|---|---|---|---|
| chat/annotate-draft.service.ts | A | 真服务（并入 store） | §3 |
| chat/message.service.ts | B 壳类 | 真服务（合并） | `DefaultMessageManager` 内容并入 `DefaultMessageService`；`chat-service-factory.ts:123`/:170 与 `createMessage` 构造点 :143-147 改 `new DefaultMessageService(...)`；**`createMessage` 保留**（§1 勘误）；壳名测试零改动，**直接 `new DefaultMessageManager(` 的 4 个测试文件（chat.services.test.ts:61、message-visibility.test.ts:29、usage-stats.service.test.ts:55、helpers/checkpoint-db.ts:83，另 :46 类型标注）改 `new DefaultMessageService(`（构造签名 = 壳构造的 deps 透传，参数不变）→ §10** |
| chat/session.service.ts | B 壳类 | 真服务（合并） | `DefaultSessionManager` 内容并入 `DefaultSessionService`；壳名测试零改动；**直接 `new DefaultSessionManager(` 的 7 个测试文件（chat.services.test.ts:72、tool-result-meta.test.ts:32、cli-run-agent-turn-parity.test.ts:40、run-agent-turn-abort-registry.test.ts:49、run-agent-turn-mcp-placeholder.test.ts:39、run-agent-turn-subagent-stream.test.ts:45、subsession-workspace-isolation.test.ts:59）改 `new DefaultSessionService(`（同款 deps 透传）→ §10**；`chat-service-factory.ts:113` 改 new；createSubSession 等切片方法留类上，SessionRuntimeService 切片端口不动 |
| chat/usage-stats.service.ts | B 壳类 | 真服务（合并） | `UsageStatsAggregator` 并入；chat-service-factory.ts:131 构造签名不变 |
| vfs/vfs.service.ts | B 壳类 | 真服务（合并） | `VfsManager` 并入 `DefaultVfsService`；生产构造点全 8 处 7 文件改 `new DefaultVfsService(...)`：chat-service-factory.ts:216、message-checkpoint-factory.ts:39、seed-general-agent.ts:39、skills.manager.ts:504/:614、create-skills-service.ts:29、vfs-runtime-factory.ts:40、壳自身 :26（合并消失）；（agent-service-factory.ts:50 那处随 createFileAgentDefinitionRepository 成员删除而消失，§7）；`vfs.manager.ts` 删；测试改道见 §10 |
| session-fs/session-fs.service.ts | B 壳类 | **删除（rollback 升服务）** | `message-rollback.manager.ts` 整体迁 `api/service/message-checkpoint/impl/message-rollback.service.ts` 成真服务类 + 新端口 `api/service/message-checkpoint/port/message-rollback.port.ts`（成员 `rollbackToMessage`）；`SessionFsService` 端口、session-fs.service.ts、`api/factory/session-fs/` **删除**；两端 runtime 字段 `sessionFs` 名不变类型换 `MessageRollbackService`（desktop-runtime-singleton.ts:72、mobile runtime.port.ts:57，Q23）；消费点 2 处方法名改（desktop `handlers/messages.ts:244`、mobile `message-rollback.service.ts:11`：rollbackFilesToMessage → rollbackToMessage）；**core-test 消费 3 文件改道（v2 漏，审查补）**：`helpers/novel-master.ts:17-18/:33/:88` 与 `helpers/checkpoint-db.ts:20/:23/:49/:95` 改 `MessageCheckpointFactory.createRollback` + `MessageRollbackService` 类型、`message-checkpoint/rollback-optimistic-lock.test.ts:6/:74/:126` 同款（helper 字段名 `sessionFs` 保留，调用方法名 `rollbackFilesToMessage` → `rollbackToMessage`）；mobile `messageRollback` 行 pick 不变；SERVICE_CALL_DEBT session-fs 键清账；**包出口与快照联动见 §10 session-fs 行** |
| skills/skills.service.ts | B 壳类 | 真服务（合并） | `SkillsManager` 并入 `SkillsService`（删过渡标注 :22-23）；`createManager` 删；`create` 改 `new SkillsService({conn, vfs: new RevisionAwareVfsService(conn, new DefaultVfsService(new SqliteVfsEntryRepository(conn)))})`；seed-builtin-skills.ts:179 改调 create；skills.manager :504/:614 VfsManager 构造随迁改 DefaultVfsService |
| persistent-preferences/persistent-preferences.service.ts | B 壳类 | 真服务（合并） | `PersistentPreferencesManager` 并入；`create-persistent-preferences-manager.ts` 删；bootstrap :57 import 与 :347 改 `createPersistentPreferences({conn: runConn}).getPreference(...)`（端口 :38 有该成员）；工厂改 new 服务类 |
| workplace/workplace.service.ts | B 壳类 | 真服务（合并） | `WorkplaceManager` 并入 `DefaultWorkplaceService`（含 rootPath 与两个测试接缝方法）；`create`（create-workplace-service.ts:30）返回端口、体改 new 服务类 |
| agent/agent-parts.service.ts | C/D 边缘 | **拆开（原文件删）** | ① rules → 落点 A；② `agentActivityService`（有状态）→ 新真服务类 `api/service/agent/impl/agent-activity.service.ts` 吸收 AgentActivityTracker，tracker 文件删；barrel :25 拆（agentRulesService 撤、agentActivityService 留） |
| agent/agent-run-lifecycle.service.ts | C | 纯规则 → 零件 | `agent-run-lifecycle-helpers.ts` 迁 `api/common/agent/run-lifecycle.ts`（RunLifecycle 符号不变）；impl + 端口删；barrel :24 撤；消费方改指 RunLifecycle |
| agent/run-agent-turn.service.ts | E | 真服务（保留） | 编排在本文件 |
| chat/chat-parts.service.ts（named-9） | C | 纯规则 → 零件 | 落点 A2 |
| chat/attachment-xml-codec.service.ts（named-9） | C | 纯规则 → 零件 | 组件本体迁 `api/common/chat/attachment-xml-codec.ts`（符号不变）；impl+端口+barrel :57-58 撤 |
| chat/composer-scan.service.ts | C（扩展 Q1） | 纯规则 → 删 | 真源 AttachmentScanner 已在 common；impl+端口+barrel :47 删；消费方改引 AttachmentScanner |
| chat/presentation.service.ts | C（扩展 Q1） | 纯规则 → 删 | `build-tool-result-block.manager.ts` 迁 `api/common/tool/tool-result-block.ts`（符号不变）；impl+端口+barrel :48 删；`summarizeInput` → `ToolSummary.summarizeInput`、`resolveOk` → `ToolResultBlock.resolveOk` |
| chat/message-transcript-effects.service.ts | E | 真服务（保留） | — |
| chat/project.service.ts | E | 真服务（保留） | — |
| chat/user-vfs-turn.service.ts | E | 真服务（保留） | — |
| compaction-conditions/run-compaction.service.ts（named-9） | C | 纯规则 → 零件 | 落点 C |
| kkv/kkv.service.ts | D | 真服务（保留） | — |
| maintenance/maintenance.service.ts | C（扩展 Q1） | 纯规则 → 零件 | 落点 D |
| mcp/mcp-config.service.ts（named-9） | D | 零件（有真逻辑） | 落点 H |
| message-checkpoint/integrity-repair.service.ts | E | **迁 manager 层** | 整体搬 `internal/domain/manager/message-checkpoint/integrity-repair.manager.ts`；impl 删（G4）；backfill manager :311/:348 注释与测试随改 |
| prompt/prompt-assemble.service.ts（named-9） | C | 纯规则 → 零件 | 落点 I |
| prompt/prompt.service.ts | C（扩展 Q1） | 纯规则 → 删 | 落点 J |
| prompt/resolve-preview-thinking-context.service.ts | E | **迁零件** | 文件整体迁 `api/common/prompt/preview-thinking-context.ts`（符号不变）；消费方 desktop services/prompt-preview.service.ts:77、mobile ③ :75 改引 common |
| provider/provider-model.service.ts | E | 真服务（保留） | — |
| provider/resolve-token-counter-mode-for-model.service.ts | 小逻辑（扩展 Q1） | 纯规则 → 零件 | `TokenCounterMode` 迁 `api/common/provider/token-counter-mode.ts`；消费者 provider-model.service.ts:232 改引 |
| search/search-parts.service.ts（named-9） | C | 纯规则 → 零件 | 落点 E |
| smart-sort-rule/smart-sort-rule.service.ts | E | 真服务（保留） | — |
| smart-sort-rule/smart-sort-parts.service.ts（named-9） | C | 纯规则 → 零件 | 落点 F |
| tokenizer/default-prompt-usage.service.ts | C（扩展 Q1） | 纯规则 → 并入 | 成员并入 `PromptTokenUsage`；本文件+端口删；`create-prompt-usage-service.ts:18` 改返回 PromptTokenUsage（零参签名不变） |
| tokenizer/last-prompt-usage.service.ts | 小逻辑（扩展 Q1） | 纯规则 → 零件 | 迁 `api/common/tokenizer/last-prompt-usage.ts`；agent-service-factory.ts:24/:31 改引 |
| tokenizer/prompt-usage.service.ts | E | 真服务（保留+吸收） | 吸收上行成员 |
| vfs/vfs-parts.service.ts（named-9） | C | 纯规则 → 零件 | 落点 G |
| vfs/vfs-io.service.ts | D | 真服务（保留+吸收） | 三个管理器类内容并入本服务类（三 manager 文件删）；core-test 7/4/6 文件改道（§10） |
| workplace/workplace-ops.service.ts | C（扩展 Q1） | 纯规则 → 零件 | 落点 K |
| cloud-sync/cloud-sync.service.ts | C/D 边缘 | 真服务（保留） | syncNow 现造协调器 = 自身编排 |

### 5.2-A named-9 及关联零件落点表（符号名拍板）

| 键 | 现服务 | api/common 落点 | 形态 | 消费方符号改动 |
|---|---|---|---|---|
| A | agentRulesService / DefaultAgentRulesService | 四本体迁 `api/common/agent/`（validate-agent-definition.ts / resolve-agent-tools.ts / agent-run-shared.ts / resolve-agent-for-project.ts，符号不变）+ `agent-rules.ts`：`export const agentRules`（六成员；resolveToolRegistry 含内置表默认装配真逻辑，其余转调迁来本体；AGENT_RUN_RESOLVE_KEYS 随迁转出） | 本体迁 + 聚合零件 | `agentRulesService.` → `agentRules.`（mobile ③④⑭、chat-agent-meta:11、desktop main 4 文件、shared/logic、测试） |
| A2 | ChatParts | `api/common/chat/chat-parts.ts`：三成员逐字保留（实体谓词薄适配特例 §5.1-③）；**decodeAnnotateDrafts 成员撤** → `AttachmentXmlCodec.decodeAnnotateDrafts` | 同名吸收 + 特例 | mobile useChatTabMessageActions:233、**desktop renderer `rollback-annotate-restore.ts:49`**（v2 漏，审查补）改符号 |
| B | AttachmentXmlCodec 服务 | 组件本体迁 `api/common/chat/attachment-xml-codec.ts`（符号不变） | 本体迁 | 仅 import 说明符 |
| C | Compaction + DefaultCompactionRunService | `api/common/compaction/run-compaction.ts`：双导出保留（Compaction.run 吸收 createCompactionOps 内容；agent-runner 改引 common）；RunCompaction* 五类型随文件；manager 文件删 | 同名吸收 | desktop handlers/compaction.ts:28 与 mobile ② 仅改说明符；DefaultCompactionRunService 名消亡（消费方改 `Compaction.run`） |
| D | MaintenanceService | `api/common/maintenance/maintenance.ts`：namespace 吸收三零件内容（三 manager 文件删） | 同名吸收 | 仅说明符 |
| E | SearchParts | `api/common/search/search-parts.ts`：namespace 吸收 validateTemplate 真逻辑（从 SearchEngine 拆出；内部链改引 common） | 同名吸收 | 仅说明符 |
| F | SmartSortParts | `api/common/smart-sort-rule/smart-sort-parts.ts`：namespace 吸收 compile-smart-sort-rule.ts 全部实现（组件文件删） | 同名吸收 | 仅说明符 |
| G | VfsParts | `api/common/vfs/vfs-parts.ts`：namespace——readUserVfsSaveBaseline 吸收 UserVfsSaveBaseline、create/delete 吸收 VfsEntryOps、moveEntry 薄适配 VfsMove（特例） | 同名吸收 + 一枚特例 | 仅说明符 |
| H | DefaultMcpConfigService | `api/common/mcp/mcp-config.ts`：namespace 四成员逐字保留（normalizeServerConfig 真逻辑随迁、isValidId、buildSecretRef、renameServer 吸收 McpServerRename）；类型随迁 | 同名吸收 | 仅说明符（desktop handlers/mcp.ts:36、mobile ⑩⑪、测试） |
| I | PromptAssemble | `api/common/prompt/prompt-assemble.ts`：namespace 吸收 prompt-assembler.manager prepare 实现（manager 文件删） | 同名吸收 | 仅说明符 |
| J | PromptService | **本体整体迁**：`render-prompt.manager.ts` 迁 `api/common/prompt/render-prompt.ts`（PromptBuilder 符号不变；**core-test 13 文件** + 2 内部消费者改引，实测计数）；formatToolUsePreviewJson 真逻辑吸收为 `PromptBuilder.formatToolUsePreviewJson`；resolvePreviewThinkingContext 真源独立迁（判定表独立行）；**PromptService 名消亡** | 本体迁 + 吸收一枚 | `PromptService.X` → `PromptBuilder.X`（mobile ③④、desktop services 2、mobile PromptToolGroupCard.tsx:52、测试） |
| K | WorkplaceOpsService | `api/common/workplace/workplace-ops.ts`：namespace——refreshRuleSnapshot 吸收 RuleSnapshot、assembleDisplay 吸收 WorkplaceDisplayAssembler（两 manager 删）；sort/Labels 成员转调迁来本体的 WorkplaceEval/WorkplaceLabels（两组件迁 common，符号不变，内部 file-tree/rule-engine 改引） | 同名吸收 + 本体迁混合 | 仅说明符 |

### 5.3 消费方改道清单

- **①核心 barrel 撤符号**：chat/index.ts 撤 :47/:48/:53/:54/:57/:58（:49 保留）；vfs :26-27；search :16；smart-sort-rule :16/:21；prompt :10-12；compaction-conditions :21；mcp :21 与端口文件 McpConfigService（:15）；maintenance :14；workplace :11；agent :24 与 :25 的 agentRulesService；session-fs 域整目录退役；message-checkpoint/index.ts 增转出 MessageRollbackService 端口。
- **②api/common 进符号**：A-K 全落点 + tool-result-block + preview-thinking-context + run-lifecycle + last-prompt-usage + token-counter-mode → COMMON_FACE_CONTRACT 重建。
- **③desktop**：零改动 5（forward-agent-activity、handler-registry、services/project-composer-status、services/cloud-sync.service、services/vfs-zip 注释）；**修改 1**（`ipc/handlers/messages.ts`——annotateDraftService 引用不变，:244 sessionFs 方法名改，不列零改动）；**改道 12**（handlers/{agent,agent-registry,compaction,db-maintenance,mcp,prompt,vfs,workplace}.ts、services/{agent-run,db-backup,db-maintenance,prompt-preview,session-prompt-input}.service.ts——cloud-sync.service 若同文件另有零件引用双边，执行时按文件 grep）；shared/logic 5 处改 from/符号（chat.ts、agent.ts:11 DefaultAgentRunLifecycleService→RunLifecycle、search-engines.ts、smart-sort.ts、workplace.ts；desktop 的 composer-at-path 转出经 chat.ts 一并处理）；**renderer 8 文件符号必改**：message-blocks.ts:191、ToolCallCard.tsx:67、useAgentRunLifecycle.ts:12、conversation-abort-retain.ts:22/:40、ConversationPanel.tsx:463、**rollback-annotate-restore.ts:49**（decodeAnnotateDrafts → AttachmentXmlCodec）。
- **④mobile**：值引用改道 14 文件（impl 16 见 §4.2 + chat-agent-meta.ts:11 + composer-at-path.ts:4（`export {ChatParts}` 改 from common，文件头注释同步修正）+ composer-draft.ts（§4.3-3）+ composer-send-scan/composer-send-state/message-blocks/message-edit + logic/vfs ×2 + hooks 2 + screens 2 + components 2）；`CORE_UI_TOOLS` 增删见 v2 口径。
- **⑤测试 mock 面**：§10。

### 5.4 规则三完成形态小结（v3 数字修正）

**39 → 20**：存量保留/合并 **18**（7 壳类合并：message/session/usage-stats/vfs/skills/persistent-preferences/workplace + annotate-draft + E 类 7：run-agent-turn/message-transcript-effects/project/user-vfs-turn/provider-model/smart-sort-rule/prompt-usage + kkv/vfs-io/cloud-sync 3）+ **新增 2**（agent-activity.service.ts、message-rollback.service.ts）。**删除/迁出 21**（named-9 9 + 扩展 8 + resolve-preview-thinking-context 1 + integrity-repair 1 + session-fs 1 + agent-parts 拆分 1）。完成判据 = G4 台账文件不存在断言。

---

## 6. 规则四整改：存储/登记表全部服务化

**总则（R4 安全形态）**：端口文件落 `api/service/<域>/port/<名>.port.ts`，形态 = **转引 internal/model 真源**（`export type {X} from "@/internal/..."`，同现行 mcp-config.port.ts:5-7 先例）；**接口真源一律留原层**，internal 实现标注零改动（judgeRule:164 的 R4 对 domain→service type-only 也红）。应用只改 import 说明符。例外：真源本身退役的（api/model/abort 两文件）按各条处置。

| # | 对象（真源） | 端口落点 | 实现 | 两端改法 |
|---|---|---|---|---|
| 1 | SearchConfigStore（api/model/search:54） | `api/service/search/port/search-config.port.ts`（转引） | impl 留 manager | 工厂标注 + desktop :114、mobile :103、search port import 改 barrel |
| 2 | McpConfigStore（repo port:26） | `api/service/mcp/port/mcp-config-store.port.ts`（转引） | impl 留 repo；镜像下沉 §6.3 | barrel 改指；两端 import 改道 |
| 3 | CompactionConditionsStore（repo port:12） | `api/service/compaction-conditions/port/compaction-conditions-store.port.ts`（转引） | impl 留 repo | barrel :11 改指；两端改道 |
| 4 | AbortRegistry（component 类 + api/model 别名） | `api/service/abort/port/abort-registry.port.ts`（**接口真源落此**；component 类不加 implements，结构兼容，R4 干净） | 类留 component；工厂返回标注端口 | api/model/abort/abort-registry.ts 删（G4）；desktop run-scope.ts:20、singleton:31/:97、mobile 9 文件 import 改 barrel |
| 5 | AgentAbortRegistry（api/model:24） | `api/service/agent/port/agent-abort-registry.port.ts`（真源平移——消费方全在 service/factory/apps 层，无 internal 标注） | 接口平移；`AgentServiceFactory` 增 `createAgentAbortRegistry(abortRegistry)`（两端闭包逐字上收，键 `ABORT_KEY.agent(sessionId)`） | **既有 `createAbortRegistry()`（:73-88）保留**——自建 registry、裸 sessionId 键、core-test 4 文件在用，注释写明与новый成员键语义不同勿混用；两端删 7 行适配改调新工厂；api/model 文件删（G4）；singleton:31/:104、mobile :99 import 改 barrel |
| 6 | SecretStore（model/sksp:8） | `api/service/sksp/port/secret-store.port.ts`（转引）+ barrel | impl 留 sksp-factory.manager | driver/sksp 撤 SecretStore（T-L8 五收四）；desktop singleton:27/:85、mobile :82 + cloud-sync/mcp 三 port 文件 import 改 barrel（含 mobile `mcp-config-store.test.ts:19` 的 `@novel-master/core/driver/sksp` type import 改道） |
| 7 | TokenizerFamilyRegistry（manager 单例:80；repo port 真源:38） | `api/service/tokenizer/port/tokenizer-family-registry.port.ts`（**转引 repo 真源 + 类型别名出口** `TokenizerFamilyRegistryPort`——同 barrel 同名 type+value 双绑定被 tsc 实测拒绝 TS2300/TS2395） | 容器类留 manager（implements repo 真源不变）；barrel 值导出 | driver/nmtp.ts:14 撤值导出（T-L8 :203 同步删）；driver 包 register 入口 import 改 barrel；desktop :108 `typeof TokenizerFamilyRegistry` → `TokenizerFamilyRegistryPort`；mobile :110 同改 |
| 8 | streamRegistry（manager ReturnType:180） | `api/service/agent/port/agent-stream-registry.port.ts`（接口真源落此；manager 闭包不标注） | impl 留 manager | createStreamRegistry（:99）返回端口；desktop :106、mobile :101 删 ReturnType 写法 |
| 9 | kkv（model:18） | `api/service/kkv/port/kkv.port.ts`（转引） | impl 在 service 层 ✓ | createKkvService 标注改；desktop 2 文件、mobile 3 port 文件 import 改 barrel |
| 10 | eventBus（api/common SimpleEventBus:20） | `api/service/event/port/event-bus.port.ts`（接口真源落此；类不标注） | 类留 api/common | 两端 new 不变，字段类型标注端口 |
| 11 | userVfsUnifiedToolTurnFlag（infra 单例:45） | `api/service/chat/port/user-vfs-turn-flag.port.ts`（转引；**值导出留 core/common 不动**——mobile files.service 是 impl，引服务 barrel 值撞 G3a） | 单例类留 infra | 引用不变；runtime 契约类型标注 barrel 端口 |
| 12 | **PersistentState**（repo port；`api/service/persistent-state/index.ts:9` 现直转出类型，v2 缺行，审查补） | 补独立转引 port 文件 `api/service/persistent-state/port/persistent-state.port.ts`（与 #2/#3 统一形态，Q18） | impl 留 repo 层 | barrel 改指新端口文件；消费方 import 说明符不变（仍经 barrel），仅 barrel 内部改指 |
| 13 | **mcp.connectionManager**（repo port:17，随 Q2 裁决执行） | `api/service/mcp/port/connection-manager.port.ts`（转引） | impl 留 repo/manager | barrel :17 类型转出改指；两端 import 改道；R4 判据增 grep |
| 14 | **mcpOAuth**（repo port:41，随 Q2 裁决执行） | `api/service/mcp/port/oauth.port.ts`（转引） | impl 留 repo | 同 #13 |

**规则五联动（防混）**：`messageCheckpoint` 字段 → 工厂返回标注改端口 MessageCheckpointService（已在）；`savedModelRepo/providerRepo` → bundle 字段改标 repo 端口（接口已在 repo/provider/port）；`compactionConditionEvaluator` → 端口平移；`conn` 组装根不动。

### 6.3 MCP 读缓存归属（方案明确项）

**定案：镜像收进核心包 McpConfigStore 服务实现**：
1. impl 增镜像两槽 + `prime()`（装配期首读，失败返回 err 不抛）+ `reload()`（run 期手动重读，承接 mobile reload 成员，mcp.service.ts:80 与 McpServersScreen.tsx:101 在用）+ `listServersSync()`/`disabledToolsSync(serverId)`；写方法成功后自动刷镜像。
2. desktop：删 create-desktop-runtime.ts:64-108 包装；装配后 `await mcpConfig.prime()`；:121-122 闭包改读同步读口。
3. mobile：`mcp-runtime.service.ts` 整文件退役（Q8）；降级 warn 文案（:52-55 逐字）移入 core `prime()` 失败路径；装配段并入 `bootstrap/create-mobile-runtime.ts` 的**命名导出 `buildMcpSlice(deps)`**（导出供 `mcp-config-store.test.ts:20` 构造切片——该测试 import 改 `from '@/bootstrap/create-mobile-runtime'`，同时 ：19 的 `SecretStore` type import 随 §6-6 改 barrel）；`McpRuntimeSlice` 类型留 `mcp/port/`；`reload` 转发 core store.reload。
4. 行为不变：首读失败空镜像继续、写成功镜像必新、装配与 run 同读一份、reload 手动重读。

---

## 7. 规则五整改：工厂只返回服务接口

| 工厂成员（行） | 现返回 | 改法 |
|---|---|---|
| `SkillsServiceFactory.createManager`（create-skills-service.ts:26） | SkillsManager | **删除**；create 直构（§5.2 skills 行）；seed-builtin-skills:179 改调 create |
| `WorkplaceServiceFactory.create`（:30） | WorkplaceManager | 返回端口、体改 new 服务类 |
| `AgentServiceFactory.createRunner`（:30） | DefaultAgentRunner | **补端口** `api/service/agent/port/agent-runner.port.ts`（实现类 implements），返回标注端口；生产 2 处（run-agent-turn:616/:1248）与 core-test 13 文件零改动 |
| `MessageCheckpointFactory.create`（:25） | DefaultMessageCheckpointService | 标注改端口 MessageCheckpointService（已在） |
| `MessageCheckpointFactory.createRollback`（:30） | DefaultMessageRollbackService | **保留**（core-test 5 文件 20 处 + checkpoint-db:94），标注改新端口 `MessageRollbackService`；构造改 new（新 impl 路径） |
| `ChatServiceFactory.createMessage`（:142） | MessageService（端口 ✓） | **保留**（4 缓存失效测试 + package-exports-t0:113）；构造点改 new DefaultMessageService |
| `AgentServiceFactory.createAbortRegistry`（:73） | AgentAbortRegistry | **保留**（core-test 4 文件；裸键语义），标注随 §6-5 端口路径 |
| `AgentServiceFactory.createFileAgentDefinitionRepository`（:49） | FileAgentDefinitionRepository | **删除成员**；**`createRegistry`（:61）内联构造为必改项**（v2「grep = 0」有误：createRegistry 体内消费 1 处，实读 :61）——`repository: new FileAgentDefinitionRepository(new RevisionAwareVfsService(conn, new DefaultVfsService(new SqliteVfsEntryRepository(conn)), { source: "user" }))`；该成员删除同时消掉 :50 的 VfsManager 构造（§5.2 vfs 行的 8 处不含它） |
| `AgentServiceFactory.createStreamRegistry`（:99） | ReturnType | §6-8 端口，标注改 |
| `CompactionFactory.createEvaluator`（:35） | manager 接口 | 端口平移，标注改 |
| `createKkvService`（:19） | model 接口 | §6-9，标注改 |
| `VfsRuntimeFactory.createTreeService`（:39） | RevisionAwareVfsService | 补端口 `api/service/vfs/port/revision-aware-vfs.port.ts`（实现类 implements），标注改 |
| `VfsRuntimeFactory.createIoService`（:44） | DefaultVfsIoService | **端口文件转引 repo 真源**（v2「自 repo port 平移」有误——vfs-batch-io.manager.ts:37 与 vfs-zip-io.manager.ts:41 从 repo port 文件 import 接口与批量类型，真源上移必撞 R4；且实现类标注同样向上）：`api/service/vfs/port/vfs-io.port.ts` = `export type {VfsIoService, ...} from "@/internal/domain/repo/vfs/port/vfs-io.port.js"`；实现类标注不动；**`vfs/index.ts:20-25` 现有转出行改指新端口文件**；工厂标注改 |
| `VfsRuntimeFactory.createFileHistory`（:49） | 文件内联类型 | 上移 `api/service/vfs/port/` |
| `ProviderServiceFactory.create`（:36） | bundle 内 Sqlite 实现类字段 | providerRepo/savedModelRepo 改标 repo 端口（接口已在）；desktop :88-89、mobile :85-86 随改 |
| `ProviderServiceFactory.createRetryPolicy`（:79） | DefaultModelRetryPolicyService | 补端口，标注改 |
| `PersistentStateFactory.create`（:23） | PersistentState（repo 端口） | §6-#12 端口文件，标注改 |
| `MessageCheckpointFactory.createRepoDeps/createTruncateTailDeps`（:44/:54） | manager 依赖类型 | 纯数据依赖，保留 |
| `ChatServiceFactory.createBundle`（:98） | bundle 接口（切片） | 切片端口保留 |
| `createRepoDeps`（:156） | 内联元组 | 纯数据，保留 |

---

## 8. 规则六整改：手机端服务统一用类

**命名与别名规则**：类名 = 文件主体名；**impl 文件内端口类型 import 一律 `as XxxPort` 别名**（同名类与端口类型共存）；存量裸 import 撞名点 1 枚（chat-prompt-tokens.service.ts:42 的 PreciseUpgrade）→ import 别名化。构造签名统一 `constructor(deps: XxxDeps)`；行体纯装配零副作用（G5 扫描口径见 §9.1）。

### 8.1 lib/service 38 个创建函数 → 类

（表同 v2 §8.1：agent-run→`AgentRunService`、agents→`AgentsService`、appearance→`AppearanceService`、chat-prompt-tokens→`ChatPromptTokensService` + `PreciseUpgrade`、chat-transcript-engine→`ChatTranscriptEngine`、manual-compaction→`ManualCompactionService`、message-rollback→`MessageRollbackService`、messages→`MessagesService`、prompt-preview→`PromptPreviewService`、session-lifecycle→`SessionLifecycleManager`、session-prompt-input→`SessionPromptInputService`、sessions-api→`SessionsApi`、sessions→`SessionsService`、chat-config→`ChatConfigService`、cloud-sync-config→`CloudSyncConfigService`、cloud-sync-coordinator→`CloudSyncFlow`、cloud-sync.service→`CloudSyncService`、file-history→`FileHistoryService`、files→`FilesService`、vfs-markdown-preview→`VfsMarkdownPreviewEngine`、mcp→`McpService`、projects→`ProjectsService`、providers→`ProvidersService`、scope→`ScopeService`、search→`SearchService`、skills→`SkillsService`、smart-sort-rule→`SmartSortRuleService`、db-backup→`DbBackupService`、log-export→`LogExport`、storage→`StorageService`、updates→`UpdatesService`、usage-stats→`UsageStatsService`、user-vfs-turn→`UserVfsTurnManager`、vfs-entry→`VfsEntryManager`、vfs-list→`VfsListManager`、vfs-repository→`VfsRepositoryApi`、workplace-block→`WorkplaceBlockService`——每行构造签名 `(deps: <同名>Deps)`，文件与行号见底账 mobile §4.1。）

不在范围：SessionStreamUnitManager/SessionStreamUnit 已是类；McpRuntimeFactory 随 Q8 退役；**CloudSyncProgressLog（cloud-sync-progress-log.ts:70）与 LogSinkMobile（log-sink.mobile.ts:24）是域内部件（非登记行、非 createXxx），维持对象表形态**（Q20）。

### 8.2 常量对象与仓储 → 类；登记表行改写

- annotateDraft 常量 → `class AnnotateDraftService(deps: {readonly repo: AnnotateDraftRepositoryPort})`，**类面 = mobile port 扩面后的 10 成员**（§4.3-2）；projectComposerStatus 常量 → `class ProjectComposerStatusService(deps: {readonly annotateDraft: AnnotateDraftServicePort})`。
- 仓储 5 工厂改类 + UiPrefRepository 删静态 create（:23）改公开构造 + DocumentIo/RnFileIo 常量改零参构造类。
- registry 行体机械替换（示例与 pick 增键同 v2 §8.2：cloudSync 增 `'cloudSyncService'`、chatPromptTokens/promptUpgrade 增 `'promptUsage'`、userVfsTurnManager 增 `'annotateDraft'`）。
- 常量单例行与 agentTurn 行不动；换代机制不变（install 清行缓存）。

---

## 9. 守卫与基线

### 9.1 新增守卫（带反例样本要求）

| # | 位置 | 查什么 | 反例样本 |
|---|---|---|---|
| G1 | core `test/architecture/no-service-alias-export.test.ts` | `api/service/*/impl/*.service.ts` 顶层 `export const A = <RHS>;` **双形态**：RHS 裸标识符与 RHS `B.c` 成员访问都红（正则 `= *[A-Za-z_][A-Za-z0-9_.]* *;`，§1 拍板） | 夹具两形态各断言红 |
| G2 | core `test/architecture/factory-returns-port.test.ts` | api/factory 导出方法返回类型解析到 manager 类或 impl 类 → 红 | 夹具标注 Manager 类型断言红 |
| G3a | mobile chat-sessions-static-guard 新规则十四① | lib/service/**/impl 与 lib/repository/**/impl 零 core/service import（全形态；port 文件豁免；lib/manager 豁免面 Q5） | 现有 21 个违规文件整改后转绿自证；夹具断言红 |
| G3b | 同上 新规则十四② | screens/components/hooks/logic 值引用为零 | 现存值引文件整改后转绿；夹具断言红 |
| G4 | core `test/architecture/retired-files.test.ts`（全量退役台账） | §5.2 列名的 manager 文件 + 非 manager 退役件（session-fs 整目录、integrity-repair.service.ts、create-persistent-preferences-manager.ts、api/model/abort 两文件、named-9 与扩展 17 个 impl/port、mcp-runtime.service.ts）逐条 `existsSync === false` | 夹具建临时文件断言红 |
| G5 | mobile registry-rows.test.ts 扩展 | 解析器增 `export class` 分支：**抽取对象 = constructor 体 + 字段初始化器**（类方法简写体按现行口径剥除；整类体喂入会被剥掉构造体造成恒绿假绿，禁止）；`:316` 反静默跳过断言兜底 | 改类后首轮跑验证 |

**registry-rows.test.ts 三处联动（v2 缺，审查补，随 G5 同批改）**：
1. **(b) 档替身表 STUB_ENTRY_NAMES（:64-100，35 键）增三键**：`annotateDraftService`/`cloudSyncService`/`promptUsage`——annotateDraft/projectComposerStatus 行改 `get` 现取后 (b) 档真走取件链，缺键即 `AssertionError('Services 未登记')`（registry.ts:238）整档红。
2. **uiPref 的 jest.mock（:32-44）改造**：现 mock 靶子是静态 `UiPrefRepository.create`，删静态工厂改公开构造后 mock 落空、阴性对照（:286-293 构造期回读）失效——mock 改为拦**构造函数**（`UiPrefRepository: jest.fn().mockImplementation(...)` 替身类，保持「构造期回读触发防重入」的对照语义）。
3. **(a) 档断言（:269 `Object.keys(created).length > 0`）改判据**：类实例的自有可枚举字段可为零（DocumentIo/RnFileIo 零参构造类、无实例字段），keys 恒 0 必红——断言改为「实例非空 + `Object.getOwnPropertyNames(Object.getPrototypeOf(created))` 含端口成员方法」（保持原断言「行工厂产出可用对象」的意图，不削测试）。

### 9.2 旧守卫改动

| 守卫 | 联动 |
|---|---|
| service-layer-boundary ② ASSEMBLY_FACES_ALLOWED | 新装配边逐条登记（abort/sksp/event 新域、createAgentAbortRegistry、端口化标注）；被删成员边删键 |
| 同上 ④ SERVICE_CALL_DEBT（2 键） | run-agent-turn 键复核；session-fs 键随文件删除清账 |
| domain-layer-direction MIGRATION_DEBT | **:309 `attachment-xml-codec.ts -> user-vfs-action-xml.js` 一条：删键**（组件迁 api/common 后 from-file 离开扫描面——layerOf 对 api/**（除 api/service）返回 null，违规消失，残留 dangling 键即红；与 :300 compile-smart-sort-rule 删键同款；v2「改路径」处置错误，撤回）；:310-311 user-vfs-turn-view.ts 两条不动；:300 compile-smart-sort-rule 删键。R3_CROSS_MANAGER_ALLOWED 顺手清冗余条目 |
| infra-entry-export-snapshot T-L8 | COMMON_FACE_CONTRACT 重建；driver/nmtp 撤 TokenizerFamilyRegistry（:203）、driver/sksp 撤 SecretStore（:45-51 五收四） |
| package-exports 快照 | 撤符号 + 新域（abort/sksp/event）+ **`public-factory-allowlist.json` 等快照含 SessionFsServiceFactory 行随域退役删除**（session-fs 整目录退役）；先 build core |
| mobile chat-sessions-static-guard | SERVICE_ROW_NAMES（41 行）不变；ServiceRows 增 annotateDraftRepo 键；REPO_PORTS 增 annotate-draft；CORE_UI_TOOLS 增删；GONE_PATHS/DEAD_PATH_TOKENS 增退役路径；impl 清单锁随类名同步 |
| settings-copy EXEMPTIONS | mcp-runtime.service.ts 降级文案条目随文件退役删条目 |
| placement-rules ALLOWED_RN_API_FILES | 文件名全不变 → 零改动 |
| nm-style 基线族 | 搬家后重跑 `--write-baseline` 系列 + sync-style-baselines.mjs 先例 |
| metro coreDistSmokeFiles | 触及键先改表后搬家 |
| webview allowlist | 跑 build:webview 自检 |
| desktop runtime-boundary / runtime.test | 字段名不变 → 零改动 |
| gate bare | 现红 9 键随类化消失自动转绿 |

---

## 10. 测试适配清单（按组）

| 组 | 受影响文件 | 改法 |
|---|---|---|
| ① core 壳名消费者（零改动） | session.agent-config.test.ts:82/:103、create-message-service-direct.test.ts:34 | 类名与构造签名保留 → **零改动**（v2 误列改道，撤回） |
| ② core 被删管理器直构（v2 漏，审查补；构造签名 = 壳 deps 透传，改类名即可） | `new DefaultSessionManager(` 7 文件：chat.services.test.ts:72、tool-result-meta.test.ts:32、cli-run-agent-turn-parity.test.ts:40、run-agent-turn-abort-registry.test.ts:49、run-agent-turn-mcp-placeholder.test.ts:39、run-agent-turn-subagent-stream.test.ts:45、subsession-workspace-isolation.test.ts:59；`new DefaultMessageManager(` 4 文件：chat.services.test.ts:61、message-visibility.test.ts:29、usage-stats.service.test.ts:55、helpers/checkpoint-db.ts:83（:46 类型标注同改） | `new DefaultXxxManager(` → `new DefaultXxxService(` |
| ③ core 壳类合并其他直击 | VfsManager 11 文件、SkillsManager 1、WorkplaceManager 7、VfsZip/Batch/CardImport 7/4/6、UsageStatsAggregator、IntegrityRepairRegistry 1、annotate-draft store 2 文件（§3-2） | import/构造改指合并后服务类 |
| ④ core 零件迁 common / 吸收删除直击（实测计数） | validate-agent-definition/AgentDefinitionValidator 5、prompt-assemble/PromptAssemble 6、**render-prompt/PromptBuilder 13**（v2 写 12，实测 13）、build-tool-result-block 4、agent-run-shared 2、resolve-agent-for-project 2、read-user-vfs-save-baseline 2、refresh-rule-snapshot 2、compile-smart-sort-rule 2、workplace-eval 2、workplace-labels 1、agent-run-lifecycle-helpers 1、run-compaction 族 6（含 agent-runner-compaction、prompt-token-invalidation、helpers/novel-master.ts）、resolve-token-counter-mode/TokenCounterMode 族 5（**含守卫 token-counter-mode-no-public-path.test.ts，零件迁 common 后必红随改**）、rename-mcp-server 1、ChatPresentationService 2、MaintenanceService 2、WorkplaceOpsService 2、DefaultMcpConfigService 1、ChatParts 1、SearchParts 1、VfsParts 1、SmartSortParts 1、PreviewThinkingContext 1、PersistentPreferencesManager 1、assemble-workplace-display 8、attachment-xml-codec 6、resolve-agent-tools 5、default-prompt-usage 1、last-prompt-usage 2、run-compaction.service 2、attachment-xml-codec（service 面）6 | import 改指 common 新路径/新符号；行为断言不变 |
| ⑤ session-fs 退役直击（v2 漏，审查补） | helpers/novel-master.ts:17-18/:33/:88、helpers/checkpoint-db.ts:20/:23/:49/:95、message-checkpoint/rollback-optimistic-lock.test.ts:6/:74/:126（详见 §5.2 session-fs 行）；architecture/service-layer-boundary.test.ts（账本键清账）；package-exports/exports-resolve-api、public-subpath-allowlist、snapshots/public-factory-allowlist.json（SessionFsServiceFactory 行删）、package-exports-t0 | helper 与测试改 `MessageCheckpointFactory.createRollback` + `MessageRollbackService` 类型，字段名 `sessionFs` 保留、方法名改 `rollbackToMessage`；快照重建 |
| ⑥ core 快照/契约/账本 | T-L8、package-exports 5 件、public-ownership、domain-layer-direction、service-layer-boundary | §9.2 |
| ⑦ mobile fake-services | 槽表 | 服务行名不变零改动 |
| ⑧ mobile 直接 import impl 调 createXxx（约 30 文件 90+ 处） | 逐文件 | `createXxx(fakeDeps)` → `new XxxService(fakeDeps)` |
| ⑨ mobile jest.mock core service 10 处 | maintenance 3、compaction 3（mock 目标改 `Compaction.run`）、cloud-sync 1、agent partial 1、workplace partial 1、prompt 1、factory 1 | 改 mock common 对应符号或注入点；agent/workplace partial 回归重点 |
| ⑩ mobile 测试值引将撤符号 8 文件 | chat-conversation-panel.integration.test.tsx:184、composer-at-path.test.tsx:24、mcp-config-store.test.ts:16、mcp-oauth-service.test.ts:14、mcp-server-detail-screen.test.tsx:11、use-chat-tab-message-actions-rollback.test.ts:7、vfs-file.manager.test.ts:9、agent-yaml.service.test.ts:72 | import 说明符/符号改 |
| ⑪ mobile mcp 装配测试（审查补） | mcp-config-store.test.ts:20（McpRuntimeFactory）→ `import {buildMcpSlice} from '@/bootstrap/create-mobile-runtime'`；:19（SecretStore from driver/sksp）→ 服务 barrel 类型 | §6.3-3 |
| ⑫ mobile registry-rows 联动 | STUB_ENTRY_NAMES +3、uiPref mock 改造、(a) 档断言改原型链判据 | §9.1-G5 附注 |
| ⑬ mobile annotateDraft 链路 | composer-draft 族 + FileMarkdownPreview 组件测试 | 补传 `Services.get('annotateDraft')` 或替身 |
| ⑭ test-utils/core-shim.ts | 30+ dist 深路径 | 搬家同批改 |
| ⑮ desktop mock runtime 形状 8 文件 | DesktopNovelMasterRuntime 拼装 | 字段名不变零改动 |
| ⑯ desktop main 测试直击（审查补） | db-backup-busy.test.ts（MaintenanceService）、db-maintenance-handlers.test.ts（MaintenanceService + agentActivityService）、rollback-annotate-restore.test.ts（AttachmentXmlCodec + annotateDraftService）、rollback-composer.test.ts（ChatParts）、run-abort-scope.test.ts（MaintenanceService） | 符号改 common（annotateDraftService 不变） |
| ⑰ desktop renderer 测试 | useAgentRunLifecycle 等对应测试 | 随 §5.3-③ 符号改 |

---

## 11. 并行拆分建议

| 片 | 范围 | 串行依赖 |
|---|---|---|
| S1 core-chat | 规则一 annotate-draft 真类 + session/message/usage-stats 合并（含 §10 ②的 11 个直构测试改类名）+ chat barrel 撤符号 + A2/B 落点 + composer-scan/presentation（Q1）+ chat-service-factory | 无前置，最先动 |
| S2 core-agent/abort/sksp/event/tokenizer-registry | agent-parts 拆分 + run-lifecycle 迁 + AgentActivity 真类 + 三新域端口 + createAgentAbortRegistry + streamRegistry 端口 + TokenizerFamilyRegistry 别名出口 + agent factory（createRunner 端口化、createFileAgentDefinitionRepository 删+:61 内联、createAbortRegistry 保留标注） | 无前置，与 S1 并行 |
| S3 core-vfs/message-checkpoint/session-fs | vfs 合并（8 构造点）+ vfs-io 吸收 3 管理器 + vfs 端口群（createIoService 转引形态 + vfs/index.ts:20-25 改指）+ integrity-repair 迁 + rollback 升服务 + session-fs 退役（含 §10 ⑤ helper 与快照） | 无前置，与 S1/S2 并行 |
| S4 core-其余域 + prompt 族 | 规则四 store 端口群（含 #12-#14）+ MCP 镜像/reload 下沉 + C/D/E/F/G/H/I/K 落点 + J（PromptBuilder 迁，13 测试文件）+ preview-thinking-context 迁 + 三个小零件（Q1）+ skills/persistent-preferences（bootstrap :347）/workplace 三壳合并 + createManager/create 反例 | 依赖 Q1/Q8 落定；文件面与 S1 零交集可并行 |
| S5 守卫与基线 | G1-G5 + §9.1 registry-rows 三联动 + §9.2 随片同步；收尾统一重跑基线族 + package-exports + build:webview | 每片交付即更新名下账本 |
| S6 mobile-chat/projects | runtime 三条目 + annotate-draft 仓储 + **mobile port 扩 10 成员** + 两常量类化 + composer-draft 参数化（10 调用点）+ chat 域 13 服务类化 + registry chat 段行改写 | 依赖 S1/S4 |
| S7 mobile-vfs/files/storage/mcp/cloud-sync | §4.2 ⑥-⑬ + R1-R5 + buildMcpSlice 并入 bootstrap（Q8） | 依赖 S3/S4 |
| S8 mobile-全量类化收尾 | 余下类 + 仓储类化 + registry 全表 new + 30 测试文件构造点 + registry-rows 联动落地 | 依赖 S6/S7 |
| S9 desktop | 12 文件改道 + messages.ts 方法名改 + shared 5 处 + renderer 8 文件 + runtime 契约 + MCP 装配段重写 | 依赖 S1-S4 定案 |

主线：S1-S4 并行 → S6/S7 → S8 与 S9 → S5 收口。

---

## 12. 验收标准

| 规则 | 判据 | 通过标准 |
|---|---|---|
| R1 | `grep -rnE "^export const [a-zA-Z_][a-zA-Z0-9_]* *(:[^=]+)?= *[A-Za-z_][A-Za-z0-9_.]* *;" --include=*.ts packages/core/src/api/service` | 0 命中（双形态） |
| R2 | `grep -rn "@novel-master/core/service" apps/mobile/src/lib/service/*/impl apps/mobile/src/lib/repository/*/impl` = 0；值引用 12 符号 grep 于 logic/hooks/screens/components 归零或仅剩 common 合法引用 | G3a/G3b 归零 |
| R3 | G4 台账绿 + `find packages/core/src/api/service -path "*/impl/*.ts" \| wc -l` = **20** + `grep -rn "class DefaultSessionService" packages/core/src/api/service/chat/impl` 命中且类体非纯转手 + `node --test packages/core/test/architecture/` 绿 | 台账绿、账本无失效键 |
| R4 | `grep -n "TokenizerFamilyRegistry" packages/core/src/api/driver/nmtp.ts` = 0；`grep -rn "typeof TokenizerFamilyRegistry\|ReturnType<typeof MessageCheckpointFactory\|ReturnType<typeof AgentServiceFactory.createStreamRegistry" apps/desktop/src/main/runtime apps/mobile/src/lib/manager/runtime.port.ts` = 0；`grep -n "mcpServersCache" apps/desktop/src/main/runtime/create-desktop-runtime.ts` = 0；`grep -rn "VfsIoService" packages/core/src/api/service/vfs/port/vfs-io.port.ts` 命中（转引形态存在） | 端口全经服务 barrel；MCP 双份缓存删除 |
| R5 | G2 绿 + `grep -rnE "\): [A-Za-z]*Manager\b" packages/core/src/api/factory --include=*.ts` = 0 + `grep -rn "createManager" packages/core/src/api/factory -r` = 0 | 零管理器类返回、零 createManager |
| R6 | `grep -rn "^export function create" apps/mobile/src/lib/service apps/mobile/src/lib/repository` = 0；gate bare → PASS；`npm test -w @novel-master/mobile -- registry-rows` 绿 | 全类化、裸导出门绿、登记行测试绿 |

全局收尾：check:throw-audit / check:iife / check:public-ownership PASS；`nm-style check --all` 循环到 0；core build + package-exports 快照重建 PASS；两端 typecheck + 全量测试绿（红先 `--maxWorkers=2` 复跑）。

---

## 13. 待负责人裁决（23 条）

**Q1（原）规则三分支扩展到 named-9 之外的 8 个文件？** 建议 (a) 全部纳入（判定表已给落点）。
**Q2（原）规则四「等」字边界六项是否随本轮搬端口（实现不动）？** 建议 搬；connectionManager/mcpOAuth 落位行已补进 §6 表 #13/#14（随本条拍板执行），R4 判据同步覆盖。
**Q3（原）deps 注入消费 core 服务对象是否合法？** 建议 (a) 合法，1:1 转发仓储不回填。
**Q4（原）界面层与 logic 层 core type 引用口径？** 建议 (a)：数据契约类型改 core/model barrel；logic 服务端口形状 type 豁免（chat-agent-meta 4 处）。
**Q5（原）lib/manager 装配转出（agent-activity.ts）豁免？** 建议 豁免。
**Q6（原）三个测试供养工厂成员保留？** 建议 保留、返回类型改端口。
**Q7（原）createRunner 补端口 vs 撤成员？** 建议 补端口。
**Q8（原）MCP 装配归位：mcp-runtime.service.ts 退役并入 bootstrap？** 建议 退役；buildMcpSlice 以命名导出供测试构造（§10-⑪）。
**Q9（原）规则二守卫口径 strict（impl 全形态禁）vs 值禁 type 豁免？** 建议 strict。
**Q10（原）规则四端口落位：转引 internal 真源 vs 真源物理上移？** 建议 转引。
**Q11（原）TokenizerFamilyRegistry 类型别名出口（TokenizerFamilyRegistryPort）？** 建议 采纳。
**Q12（原）annotateDraftRepo 取用面：hooks 取 annotateDraft 服务行 vs 直取仓储行？** 建议 服务行。
**Q13（原）零件落点符号名三档总原则确认？** 建议 维持三档。
**Q14（新）session-fs 退役方案确认**：rollback 升真服务（新端口+impl 迁 service 层）、SessionFsService 端口/工厂/域目录删除、runtime.sessionFs 字段名不变类型换、desktop/mobile 2 处方法名改 rollbackToMessage、3 个 core-test 消费文件与 2 个共享 helper 改道（§5.2/§10-⑤）。备选：保留 session-fs 壳（违规则三）。建议 采纳退役方案。
**Q15（新）composer-draft 形参类型三选一**：(a) logic 本地结构化类型 `AnnotateDraftChipsSource`（本方案，三约束同时满足）；(b) core barrel type 豁免进 Q4 面；(c) 规则十开口子允许 logic 深引本域 port。建议 (a)。
**Q16（新）mobile annotate-draft 服务端口扩为 10 成员（增 chips/union/resetForTests）**——7 成员接不住 projectComposerStatus 的 chips 与 composer-draft 形参 union。建议 扩齐 10 成员（impl 对 repo 逐字委托，零逻辑成本；跨域类型经 service-set 根枢纽）。
**Q17（新）registry-rows.test.ts 三处改造**（STUB_ENTRY_NAMES +3 键、uiPref mock 改拦构造、(a) 档 Object.keys 断言改原型链成员判据）——测试语义保持原意图（产出可用对象 + 阴性对照），不属削测试。建议 采纳。
**Q18（新）PersistentState 落位统一形态**：补独立转引 port 文件（与 #2/#3 同款）vs 维持现状 barrel 直转出（已合字面）。建议 补 port 文件统一形态。
**Q19（新）connectionManager/mcpOAuth 端口落位形态**（转引 port 文件，随 Q2 执行；R4 判据增列）。建议 采纳。
**Q20（新）CloudSyncProgressLog 与 LogSinkMobile 域内部件维持对象表形态**（规则六字面=登记行与 createXxx 工厂，不涉此二者）。建议 维持；若负责人要求「impl 目录内零 export const」则同批类化（+2 文件小改）。
**Q21（新）G1 双形态口径**：api/service impl 顶层别名导出，RHS 裸标识符与 `B.c` 成员访问都禁（§1 拍板；impl 范围内无 nm-style §4.1 的合法豁免例，二者都是名字污染）。建议 双形态都禁。
**Q22（新）createFileAgentDefinitionRepository：删成员 + createRegistry 内联构造（本方案）vs 与 createRunner 同款端口化保留成员？** 建议删成员——返回的是 repo 实现类、无 apps 消费、内部唯一消费点内联即可；端口化只对「服务」有意义。
**Q23（新）runtime.sessionFs 字段名保持（类型换 MessageRollbackService）vs 改名 messageRollback？** 建议保持字段名——两端 runtime 契约、mobile registry 行 pick、desktop handler 引用点零改动，desktop runtime.test 字段断言不受影响；字段语义（会话文件回滚）仍成立。

---

## 14. 行为不变红线

- 压缩执行链顺序与 `Compaction.run` 两参签名不变；desktop handler 零逻辑改动。
- MCP：首读失败空镜像降级、写成功镜像必新、装配与 run 同读一份、reload 手动重读。
- annotate 草稿：进程级单例跨代保留；mobile `annotateDraft` 行名与消费面不变。
- 取消双工厂并存：createAbortRegistry（裸键）与 createAgentAbortRegistry（agent: 键）语义不同不互替。
- tokenizer 家族注册 mount 时机与 approximation 恒可用不变。
- 工厂入参签名不动。
- 测试不许削弱：快照/契约只随搬家重建；`create-message-service-direct.test.ts` 保留；registry-rows (a) 档断言改写保持「产出可用对象」意图（§9.1）；helper 字段名 sessionFs 保留只换类型与方法名。

## 15. 复核记录（第一轮，v1 撰写时）

见 v1/v2 保留记录：三份底账关键条目复核（文件与 grep 清单同 v2 §15）。

## 16. 复核记录（第二轮，v2 审查响应时）

见 v2 §16：createMessage/createRunner/createRollback 消费、runtime 三条目缺失、annotate 端口 10 成员、SERVICE_ROW_NAMES、UI type 引用、shared/agent、renderer ChatPresentationService、createAbortRegistry 4 测试文件、bootstrap :57/:347、createPromptUsage 零参、PersistentPreferences.getPreference:38、VfsManager 9 行 8 文件、mobile 测试值引 8 文件。

## 17. v1 → v2 修订记录

见 v2 §17（17 条），其要点已被 v3 正文吸收；其中被 v3 进一步修正的条目：数字 21→20、MIGRATION_DEBT :309 改路径→删键、createIoService 平移→转引、createFileAgentDefinitionRepository 证据更正、composer-draft 9→10 调用点。

## 18. v2 → v3 修订记录（第三轮审查响应）

1. **§5.2/§10**：壳名消费者测试（session.agent-config、create-message-service-direct）改判「零改动」；新增被删管理器直构测试批 11 处（7+4 文件，含 checkpoint-db.ts:83/:46）。
2. **§5.2/§10**：session-fs 退役补 3 个 core-test 消费文件与 2 个共享 helper 改道（novel-master.ts:17-18/:33/:88、checkpoint-db.ts:20/:23/:49/:95、rollback-optimistic-lock:6/:74/:126）+ 包出口快照行。
3. **§7**：createIoService 改「端口文件转引 repo 真源 + vfs/index.ts:20-25 改指」（平移撞 R4）。
4. **§4.3-3**：composer-draft 调用点 9→10（补 useChatComposerController.ts:448）；形参类型改为本地结构化类型 `AnnotateDraftChipsSource`（解三约束顶死）。
5. **§4.3-2**：mobile annotate-draft 服务端口扩 10 成员；service-set.port.ts 增转出该类型（规则十二①根枢纽）。
6. **数字修正**：impl 39→20（21 删除/迁出）；§2.1/§5.4/§12-R3 三处统一；§5.4 拆解式改 18 存量 + 2 新增。
7. **§9.1-G1/§1/R1**：G1 双形态口径统一（裸标识符 + `B.c` 都红）。
8. **§9.1-G5 附注/§10-⑫**：registry-rows 三处联动（STUB_ENTRY_NAMES +3、uiPref mock 改拦构造、(a) 档断言改原型链判据）。
9. **§9.2**：MIGRATION_DEBT :309 处置「改路径」→「删键」。
10. **§7**：createFileAgentDefinitionRepository 证据更正（createRegistry :61 消费 1 处），删成员时内联构造为必改项；连带说明 vfs 行 8 处计数口径。
11. **§6**：补 #12 PersistentState、#13 connectionManager、#14 mcpOAuth 三行（v2 缺）；R4 判据增 vfs-io 转引存在性检查。
12. **§5.3-③**：desktop messages.ts 移出零改动清单（annotateDraftService 不变但 :244 方法名改），零改动 5 + 修改 1 + 改道 12；renderer 清单 5→8 文件（补 rollback-annotate-restore.ts:49）；A2 行指针改指 §5.3-③ shared 转出。
13. **§5.2-J/§10-④**：render-prompt 测试批 12→13 文件并单列。
14. **§10**：补 desktop main 测试批 5 文件、mcp-config-store.test.ts:20（buildMcpSlice import）与 :19（SecretStore 改道）。
15. **§2.2/§8**：mobile 形态数字修正（38 函数/37 文件 + 2 class + 5 const = 44）；CloudSyncProgressLog/LogSinkMobile 维持对象表（Q20）。
16. **§13**：裁决扩为 23 条（Q14-Q23 新增）。

## 19. 中等项处置对照表（第三轮 15 条，逐条；本轮无不采纳项）

| 审查中等项 | 处置 |
|---|---|
| 1 impl 总数三处矛盾（19 vs 21） | 采纳：统一 20（18 存量 + 2 新增），三处对齐；审查「19」漏计 message-rollback.service.ts 新文件，§5.4 拆解式已写明 |
| 2 MIGRATION_DEBT :309 应删键 | 采纳：删键（组件迁出扫描面，dangling 键即红；与 :300 同款） |
| 3 createFileAgentDefinitionRepository 证据错误 | 采纳：createRegistry :61 消费 1 处实证，删成员时内联构造必改；:50 VfsManager 构造随之消失（vfs 行计数口径已注明） |
| 4 §6 缺 PersistentState 行 | 采纳：补 #12 行（Q18） |
| 5 mcp-config-store.test.ts:20 McpRuntimeFactory 悬空 | 采纳：buildMcpSlice 命名导出，测试改 import bootstrap（§10-⑪）；:19 SecretStore 随 §6-6 改道一并列入 |
| 6 mobile annotate-draft port 7 成员不够 | 采纳：扩 10 成员 + service-set 根枢纽转出（§4.3-2） |
| 7 registry-rows 三处联动 | 采纳：§9.1-G5 附注 + §10-⑫（STUB_ENTRY_NAMES、uiPref mock、(a) 档断言） |
| 8 desktop messages.ts 双清单矛盾 | 采纳：移出零改动，单列修改行（§5.3-③） |
| 9 renderer 清单缺 rollback-annotate-restore.ts:49 + A2 指错节 | 采纳：renderer 8 文件全列；A2 指针改 §5.3-③ |
| 10 G1 双形态口径矛盾 | 采纳：统一双形态都红（§1/G1/R1 三处一致），升 Q21 确认 |
| 11/阻断 4 composer-draft 10 调用点 | 采纳：§4.3-3 全列 10 处（:448 补列） |
| 12 Q2 与 §6 表/判据不闭环 | 采纳：§6 补 #13/#14 行 + R4 判据增列（Q19） |
| 13 §10 第二组缺大批测试 | 采纳：审查实测计数全量入表（validate-agent-definition 5 等，本会话抽样复核 5/6/5/6 一致），run-compaction 6、token-counter 5（含守卫测试）单列 |
| 14 desktop main 测试批漏列 | 采纳：§10-⑯ 五文件全列（本会话 ls 实证一致） |
| 15 mobile 形态数字与两常量对象无处置 | 采纳：数字修正（44 = 37 文件 38 函数 + 2 class + 5 const）；CloudSyncProgressLog/LogSinkMobile 维持对象表（Q20 确认） |

## 20. 主代理终审修订（第四轮未再审；本节优先于正文冲突处）

三轮审查用尽时，剩余阻断项同出一个根因：**被删除面的消费者台账不全**。以下为按审查证据逐条核实后的强制修订，执行时以本节为准。

### 20.1 session-fs 域退役（原 §5.2 session-fs 行、§10-⑤、Q14、Q23）

- **方法名不改**：`rollbackFilesToMessage` 升为回滚服务的成员后保留原名，不做 `rollbackToMessage` 改名。理由：核心包测试里有 78 处调用、分布在 14 个测试文件（实跑 `grep -rho "rollbackFilesToMessage" packages/core/test --include=*.ts`），改名只产生与行为无关的改动面。正文「两端 2 处方法名改 rollbackToMessage」作废，调用点只换类型。
- **必须列入改动的两个生产装配点**（原文遗漏，照原文执行会删掉 `runtime.sessionFs` 的唯一供给点）：
  - `apps/desktop/src/main/runtime/create-desktop-runtime.ts:192`：`sessionFs: SessionFsServiceFactory.create({ conn })`
  - `apps/mobile/src/bootstrap/create-mobile-runtime.ts:175-178`：`SessionFsServiceFactory.create({conn}, { yieldFn: messageParseYield, ...(__DEV__ ? { probe: MobileRuntimeFactory.mobileRollbackProbe } : {}) })`——第二参的 16ms 让步与开发期探针是「行为不变」的承载物，升服务后必须原样透传到新构造。
- **核心包测试 14 个文件**的构造方式改道（两个 helper 里没有方法调用，只有构造）：`helpers/novel-master.ts:88`、`helpers/checkpoint-db.ts:95` 只换构造；直接调用 `rollbackFilesToMessage` 的 13 个测试文件（`session-fs/rollback-to-message.test.ts`、`rollback.test.ts`、`rollback-unified.test.ts`、`rollback-degraded.test.ts`、`rollback-restore-deleted-entry.test.ts`、`rollback-revision-backfill.test.ts`、`rollback-backfill-baseline.test.ts`、`rollback-empty-target-guard.test.ts`、`rollback-execution-redesign.test.ts`、`rollback-version-short-circuit.test.ts`、`backfill-cursor.test.ts`、`performance.test.ts`、`prompt-token-invalidation.test.ts`）只换构造与类型，断言逐字保留。以 grep 结果为准，不以本清单为上限。
- `packages/core/test/session-fs/rollback-to-message.test.ts` 随域目录退役搬到回滚服务所在的测试目录，不删；`api/common/errors/guards.ts` 的 `isSessionFsError` 保留在原处（多文件断言在用），不随域删除。
- Q14、Q23 按建议执行：回滚升为真服务（端口与实现进服务层），`SessionFsService` 端口、工厂、域目录删除；`runtime.sessionFs` 字段名保持、只换类型。
- `AgentAbortRegistry` 真源平移后，补列 3 处按路径直引的改道：`packages/core/src/api/service/agent/port/agent-turn.port.ts:18`、`packages/core/test/service/agent/run-agent-turn-abort-registry.test.ts:34`、`packages/core/test/service/agent/subsession-workspace-isolation.test.ts:42`；`api/model/abort/index.ts:12-13` 两行转出一并处置。

### 20.2 规则一改法的同名相撞（原 §3 改法第 1 条）

核心包端口实名是 `AnnotateDraftService`（`api/service/chat/port/annotate-draft.port.ts:21`），`AnnotateDraftServicePort` 在核心包不存在。核心包侧新类用 `import type { AnnotateDraftService as AnnotateDraftServicePort }` 别名，不改端口名（`composer-draft` 的本地方案依赖端口实名）。

### 20.3 手机端 annotate-draft 改类牵连的测试（原 §4.3-3、§10-⑦「零改动」作废）

7 个组件树测试用 `fakeServices('annotateDraft', require('../src/lib/service/chat/impl/annotate-draft.service').AnnotateDraftService)` 填槽，改类后拿到的是类不是实例，必须改成填实例：`annotate-recogito-preview.test.tsx:23`、`chat-conversation-panel.integration.test.tsx:214`、`chat-tab-screen.integration.test.tsx:376`、`composer-fullscreen.test.tsx:308`、`file-markdown-preview-annotate.test.tsx:21`、`use-chat-composer-controller.test.tsx:102`、`use-chat-tab-message-actions-rollback.test.ts:46`。`FileMarkdownPreview.test.tsx` 未填槽，按 §10-⑬ 补替身。端口扩为 10 成员按 Q16 执行，但 **`resetForTests` 不得进对外端口**（此前已认定测试方法混进端口是直接导出的恶果）。

### 20.4 规则三的退役台账必须按路径点名（原 §9.1-G4）

G4 是规则三唯一的机械判据，台账不得用「§5.2 列名的文件」这种口径。待亡文件逐个写绝对路径，至少包含：`internal/domain/manager/chat/{message,session}.manager.ts`、`usage-stats.manager.ts`、`skills/skills.manager.ts`、`workplace/workplace.manager.ts`、`chat/chat-annotate-draft-store.manager.ts`、`persistent-preferences` 的工厂文件、`vfs.manager.ts`、`run-compaction.manager.ts`、maintenance 三件、`compile-smart-sort-rule.ts`、`prompt-assembler.manager.ts`，以及被吸收的零件 `read-user-vfs-save-baseline.manager.ts`、`vfs-entry-ops.ts`、`rename-mcp-server.manager.ts`、`prompt-preview-turns.ts`。合并做一半、管理器留作死码，G4 必须红。

### 20.5 改道清单更正

- 手机端界面与逻辑层值引用改道是 **15 个文件**（原写 14，漏 `composer-at-path.ts:4`）；补 `apps/mobile/src/components/chat/ToolCallCard.tsx:7` 的死转出 `ChatPresentationService`（随服务删除一并去掉）。
- 桌面端：`handlers/db-maintenance.ts` 不在改道清单（它引的是本地同名服务）；必改符号名的渲染层文件是 6 个（原写 8）；`handlers/compaction.ts:28/:100` 与手机端 `manual-compaction.service.ts:62` 是符号与成员名双改，不是「仅改说明符」。
- `user-vfs-turn.service.test.ts:18/:59` 直接构造 `DefaultMessageService`，并入 §10-① 认领。
- §10-④ 的「实测计数」多处虚高，执行以 grep 为准，不以表内数字为上限。
- §12-R2 的「12 个符号」不可复现，判据改用 G3b 的 grep 本身；G3a/G3b 扫描排除注释行（`cloud-sync-coordinator.ts:176`、`chat-prompt-tokens.service.ts:36` 两处注释含路径字样）。§6 AbortRegistry 行里 2 个 impl 文件改经本域端口文件转出，不改引服务出口。
- 新增的 `buildMcpSlice` 按 Q8 退役；若保留则必须带 keep-bare 注记并进基线。
- §6 #13 转出行号是 `api/service/mcp/index.ts:11`；§6 #5 行内混入的「новый」删掉。

### 20.6 裁决汇总（审查员提问，按已拍板规则可自答的部分）

Q3 合法（依赖在端口声明，不算回填）；Q8 退役；Q9 守卫取严格；Q14/Q16/Q18/Q19/Q21/Q22/Q23 按各自建议执行（Q16 受 20.3 的 `resetForTests` 限制）；Q20 维持对象表。Q1、Q2、Q4、Q5、Q6、Q7、Q10、Q11、Q12、Q13、Q15、Q17 留待负责人过目，不阻塞开工。
