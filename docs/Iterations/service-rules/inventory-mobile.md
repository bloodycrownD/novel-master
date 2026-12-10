# 摸底：手机端 apps/mobile/src 服务与仓储现状

调研基线：worktree `D:/worktree/di`，分支 `plan/service-rules`，HEAD = `366b9bc3b`（与主线合并提交同码）。只读调研，未改任何源码。所有结论都来自本次实际读过的文件与跑过的检索，未查到的如实标注。

本文口径说明：**「值引用」= import 子句里不带 `type` 前缀的具名导入（运行时真引入符号）**；`import type {...}` 整句与子句内 `type X` 都算 type 引用，不计入值引用。多行 import 已用脚本按整子句解析（脚本按字节读文件，未改换行符）。

---

## 0. 规模与既有数字核对

| 项 | 既有口径 | 实测 | 命令/证据 |
|---|---|---|---|
| 手机端服务实现文件数 | 44 | **44**（`lib/service/*/impl/*.ts`；其中 `*.service.ts` 39 个） | `find apps/mobile/src/lib/service -path "*/impl/*.ts" \| wc -l` → 44；`-name "*.service.ts"` → 39 |
| 直接引用核心包服务的实现文件 | 14（chat 5、vfs 2、storage 2、mcp 2、projects/cloud-sync/agents 各 1） | **值引用 13 个文件**；把 `chat-prompt-tokens.service.ts:30` 的 inline `type PromptUsageService`（值子句内 type 前缀成员）也计入则是 14，分桶与口径完全对上（chat 5 / vfs 2 / storage 2 / mcp 2 / projects 1 / cloud-sync 1 / agents 1）。纯 `import type` 子句的 `vfs-repository.service.ts:10` 不计 | 本文 §1 扫描（`scan-core-service-imports.mjs` 整子句解析） |
| 核心包服务别名导出（`export const X = y.z;`） | 批注草稿 1 个（core 侧） | core 侧确认 1 个：`packages/core/src/api/service/chat/impl/annotate-draft.service.ts:16`（`export const annotateDraftService: AnnotateDraftService = chatAnnotateDraftStore;`）；**手机端 `lib/service` 该形态为 0**（`grep -rnE "^export const [A-Za-z_]* *(:[^=]+)?= *[a-z][A-Za-z0-9_]*\." apps/mobile/src/lib/service` 无命中） | grep 实测 |
| 手机端 8 个仓储实现包装核心包服务 | 2~3 个 | **直接值引 core 服务符号的仓储实现只有 1 个**（`vfs.repository.ts` 引 `VfsParts`+`WorkplaceOpsService`）；另 `vfs-io.repository.ts:14` 有一处 `VfsParts` **死 import**（import 后全文件无使用点，grep 实证）；经 deps 注入包装 core 服务的还有 project / session / vfs-io / ui-pref 四个（详 §2） | grep + 通读 8 文件 |
| 两端源码引用 core internal 路径 | 0 | **手机端 `src` 与 `test-utils` 引 `@novel-master/core` internal 子路径为 0**。注意：`apps/mobile/test-utils/core-shim.ts:14-69` 用**相对路径**直连 `packages/core/dist/internal/...` 深文件（如 `:15` vfs-zip-build、`:37` resolve-agent-tools、`:63` create-mcp-connection-manager）——不是包名 import specifier，但 core 内部文件搬动会打到它 | grep `core/internal\|@novel-master/core.*/internal`（排除 dist 路径形态）无命中 |

---

## 1. lib/service 直接值引用核心包服务的实现文件（13 个）

域归属按手机端目录计。每个文件列出：引用符号、每个使用点、该域仓储现状。核心包符号的状态性都已在 core 源码核实（见每行标注）。

### chat 域（4 个值引用 + 1 个 inline type）

**① `apps/mobile/src/lib/service/chat/impl/annotate-draft.service.ts`**
- 引用：`annotateDraftService`（`annotate-draft.service.ts:10`，from `@novel-master/core/service/chat`）。core 侧形态：**有状态单例的别名导出**——`export const annotateDraftService: AnnotateDraftService = chatAnnotateDraftStore`（core `api/service/chat/impl/annotate-draft.service.ts:16`；状态与 listeners 住 `chatAnnotateDraftStore` 管理器，文件头 6-8 行自述「bySession 状态与 listeners」）。
- 用法：本文件 `export const AnnotateDraftService` 的 7 个成员**全部单行同参转手**（mobile `annotate-draft.service.ts:17-23`）：list / subscribe / has / add / update / remove / clear。文件头 13-15 行自认 nm-style PASS_THROUGH 形态、按「跨层唯一入口薄门面」保留。
- 形态特殊点：这不是工厂产物，是 **export const 常量对象**，登记表走常量行 `annotateDraft: () => AnnotateDraftService`（`registry.ts:175`）。
- 域仓储：chat 域无「annotate 草稿」仓储。mobile 仓储层现有 8 个里没有能承接它的；按规则二它该由手机端仓储包装（消费方界面/hooks 只到 service 层）。

**② `apps/mobile/src/lib/service/chat/impl/manual-compaction.service.ts`**
- 引用：`DefaultCompactionRunService`（`:15`，from `@novel-master/core/service/compaction-conditions`）。core 侧形态：**无状态 const 对象**（`api/service/compaction-conditions/impl/run-compaction.service.ts:31`，文件内无模块级 `let`/`new`；即拍板分支里点名的 RunCompaction，已核实无状态）。
- 用法：唯一使用点 `run` 方法体内 `await DefaultCompactionRunService.runCompaction(compactionDeps, compactionOptions)`（`:62`），`trigger` 硬写 `'manual'`（`:61` 注释明确：将来接自动压缩必须先加透传参数）。该方法其余部分是手机端自己的编排：AbortScope 登记/反注册（`:33`、`:72-73`）、checkpoint 分段弃权（`:39-53`）、UI 尾巴 hooks（`:94-113`）——有自身逻辑，不是全转手。
- 域仓储：无。

**③ `apps/mobile/src/lib/service/chat/impl/prompt-preview.service.ts`**
- 引用：`agentRulesService`（`:5`）、`PromptService`（`:7`）。core 侧形态：`agentRulesService = new DefaultAgentRulesService()`（core `api/service/agent/impl/agent-parts.service.ts:53`）——类实例单例，但 `DefaultAgentRulesService` 无字段、每方法都是零件转调（core 同文件 29-51 行），属**规则三的类形态壳**；`PromptService` 是无状态 const 对象（core `api/service/prompt/impl/prompt.service.ts:25`）。
- 用法：
  - 模块级私有函数 `budget`：`agentRulesService.resolveToolRegistry(definition)`（`:25`），判技能工具是否在注册表里；
  - `buildRealTurns`：`agentRulesService.resolveForProject({state, agentRegistry, sessions}, projectId, sessionId)`（`:49`）；`PromptService.resolvePreviewThinkingContext(thinkingContext)`（`:75`）；`ThinkingContext.applyForLlm(...)`（`:80`，core/common）；`PromptService.previewTurns(layout, previewCtx, {...})`（`:87`）。
- 域仓储：无。

**④ `apps/mobile/src/lib/service/chat/impl/session-prompt-input.service.ts`**
- 引用：`agentRulesService`（`:8`）、`PromptAssemble` + `PromptService`（`:9`）、`WorkplaceOpsService`（`:11`）。core 侧形态：`PromptAssemble` 无状态 const 对象（core `api/service/prompt/impl/prompt-assemble.service.ts:13`，拍板分支点名的 PromptAssemble）；`WorkplaceOpsService` 无状态 const 对象（core `api/service/workplace/impl/workplace-ops.service.ts:24`）。
- 用法（全在唯一方法 `build` 内）：
  - `agentRulesService.resolveForProject(...)`（`:31`，definition 未预传时的解析链）；
  - `WorkplaceOpsService.assembleDisplay(sessionId, workplaceContext, stopOptions)`（`:57`，workplace 段组装）；
  - `PromptAssemble.assemble(visibleMessages, prepareRuntime)`（`:81`，S0 prepare）；
  - `PromptService.llmInput(resolved.prompts, ctx)`（`:94`）。
- 其余是手机端自身逻辑：shouldBail 分段弃权（`:23-47`）、可见消息分片读（`:42-46`）。
- 域仓储：无。

**⑤（inline type，不属值引用但为对上「14」口径列出）`apps/mobile/src/lib/service/chat/impl/chat-prompt-tokens.service.ts`**
- `import {type PromptUsageService} from '@novel-master/core/service/tokenizer'`（`:30`，仅类型位）；真正运行时引入的是 `createPromptUsage`（from `@novel-master/core/factory`，`:31`）——工厂不是服务，不在本清单。

### vfs 域（2 个）

**⑥ `apps/mobile/src/lib/service/vfs/impl/user-vfs-turn.service.ts`**
- 引用：`VfsParts`（`:8`，from `@novel-master/core/service/vfs`）。core 侧形态：无状态 const 对象（core `api/service/vfs/impl/vfs-parts.service.ts:16`，拍板分支点名的 VfsParts）。
- 用法：唯一使用点 `sessionSaveFile`：`VfsParts.readUserVfsSaveBaseline(deps.vfs(), path)`（`:72`）。其余四口方法经 `deps.userVfsTurn`（core `UserVfsTurnService`，经登记表条目注入而非 import——`user-vfs-turn.service.ts:51/58/65/75`）。
- 域仓储：有。`vfsRepo`（VfsPort，`createVfsRepository`）包装 core `VfsParts`、`WorkplaceOpsService`（值引）与 `deps.vfs()`；`vfsIoRepo` 包装 core `VfsIoService`（详 §2⑦⑧）。本服务与仓储**平行引用同一批 core 零件**（本文件引 VfsParts，仓储也引 VfsParts）。

**⑦ `apps/mobile/src/lib/service/vfs/impl/vfs-entry.service.ts`**
- 引用：`VfsParts`（`:10`）。
- 用法：唯一使用点 `renameEntry` 非会话分支：`VfsParts.moveEntry(deps.vfs(), oldPath, newPath)`（`:32`）。会话分支走 `deps.userVfsTurnManager`（`:29`）；`deleteEntry`/`createFile`/`createDirectory` 走 `deps.vfsRepo`（手机端仓储，`:62`、`:72`、`:82`）；规则迁移走 `deps.workplace(rootPath)`（core WorkplaceService 条目，`:38`、`:58`、`:87`、`:96`、`:109`）。
- 域仓储：同上（vfsRepo / vfsIoRepo）。本文件是「服务走仓储」形态已落地的样本：delete/create 一族已收进 vfsRepo，只有 rename 的非会话分支还直呼 core 零件。

### storage 域（2 个）

**⑧ `apps/mobile/src/lib/service/storage/impl/db-backup.service.ts`**
- 引用：`MaintenanceService`（`:15`，from `@novel-master/core/service/maintenance`）。core 侧形态：无状态 const 对象（core `api/service/maintenance/impl/maintenance.service.ts:20`，方法全部收 conn/路径参数）。
- 用法：
  - `exportToPath`：`MaintenanceService.exportBackup(deps.conn, destPath, {checkpointDatabase, resolveDbPath, copyFile}, checkpoint)`（`:55`，mobile 注入 blobFs.cp 与移动端 checkpoint）；
  - `importFromPath`：`MaintenanceService.readProviderSnapshot(liveConn)`（`:97`）与 `MaintenanceService.importBackup(restoreConn, providerSnapshot)`（`:126`，导入后恢复服务商三表）。
  - 其余（路径校验、bak 回滚、`-wal`/`-shm` 清理、busy 计数）是手机端自身逻辑。
- 域仓储：storage 域的 `fileIoRepo`/`documentIoRepo` 是平台 IO 仓储，不包装 core 服务。

**⑨ `apps/mobile/src/lib/service/storage/impl/storage.service.ts`**
- 引用：`MaintenanceService`（`:12`）。
- 用法：`getStats` 内 `MaintenanceService.storageStats(deps.conn)`（`:45`）；`run` 内 `MaintenanceService.runMaintenance(deps.conn)`（`:74`）。其余是 Agent 运行守卫（`agentActivity.isActive()`，`:42`、`:60`）与取消 scope 编排。
- 域仓储：无（同上）。

### mcp 域（2 个）

**⑩ `apps/mobile/src/lib/service/mcp/impl/mcp.service.ts`**
- 引用：`DefaultMcpConfigService`（`:24`，from `@novel-master/core/service/mcp`）。core 侧形态：无状态 const 对象（core `api/service/mcp/impl/mcp-config.service.ts:15`，拍板分支点名的 McpConfig，已核实无状态——文件内无模块级 `let`/`new`）。
- 用法（全在返回对象的 `config` 成员与 `oauth.authorized`）：
  - `config.isValidId` → `DefaultMcpConfigService.isValidId(id)`（`:106`）；
  - `config.normalizeServerConfig` → `DefaultMcpConfigService.normalizeServerConfig(input)`（`:107`）；
  - `config.buildSecretRef` → `DefaultMcpConfigService.buildSecretRef(kind, serverId)`（`:108`）；
  - `oauth.authorized` → `DefaultMcpConfigService.buildSecretRef('oauth', serverId)`（`:156`）。
  - 其余成员薄委托 `deps.coreMcp`（core McpRuntimeSlice，经登记表条目注入，`:80-94`、`:116`）。
- 域仓储：无。

**⑪ `apps/mobile/src/lib/service/mcp/impl/mcp-runtime.service.ts`**
- 引用：`DefaultMcpConfigService`（`:25`）。core 侧工厂：`McpConfigStoreFactory` / `McpConnectionManagerFactory` / `McpOAuthFactory`（`:24`，from `@novel-master/core/factory`——工厂非服务）。
- 用法：唯一使用点 `rename`：`DefaultMcpConfigService.renameServer({configStore: store}, serverId, config, afterRename)`（`:105`，换 ID 编排转手 core）。写路径 `persistThrough`（`:80-91`）是手机端自有逻辑（落库后刷镜像 + invalidate）。
- 本文件形态：`export const McpRuntimeFactory = {create}`（`:31`），由 bootstrap 经 runtime 装配消费（非登记行——runtime.mcp 条目在 `create-mobile-runtime` 装配）。
- 域仓储：无。

### projects 域（1 个）

**⑫ `apps/mobile/src/lib/service/projects/impl/project-composer-status.service.ts`**
- 引用：`annotateDraftService`（`:9`）。core 侧形态：有状态单例别名导出（同 ①）。
- 用法：`forSession` → `annotateDraftService.chips(sessionId)`（`:17`）。另两方法 `refreshAfterSessionKkvCleared` / `refreshAfterFloorOrCompaction` 不碰 core（走 mobile `ChatComposerDraft`，`:26`、`:37-39`）。
- 形态特殊点：**export const 常量对象**（`:14`），登记表常量行 `projectComposerStatus: () => ProjectComposerStatusService`（`registry.ts:191`）。
- 域仓储：projects 域有 `projectRepo`（包装 core ProjectService/SessionService，§2④），但它包不了 annotate 草稿；本服务引用的 core 符号与 projectRepo 无交集。

### cloud-sync 域（1 个）

**⑬ `apps/mobile/src/lib/service/cloud-sync/impl/cloud-sync-coordinator.ts`**
- 引用：`cloudSyncService`（`:9`）。core 侧形态：`new DefaultCloudSyncService()` 单例（core `api/service/cloud-sync/impl/cloud-sync.service.ts:32`）；类本身无自有状态（`syncNow` 现造协调器，core 同文件 22-29 行）。
- 用法（在 `createCloudSyncFlow(deps)` 工厂闭包内，`:54`）：
  - `readRemoteRev`：`cloudSyncService.remotePaths.statusKey(pathPrefix)`（`:76`）；
  - `pull`：`cloudSyncService.syncNow({kind: 'pull', deps, options})`（`:349`）；
  - `push`：`cloudSyncService.syncNow({kind: 'push', ...})`（`:484`）。
  - 其余大量是手机端自身逻辑：S3 客户端装配（`:106-115`）、sha256 分块（`:128-153`）、busy 互斥与重建窗口（`:302-443`）。
- 域仓储：无。配置存取在同文件族 `createCloudSyncConfigStore`（`cloud-sync-config.service.ts:45`，直读 KKV/SKSP）。

### agents 域（1 个）

**⑭ `apps/mobile/src/lib/service/agents/impl/agents.service.ts`**
- 引用：`agentRulesService`（`:10`）。core 侧形态：规则三类形态壳单例（同 ③）。
- 用法：`currentDisplayLabel` → `agentRulesService.resolveCurrentId({state, agentRegistry, sessions})`（`:112`）；`importYaml` → `agentRulesService.validateDefinition(def, {registeredToolNames})`（`:155`）。其余方法用 `deps.agentRegistry`/`deps.state`/`deps.sessions`（core 服务对象经条目注入）与 core/common 纯零件（`AgentYamlCodec`、`BuiltinToolProbe`，`:9`）。
- 域仓储：agents 域无手机端仓储。

### 小结（规则二视角）

13 个值引用文件里，「包装 core 服务」动作真正成立的是 ①⑫（annotate 草稿薄委托，有状态单例）与 ⑥⑦ 的 VfsParts 两个单点调用；其余引用是把 core 无状态零件当库函数直接调（组装逻辑在 mobile 侧自有）。chat / agents / mcp / cloud-sync / storage 五个域**没有任何手机端仓储**，凡走「服务→仓储→core」改造需要先建仓储；vfs / projects 域仓储已存在（§2）。

---

## 2. lib/repository 全部功能目录与文件（8 个仓储）

目录形态统一 `<功能>/port/`（契约）+ `<功能>/impl/`（实现）。逐个列：

| # | 目录 / 实现文件 | 行名 | 包装的 core 符号 | 日志 / 结果封装 |
|---|---|---|---|---|
| ① | `appearance-pref/impl/appearance-pref.repository.ts`（`createAppearancePrefRepository`，`:15`） | appearancePref | **无 core 服务**；包装同层 `uiPref` 仓储行（deps.uiPref，`:17`、`:23`） | write 私有 helper 统一 try/catch 收进 `Result.err`（`:20-27`）；无日志 |
| ② | `document-io/impl/document-io.repository.ts`（`export const DocumentIo`，`:68`；另有 `DocumentPick` 常量 `:40`） | documentIoRepo | **无 core 服务**；包装 `@react-native-documents/picker`（`:13`）与同层 `RnFileIo` | 有日志：`LogFactory.create('vfs.import')`（`:22`），`pickAndReadFileWithMeta` 读字节打点 `log.info`（`:157`）；throw 通道（文件头 7-8 行约定），取消归一 'cancelled' |
| ③ | `file-io/impl/rn-file-io.repository.ts`（`export const RnFileIo`，`:13`） | fileIoRepo | **无 core 服务**；包装 `react-native-blob-util`（`:8`） | 无日志；blobFs 缺槽 throw AppError（`:47-49`），其余纯函数 |
| ④ | `project/impl/project.repository.ts`（`createProjectRepository`，`:14`） | projectRepo | **core `ProjectService` + `SessionService`**——deps 注入（`deps: {projects: ProjectService; sessions: SessionReader}`，`:14`；类型 import 在 `:2`）。9 个成员全部单行同参转发（`:16-25`） | 无日志、无结果封装（Result 原样透传） |
| ⑤ | `session/impl/session.repository.ts`（`createSessionRepository`，`:9`） | sessionRepo | **core `SessionService`**——deps 注入（`:9`；类型 import `:2`）。6 个成员全部单行同参转发（`:11-19`） | 无日志、无结果封装 |
| ⑥ | `ui-pref/impl/ui-pref.repository.ts`（`export const UiPrefRepository`，`:15`；静态工厂 `.create(kkv)` `:23`） | uiPref | **core `KkvService`**——`create(kkv: KkvService)` 入参注入（`:23`；类型 import `:8`） | 有日志：`AppLog.create('ui-pref')`（`:13`），`writeBoolPref` 失败 `log.warn`（`:66`）；结果封装：KKV_NOT_FOUND 归一默认值/undefined（`:30-33`）、布尔/枚举回退（`:41-59`） |
| ⑦ | `vfs-io/impl/vfs-io.repository.ts`（`createVfsIoRepository`，`:99`） | vfsIoRepo | **core `VfsIoService`**——deps 注入 `deps.vfsIo()`（`:172`、`:182-184`）。另有 `VfsParts` **死 import**（`:14`，全文件无使用点——grep 实证，仅 import 行命中）。picker/另存为走同层 `DocumentIo`/`RnFileIo`（`:16`、`:19`） | 无日志；结果封装：DocumentIo 的 throw 统一解包成 `Result.err`（`:157-163`，文件头 7-8 行自述「repository 是 hook 的错误边界」）；zip 归档预检 `VfsZipArchive.assert`（`:153`、`:188`） |
| ⑧ | `vfs/impl/vfs.repository.ts`（`createVfsRepository`，`:15`） | vfsRepo | **core `VfsParts`（值引，`:8`）+ core `WorkplaceOpsService`（值引，`:9`）+ core `VfsService`（deps 注入 `deps.vfs()`，`:25`）**。四个口：deleteEntry（`:22-28`，Result 接力）、createFile/createDirectory（`:32-39`、`:43-50`，**把 VfsParts 的 throw 收进 Result 的错误边界**）、refreshRuleSnapshot（`:54-59`，转调 `WorkplaceOpsService.refreshRuleSnapshot`） | 无日志；结果封装如上（throw→Result 边界） |

「2~3 个」口径的 reconcile：按**直接值引 core 服务**算只有 ⑧ 一个文件（外加 ⑦ 的死 import）；按**实际包装 core 服务**（含 deps 注入）算有 ④⑤⑥⑦⑧ 五个。既有口径的 2~3 介于两种数法之间，方案对账时建议直接用上面的逐文件清单。

---

## 3. 登记表 registry.ts 与 service-set.port.ts

`registry.ts` 行表共 **49 行 = 41 服务行 + 8 仓储行**（自述见 `registry.ts:148-152`、`service-set.port.ts:69-70`）。行体形态三类：**调创建函数**（`get => createXxx(get.pick(...))`）、**常量行**（`() => 常量`）、**静态工厂**（`Xxx.create(...)`）。另有 `agentTurn` 一行调 core 工厂。

### 41 服务行

| 行名 | 行体形态 | 行体（registry.ts 行号） | 状态性备注 |
|---|---|---|---|
| appearance | 调创建函数 | `createAppearanceService(get.pick('appearancePref'))`（`:155`） | 工厂闭包 |
| chatConfig | 调创建函数 | `:156` | 工厂闭包 |
| updates | 调创建函数 | `:157` | 工厂闭包 |
| storage | 调创建函数 | `:158` | 工厂闭包 |
| agents | 调创建函数 | `:159` | 工厂闭包 |
| cloudSync | 调创建函数 | `:160` | 工厂闭包 |
| usageStats | 调创建函数 | `:161`（pick `coreUsageStats`——撞名改名条目，`:78` RENAMED） | 工厂闭包 |
| smartSortRule | 调创建函数 | `:162`（pick `coreSmartSortRule`） | 工厂闭包 |
| providers | 调创建函数 | `:163`（pick `coreProviders`） | 工厂闭包 |
| search | 调创建函数 | `:164` | 工厂闭包 |
| mcp | 调创建函数 | `:165`（pick `coreMcp`） | 工厂闭包 |
| skills | 调创建函数（◆ 构造期绑定） | `createSkillsService({skills: get('coreSkills'), vfs: get('vfs'), vfsIo: get('vfsIo')(), vfsIoRepo, projects})`（`:167`） | 行体内 `get` 现取 |
| notifications | **常量行** | `() => AgentFinishedNotification`（`:168`） | **有状态**：模块级单例（service-set.port.ts:85 自述「带不能按 runtime 重建的模块状态」） |
| agentActivity | **常量行** | `() => agentActivity`（`:169`） | **有状态**：manager 模块级单例（lib/manager/agent-activity） |
| dbBackup | 调创建函数 | `:170` | 工厂闭包 |
| yamlDocumentManager | 调创建函数 | `createYamlDocumentManager(...)`（`:171`，mobile manager 工厂） | 工厂闭包 |
| chatMessages | 调创建函数 | `:173` | 工厂闭包 |
| chatSessionsApi | 调创建函数 | `:174` | 工厂闭包 |
| annotateDraft | **常量行** | `() => AnnotateDraftService`（`:175`） | 常量对象本身无状态，但**转手 core 有状态单例** annotateDraftService（§1①） |
| chatPromptTokens | 调创建函数 | `:178` | 工厂闭包 |
| promptUpgrade | 调创建函数 | `:179` | 工厂闭包 |
| chatTranscriptEngine | 调创建函数 | `:180` | 工厂闭包 |
| manualCompaction | 调创建函数 | `:181` | 工厂闭包 |
| messageRollback | 调创建函数 | `:182` | 工厂闭包 |
| promptPreview | 调创建函数 | `:183` | 工厂闭包 |
| sessionPromptInput | 调创建函数 | `:184` | 工厂闭包 |
| sessionLifecycle | 调创建函数（◆） | `createSessionLifecycle({...get.pick(...), forgetSession: 闭包})`（`:186`） | 构造期绑定行 |
| chatSessions | 调创建函数（◆） | `createSessionsService({...pick, activeSessionIds 等 5 个闭包})`（`:189`） | 构造期绑定行 |
| chatProjects | 调创建函数（◆） | `createProjectsService({...pick, forgetSession 闭包})`（`:190`） | 构造期绑定行 |
| projectComposerStatus | **常量行** | `() => ProjectComposerStatusService`（`:191`） | 常量对象无状态，转手 core 单例 chips（§1⑫） |
| scope | 调创建函数 | `:192` | 工厂闭包 |
| workplaceBlock | 调创建函数 | `:193` | 工厂闭包 |
| agentTurn | **调 core 工厂** | `AgentServiceFactory.createTurnService(lazySlice(get))`（`:197`；lazySlice `:142-146`，键映射 `:116-136`） | 无状态装配 |
| agentRun | 调创建函数 | `:199` | 工厂闭包 |
| files | 调创建函数 | `:201` | 工厂闭包 |
| fileHistory | 调创建函数 | `:202` | 工厂闭包 |
| vfsMarkdownPreview | 调创建函数 | `:203` | 工厂闭包 |
| vfsApi | 调创建函数 | `:205` | 工厂闭包 |
| vfsEntries | 调创建函数 | `:206` | 工厂闭包 |
| vfsList | 调创建函数 | `:207` | 工厂闭包 |
| userVfsTurnManager | 调创建函数 | `:208` | 工厂闭包 |

◆ 构造期绑定行登记 7 个：skills、uiPref、projectRepo、sessionRepo、chatSessions、chatProjects、sessionLifecycle（`registry.ts:148-152`）；其中 projectRepo/sessionRepo 自 W5 起行体换 pick 懒载体（`:212-214`），**真正攥本代快照的是 skills / uiPref / chatSessions / chatProjects / sessionLifecycle 五行**。

### 8 仓储行

| 行名 | 行体形态 | 行体（registry.ts 行号） | 状态性备注 |
|---|---|---|---|
| uiPref | **静态工厂**（◆） | `UiPrefRepository.create(get('kkv'))`（`:211`） | 每代新 store |
| projectRepo | 调创建函数 | `createProjectRepository(get.pick('projects','sessions'))`（`:213`） | 工厂闭包（W5 起 pick 懒载体） |
| sessionRepo | 调创建函数 | `createSessionRepository(get.pick('sessions'))`（`:214`） | 工厂闭包（同上） |
| vfsRepo | 调创建函数 | `createVfsRepository(get.pick('vfs','sessionKkv','workplace'))`（`:216`） | 工厂闭包 |
| vfsIoRepo | 调创建函数 | `createVfsIoRepository(get.pick('vfsIo'))`（`:217`） | 工厂闭包 |
| documentIoRepo | **常量行** | `() => DocumentIo`（`:218`） | **无状态**常量对象（平台 API 纯封装） |
| fileIoRepo | **常量行** | `() => RnFileIo`（`:219`） | **无状态**常量对象 |
| appearancePref | 调创建函数 | `createAppearancePrefRepository(get.pick('uiPref'))`（`:220`） | 工厂闭包 |

**无状态常量对象汇总**（行体直接是常量、对象自身无可变状态）：`DocumentIo`、`RnFileIo`（仓储侧）；`AnnotateDraftService`、`ProjectComposerStatusService`（服务侧常量行，无状态壳但背后是 core 有状态单例）。**有状态常量**：`AgentFinishedNotification`、`agentActivity`。

### service-set.port.ts 要点

- `RuntimeEntries` = `Omit<MobileNovelMasterRuntime, 'skills'|'mcp'|'providers'|'usageStats'|'smartSortRule'>` + 5 个 `core*` 改名 + `sessionStreamUnitManager`（`service-set.port.ts:60-67`）；改名表在 `registry.ts:77-78`。
- `ServiceRows` 接口 49 行逐行登记（`:70-158`），每行带用途注释；行名集合锁死在此。
- `ServiceSet = RuntimeEntries ∪ ServiceRows`（`:161`）。条目名单来自 `lib/manager/runtime.port.ts` 的 `MobileNovelMasterRuntime`（43-124 行：conn/state/preferences/kkv/sessionKkv/projects/sessions/messages/usageStats/messageTranscriptEffects/sessionFs/messageCheckpoint/eventBus/compactionConditions/compactionConditionEvaluator + 工厂型条目 `vfs()/vfsIo()/workplace(root)/skills()` + secretStore/providers/providerModels/savedModelRepo/providerRepo/modelRequests/smartSortRule/agentRegistry/abortRegistry/agentAbortRegistry/streamRegistry/searchConfig/mcp/tokenCounters/userVfsTurn/sessionStreamUnitManager）。
- 注意条目里已有 5 个**工厂型 core 服务条目**（每次调用新建实例）：`vfs()`（runtime.port.ts:63）、`vfsIo()`（`:65`）、`workplace(rootPath)`（`:74`）、`skills()`（`:81`）；registry 行体多处 `deps.vfs()` 现取就是这个语义。

---

## 4. 创建函数与常量服务对象清单

### 4.1 createXxx 工厂函数（lib/service 38 个）

| 文件 | 函数（行号） | 签名：deps 类型 → 返回端口 |
|---|---|---|
| agents/impl/agent-run.service.ts | `createAgentRunService`（:13） | `AgentRunServiceDeps` → `AgentRunServicePort` |
| agents/impl/agents.service.ts | `createAgentsService`（:20） | `AgentsServiceDeps` → `AgentsService` |
| appearance/impl/appearance.service.ts | `createAppearanceService`（:16） | `AppearanceServiceDeps` → `AppearanceService` |
| chat/impl/chat-prompt-tokens.service.ts | `createChatPromptTokens`（:605）/ `createPreciseUpgrade`（:611） | `ChatPromptTokensDeps` → `ChatPromptTokenLabel`；`PromptUpgradeDeps` → `PreciseUpgrade` |
| chat/impl/chat-transcript-engine.service.ts | `createChatTranscriptEngine`（:33） | `ChatTranscriptEngineDeps` → `ChatTranscriptEnginePort` |
| chat/impl/manual-compaction.service.ts | `createManualCompaction`（:27） | `ManualCompactionServiceDeps` → `ManualCompactionServicePort` |
| chat/impl/message-rollback.service.ts | `createMessageRollback`（:9） | `MessageRollbackServiceDeps` → `MessageRollbackServicePort` |
| chat/impl/messages.service.ts | `createMessagesService`（:12） | `MessagesServiceDeps` → `MessagesServicePort` |
| chat/impl/prompt-preview.service.ts | `createPromptPreview`（:46） | `PromptPreviewServiceDeps` → `PromptPreviewServicePort` |
| chat/impl/session-lifecycle.service.ts | `createSessionLifecycle`（:23） | `SessionLifecycleManagerDeps` → `SessionLifecycleManagerPort` |
| chat/impl/session-prompt-input.service.ts | `createSessionPromptInput`（:19） | `SessionPromptInputServiceDeps` → `SessionPromptInputServicePort` |
| chat/impl/sessions-api.service.ts | `createSessionsApi`（:12） | `SessionsApiDeps` → `SessionsApiPort` |
| chat/impl/sessions.service.ts | `createSessionsService`（:21） | `SessionsServiceDeps` → `SessionsServicePort` |
| chat-config/impl/chat-config.service.ts | `createChatConfigService`（:13） | `ChatConfigServiceDeps` → `ChatConfigService` |
| cloud-sync/impl/cloud-sync-config.service.ts | `createCloudSyncConfigStore`（:45） | `CloudSyncConfigDeps` → `CloudSyncConfigService`（域内部件，非登记行） |
| cloud-sync/impl/cloud-sync-coordinator.ts | `createCloudSyncFlow`（:54） | `CloudSyncServiceDeps` → 推断返回（无显式注解；getStatusView/testConnection/pull/push） |
| cloud-sync/impl/cloud-sync.service.ts | `createCloudSyncService`（:14） | `CloudSyncServiceDeps` → `CloudSyncService`（域出口，组装 config store + flow） |
| files/impl/file-history.service.ts | `createFileHistoryService`（:15） | `FileHistoryServiceDeps` → `FileHistoryPort` |
| files/impl/files.service.ts | `createFilesService`（:12） | `FilesServiceDeps` → `FilesPort` |
| files/impl/vfs-markdown-preview-engine.service.ts | `createVfsMarkdownPreview`（:13） | `VfsMarkdownPreviewEngineServiceDeps` → `VfsMarkdownPreviewEngineService` |
| mcp/impl/mcp.service.ts | `createMcpService`（:38） | `McpServiceDeps` → `McpService` |
| projects/impl/projects.service.ts | `createProjectsService`（:19） | `ProjectsServiceDeps` → `ProjectsPort` |
| providers/impl/providers.service.ts | `createProvidersService`（:11） | `ProvidersServiceDeps` → `ProvidersService` |
| scope/impl/scope.service.ts | `createScopeService`（:32） | `ScopeServiceDeps` → `ScopeService` |
| search/impl/search.service.ts | `createSearchService`（:11） | `SearchServiceDeps` → `SearchService` |
| skills/impl/skills.service.ts | `createSkillsService`（:11） | `SkillsServiceDeps` → `SkillsService` |
| smart-sort-rule/impl/smart-sort-rule.service.ts | `createSmartSortRuleService`（:14） | `SmartSortRuleServiceDeps` → `SmartSortRuleDomainService` |
| storage/impl/db-backup.service.ts | `createDbBackupService`（:38） | `DbBackupServiceDeps` → `DbBackupService` |
| storage/impl/log-export.ts | `createLogExport`（:15） | `LogExportDeps` → `LogExport`（域内部件） |
| storage/impl/storage.service.ts | `createStorageService`（:28） | `StorageServiceDeps` → `StorageService` |
| updates/impl/updates.service.ts | `createUpdatesService`（:20） | `UpdatesServiceDeps` → `UpdatesService` |
| usage-stats/impl/usage-stats.service.ts | `createUsageStatsService`（:10） | `UsageStatsServiceDeps` → `UsageStatsDomainService` |
| vfs/impl/user-vfs-turn.service.ts | `createUserVfsTurnManager`（:16） | `UserVfsTurnManagerDeps` → `UserVfsTurnService` |
| vfs/impl/vfs-entry.service.ts | `createVfsEntryManager`（:19） | `VfsEntryServiceDeps` → `VfsEntryService` |
| vfs/impl/vfs-list.service.ts | `createVfsListManager`（:16） | `VfsListServiceDeps` → `VfsListService` |
| vfs/impl/vfs-repository.service.ts | `createVfsRepositoryApi`（:16） | `VfsRepositoryServiceDeps` → `VfsRepositoryService` |
| vfs/impl/workplace-block.service.ts | `createWorkplaceBlock`（:13） | `WorkplaceBlockServiceDeps` → `WorkplaceBlockPort` |

全表来源：`grep "^export function create" apps/mobile/src/lib/service`（38 个）。另有非函数工厂形态：
- **`export const McpRuntimeFactory = {create}`**（mcp-runtime.service.ts:31）——registry 不登记，bootstrap 装配 runtime.mcp 时消费。
- **两个 class**：`SessionStreamUnitManager`（session-stream-unit-manager.service.ts:180）与 `SessionStreamUnit`（session-stream-unit.ts:161）——手机端本来就是类，由 bootstrap 装配（runtime.port.ts:112-124 注释）后 `Services.register` 补登（registry.ts:89-91）。

### 4.2 lib/repository 创建函数（5 个）+ 静态/常量

- `createAppearancePrefRepository(deps: AppearancePrefDeps): AppearancePrefPort`（appearance-pref.repository.ts:15）
- `createProjectRepository(deps: {projects: ProjectService; sessions: SessionReader}): ProjectPort`（project.repository.ts:14，inline deps 对象）
- `createSessionRepository(deps: {sessions: SessionService}): SessionPort`（session.repository.ts:9，inline deps）
- `createVfsRepository(deps: VfsRepositoryDeps): VfsPort`（vfs.repository.ts:15）
- `createVfsIoRepository(deps: VfsIoRepositoryDeps): VfsIoPort`（vfs-io.repository.ts:99）
- 静态工厂：`UiPrefRepository.create(kkv: KkvService): UiPrefStore`（ui-pref.repository.ts:23）
- 常量对象：`DocumentIo`（document-io.repository.ts:68）、`RnFileIo`（rn-file-io.repository.ts:13）、`DocumentPick`（document-io.repository.ts:40）、`UiPrefRepository` 本身（ui-pref.repository.ts:15）

### 4.3 无状态 export const 服务对象（lib/service）

| 符号 | 文件:行 | 形态 | 状态性 |
|---|---|---|---|
| `AnnotateDraftService` | annotate-draft.service.ts:16 | const 对象，7 成员单行转手 core 单例 | 壳无状态；**转手对象有状态** |
| `ProjectComposerStatusService` | project-composer-status.service.ts:14 | const 对象，3 方法 | 壳无状态；forSession 转手 core 单例 chips |
| `McpRuntimeFactory` | mcp-runtime.service.ts:31 | const 对象（create 工厂） | 工厂闭包内有 state 镜像（`:38-41`），实例化后切片有状态 |
| `CloudSyncProgressLog` | cloud-sync-progress-log.ts:70 | const 对象（progress 包装工厂） | 每实例闭包状态 |
| `LogSinkMobile` | log-sink.mobile.ts:24 | const 对象（日志 sink） | 未逐行核（非服务行，登记债外） |
| `Services` | registry.ts:80 | 登记表本体（非服务） | install/register/get |

核心包侧对齐（供规则三对照，已核实）：`ChatParts`（core api/service/chat/impl/chat-parts.service.ts:15）、`ChatAttachmentScanService`（composer-scan.service.ts:13）、`ChatPresentationService`（presentation.service.ts:15）、`PromptAssemble`（prompt-assemble.service.ts:13）、`PromptService`（prompt.service.ts:25）、`SearchParts`（search-parts.service.ts:15）、`SmartSortParts`（smart-sort-parts.service.ts:14）、`VfsParts`（vfs-parts.service.ts:16）、`WorkplaceOpsService`（workplace-ops.service.ts:24）、`DefaultMcpConfigService`（mcp-config.service.ts:15）、`MaintenanceService`（maintenance.service.ts:20）、`DefaultCompactionRunService`（run-compaction.service.ts:31）——以上全部为无状态 const 对象（各文件无模块级 `let`/`new`，grep 实证）。`agentRulesService`（agent-parts.service.ts:53，`new DefaultAgentRulesService()`——类无字段，规则三类形态壳）、`annotateDraftService`（annotate-draft.service.ts:16，**有状态**）、`cloudSyncService`（cloud-sync.service.ts:32，类无自有状态）。

---

## 5. lib/logic、lib/hooks、界面层的核心包值引用

按层列出**值引用**（type 引用不列；`@novel-master/core/common` 的 namespace 工具与 `core/model` 常量一律为无状态纯零件/常量，除特别说明外不逐条展开）。**核心服务/有状态单例的引用是重点**，逐个标注。

### lib/logic（重点：4 个引用了 core 服务/单例）

| 文件:行 | 符号（来源） | 状态性 | 用法 |
|---|---|---|---|
| `logic/chat/chat-agent-meta.ts:11` | `agentRulesService`（core/service/agent） | 单例，类无字段（规则三类壳） | `resolveForProject(deps, projectId, sessionId)`（`:78`）；另引 `AGENT_RUN_RESOLVE_KEYS` 常量 |
| `logic/chat/composer-draft.ts:6` | `annotateDraftService`（core/service/chat） | **有状态单例** | `annotateDraftService.union(replaced, sessionId)`（`:218`，草稿合并投影） |
| `logic/chat/composer-send-scan.ts:22` | `ChatAttachmentScanService`（core/service/chat） | 无状态 const 对象 | `scanAttachments(...)`（`:92`、`:105`） |
| `logic/chat/composer-send-state.ts:4` | `ChatParts`（core/service/chat） | 无状态 const 对象（拍板分支点名的纯规则） | `isPlainUserText(...)`（`:36`） |
| `logic/chat/message-blocks.ts:6` | `ChatPresentationService`（core/service/chat） | 无状态 const 对象 | `resolveOk(...)`（`:173`） |
| `logic/chat/message-edit.ts:7` | `ChatParts` | 无状态 | `editableText(...)`（`:11`） |
| `logic/vfs/vfs-direct-children-order.ts:8` | `WorkplaceOpsService`（core/service/workplace） | 无状态 const 对象 | （排序规则派生） |
| `logic/vfs/vfs-row-mapper.ts:7` | `WorkplaceOpsService` | 无状态 | （行映射） |
| 其余 21 个 logic 文件 | core/common 的 namespace 工具（`Guards`/`Text`/`Encoding`/`Path`/`Concurrency`/`ChatLinkResolver`/`IncrementalTokenCounter`/`AppErrorOps`/`ErrorMessage`/`AgentPromptLayoutValidate` 等）、core/model 常量（`AgentPromptLayout`/`SavedModelIdFormat`/`ComposerDraftSchema`/`PRESET_ENGINE_TEMPLATES`/`DEFAULT_WORKPLACE_DIR_RULE`）、`AttachmentScanner`（common 纯零件，composer-send-scan.ts:23） | 全部无状态 | — |
| 特例：`logic/mcp/mcp-request-adapter.ts:28` | `NativeSseAbortError, NativeSseTransport`（`@novel-master/llm-sse-native`，非 core） | 原生传输通道 | 有连接态，但不属 core 范围 |
| 特例：`logic/chat/stream-token-estimator.ts:50` | `Encoding, EncodingCache`（`@novel-master/tokenizer-driver-rn/encoding`，非 core） | — | — |

### lib/hooks（重点：2 个）

| 文件:行 | 符号 | 状态性 | 用法 |
|---|---|---|---|
| `hooks/chat/useChatComposerController.ts:41` | `ChatAttachmentScanService`（core/service/chat） | 无状态 const 对象 | `scanAttachments(content)`（`:506`） |
| `hooks/chat/useChatTabMessageActions.ts:10` | `ChatParts` | 无状态 | `isUndoSendEligible`（`:212`）、`decodeAnnotateDrafts`（`:233`） |
| 其余 14 个 hooks 文件 | core/common（`Result`/`AppError`/`Path`/`ChatLinkResolver`/`Guards`/`assert`/`ComposerSendPolicy`/`composerAtPath`/`SkillZip`/`RollbackConfirmView`）、core/model（`ABORT_KEY`/`StreamMetricsLine`/`VfsRoots`/`SavedModelDisplayName`/`DEFAULT_SKILLS_INDEX_PREFIX`） | 全部无状态 | — |

### screens（重点：2 个引用 core service 目录符号）

| 文件:行 | 符号 | 状态性 | 用法 |
|---|---|---|---|
| `screens/search/SearchEngineDetailScreen.tsx:27` | `SearchParts`（core/service/search） | 无状态 const 对象（拍板分支点名的纯规则） | `validateTemplate(...)`（`:246`） |
| `screens/smart-sort/SmartSortRuleEditorScreen.tsx:26` | `SmartSortParts`（core/service/smart-sort-rule） | 无状态 const 对象（同上） | `validateDraft(...)`（`:180`、`:344`） |
| 其余 25 个 screen 文件 | core/common（`Result`/`AppError`/`Path`/`Number`/`RequestAbort`/`AppErrorOps`/`DateTime`/`TokenFormat`/`STORAGE_BYTES`/`composerAtPath`/`ChatLinkResolver`/`SmartSortPattern`/`SmartSortHighlight`/`PatternInput`/`EntryNameValidator`）、core/model 常量（`DEFAULT_HIDE_START_DEPTH`/`ABORT_KEY`/`VfsRoots`/`MCP_DEFAULT_TIMEOUT_MS`/`SavedModelSettings`/`THINKING_LEVEL_SELECT_OPTIONS`/`SKILL_ENTRY_FILE`/`SkillName`/`SmartSortRule`） | 全部无状态 | — |

### components（重点：2 个）

| 文件:行 | 符号 | 状态性 | 用法 |
|---|---|---|---|
| `components/prompt/PromptToolGroupCard.tsx:23` | `PromptService`（core/service/prompt） | 无状态 const 对象 | `formatToolUsePreviewJson(card.inputJson)`（`:52`） |
| `components/vfs/VfsFileManager.tsx:22` | `WorkplaceOpsService` | 无状态 const 对象 | `inclusionModeLabel(...)`（`:144`） |
| 其余 20 个组件文件 | core/common（`Result`/`AppError`/`Path`/`TokenFormat`/`StoredConfigLabels`/`AGENT_LIST_LABELS`/`DefaultAgentDefinition`/`BuiltinToolProbe`/`AgentDefinitionWire`/`composerChips`/`composerAtPath`/`FrontMatter`/`EntryNameValidator`）、core/model（`AttachmentChip`/`ToolSummary`/`VfsRoots`/`SavedModelDisplayName`/`DEFAULT_WORKPLACE_DIR_RULE`/采样默认值常量） | 全部无状态 | — |

### ui / shell

| 文件:行 | 符号 | 状态性 |
|---|---|---|
| `ui/charts/StackedBars.tsx:15`、`ui/dialog/OptionPickerDialog.tsx:11`、`ui/dialog/PickerListModal.tsx:24`、`ui/preference-row/usePreferenceCommit.ts:11`、`ui/sheet/MonthRangePickerSheet.tsx:11` | `TokenFormat` / `Result` / `AppError` / `DateTime`（core/common） | 无状态纯零件 |
| `shell/providers/ThemeProvider.tsx:8` | `Result`（core/common） | 无状态 |

### bootstrap（对照列，组装根允许引 runtime/工厂）

- `bootstrap/app-entry.ts:20`：`createSessionRunStateService`（core/factory，**有状态服务工厂**——组装根合法）。
- `bootstrap/create-mobile-runtime.ts:7`：`ABORT_KEY`（常量）。

**界面层小结**：直接引 core **service 目录**符号的界面文件共 **14 个**——logic 8 个（chat 域 6：chat-agent-meta 引 `agentRulesService`、composer-draft 引 **有状态的** `annotateDraftService`、composer-send-scan 引 `ChatAttachmentScanService`、message-blocks 引 `ChatPresentationService`、composer-send-state / message-edit 引 `ChatParts`；vfs 域 2：vfs-direct-children-order / vfs-row-mapper 引 `WorkplaceOpsService`）、hooks 2 个（useChatComposerController / useChatTabMessageActions）、screens 2 个（SearchParts / SmartSortParts）、components 2 个（PromptService / WorkplaceOpsService）。按规则二「界面层只许引 @/lib/service、hooks、logic、utils」的终态，这些都得改道；其中 **`composer-draft.ts:6` 是唯一让界面链路碰到有状态 core 单例的值引用**（annotateDraftService.union），其余全是无状态纯零件直调（拍板分支已声明这类零件的去处是 core api/common，界面引纯函数合法）。

---

## 6. 测试侧：mock 与替身清单

测试布局：`apps/mobile/__tests__/`（342 个 `*.test.ts(x)`，含 `__tests__/lib/` 等）+ `apps/mobile/test-utils/`（18 个文件）。计数命令：`grep -rhoE "jest\.mock\(['\"][^'\"]+['\"]" apps/mobile --include=... \| sort \| uniq -c`（按被 mock 的模块路径计数，`@/` 别名与相对路径分别计）。

### 6.1 mock 登记表 / 服务 / 仓储（mobile 侧，按 jest.mock 次数）

| 被 mock 模块路径 | 次数 | 说明 |
|---|---|---|
| `@/lib/service/registry` | **75**（另有相对路径 `../src/lib/service/registry` 3） | 组件树测试的标配：jest.mock 后把 `Services.get` 接到 `test-utils/fake-services.ts` 的 `fakeGet`（fake-services.ts:28-35，槽表 `slots` Map，未填槽抛 AssertionError）。**槽名 = 登记行名** |
| `@/lib/repository/ui-pref/impl/ui-pref.repository` | 4 | 直接 mock 仓储实现模块 |
| `@/lib/service/storage/impl/db-backup.service` | 3 | 直接 mock 服务实现模块 |
| `@/lib/service/storage/impl/log-export` | 2 | 同上 |
| `../src/lib/service/chat/impl/messages.service`（相对）+ `@/lib/service/chat/impl/messages.service` | 2 + 1 | 同上 |
| `@/lib/service/chat/impl/session-stream-unit-manager.service` | 1 | 同上 |
| `@/lib/service/chat/impl/chat-transcript-engine.service` | 1 | 同上 |
| `@/lib/service/mcp/impl/mcp.service` | 1 | 同上 |
| `@/lib/service/cloud-sync/impl/cloud-sync-config.service` | 1 | 同上 |
| 其余服务 impl 主要是**直接 import 调用**（不 mock）：`session-stream-unit-manager.service` 12+3、`vfs-list.service` 9、`user-vfs-turn.service` 6、`vfs-entry.service` 5、`session-stream-unit` 5、`agents.service` 5、`sessions-api.service` 5、`sessions.service` 4+2、`storage.service` 3、`manual-compaction.service` 3+2、`appearance.service` 3、`project-composer-status.service` 2、`cloud-sync.service` 2、`cloud-sync-config.service` 2、`session-prompt-input.service` 2、`chat-config.service` 2、以及 vfs-repository/files/skills/scope/providers/updates/smart-sort-rule/mcp/mcp-runtime/workplace-block/log-sink/chat-prompt-tokens/agent-run 各 1 | — | 这些测试直接 `createXxx(fakeDeps)` 造被测对象——**「创建函数改类」的直接受影响面** |
| 仓储 impl 直接 import：`vfs.repository` 6、`rn-file-io.repository` 6、`document-io.repository` 6、`ui-pref.repository` 4、`appearance-pref.repository` 3、`vfs-io.repository` 2、`session.repository` 2 | — | 仓储实现的直接测试 |

注：`chat-sessions-static-guard.test.ts` 里的 `services/vfs-zip.service` 等是 GONE_PATHS 退役台账（`:97-160`），不是活 import；`@/lib/service/services`、`@/lib/service/runtime-holder`、`@/lib/repository/repositories` 三个旧路径已无实体文件（`ls` 实证不存在），仅出现在该守卫的退役清单里。

### 6.2 mock 核心包（按 jest.mock 次数与被 mock 符号）

| 被 mock 模块路径 | 次数 | 被 mock 的核心符号 |
|---|---|---|
| `@novel-master/core`（主 barrel） | 4 | agent-yaml.service.test.ts:17、connection.test.ts:26（`init` bootstrap）、message-paging.service.test.ts:3（空对象）、setup-llm-fetch.test.ts:21 |
| `@novel-master/core/service/maintenance` | 3 | `MaintenanceService`（storageStats/runMaintenance）——db-backup.service.test.ts:48、db-maintenance.service.test.ts:29-32、storage-config-screen-cancel.test.tsx:68-69 |
| `@novel-master/core/service/compaction-conditions` | 3 | `DefaultCompactionRunService.runCompaction`——manual-compaction.test.ts:19-20、session-detail-screen-compaction.test.tsx:44-45、use-chat-tab-message-actions-compaction.test.ts:43-44 |
| `@novel-master/core/factory` | 3 | `createPromptUsage`（chat-prompt-tokens.test.ts:41-43）、MCP 三工厂（mcp-config-store.test.ts:23）、`createSessionRunStateService`（novel-master-context-scope-bridge.test.tsx:37-39） |
| `@novel-master/core/common` | 3 | （各文件局部符号） |
| `@novel-master/core/driver/tdbc` | 2 | 驱动连接 |
| `@novel-master/core/service/cloud-sync` | 1 | `cloudSyncService`（cloud-sync.service.test.ts:49） |
| `@novel-master/core/service/agent` | 1 | `agentRulesService`（**partial：保留真模块，仅包一层**，agent-yaml.service.test.ts:27-29） |
| `@novel-master/core/service/workplace` | 1 | `WorkplaceOpsService.assembleDisplay`（partial：真模块整体保留只换一个成员，session-prompt-input-workplace-bail.test.ts:21-22） |
| `@novel-master/core/service/prompt` | 1 | `PromptService.formatToolUsePreviewJson`（prompt-tool-group-card.test.tsx:24-25） |
| `@novel-master/core/model/provider` / `core/model/chat` / `core/driver/llm-protocol` | 各 1 | 常量/协议件 |
| `@novel-master/tokenizer-driver-rn/native` 等 RN 原生包 | 各 1 | 平台替身（与 core 无关） |

### 6.3 test-utils 替身清单（18 个文件）

- **`fake-services.ts`**：登记表公共替身（槽表 + fakeGet + resetFakeServices，上文）。**受影响点：槽名跟登记行走**——行名不变则组件测试零改动；若某服务行被撤（如 annotateDraft/projectComposerStatus 改走仓储），填这两槽的测试要改名/改槽。
- **`core-shim.ts`**：`@novel-master/core` 的测试 shim（jest moduleNameMapper 把主 barrel 指到它，避免 yaml ESM 问题，文件头 1-11 行）。**相对路径直连 `packages/core/dist/...` 深文件 30+ 处（其中含 `dist/internal/` 下的 manager/component 文件，:15-19、:37-43、:55-69）**——规则三「管理器搬进服务」若移动这些 dist 源文件，shim 必须同批改路径。文件头 41-42 行自述 AGENT_RUN_RESOLVE_KEYS 已迁 api/service/agent/port。
- 平台替身 11 件：`animated-value-registry`、`document-picker-mock`、`enriched-markdown-mock.tsx`、`gesture-handler-mock.tsx`、`image-crop-picker-mock`、`notifee-mock`、`op-sqlite-mock`、`react-native-blob-util-mock`、`react-native-clipboard-mock`、`react-native-keyboard-controller-mock.tsx`、`react-native-reanimated-mock.tsx`、`react-native-svg-mock.tsx`、`react-native-webview-mock.tsx`、`unistyles-jest-mock`、`vector-icons-mock.tsx`、`transcript-ready`——RN/三方库层，与本次服务改造无关（document-picker-mock 例外：document-io 仓储的测试消费它）。

### 6.4 「创建函数改类」与「服务改走仓储」的受影响面

**创建函数改类（规则六）直接波及**：
1. `registry.ts` 38 个调创建函数的行体（§3 表）全部从 `createXxx(deps)` 改 `new Xxx(deps)`——行体形态机械替换，行名不动。
2. **直接 import 并调用 createXxx 的测试**（§6.1 直接 import 清单，约 30 个实现文件、合计 90+ 处 import）：改构造调用点。`fake-services.ts` 不受影响（槽里放的是实例，不是工厂）。
3. 仓储侧 5 个 create 函数 + `UiPrefRepository.create` 同理（registry 8 行 + 对应仓储测试）。
4. `test-utils/core-shim.ts` 不涉及 mobile 创建函数。

**服务改走仓储（规则二）直接波及**：
1. 被直接 mock 的服务实现模块（db-backup.service 3、log-export 2、messages.service 3、session-stream-unit-manager 1、chat-transcript-engine 1、mcp.service 1、cloud-sync-config.service 1、ui-pref.repository 4）——模块内部依赖换仓储后，这些 jest.mock 的工厂返回形状要跟着改。
2. mock `@novel-master/core/service/*` 的 10 处测试（§6.2）：手机端服务不再直引 core 服务后，这些 mock 的注入点从「模块 import」移到「仓储 deps」——如 manual-compaction 三处 mock 的 `DefaultCompactionRunService` 要变成 mock 传入 deps 的 core 服务对象。partial-mock 两处（agent / workplace）依赖真模块形状，规则三把 core 侧壳类拆掉时它们要重点回归。
3. `fake-services.ts` 槽名若随行名变化（例如 annotateDraft / projectComposerStatus 两行被仓储行替代），树内 `Services.get` 调用点与测试填槽同批改。
4. `chat-sessions-static-guard.test.ts`（T-U0/T-U1/T-U2 守卫）与 `__tests__/lib/placement-rules.test.ts` 是落位守卫，服务/仓储搬位后其落位清单要同步。
5. `test-utils/core-shim.ts` 的 dist 深路径（§6.3）——规则三动 core 管理器文件时必须同批改。

---

## 7. 摸底中顺手确认的零碎事实

- `VfsParts` 在 `vfs-io.repository.ts:14` 是死 import（import 后零使用点）——改仓储时可顺手删。
- `annotate-draft.service.ts`（mobile）文件头自述成员是 PASS_THROUGH 形态、靠「跨层唯一入口」豁免保留（:13-15）；core 侧 `annotateDraftService` 本身就是规则一点名的别名导出反例（core annotate-draft.service.ts:16）——两端是同一条调用链的两截。
- registry 的 `agentTurn` 行是唯一**调 core 工厂**的服务行（`AgentServiceFactory.createTurnService`，registry.ts:197），deps 经 `lazySlice` 懒载体 + 撞名键映射（skills←coreSkills、mcp←coreMcp，:116-136）。
- 手机端 `lib/service/*/index.ts` 域出口只 re-export 端口类型、不转出实现值（vfs/index.ts 头注释 + 导出清单；裁决 7）。
- 两个服务域 class 已存在（`SessionStreamUnitManager`、`SessionStreamUnit`），不属「createXxx 改类」范围，规则六落地时是现成的类形态参照。
