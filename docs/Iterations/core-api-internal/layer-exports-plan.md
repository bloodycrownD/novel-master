# 核心包对外导出按层整改方案（layer-exports）

> 迭代：core-api-internal ｜ 分支：refactor/2.0-layout ｜ 工作目录：D:/worktree/layout
> 性质：**出口面重组 + 业务零件归位**。布局阶段只搬位置、改引用路径，不改任何函数体、签名、返回值、错误码；归位阶段只做 §4 列出的归位，逐条保证行为逐位不变（事务边界、错误码与文案、副作用顺序都不变）。守卫与快照随新结构改写但强度不降。
> 本方案的全部数字来自 2026-12-08 对本工作区的实测（方法与命令见 §2.4）。
> **后续修订（2026-12-09 纯函数收敛）**：负责人裁定 §4 各 H1 端口成员集中的无状态纯函数转手放错了位置——45 条纯函数成员（YamlCodec / 内置工具名单探针 / stored-config 四件 / chat 零件 / 展示三件 / curl 导入 / skill doc / smart-sort 四零件 / prompt 三件 / 块与 OpenAI 计数 / 增量计数器 / 速率滑窗 / vfs 四零件等）已删除端口与实现成员，零件本体改 `@novel-master/core/common` 直接导出；带依赖成员（runtime / 仓储 / 连接 / 模块级缓存单例）与豁免账保留。明细见 demotion-style-allowlist.txt 头注。
> **修订版 2**（2026-12-08 第二轮）：按审查意见修订——B1 八符号补家（§3.2）、B2 T 通道改判（§3.2 agent 行、§4-17、§4-T）、B3 收敛 9 键（§0.4/§1/§5-3）、B4 Serialization 补转出（§3.1/§6）；全部盘点数字与消费明细按 §2.4 口径重测落表；ToolRegistry/TokenRateSampler/TextBlocks/rollback-confirm/兄弟包/SkillZipPreview 各项同步修正。修订中的核实与实测记录见各节内注。

## §0 背景与判据

### §0.1 负责人拍板（原话）

> 「这些文件不能直接放到 api，至少得用 /api/public 包一下，否则怎么直接和其他包并列了。既然都放到 api 下了，说明外部应用可以直接引 api/model|service 吧？为什么要 /api/chat？」

随后负责人选定：**对外按层暴露，不再有 chat.ts 这类按域的入口文件**。本方案据此推翻上一轮方案（`docs/Iterations/core-api-internal/plan.md` §1）里「对外的子路径名字保持不变」的规则；其余既定布局（api 声明面 + internal 实现、domain 四层、api/service/<域>/port|impl、api/factory、api/driver、api/common）全部沿用。

### §0.2 目标（题面三点）

1. 删除 `packages/core/src/api/` 根下全部按域平铺入口（实测 25 个 .ts 文件 = 24 个域桶 + index.ts 根桶），对外子路径改为按层。
2. package.json 的 exports 改为按层（§5 全表），现有全部子路径逐键、逐符号决定新家（§3 全表）。
3. 凡带业务规则、不管理状态边界的零件（提示词组装器、草稿暂存器、附件扫描器、发送策略等），一律不许从任何层出口转出，逐符号给归位办法（§4 全表）。

### §0.3 分类判据（决定一个符号进哪层，实施时不许临场发挥）

| 判据 | 去向 |
|---|---|
| 服务接口、端口接口及其出入参数据类型（**定义在 port 文件里的类型随端口同居转出**，含端口方法的返回类型如 `MatchSmartSortPatternResult`） | `api/service/<域>/index.ts`（新建出口，只转出本域 port） |
| 数据类型、zod schema、域常量、选项表、**无状态无分支的公式派生**（字面构造器/纯格式化公式，如 `SavedModelDisplayName.format`、`VfsRoots` 路径公式、`StreamTokenAnchor`） | `api/model/<域>/index.ts` |
| 造服务/装组件的工厂类与工厂函数（含装配依赖类型）；**带私有状态的组件实例类型随其工厂转出**（如 `ToolRegistry` 带 `Map` 私有状态，类型经 factory/tool 装配产物转出，不进 model） | `api/factory/`（现有 index.ts，新工厂文件加进同层） |
| 驱动包实现/注册用的契约（tdbc、sksp、nmtp、cloud-sync 对象存储、llm 协议面） | `api/driver/<名>.ts`（现有四个文件，扩 llm-protocol、sksp） |
| 不带业务含义的通用工具与通用常量（错误通道含错误构造器 `AbortError`、日志、i18n、路径/时间/编码工具、事件总线机制件、SQL 模板解析、序列化两件、备份头格式断言、env 开关） | `api/common/index.ts`（单出口；i18n 两份生成目录因 yaml 依赖留在 common 层的两个固定深键，见 §5） |
| 启动入口与启动期宿主注册钩子 | 包根 `.`（`api/index.ts`：NovelMasterBootstrap、ZlibAccelerator） |
| 带业务规则的零件（判定/校验/组装/扫描/暂存/编解码/错误分类/运行编排/生命周期判定/状态持有） | **不从任何层转出**，按 §4 归位 |
| 外部零生产消费的符号（只剩测试用） | 直接从出口面消失；应用测试经 `apps/mobile/test-utils/core-shim.ts` 直连 dist 深文件（layout 方案四 4.2 既定通道）。**判定口径 = apps 生产代码（src/renderer/shared/main，剔除测试）零引用；desktop 的 @shared 再导出层算生产消费** |

**两处显式放宽（提请负责人确认，见 §8-1）**：

- 「model 只导出类型」在数据契约值上放宽：zod schema、域常量、选项表、字面构造器与纯公式派生是**值导出**，但它们与域类型同居一域、拆出去没有任何层可去（service 只收端口、common 只收业务无关件）。本方案把这类「数据契约值」归 model/<域>。现有 `api/model/chat/presentation/*` 是纯函数（非数据契约），按 §4 归位，不在放宽范围内。
- 「通用工具与常量走 ./common」的「通用」同时修饰工具与常量：通用常量（STORAGE_BYTES 等）进 common；**域常量**（EVENT_AGENT_RUN_STARTED、SKILL_ENTRY_FILE、MCP_DEFAULT_TIMEOUT_MS 等）随域进 model/<域>。

### §0.4 通配出口的解析形态（已实测）

`*` 通配**可跨路径段捕获**。本工作区已用临时包实测两轮：

1. `"./model/*": "./dist/api/model/*/index.js"` 下，`import("pkg/model/agent/stored-config-validity")` 正确解析到 `dist/api/model/agent/stored-config-validity/index.js`（多段捕获 + index 展开都成立）；
2. **9 键形态**（`./model/*` 与 `./model/chat/presentation/*` 并存）下，多段目录 `model/agent/stored-config-validity`（目录 + index.js）与 presentation **文件** `model/chat/presentation/tool-summary`（文件 + .js）同时解析成功——没有 presentation 专用键时，`./model/*` 会把 `model/chat/presentation/tool-summary` 当域目录展开成不存在的 `tool-summary/index.js`，所以 presentation **文件粒度键必须单列**（修订轮实测，temp 包用完即删）。实施时另有 node 最长前缀胜出、TS bundler（mobile）与 NodeNext（desktop）双模式 traceResolution 的独立验证记录（审查员同轮实测）。

因此：

- `./service/<域>` → `dist/api/service/<域>/index.js`（每个域目录新建 index.ts）；
- `./model/<域>`（含多段）→ `dist/api/model/<域>/index.js`；
- `./model/chat/presentation/<名>` → `dist/api/model/chat/presentation/<名>.js`（文件粒度专用键，见 §5）；
- `./driver/<名>` → `dist/api/driver/<名>.js`（文件粒度）。

## §1 目标 exports 与目录规则

```jsonc
// packages/core/package.json "exports"（全表 9 键，types 与 import 同名 .d.ts/.js）
{
  ".":                             "./dist/api/index.{d.ts,js}",              // 启动入口
  "./factory":                     "./dist/api/factory/index.{d.ts,js}",      // 装配工厂（单层固定路径）
  "./service/*":                   "./dist/api/service/*/index.{d.ts,js}",    // 服务接口与端口（通配）
  "./model/*":                     "./dist/api/model/*/index.{d.ts,js}",      // 数据契约（通配，多段可捕获）
  "./model/chat/presentation/*":   "./dist/api/model/chat/presentation/*.{d.ts,js}", // 展示契约文件粒度专用键（webview 例外，3 桶，见 §3.2 chat 行）
  "./driver/*":                    "./dist/api/driver/*.{d.ts,js}",           // 驱动契约（通配，文件粒度）
  "./common":                      "./dist/api/common/index.{d.ts,js}",       // 通用工具与常量（单出口）
  "./common/i18n/catalog/chat":     "./dist/api/common/i18n/catalog/chat.{d.ts,js}",
  "./common/i18n/catalog/settings": "./dist/api/common/i18n/catalog/settings.{d.ts,js}"
}
```

目录规则（硬约束）：

1. `src/api/` 根下**只留 `index.ts`**（根出口）与四个层目录 `service/ model/ factory/ driver/ common/`；其余 26 个平铺文件 `git mv`/删除（文件本体多数是薄桶，删除；其内容按 §3 拆进各层 index）。
2. 每个层目录一个出口：`service/<域>/index.ts`、`model/<域>/index.ts`、`factory/index.ts`、`driver/` 各文件即出口、`common/index.ts`。层目录下只许导出本层的东西（判定标准 = §0.3 表）。
3. `common/index.ts` 保持不拉 yaml：两份生成文案目录不并进 barrel，仍走两个固定深键（mobile 运行时经 android assets 取文案，desktop 只引 settings 目录，维持现状负载）。
4. api 下的新文件只做 re-export，不写逻辑（api 是声明面，上一轮方案既定）。

## §2 现状盘点（实测）

### §2.1 出口面现状（修订轮逐项重测）

- `packages/core/package.json` exports 实测 **37 键**：根 `.`、`./common`、`./errors`、`./log`、`./i18n`、`./i18n/catalog/chat`、`./i18n/catalog/settings`、`./factory`、26 个按域桶（`./abort ./agent ./chat ./compaction ./events ./feature-flags ./format ./kkv ./llm-protocol ./mcp ./message-checkpoint ./nmtp ./preferences ./prompt ./provider ./session-fs ./session-kkv ./session-run-state ./settings ./skills ./sksp ./sksp-node ./smart-sort-rule ./tdbc ./tokenizer ./vfs ./workplace`）、`./stored-config-validity`、`./domain/chat/presentation/*`。
- `src/api/` 根下平铺文件实测 **25 个 .ts**（24 个域桶 + index.ts 根桶；settings.ts 含在 24 桶内，不再单列）。
- `src/api/service/` 16 个域目录（agent、chat、compaction-conditions、kkv、message-checkpoint、persistent-preferences、prompt、provider、session-fs、session-kkv、session-run-state、skills、smart-sort-rule、tokenizer、vfs、workplace），全部只有 port/impl 文件、无 index.ts。
- `src/api/model/` 只有 `agent/stored-config-validity/` 与 `chat/presentation/`（4 薄桶）。
- `src/api/factory/` 实测 **15 个域子目录** + index.ts（14 个工厂已集中转出；另有 template 目录不进公开面）。
- `src/api/driver/` 4 个文件（cloud-sync、nmtp、sksp-node、tdbc），无 index。
- `src/api/common/` index.ts + errors.ts + log.ts + i18n.ts + i18n/catalog/{chat,settings}.ts。
- 根出口 `api/index.ts` 实测 **40 个导出符号**（文件头注释写 42 为历史数字，以逐符号解析为准）。

### §2.2 消费面现状（修订轮重测：静态 import/export 语句 ∪ 动态 import()，单双引号两态，剔除 dist）

| 消费方 | 总量 | 按子路径明细（import 语句数） |
|---|---|---|
| apps/mobile/src + test-utils | **496 条** | errors **114**、chat **75**、common **55**、vfs **30**、根 25、abort 18、prompt 17、workplace 17、provider 16、agent 14、log 12、skills 11、mcp 7、llm-protocol 7、其余各 1–6、presentation 通配 4（2 文件：row-logic.ts、tool-logic.ts） |
| apps/desktop（src/main、renderer、shared、test） | **311 条** | errors **74**、common **29**、chat **21**、log 19、根 19、abort 16、agent 15、vfs 14、prompt 13、provider 10、events 8、skills 8、mcp 7、workplace 7、其余散点 |
| 兄弟包（排除 core 后实测 **60 文件**） | 60 文件 | tdbc 面走根与 `/tdbc`；sksp 面走 `/sksp`、`/sksp-node`；nmtp 面走 `/nmtp`、`/tokenizer`、`/common`；s3 驱动走根（ObjectStoragePort 等）**另有 `/errors` 3 处**（`packages/cloud-sync-driver-s3/src/create-s3-object-storage.ts:2-3` 生产 + `test/s3-object-storage.test.ts:10`）；`tokenizer-driver-node/test/count-prompt-llm-input.test.ts:5,7` 有 `/chat` 的 `type ChatMessage` 与 `/prompt` 的 `AgentPromptLayout`/`PromptRenderContext` 类型；llm-sse-native 零引用 |
| packages/core/test | **387 处**子路径 import（静态 375 + 动态 12）；键集合静态 ∪ 动态并集实测 **19 键**（动态只出现在 根/agent/chat/events/factory/kkv/vfs，均在静态集合内）；含任何 core 引用（含根包直引与 src/api 直引）的文件 **237 个** | factory 74、chat 69、vfs 33、agent 33、log 32、prompt 15、errors 14、events 12、workplace 7、根 7、其余散点 |

（修订轮审查员独立同口径实测 mobile 492 / desktop 309，与上表差值为动态 import 与 dist 剔除的口径差；大项数字 errors 114 / chat 75 / common 55 / vfs 30 两侧一致。）

带业务规则零件的**生产调用点**（apps 生产代码，剔除测试；测试走 shim 通道不计入归位工作量）实测：VfsRoots 74、chatAnnotateDraftStore 43、composerAtPath 22、IncrementalTokenCounter 23、FileHistory 21、ChatLinkResolver 18、ChatMessage 18、SavedModel* 17/13/17、UserVfsTurnOps 15、PatternInput 16、AgentProjectResolver 14、AgentPromptLayout 14、McpSecretRefs 14、RequestAbort 13、VfsEntryOps 12、WorkplaceLabels 12、Compaction 11、McpServerRename 10、PromptBuilder 11、StreamMetricsLine 9、SkillToolRefResolver 7、SmartSortHighlight 7、RuleSnapshot 8、VfsZipArchive 8、DebugFetch 8、PromptAssembler 5、AttachmentScanner 2、ComposerSendPolicy 7（余见 §4 表）。

### §2.3 配套件现状

- `apps/mobile/test-utils/core-shim.ts`：jest 下 `@novel-master/core` 根映射到本垫片（jest.config.js `^@novel-master/core$`），垫片内全部直连 `packages/core/dist/internal/**` 深文件与 `dist/api/factory/**`、`dist/api/service/**`，不依赖 exports——按域桶改名不影响垫片自身，但被撤面符号若两端测试还要用，继续经垫片补（已有多条先例）。
- `apps/mobile/jest.config.js` moduleNameMapper：**30 余条** core 子路径映射直连 `dist/api/<平铺文件>.js`（chat、agent、abort、format、events、compaction、preferences、workplace、feature-flags、vfs、nmtp→driver/nmtp、sksp、kkv、skills、message-checkpoint、session-kkv、session-run-state、tdbc→driver/tdbc、tokenizer、llm-protocol、log→common/log、mcp、i18n、errors→common/errors、factory、smart-sort-rule、provider、prompt、session-fs、stored-config-validity、domain/chat/presentation/*、i18n/catalog/*）。
- `apps/mobile/metro.config.js`：`coreDistSmokeFiles` 冒烟清单点名 `api/chat.js`、`api/provider.js`（另 13 个 internal 文件）；并读 `api/chat.js` 内容断言含 `ChatMessage`。
- `packages/core/tsconfig.test.json`：实测 **34 条** `@novel-master/core/*` → `./src/api/...` paths 映射（`grep -c '"@novel-master/core'` 口径）。
- `apps/mobile/tsconfig.json`、`apps/desktop/tsconfig.json`：无 core paths 映射（走 exports），不涉及。
- `packages/core/test/package-exports/`：`public-subpath-allowlist.test.ts`（29 个 SUBPATHS 快照锁）、`snapshots/` 30 个快照 JSON、`main-entry-allowlist.test.ts`（根面快照）、`exports-resolve-api.test.ts`（逐键解析锁，纯 node 子进程）、`duplicate-export-consistency.test.ts`（compaction 同源断言）、`public-no-config-forms.test.ts`（扫 src/api）。
- `packages/core/test/architecture/`：`service-layer-boundary.test.ts`（api/service 跨域零互引；internal+api/factory 对 api/service、api/factory 的账本 ASSEMBLY_FACES_ALLOWED；仓储下行账；服务互调账）、`domain-layer-direction.test.ts`（层序与账本）、`infra-entry-export-snapshot.test.ts`（infra 入口契约快照，锚点指 `src/api/model/chat/presentation`、tokenizer/nmtp 面）。
- `scripts/check-public-ownership.mjs`：扫 `src/api/<name>.ts` 平铺桶的 re-export 归属（EXCEPTIONS 例外表 27 条）。
- `knip.json`：core entry `src/api/**/*.ts`（层目录仍在此模式下，不动）。
- desktop renderer：eslint `no-restricted-imports` 禁 `@novel-master/core*`（不受影响，不改）。

### §2.4 盘点方法（可复核）

1. 消费面：python 正则按子路径×符号归组，形态覆盖 `import|export ... from "..."`（含 `type` 修饰、`as` 改名、单双引号、多行花括号）与动态 `import("...")`；剔除 dist。**修订轮（2026-12-08 第二版）全部数字按此口径重测落表**；首轮 grep 只匹配双引号 `from "` 形态导致明细偏小（errors 60→实为 114 等），已废弃。
2. 生产/测试分布：python 对 apps 生产目录（src/renderer/shared/main，剔除测试与 @shared 再导出层单算）与测试目录分别 `\b<符号>\b` 计数。
3. 通配形态：temp 包实测（两轮，见 §0.4，用完即删）；9 键形态另经 node 最长前缀、TS bundler/NodeNext 双模式 traceResolution 独立验证（审查员同轮记录）。
4. 盘点数字：逐项脚本重测（exports 键数、根出口符号解析、目录计数、tsconfig paths 计数、core/test 键并集），不再引用文件头注释的历史数字。
5. 守卫与快照：直读上列 8 个配套文件。

## §3 逐子路径逐符号新家总表

标记含义：**svc** = `api/service/<域>/index.ts`；**mdl** = `api/model/<域>/index.ts`（新建域目录的加 ★）；**fct** = `api/factory/`；**drv** = `api/driver/<名>.ts`；**cmn** = `api/common/index.ts`；**根** = `api/index.ts`；**H1/H2/H3/T** = §4 归位（H1 服务方法转调、H2 收回核心、H3 工厂装配、T 撤面+shim）。类型标注省略时表示值+类型同家。

### 3.1 根出口 `.`（实测 40 符号 → 保留 2）

| 符号 | 去向 |
|---|---|
| NovelMasterBootstrap | **根**（启动入口） |
| ZlibAccelerator | **根**（启动期宿主注册钩子） |
| TdbcError/TdbcOpen/TdbcRegistry/TdbcConnection/TdbcDriver/SqlValue/Row/ExecuteResult/BatchResult/OpenOptions | **drv**（driver/tdbc；apps 约 100 处 + tdbc 驱动/conformance 机械替换） |
| SqlTemplateParser | **cmn**（纯解析工具；common/index.ts **新增转出**） |
| Maintenance | **H2**（§4-03） |
| DbMaintenance | **H1**（§4-04） |
| DatabaseBackupExport / ProviderTableSnapshotIo | **H1**（§4-05） |
| ProviderTableSnapshot | **mdl★**（model/backup） |
| SqliteBackupHeader | **cmn**（纯字节头格式断言，无业务规则；common/index.ts 新增转出） |
| CloudSyncCoordinator / CloudSyncStatusParser / CloudSyncPaths | **H1**（§4-06） |
| ObjectStorageHeadResult / ObjectStoragePort / CloudSyncConfigInput | **drv**（driver/cloud-sync.ts 已有文件，扩 ObjectStorage 两型之外的 CloudSyncConfigInput 一并进——s3 驱动与 desktop 装配共用） |
| PersistentState | **svc**（service/persistent-state★，转出 repo 端口类型） |
| PersistentPreferences | **svc**（service/persistent-preferences，端口已有） |
| ToolRegistry | **fct**（类型随 factory/tool 装配产物转出——它带 `Map` 私有状态（`internal/domain/component/tool/tool-registry.ts:16`），按 §0.3「组件实例类型随其工厂」不进 model）+ **H3**（§4-07，值构造进工厂） |
| BuiltinTools / ToolResultBlock | **H1/H3**（§4-07） |
| SearchConfig / SearchEngine / CurlImport / PRESET_ENGINE_TEMPLATES | **H3**（§4-08）/ **H1**（§4-08）/ **mdl★**（model/search：PRESET_ENGINE_TEMPLATES、SearchConfigStore/SearchConfigPublic/SearchEngineTemplate/CustomEngineDef 类型） |
| SerializationParseText / SerializationStringifyText | **cmn**（⚠️ 现状 common/index.ts 转出清单**不含**这两个符号，它们是根面独有——common/index.ts 必须**新增转出**，只「根停转」两端会编译挂；生产消费：desktop `src/main/ipc/handlers/smart-sort-rule.ts:26`、mobile `lib/service/smart-sort-rule/impl/smart-sort-rule.service.ts:7`） |

### 3.2 按域桶逐桶

**api/abort.ts** → `model/abort`★ + `factory/abort`★ + common：
AbortScope、LongTaskHooks、ABORT_KEY、AbortRegistry（类型）、AgentAbortRegistry → **mdl**；AbortScopeFactory、AbortRegistryFactory → **fct**（apps 装配/IPC 用，值经工厂，类型进 model）；**AbortError → cmn**（统一错误构造器，归 common/errors 段——abort 桶注释本就承诺 `isAbortLikeError` 走 errors 面；生产消费：mobile `manual-compaction.service.ts`、`llm-native-fetch-shim.ts`、`mcp-request-adapter.ts`、storage 三件、`StorageConfigScreen.tsx` 等 8 文件，desktop 同批机械替换）。

**api/agent.ts** → 类型与域常量进 `model/agent`★；端口随 §4-10/14 进 `svc`；业务零件 H1：
AgentDefinition、AgentDefinitionPatch、AgentToolPolicy、AgentRunResult → **mdl**（类型）；**DEFAULT_SUBAGENT_DEFINITION、GENERAL_AGENT_ID、PENDING_RUN_ID → mdl**（域常量/哨兵字面量——desktop 有完整生产消费链：`shared/logic/agent.ts:11-14` 再导出全部四符号、`renderer/hooks/useAgentRunLifecycle.ts:4`、`renderer/features/chat/ConversationPanel.tsx:462`，不撤面）；**RunLifecycle → H1（§4-17，shouldApply 是判定规则）**；AgentRegistryService → **svc**（随端口）；**AgentTurnScope → svc**（随 §4-10 AgentTurnService 端口转出）；**AGENT_RUN_RESOLVE_KEYS → svc**（随 §4-14 端口同居转出）；AgentTurnRunner → **H1**（§4-10）；AgentDefinitionValidator → **H1**（§4-11）；AgentYamlCodec → **H1**（§4-12）；AgentTools → **H1**（§4-13）；AgentRunShared → **H1**（§4-14）；AgentProjectResolver → **H1**（§4-15）；AgentActivityTracker → **H1**（§4-16）。

**api/chat.ts** → 数据类型与 schema 进 `model/chat`（ChatProject、ChatSession、ChatMessageData、MessageAttachment、MessageContent、AnnotateDraft、SendAnnotateDraft、SessionAgentConfig、SessionAgentConfigPatch、ComposerDraftSchema、ComposerDraftTokenRange、ContentBlock、ToolUseBlock、ToolResultBlock（类型）、SkillToolRef、AtPathRef、ChatMessageKey、**type ChatMessage 与 type RollbackMode**——§4-27/§4-32 H1 后值的判定走服务，但类型标注仍需类型家：兄弟包 `tokenizer-driver-node/test/count-prompt-llm-input.test.ts:5` 与 desktop `shared/logic/chat.ts:32` 再导出层都是 type 消费）；端口随 port 文件进 `svc`（SessionService、ProjectService、UsageStatsService + UsageStats* 9 个数据类型、MessageTranscriptEffectsService、UserVfsTurnService、UserVfsTurnOp）；ChatServicesSessionDeps → **fct**（随 ChatServiceFactory）；带规则零件 → **H1**：PromptAssembler（§4-20）、AttachmentScanner（§4-21）、chatAnnotateDraftStore（§4-22）、ComposerSendPolicy（§4-23）、composerAtPath（§4-24）、composerChips（§4-24）、ChatLinkResolver（§4-25）、SkillToolRefResolver（§4-26）、ChatMessage（§4-27，值判定走服务）、MessageMetadata（§4-28）、AttachmentXmlCodec（§4-29）、VfsToolFilePath（§4-30）、userVfsTurnStorage/USER_VFS_TURN_ACK_TEXT（§4-31）、ToolSummary/AttachmentChip/RollbackConfirmView（§4-32）；SessionRuntimeSlice/MessageRuntimeSlice（→ DefaultSessionManager/DefaultMessageManager 别名）→ **H1**（§4-33）；TextBlocks → **mdl**（字面构造器，数据契约放宽桶，§0.3；desktop 生产消费 `shared/logic/chat.ts:32`，**不撤面**）。

**api/compaction.ts** → CompactionConditions、DEFAULT_HIDE_START_DEPTH → **mdl**（model/compaction-conditions★）；CompactionConditionsStore（repo 端口类型）、RunCompactionDeps、CompactionConditionEvaluator（接口形态）→ **svc**（service/compaction-conditions）；Compaction（run 编排）→ **H1**（§4-40）；CompactionFactory 已在 fct。

**api/events.ts** → EVENT_* 9 常量 + 10 payload 类型 → **mdl★**（model/events）；SimpleEventBus、EventSubscription → **cmn**（机制件，所有权例外表既有登记语义随层消解）。

**api/feature-flags.ts** → userVfsUnifiedToolTurnFlag → **cmn**（env 开关读取，无决策规则）。

**api/format.ts** → `model/chat` 流式段 + H3：
StreamMetricsLine、StreamFinalRate、StreamTokenAnchor → **mdl**（无状态公式派生，§0.3；如负责人裁定收紧，则按 §4-50 归位）；**StreamMetricsLineInput、StreamMetricsLineParts → mdl 同桶**（`StreamMetricsLine` 的出入参类型，desktop `shared/logic/format.ts:13` 生产消费）；**TokenRateSampler → mdl 仅类型**（它是 `SlidingTokenRate.createSampler` 的实例接口，自带采样序列维护语义——同刻去重、时钟回拨丢弃、重 seed（`internal/domain/component/common/sliding-token-rate.ts:18-30`），**不是公式派生**；apps 只标类型，值构造走 §4-51 工厂）；SlidingTokenRate、SLIDING_TOKEN_RATE_WINDOW_MS → **H3**（§4-51，有状态滑窗）。

**api/kkv.ts** → KkvService → **svc**（service/kkv，端口类型）。

**api/llm-protocol.ts** → 全部（LlmProtocolKind、Registry、DebugFetch、LlmSseTransport、RequestAbort）→ **drv**（driver/llm-protocol★，协议驱动契约面；apps 对这五个符号的 15 处引用机械替换到 `/driver/llm-protocol`）。

**api/mcp.ts** → 端口类型进 **svc**（service/mcp★：McpConnectionManager、McpOAuth、McpRequestFn、McpHttpRequest/Response、McpConfigStore、McpDisabledTools）；数据类型与常量进 **mdl★**（model/mcp：McpToolSnapshot、McpServerStatus、McpServerConfig、McpTransportType、McpAuthType、McpAuthConfig、McpTransportConfig、MCP_DEFAULT_TIMEOUT_MS、MCP_MIN_TIMEOUT_MS）；带规则零件 → **H1**：McpServerConfigOps（§4-60）、McpSecretRefs（§4-61）、McpServerRename（§4-62）；三个 Factory → **fct**（McpConnectionManagerFactory、McpConfigStoreFactory、McpOAuthFactory，名字与层天然吻合）。

**api/message-checkpoint.ts** → RollbackOptions → **svc**（service/message-checkpoint，随端口）；RollbackErrorGuards → **H1**（§4-63）；MessageCheckpointFactory 已在 fct。

**api/preferences.ts** → PREF_KEY_VFS_VERSION_RETENTION_LIMIT、VFS_VERSION_RETENTION_DEFAULT、VfsVersionRetention → **mdl★**（model/persistent-preferences，偏好键常量与类型同居）。

**api/prompt.ts** → 类型与布局常量进 **mdl★**（model/prompt：PersistPromptBlock、DynamicPromptBlock、PersistTextPromptBlock、PromptPreviewTurn、PromptTextCardData、PromptToolGroupCardData、**PromptWorkplaceFileCardData**、PromptWorkplaceCardData、PromptRenderContext、PromptSkillIndexEntry、PromptLlmInput、**ALLOWED_DYNAMIC_ROOT_MACROS**（动态宏白名单常量，双端 prompt-macro-input 3 文件消费）、AgentPromptLayout（布局构造器，公式派生）、DEFAULT_SKILLS_INDEX_PREFIX、DEFAULT_WORKPLACE_ASSISTANT_TEXT）；带规则零件 → **H1**：PromptBuilder（§4-70）、PromptPreviewTurns（§4-71）、ThinkingContext（§4-72）、PreviewThinkingContext（§4-73，已是 service impl，补端口与装配）、AgentPromptLayoutValidate（§4-74）、MessageBodyText（§4-75）。

**api/provider.ts** → **mdl★**（model/provider：LlmProvider、ModelSamplingParams、ThinkingLevel、SavedModelSettingsPatch、SavedModel（schema 契约）、SavedModelSettings、SavedModelDisplayName、SavedModelIdFormat、ProtocolSamplingDefaults、OPENAI/ANTHROPIC/GEMINI_SAMPLING_DEFAULTS、THINKING_LEVEL_SELECT_OPTIONS、TOKEN_COUNTER_MODE_SELECT_OPTIONS）；**svc**（service/provider：ProviderService、ProviderListItem、EditProviderPatch、CreateProviderInput、ProviderModelService）；TokenCounterMode → **H1**（§4-80）；SavedModelUuid → **H1**（§4-81）；ProviderServiceBundle → **fct**（随工厂）。

**api/session-fs.ts** → SessionFsService → **svc**（service/session-fs）。
**api/session-kkv.ts** → SessionKkvService → **svc**（service/session-kkv）；SESSION_KKV_DOMAIN_STREAM_METRICS、STREAM_METRICS_FINAL_RATE_KEY → **mdl★**（model/session-kkv）。
**api/session-run-state.ts** → SessionRunStateSettleInput → **svc**（service/session-run-state）；SessionRunState、SessionRunStatus、StreamTokenSource → **mdl★**（model/session-run-state）。
**api/settings.ts** → SettingsMessageKey → **mdl★**（model/settings）。

**api/skills.ts** → **svc**（service/skills：SkillService、SkillListScope、SkillListItem、SkillLocation、SkillMoveTarget）；**mdl★**（model/skills：SkillDomain、SKILL_ENTRY_FILE、BUILTIN_SKILL_NAMES、SKILL_NAME_PATTERN、SkillName、EffectiveSkill）；**H1**：SkillFrontMatterValues（§4-82）、NewSkillDoc（§4-83）、SkillZip/SkillZipPreview（§4-84）。

**api/sksp.ts** → **drv**（driver/sksp★ 新文件：SecretStore、SkspError、SkspRegistry、BaseSqliteSecretStore、SkspPlatform、PlatformSkspName、SkspCryptoStrategy——驱动包实现/注册面）；SkspFactory → **fct**（组合工厂，CI/脚本经它）。
**api/sksp-node.ts** → 已在 driver 目录，随 `./driver/*` 出（driver/sksp-node）。

**api/smart-sort-rule.ts** → **mdl★**（model/smart-sort-rule：SmartSortRule（schema 契约）、SmartSortCaptureKind、CompiledSmartSortRule、CreateSmartSortRuleInput、UpdateSmartSortRuleInput）；**svc**（service/smart-sort-rule：SmartSortRuleService、SmartSortRuleMoveTarget、**MatchSmartSortPatternResult**——随 §4-85 matchPattern 端口同居转出，mobile `SmartSortRuleEditorScreen.tsx:32,100` 类型标注消费）；**H1**：SmartSortRuleCompiler（§4-85）、SmartSortPattern（§4-85）、SmartSortHighlight（§4-85）、PatternInput（§4-85）。

**api/tokenizer.ts** → **drv**（driver/nmtp：TokenizerFamilyRegistry、TokenizerFamilyResolver、EncodingRegistry、EncodingHandle、TokenCounterFactory、TokenCounterFactoryDeps、TokenChunkCachePort、TokenCounter、TokenCountReading、TokenizerFamily、TokenCountCancelledError、CHARACTERS_PER_TOKEN_RATIO——计数契约与驱动注册面，老方案 §4 口径的延伸；apps 的类型引用一并改 `/driver/nmtp`）；**mdl★**（model/tokenizer：TokenizerOverride、ChatTokenMessage、CountPromptLlmInputParams）；**H1**（service/tokenizer 新端口，§4-90）：CurrentPromptTokens（PromptTokenUsage）、PromptLlmInputCount、TokenizerTextCount、IncrementalTokenCounter（§4-91 H3 工厂）、ChunkCount、OpenAiStyleMessageCount、serializePromptLlmInput。

**api/vfs.ts** → **mdl★**（model/vfs：VfsListEntry、VfsRoots（路径公式派生，§0.3；收紧替代见 §8-2）、FileHistoryEntry、CHARACTER_CARD_MAX_INPUT_BYTES→同桶）；**svc**（service/vfs：VfsService、VfsReadResult、VfsIoService + VfsImportFormat/VfsImportRequest/VfsImportOutcome/VfsExportRequest/BatchIngestRawEntry/BatchApplyReport/BatchExportSkip/BatchIngestWriter）；**H3**（§4-92，factory/vfs★：VfsRuntimeFactory 装配 RevisionAwareVfsService/VfsManager/SqliteVfsEntryRepository/DefaultVfsIoService、FileHistory 实例、SlidingTokenRate 见 §4-51）；**H1**：UserVfsTurnOps（§4-93）、UserVfsSaveBaseline（§4-94）、VfsErrorForUser（§4-95）、EntryNameValidator（§4-96）、VfsEntryOps（§4-97）、VfsMove（§4-98）、VfsZipPath/VfsZipArchive（§4-99）；VfsZipBuild/VfsZipParse 零生产消费 → **T**。

**api/workplace.ts** → **mdl★**（model/workplace：InclusionMode、SortField、SortOrder、FillPolicy、WorkplaceListRow、WorkplaceDirEntry、WorkplaceDirRule、SetDirRuleInput、SetFileRuleInput、WorkplaceRuleView、DEFAULT_WORKPLACE_DIR_RULE）；**svc**（service/workplace：WorkplaceService）；**H1**：WorkplaceEval（§4-100）、WorkplaceLabels（§4-100）、WorkplaceDisplayAssembler（§4-100）、RuleSnapshot（§4-100）。

**api/errors.ts、api/log.ts、api/i18n.ts（+catalog）** → 全部符号并入 **cmn**（common/index.ts 扩转出：AppError、AppErrorOps、Result、Outcome、Interrupt、ErrorGuards、ErrorCodes、ErrorKey；LogFactory、LogFilePolicy、Logger、LogFileEntry、LogLevel、LogRecord；createTranslator、MessageLike、MessageCatalog、CORE_CATALOGS、ErrorMessage）；catalog 两键保留（§5）。`./errors`、`./log`、`./i18n` 键撤销，约 160 处 import 机械替换到 `./common`。

**api/model/chat/presentation/（现 `./domain/chat/presentation/*` 通配）** → ToolSummary、AttachmentChip、CHIP_TEMPLATE_KEY 等 **3 桶**（attachment-chip / chip-keys / tool-summary）→ **H1**（§4-32）为 apps 主通道；`./domain/chat/presentation/*` 键撤销，**webview 例外**：`./model/chat/presentation/*` 文件粒度专用键只保留这 **3 桶**（mobile webview 渲染管线直连 dist 文件、无服务实例可调；实际消费 `row-logic.ts:6-8`、`tool-logic.ts:8` 共 2 文件 4 处，`lib/logic/chat/message-blocks.ts` 只是注释提及）。**rollback-confirm 桶不设出口键**：apps 下零消费（RollbackConfirmView/RollbackMode 的生产消费走 `/chat` 门面——`ConversationPanel.tsx:4` 经 `@shared/logic/chat`，见 §4-32），符合 §0.3「零生产消费→从出口面消失」；`infra-entry-export-snapshot.test.ts` 的 presentation 逐文件锚点相应 4→3（剩余 3 桶仍逐文件逐符号锁死，检查强度对剩余面不降，快照随出口面收窄按 §7 重生成）。9 键形态与多段解析实测依据见 §0.4。
**api/model/agent/stored-config-validity/** → StoredConfigHealth 等 7 符号 → **H1**（§4-33 尾）；通配多段路径 `./model/agent/stored-config-validity` 天然覆盖，键不变。

## §4 homing：业务规则零件归位办法

通用形态：**H1 = 在对应域服务接口加方法，impl 一行转调零件本体**（这是接口承载的协议边界，不是 nm-style 意义上的单行转手 wrapper——它背后有 port 接口与装配，删掉就把业务规则漏回出口面）；应用调用点改调服务实例；**行为不变论证 = 服务方法体是原调用表达式逐字转调，参数原样、返回原对象、异常通道不变**。服务实例一律来自现有工厂 bundle（ChatServiceFactory.createBundle / AgentServiceFactory / 各域 Factory），装配边走 service-layer-boundary 守卫的 ASSEMBLY_FACES_ALLOWED 账本补登记。

| # | 符号（现出口） | 选法 | 加/改哪个服务方法 | 应用调用点要改 | 行为不变论证 |
|---|---|---|---|---|---|
| 03 | Maintenance（根） | H2 | 会话/项目删除服务（SessionService/ProjectService impl）在删除事务提交后 `Maintenance.schedule(conn,"purge-deleted")` | mobile `useChatTabScope.ts:123,550` 的 `schedulePurge` 闭包与 `createProjectsService` 注入删除 | 同一 schedule 调用从删除发起方移进核心删除事务后钩子，任务、参数、after-commit 时机不变；启动清扫（runAllAtStartup）不动 |
| 04 | DbMaintenance（根） | H1 | 新增 `service/maintenance`★（port+maintenance.service impl+factory/maintenance）：`storageStats()`、`runMaintenance()`、`handleDbStats()` | mobile `lib/service/storage/impl/storage.service.ts:45,74`；desktop `ipc/handler-registry.ts:253` | impl 逐字转调 `DbMaintenance.create(conn)` 同名方法；IPC 绑定改绑服务方法，事务边界与 VACUUM 事务外约束不动 |
| 05 | DatabaseBackupExport / ProviderTableSnapshotIo（根） | H1 | service/maintenance 加 `exportBackup()` / `importBackup()`（impl 转调 manager/io 本体） | desktop 备份导入导出 IPC/服务 2+3 文件 | 同一 manager 方法、同一 ProviderTableSnapshot 清除/保留口径 |
| 06 | CloudSyncCoordinator / StatusParser / Paths（根） | H1 | 新增 `service/cloud-sync`★：`syncNow()`、`status()`（内含 StatusParser 转调）、`remotePaths()`（转调 CloudSyncPaths） | desktop 云同步设置/备份 2+2+2 文件 | 同一协调器实例方法与同一解析/派生函数；租约锁与换代哨兵逻辑在 impl 内不动 |
| 07 | ToolRegistry（值）/ BuiltinTools（根） | H3 | `factory/tool`★ 加 `ToolRegistryFactory.createWithBuiltins(): ToolRegistry`（体 = `new ToolRegistry(); BuiltinTools.register(r); return r;`）；ToolRegistry 类型进 model/tool | mobile `agent-tool-catalog`、`agents.service.ts`、`prompt-preview.service.ts`；desktop `agent-registry.ts`×2、`prompt-preview.service.ts`、`shared/config-forms/agent-tool-catalog`（约 7 文件） | 工厂体与两端「同序 new + register」逐字一致，返回同一形态实例；探针读数不变 |
| 08 | SearchConfig / SearchEngine / CurlImport（根） | H3+H1 | `factory/search`★ 加 `SearchConfigFactory.createStore({kkv,secretStore})`（转调 `SearchConfig.createStore`）；`service/search`★（或并入 provider 域）加 `validateTemplate()`、`parseCurl()`（转调 SearchEngine.validateTemplate / CurlImport.parseCommand） | 两端 runtime `create-*-runtime.ts` 的 searchConfig 装配 2 处；模板校验与 curl 导入界面各 1 处 | 工厂体逐字转调；校验/解析返回值与错误码不变 |
| 10 | AgentTurnRunner（/agent） | H1 | `service/agent/port/agent-turn.port.ts`★ 新增 `AgentTurnService`（`run` 等，签名 = 现 AgentTurnRunner 静态成员）；`AgentServiceFactory` bundle 增实例 | mobile `lib/service/agents/port/agent-run.port.ts`；desktop `ipc/handlers/agent.ts`、`main/services/agent-run.service.ts`（9 处 import） | impl 即现 run-agent-turn.service.ts 本体，方法体不改；runtime 端口字段与事件副作用顺序不变 |
| 11 | AgentDefinitionValidator | H1 | service/agent 加 `validateDefinition(definition)` | mobile/desktop agent 编辑保存 4 文件 | 逐字转调 validator；错误码与文案不变 |
| 12 | AgentYamlCodec | H1 | service/agent 加 `encodeYaml()` / `decodeYaml()` | 双端 agent yaml 导入导出 6 文件 | 同一编解码器，wire 格式不变 |
| 13 | AgentTools | H1 | service/agent 加 `resolveToolRegistry(probe, definition)` | desktop `prompt-preview.service.ts` 等 4 文件 | 同一静态函数转调，工具名单与顺序不变 |
| 14 | AgentRunShared | H1 | service/agent 加 `resolveCurrentId()`、`resolveCurrentDefinition()`、`resolveApplicationModelIdForRun()`（按两端口用到的成员逐个补） | desktop `agent-run.service.ts`、`ipc/handlers/agent.ts`；mobile `agents.service.ts`（8 处） | 同一共享解析器转调；解析失败沿 Result 通道不变 |
| 15 | AgentProjectResolver | H1 | service/agent 加 `resolveForProject()` | 双端 14 处 | 同一 resolver 转调 |
| 16 | AgentActivityTracker | H1 | service/agent 加 activity 读口方法（snapshot/markFinished，按 2 个调用点成员映射） | 双端 agent 活动页 2 文件 | 同一 tracker 实例（工厂装配单例），计数与时间戳口径不变 |
| 17 | RunLifecycle（含 shouldApply 判定）与 PENDING_RUN_ID（/agent） | H1 + mdl | RunLifecycle → **H1**：service/agent 加 run 生命周期判定方法（`shouldApply(uiRunning, freezeCount)` 等，impl 转调 `component/agent/agent-run-lifecycle-helpers.ts` 本体）；PENDING_RUN_ID → **mdl**（哨兵常量随 model/agent，desktop `shared/logic/agent.ts:11-14` 生产再导出） | desktop `renderer/hooks/useAgentRunLifecycle.ts:4` 经 `@shared/logic/agent`、`renderer/features/chat/ConversationPanel.tsx:462` 生产调 `RunLifecycle.shouldApply` | 同一判定函数转调；uiRunning/freezeCount 入参形态与布尔结果逐位不变 |
| 20 | PromptAssembler（/chat） | H1 | `service/prompt`★ port 加 `assemble(visibleMessages, prepareRuntime)`（impl 转调 PromptAssembler.prepare；实例经 ChatServiceFactory bundle / PromptServiceFactory 进 runtime） | mobile `lib/service/chat/session-prompt-input.service.ts:110`；desktop `main/services/session-prompt-input.service.ts:106` | 方法体 = 原调用表达式；双读 seen 集合、增量 XML、extraInfo 注入逻辑全在 manager 内不动 |
| 21 | AttachmentScanner（/chat） | H1 | service/chat 加 `scanAttachments(text)`（=scanAtPaths+scanSkills）与 `mergeAttachments(rangeResults, fullResults)`（=mergeByPath） | mobile `useChatComposerController.ts:501`、`logic/chat/composer-send-scan.ts`（2 文件 6 调用） | 逐字转调三个静态成员；去重键、正则、错误通道不变 |
| 22 | chatAnnotateDraftStore（/chat） | H1 | `service/chat/port/annotate-draft.port.ts`★ 新增 AnnotateDraftService（subscribe/upsert/clear/chip 投影等成员逐一对应 store 方法）；impl 转调同一模块级单例；ChatServiceFactory bundle 装配同一单例 | mobile `useChatComposerController.ts`、`annotate-draft.service.ts`、`composer-draft.service.ts`、`project-composer-status.service.ts`；desktop `ipc/handlers/messages.ts`、`notify-composer-status-after-kkv-clear.ts`、`project-composer-status.service.ts`（7 文件 43 处） | 同一进程内单例实例（bundle 持引用而非新建），状态与监听器集合不变 |
| 23 | ComposerSendPolicy（/chat） | H1 | service/chat 加 `evaluateSendIntent(input)` | mobile `useChatComposerController.ts:599` | 逐字转调 evaluate；门闩判定与 `attachOnly: readonly []` 形态不变 |
| 24 | composerAtPath / composerChips（/chat） | H1 | service/chat 加 `parseAtPath(text)`（返回含 AtPathRef）与 `composerChips(text)` | mobile composer 逻辑 22+5 处 | 同一解析函数转调；token 语义与 UTF-16 偏移口径不变 |
| 25 | ChatLinkResolver（/chat） | H1 | service/chat 加 `resolveChatLink(target)` | 双端 18 处 | 同一 resolver 转调 |
| 26 | SkillToolRefResolver（/chat） | H1 | service/chat 加 `resolveSkillToolRef()` | 7 处 | 同一转调 |
| 27 | ChatMessage（/chat） | H1 | service/chat 加 `isUndoSendEligible(message)`、`editableText(message)` 等按 18 处调用成员逐一映射 | mobile `useChatTabMessageActions.ts`、`message-edit.ts` 等 | 同一消息操作规则；i18n key 不变 |
| 28 | MessageMetadata（/chat） | H1 | service/chat 加 `readMetadata()` 等按成员映射 | 4 处 | 同一转调 |
| 29 | AttachmentXmlCodec（/chat） | H1 | service/chat 加 `encodeAttachmentXml()` / `decodeAttachmentXml()` | 5 处 | 同一编解码，XML 形态不变 |
| 30 | VfsToolFilePath（/chat，归属例外） | H1 | service/chat 加 `resolveVfsToolFilePath()`（例外表条目随层消解） | 5 处 | 同一转调 |
| 31 | userVfsTurnStorage / USER_VFS_TURN_ACK_TEXT（/chat） | H1 | service/chat 的 userVfsTurn 服务加 storage 存取方法与 ACK 文案常量转出口（应用经服务取） | mobile 1+6 处 | 同一 kkv 读写与同一文案 |
| 32 | ToolSummary / AttachmentChip / RollbackConfirmView / RollbackMode（/chat 与 presentation 通配） | H1 | service/chat 加 `toolSummary()`、`attachmentChip()`、`rollbackConfirm()`（impl 转调 presentation 函数）；**webview 例外**：`./model/chat/presentation/*` 文件粒度键保留 **3 桶**（attachment-chip/chip-keys/tool-summary，渲染管线无法经服务实例，§8-2）；rollback-confirm 桶撤键（apps 零消费，见 §3 尾） | mobile webview `tool-logic.ts:8`、`row-logic.ts:6-8`（走保留通配）；双端 `message-blocks.ts` ×2、chat 门面消费方改服务（desktop `ConversationPanel.tsx:883-890` 经 `@shared/logic/chat`） | 同一展示函数；桌面/mobile 侧改服务转调，webview 侧文件粒度出口面逐符号不变 |
| 33 | SessionRuntimeSlice / MessageRuntimeSlice（/chat）→ DefaultSessionManager/DefaultMessageManager 别名；stored-config-validity | H1 | 别名随 §4-33 撤：两端 runtime 装配字段类型改引 `service/chat` 端口新增的窄接口（会话建子会话、压缩读口两个管理器独有方法进端口）；stored-config-validity 经 service/agent 加 `storedConfigHealth()` 转调 | mobile/desktop runtime types 2+2 文件；stored-config 消费 2+6 文件 | 端口窄接口以管理器实例承担（与现注释口径一致）；健康判定与标签逐字转调 |
| 40 | Compaction（/compaction） | H1 | service/compaction-conditions port 加 `runCompaction(deps, options)`（impl 即现 run-compaction.service.ts） | mobile `manual-compaction.service.ts:104`；desktop `ipc/handlers/compaction.ts:94` | 同一实现；hide→缓存失效→清域顺序与「自动不清两域」不变量不动 |
| 50 | StreamMetricsLine / StreamFinalRate / StreamTokenAnchor | 备选 H1 | 若 §0.3 公式派生放宽不获确认：service/chat 加 `formatStreamMetricsLine()` 等转调 | 双端流式渲染 9+3+8 处 | 逐字转调 |
| 51 | SlidingTokenRate / SLIDING_TOKEN_RATE_WINDOW_MS | H3 | `factory/format` 或并入 factory/tool：`createSlidingTokenRate()` 工厂 | 5 处 | 工厂体 `new SlidingTokenRate(WINDOW_MS)` 逐字一致 |
| 60 | McpServerConfigOps（/mcp） | H1 | service/mcp 加 `normalizeServerConfig()` / 校验方法组 | 6 处 | 同一 ops 转调；超时常量同源 |
| 61 | McpSecretRefs（/mcp） | H1 | service/mcp 加 `buildSecretRef()` / `parseSecretRef()` | 14 处 | 同一转调 |
| 62 | McpServerRename（/mcp） | H1 | service/mcp 加 `renameServer()` | 10 处 | 同一 manager 转调 |
| 63 | RollbackErrorGuards（/message-checkpoint） | H1 | service/message-checkpoint port 加 `isRevisionBackfillRequired(error)`、`readRevisionBackfillMissingPaths(error)`、`isVfsDegradable(error)`（impl 转调 guards；MessageCheckpointFactory 产实例） | mobile `useChatTabMessageActions.ts:254-268` 等 4 文件 | 同一谓词函数；错误对象原样传入，判定结果不变 |
| 70 | PromptBuilder（/prompt） | H1 | service/prompt 加 `llmInput()`、`previewTurns()`、`cliText()`（按 11 处生产调用成员映射） | desktop `session-prompt-input.service.ts`、`prompt-preview.service.ts`；mobile 同名服务 | 同一 manager 转调；Result 通道与渲染顺序不变 |
| 71 | PromptPreviewTurns（/prompt） | H1 | service/prompt 加 `buildPreviewTurns()` | 8 处 | 同一转调 |
| 72 | ThinkingContext（/prompt） | H1 | service/prompt 加 `applyThinkingContext()` | 4 处 | 同一 manager 转调 |
| 73 | PreviewThinkingContext（/prompt） | H1 | impl 已在 service/prompt/impl，补 port 方法与 bundle 装配 | 7 处 | 同一实现对象 |
| 74 | AgentPromptLayoutValidate（/prompt） | H1 | service/prompt 加 `validateLayout()` | 4 处 | 同一校验，错误码不变 |
| 75 | MessageBodyText（/prompt） | H1 | service/prompt 加 `extractBodyText()` | 4 处 | 同一提取规则 |
| 80 | TokenCounterMode（/provider） | H1 | service/provider 的 ProviderModelService port 加 `resolveTokenCounterMode(savedModelId)`（impl 转调 TokenCounterMode.resolveForModel(this, savedModelId)，reader 即服务自身 getTokenCounterMode） | mobile `chat-prompt-tokens.service.ts:161`；desktop `chat-prompt-tokens.service.ts:313` | 同一解析函数、同一 reader（providerModels 实现端口），返回值与 Result 通道不变 |
| 81 | SavedModelUuid（/provider） | H1 | service/provider 加 `assertSavedModelUuid()` | 2 处 | 同一断言；错误码不变 |
| 82–84 | SkillFrontMatterValues / NewSkillDoc / SkillZip / SkillZipPreview（/skills；api/skills.ts 实转 15 符号，此 4 件为值面） | H1 | service/skills 加 `readFrontMatterValues()`、`buildNewDoc()`、`previewZip()`（返回含 SkillZipPreview 描述符，类型随端口转出） | 8+7+6 处 | 同一组件转调；front matter 合并规则、模板、zip 清单不变 |
| 85 | SmartSortRuleCompiler / SmartSortPattern / SmartSortHighlight / PatternInput（/smart-sort-rule） | H1 | service/smart-sort-rule 加 `compile()`、`matchPattern()`、`highlightSegments()`、`parsePatternInput()`；**MatchSmartSortPatternResult 类型随 matchPattern 端口同居转出**（mobile `SmartSortRuleEditorScreen.tsx:32,100`） | 4+4+7+16 处 | 同一编译/匹配/切分/解析函数；返回对象（含 CompiledSmartSortRule）逐位不变 |
| 90 | CurrentPromptTokens / PromptLlmInputCount / TokenizerTextCount / ChunkCount / OpenAiStyleMessageCount / serializePromptLlmInput（/tokenizer） | H1 | `service/tokenizer`★ port（PromptUsageService）：`resolve(sessionId, request, options)`、`countPromptLlmInput()`、`countText()`、`countChunks()`、`countOpenAiStyle()`、`serializeInput()`（impl 逐字转调现静态对象）；实例经 factory/tokenizer★ 进 bundle | 双端 `chat-prompt-tokens.service.ts`、token 相关服务（7+4+3+5+7+4 处） | 同一函数体；shouldBail 弃权、Outcome 通道、TokenCountCancelledError 哨兵语义不动 |
| 91 | IncrementalTokenCounter（/tokenizer） | H3 | factory/tokenizer 加 `createIncrementalTokenCounter(deps)`（体 = `new IncrementalTokenCounter(deps)`） | 23 处 `new IncrementalTokenCounter(...)` 机械替换 | 同一构造器、同一依赖形态 |
| 92 | RevisionAwareVfsService / VfsManager / SqliteVfsEntryRepository / DefaultVfsIoService / FileHistory（/vfs） | H3 | `factory/vfs`★ 新增 VfsRuntimeFactory：`createTreeService(conn)`（体 = `new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn)))`）、`createIoService(conn, sessionKkv)`（体 = `new DefaultVfsIoService(conn, new SqliteVfsEntryRepository(conn), {sessionKkv})`）、`createFileHistory(conn)` | 两端 `create-mobile-runtime.ts:182`、`create-desktop-runtime.ts:186` 及 runtime types（约 6 文件） | 工厂体与两端现装配表达式逐字一致（含 desktop 的 SessionKkvServiceFactory.create(conn) 内联），进程内单例语义不变 |
| 93 | UserVfsTurnOps（/vfs） | H1 | service/chat 的 UserVfsTurnService port 加 `createFile()`、`mkdir()`、`rename()`、`save()`、`delete()`（impl 内 build op + executeSessionOp 合一，参数与现两步一致） | mobile `lib/service/vfs/user-vfs-turn.service.ts`、`vfs-entry.service.ts`（15 处） | op 构造（allocToolIds、attachmentPath、save mapping）与执行顺序逐位不变 |
| 94 | UserVfsSaveBaseline（/vfs） | H1 | service/vfs 加 `readUserVfsSaveBaseline()` | 5 处 | 同一 manager 转调 |
| 95 | VfsErrorForUser（/vfs） | H1 | service/vfs 加 `errorForUser(error)` | 6 处 | 同一文案映射；i18n key 不变 |
| 96 | EntryNameValidator（/vfs） | H1 | service/vfs 加 `validateEntryName()` | 5 处 | 同一校验；错误码不变 |
| 97 | VfsEntryOps（/vfs） | H1 | service/vfs 加按 12 处调用成员映射的 entry 操作方法组 | 双端 12 处 | 同一组件转调 |
| 98 | VfsMove（/vfs） | H1 | service/vfs 加 `move()` | 7 处 | 同一移动规则 |
| 99 | VfsZipPath / VfsZipArchive（/vfs） | H1 | service/vfs 的 io 服务加 `parseZipPath()`、`openZipArchive()`（按调用点成员映射） | 7+8 处 | 同一 zip 规则；VfsZipBuild/VfsZipParse 生产零消费 → 撤面，测试走 shim |
| 100 | WorkplaceEval / WorkplaceLabels / WorkplaceDisplayAssembler / RuleSnapshot（/workplace） | H1 | service/workplace 加 `evaluate()`、`labelFor()`（labels 组）、`assembleDisplay()`、`ruleSnapshot()` | 4+12+5+8 处 | 同一组件转调；排序/填充/规则评估口径不变 |

**T 通道（生产零消费、撤面即可，不占服务方法）**：VfsZipBuild、VfsZipParse（实测 apps 生产 0 引用）。**不进 T 通道的易误判项**：TextBlocks 维持 **mdl**（§3.2 chat 行，desktop `shared/logic/chat.ts:32` 生产消费，非零）；PENDING_RUN_ID/RunLifecycle/DEFAULT_SUBAGENT_DEFINITION/GENERAL_AGENT_ID 有 desktop 生产消费链（`shared/logic/agent.ts:11-14` 再导出 → renderer 两文件，B2 实测），分别归 mdl×3 与 H1 §4-17；AttachmentChipDescriptor 随 attachment-chip 桶走保留的 3 桶通配；rollback-confirm 桶整桶撤键（apps 零消费，消费走 `/chat` 门面，见 §3 尾）。两端测试经 `apps/mobile/test-utils/core-shim.ts` 与 desktop 测试深路径导入补齐，断言不删不弱。

## §5 package.json exports 目标值

见 §1 JSONC 全表（**9 键**）。实施要点：

1. 现值 37 键中，28 个按域键（含 `./factory` 改写保留）与 `./errors ./log ./i18n ./tdbc ./nmtp ./sksp-node ./stored-config-validity ./domain/chat/presentation/*` 全部撤销或改写为层键；`./common` 与两个 catalog 深键保留现值。
2. types 条件与 import 同名（`.d.ts`/`.js`），与现状一致；不加 `require` 条件（包是 ESM-only，现状即如此）。
3. **presentation 必须单列文件粒度键**：只有 `./model/*`（target `*/index.js`）时，`@novel-master/core/model/chat/presentation/tool-summary` 会被当域目录展开成不存在的 `tool-summary/index.js`（修订轮 temp 副本实测，B3）；补 `./model/chat/presentation/*`（target `*.js`）后实测解析成功，且 `./model/*` 的多段捕获不受影响、node 最长前缀胜出成立、TS bundler（mobile）与 NodeNext（desktop）双模式 traceResolution 通过。两键并存是实测收敛的最终形态，无回退方案。

## §6 同步清单（全量，按文件列数量）

| 文件 | 改什么 | 量 |
|---|---|---|
| packages/core/package.json | exports 全表按 §1 重写 | 37 键 → 9 键 |
| packages/core/src/api/ | 删 24 个域桶（25 个平铺 .ts 中保留 index.ts 重写）；index.ts 按 §3.1 重写；service/ 16 域新建 index.ts（+persistent-state、mcp、maintenance、cloud-sync、search 等新域）；model/ 新建约 15 个域 index（abort、agent、backup、chat、compaction-conditions、events、mcp、persistent-preferences、prompt、provider、session-run-state、settings、skills、smart-sort-rule、tokenizer、vfs、workplace、character-card、search）；factory/ 增 abort、tool、search、mcp（迁移）、vfs、tokenizer、maintenance、cloud-sync、format 等工厂文件并扩 index；driver/ 增 sksp.ts、llm-protocol.ts（新文件，转出件）；common/index.ts 扩 errors/log/i18n/事件/开关/备份头/SQL 模板/**SerializationParseText+SerializationStringifyText（现状 common 面无此两符号，必须新增转出，见 §3.1）/AbortError** 转出 | 删 24、增约 45 |
| apps/mobile/src | import 机械替换：`/errors`、`/log`、`/i18n`→`/common`；`/chat /agent /vfs /provider /prompt /skills /workplace /smart-sort-rule /mcp /abort /compaction /kkv /session-* /preferences /feature-flags /events /format /tokenizer /llm-protocol /sksp /factory` 按符号查 §3 表改层路径；`/nmtp /tdbc /sksp-node`→`/driver/*`；`/stored-config-validity`→`/model/agent/stored-config-validity`；`/domain/chat/presentation/*`→`/model/chat/presentation/*`（rollback-confirm 桶撤键，无消费方） | 496 条（含 4 处动态；python 字节级脚本批量替换，单点核对） |
| apps/mobile/test-utils/core-shim.ts | 直连 dist 深文件，多数不受影响；被撤面且测试仍需的符号按 §4-T 补条目 | 核对+若干新增 |
| apps/mobile/jest.config.js | moduleNameMapper 的 core 条目全部改层路径；根 `.` 映射与 core-shim 不变；presentation 通配映射改 3 桶新路径 | 约 30 条 |
| apps/mobile/metro.config.js | coreDistSmokeFiles：`api/chat.js`、`api/provider.js` 两行改为新层文件（如 `api/service/chat/index.js`、`api/factory/index.js`）；`coreChatJs` 内容探针改读新文件并断言等价锚点（ChatMessage 经服务转出后探针语义不变——改断言新出口文件含对应符号） | 2 处清单 + 1 探针 |
| apps/desktop/src+renderer+shared+test | 同 mobile 的机械替换；`shared/logic/agent.ts` 再导出层按 §3.2 agent 行改（mdl 3 常量 + H1 §4-17 服务） | 311 条（含动态） |
| packages/core/tsconfig.test.json | 34 条 paths 改层路径 | 34 条 |
| packages/core/test/package-exports/ | SUBPATHS 改 9 键（含 presentation 专用键）；30 个快照按新面重生成（collectNamedExports 机制不变）；exports-resolve-api 键集更新（仍逐键锁 dist/api）；duplicate-export-consistency 锚点改（Compaction 同源断言改指 service impl）；main-entry 快照重生成 | 6 文件 + 30 快照 |
| packages/core/test/architecture/ | service-layer-boundary：ASSEMBLY_FACES_ALLOWED 补新工厂→service 账目（文件名变），规则本体不动；infra-entry-export-snapshot：presentation 逐文件锚点 4→3（rollback-confirm 桶撤键，剩余 3 桶仍逐文件逐符号锁死，见 §3 尾）、tokenizer/nmtp 锚点改 driver 层路径；domain-layer-direction：不动 | 2 文件 |
| scripts/check-public-ownership.mjs | 扫描对象从平铺桶改 4 个层目录的 index.ts；判定从「桶名=域」改为「层内只许本层物」（§0.3 表的机器可判子集，含「组件实例类型随其工厂」判据）；EXCEPTIONS 表条目随层消解逐条迁移并保留 why | 1 文件重写 |
| knip.json | core entry `src/api/**/*.ts` 不变；核对无死键 | 0–1 处 |
| 兄弟包（排除 core 后实测 60 文件） | tdbc 面→`/driver/tdbc`；sksp 面→`/driver/sksp`、`/driver/sksp-node`；nmtp 面→`/driver/nmtp`；tokenizer 驱动的 `/tokenizer` 类型引用→`/driver/nmtp` 或 `/model/tokenizer`；s3 驱动根引 ObjectStorage* → `/driver/cloud-sync`；**`/common` 不变但 s3 的 `/errors` 3 处改 `/common`**（`packages/cloud-sync-driver-s3/src/create-s3-object-storage.ts:2-3` 生产 + `test/s3-object-storage.test.ts:10`）；**`tokenizer-driver-node/test/count-prompt-llm-input.test.ts:5,7` 非纯机械**：`type ChatMessage` 改 `/model/chat` 的类型形态（§3.2 chat 行），`AgentPromptLayout`/`PromptRenderContext` 改 `/model/prompt` | 60 文件 |
| apps/mobile/src/web/*/webview | presentation 深路径改 `/model/chat/presentation/*`（实际消费 2 文件 4 处：`row-logic.ts:6-8`、`tool-logic.ts:8`；`lib/logic/chat/message-blocks.ts` 仅注释提及不动） | 2 文件 4 处 |
| desktop eslint / vite / tsconfig | renderer 禁引规则与别名不涉 core 路径，不改 | 0 |

机械替换统一走 python 字节级读写脚本（保留换行符），映射表先在本方案 §3 生成、逐条替换后以 typecheck+测试双门验收；单点语义改动（服务方法、工厂文件）用编辑工具。

## §7 执行顺序与验收

1. **布局阶段（机械）**：按 §3 建/删文件、重写 exports、跑替换脚本改两端/兄弟包/测试/垫片/映射/快照/守卫路径。此阶段零逻辑改动。
2. **归位阶段（§4 逐条）**：每条 H1/H2/H3 独立提交粒度——加 port 方法 → impl 转调 → 工厂装配 → 应用调用点替换；逐条自验「同一输入同一输出同一错误」。
3. **验收门（全绿才算完）**：`npm run build -w @novel-master/core`；`node --test packages/core/test/package-exports/`（快照与解析锁）；`node scripts/check-public-ownership.mjs`（改写后）；`node --test packages/core/test/architecture/`；core 全测；`npm test -w apps/mobile`（jest 走新映射）；`npm run test -w apps/desktop`；knip。以上未实跑的项在执行报告里如实标注。
4. **本方案文档的落库**：审查员建议修订后 git 提交；本迭代任务硬约束 1 禁止任何 git 写操作（add/commit/…），两者冲突时按硬约束执行——文档以未跟踪文件落盘（`git status` 显示 `?? docs/Iterations/core-api-internal/layer-exports-plan.md`），提交由负责人或获授权的后续步骤完成（见 §8-6）。

## §8 上报事项 / 待负责人确认

1. **model 层「数据契约值」放宽**（§0.3）：zod schema、域常量、选项表、字面构造器、纯公式派生（VfsRoots、AgentPromptLayout、SavedModelDisplayName、StreamTokenAnchor、SavedModel*、TextBlocks 等）是值导出，「model 只导出类型」的严格读法下无层可去。本方案取放宽读法；若不放宽，这批符号全部转 §4-H1（VfsRoots 74 处、SavedModelDisplayName 17 处等服务方法化，工作量显著上升）。**带私有状态的组件不在此放宽内**（ToolRegistry 类型随 factory，见 §0.3/§3.1）。
2. **presentation webview 例外收窄为 3 桶**（§3 尾、§4-32）：键形态已按审查 B3 收敛为 9 键并实测（§0.4/§5-3）；例外只保留 attachment-chip/chip-keys/tool-summary（webview 实际消费 2 文件 4 处），rollback-confirm 桶因 apps 零消费撤键。mobile webview 渲染管线直连 dist 文件、无服务实例可调，是这 3 桶不能服务化的唯一原因（第二处放宽）。
3. **Maintenance H2（§4-03）**：应用侧 `schedulePurge` 闭包还注入给 `createSessionsService` 等其它工厂（grep 所见 2 处注入点）；收回核心后须确认核心删除服务的全部触发场景都覆盖（导入清空、项目级联删除等），漏一个场景即行为缺口——实施时先列全核心删除入口再动。
4. **tokenizer 面的 apps/驱动共用符号归属**（§3 tokenizer 行）：`TokenCounter`、`TokenizerFamilyResolver` 等既被 apps 类型引用又被驱动消费，方案归 `/driver/nmtp`（老方案 §4 口径延伸）；若负责人希望 apps 侧只认 `model/tokenizer`，需要把契约类型复制面（re-export）进 model，属口径选择。
5. **events 常量进 model/events**：EVENT_* 常量是域常量（§0.3 判 model）；若负责人认为事件常量属通用机制，则挪 `common`，一行搬家的事。
6. **方案文档的 git 提交**：审查员应改项要求修订后提交，任务硬约束 1 禁止 git 写操作——已按硬约束不提交（§7-4），是否由负责人提交请裁定。
