# 摸底报告：守卫、按路径基线表与桌面端联动面

service-rules 前置调查（2026-12-10）。工作区 `D:/worktree/di`，分支 `plan/service-rules`，HEAD `366b9bc3b`（= 主线合并提交，实跑 `git log --oneline -1` 核对）。本轮只读不写源码；文中统计除标注「未实跑」外都来自本会话实跑的 grep / ls / node / 门禁命令。

风格依据：已通读 `.agents/skills/nm-code-style/SKILL.md` 与 `.agents/skills/nm-rn-style/SKILL.md`。上一轮同题底本 `docs/Iterations/service-composition/inventory-guards.md`（HEAD `07b511a8e`，早于合并提交，行号与 holder 时代结论已过时，本文全部按当前 HEAD 重测；其第五节命令表仍可沿用，本文不重复）。

---

## 一、架构守卫测试清单

### 1.1 核心包 packages/core/test/architecture（4 件，node:test，全部带「守卫有牙」夹具）

#### ① api-factory-layout.test.ts（54 行）
- 查什么：`src/api/factory` 根下除 `index.ts` 外不许有平铺 .ts（收集器 `:21-26`，断言 `:29-36`；夹具 `:38-54`）。
- 写死路径：`FACTORY_ROOT` = `src/api/factory`（`:18`）。
- 六规则后：不红（规则四/五不改 factory 目录布局；新增 store 服务工厂进功能子目录即合法）。

#### ② domain-layer-direction.test.ts（794 行）
- 层序 infra → model → component → repo → manager → service（`LAYER_ORDER :36`），判定器 `judgeRule :160-173`；**type-only 不豁免**（头注 `:8`）。守卫范围 = `internal/domain`、`internal/infra`、`api/service` 三棵子树，`internal/`、`api/` 前缀在 `layerOf :128-129` 解包。
- 账本两个：
  - `R3_CROSS_MANAGER_ALLOWED`（manager 跨功能登记表，`:39-118`，40 条）——**放行集合，无失效断言**（条目死了不红，只是冗余）；
  - `MIGRATION_DEBT`（`:293-330`，键 = `<文件相对路径 posix> -> <import 说明符>`）——账外即红、账内失效也红（`:366-382`）。与规则三相关的存量键：`attachment-xml-codec` 组件引 vfs XML 两条（`:309-311`，附件 XML 编解码正是规则三分支点名的 AttachmentXmlCodec 的底层零件）、session-kkv repo port 类型引 6 条（`:323-329`）。
- 结构与命名守卫（接口归位，用户 2026-12-06 拍板）：结构① domain/{model,component,manager} 无 `*.port.ts`（`:509-516`）；② repo/<功能>/ 一级只有 port/、impl/（豁免子组 usage-stats/search `:522`）；③ **service/<功能>/ 一级只有 port/、impl/**（`:532-539`）；④ service/** 无 logic 目录（`:541-548`）；命名① manager 只 `*.manager.ts`（`:550-556`）；② repo impl 只 `*.repository.ts`（`:558-569`）；③ **service impl 只 `*.service.ts` + index.ts**（`:571-582`）。
- 其余：T-L1 旧层目录禁令（`collectLegacyDirs :199-230`）；T-L6 component 纯度（`:233-257`）；R4 硬断言（`:384-395`）；test 树 import 存在性（`:607-624`，夹具豁免表 `:595-598`）；api 声明面只引 api/**、internal/**（`:626-651`）；generated/ 专区（`:663-722`）；sksp 闭包零 node:（`:749-793`）。
- 六规则后：
  - 规则三（壳类合并、管理器退役）删 manager 文件 → 命名①不红（少文件合法）；`R3_CROSS_MANAGER_ALLOWED` 里指向被删管理器域的条目变冗余不红；`MIGRATION_DEBT` 若有键指向被删/被搬文件则「失效即红」，修法是清账。
  - 规则三分支（9 个纯零件服务搬 api/common）删 `api/service/<域>/impl/*.service.ts` 与 port → 结构③/命名③不红；**但 9 个域的 `impl/`、`port/` 目录可能被删空**，结构③的遍历对象是 `<功能>/` 下的目录（`:534-537`），域根只剩 `index.ts` 时合法、不红。
  - 规则四（store 立服务）新增 `api/service/<域>/port+impl` → 结构③要求它们按 port/impl 布局落位，**这是新文件必须满足的形状约束**；被搬出 `internal/domain/repo/.../port/` 的 store 契约（如 `CompactionConditionsStore` 现住 `packages/core/src/internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.ts:12`、`McpConfigStore` 现住 `internal/domain/repo/mcp/port/mcp-config-store.port.ts:26`）若留在 repo 层则不违例，若被搬进 service 层则走 ③ 形状。

#### ③ service-layer-boundary.test.ts（569 行，服务降级阶段二目标态）
四条规则与三个账本（键格式全部含文件路径）：
- **① api/service 跨域互引绝对禁止、无账本**（判定 `:218-223`，断言 `:379-387`；type import 也红，夹具 `:446-458`）。
- **② internal 全树 + api/factory 禁引 api/service、api/factory 声明面**（来源树 `:78`，目标判定 `:80-82`；账本 `ASSEMBLY_FACES_ALLOWED :96-162` 约 40 条装配边，账外即红、**账内失效也红** `:397-403`）。api/factory 组织内互引放行（`:184`）。
- **③ 仓储禁引管理器/服务**（判定 `:227-232`；`REPO_DOWNWARD_DEBT :234-239` 现为空 = 绝对化）；断言 `:406-422`。
- **④ 服务实现不得调用另一服务**：走 TypeScript 编译器类型解析（`collectServiceToServiceCalls :260-317`），「另一服务」= `port/*.port.ts` 接口（`XxxDeps`/`XxxOptions` 载体除外，`:248-253`）与 `impl/*.service.ts` 类（`:255`）；键 = `<impl 文件> -> <服务类型>.<成员> ×<次数>`，**多调少调都红**（`:424-442`）。账本 `SERVICE_CALL_DEBT :331-345` 现存 2 键：
  - `api/service/agent/impl/run-agent-turn.service.ts -> AgentRegistryService.list ×2`（`:343`）；
  - `api/service/session-fs/impl/session-fs.service.ts -> MessageRollbackService.rollbackToMessage ×1`（`:344`）。
- 六规则后：
  - **②是本轮最重的红面**。规则四把 store 装配改成服务后，api/factory（或新工厂）对新增 `api/service/<域>/impl|port` 的每条装配边都要逐条登记；同时规则五改工厂返回类型时，账内条目若失效（如 `api/factory/skills/create-skills-service.ts -> @/api/service/skills/impl/skills.service.js` `:140-141`——`createManager` 被 `create` 取代后 import 形态变了但文件边还在，不红；真正红的是边消失）也必须删键。
  - **④的 2 个键与规则三联动**：`AgentRegistryService` 按规则三（对象表零件搬进服务实现、管理器不再单独存在）要么整体消失（键失效→红，须删）、要么仍以服务形态存在；`session-fs` 的键注明「分层门面不是可内联的薄包装」——若规则三认定它一行转手不合法，键随实现重写消失，同样要清账。
  - ①不受影响（9 个纯零件服务的消费方都在各自域内或 app 侧）。
- 守卫缺口：④只抓「调用」，**抓不到别名导出**（规则一反例 `export const annotateDraftService = chatAnnotateDraftStore` 不产生任何调用边）；也不抓「壳类每个方法都一行转手」本身。

#### ④ infra-entry-export-snapshot.test.ts（324 行，T-L8 出口符号快照）
- 逐符号精确相等（多导出/漏导出都红）：4 个 driver 入口（`INFRA_ENTRY_PRE_CONTRACT :40-70`，其中 `./driver/sksp` 面 5 符号含 `SecretStore` `:45-51`）、`./driver/nmtp` 收敛契约 12 符号（含 **`TokenizerFamilyRegistry`** `:203`，`INFRA_ENTRY_CONTRACT_SNAPSHOT :187-206`）、**`src/api/common/index.ts` 具名导出全集**（`COMMON_FACE_CONTRACT :87-177`，88 符号）、`./model/chat/presentation/*` 文件清单 + 逐文件符号面（`:208-225`，测试 `:311-323`）。
- 六规则后：
  - **规则三分支必红**：9 个纯零件搬进 `api/common` 后，`COMMON_FACE_CONTRACT` 的新增符号要登记（它锁的是全集，多一个符号就红）；同时 `@novel-master/core/service/<域>` 出口撤符号（如 `VfsParts`、`DefaultMcpConfigService`、`DefaultCompactionRunService`、`PromptAssemble`）会牵动 package-exports 的子路径快照（见 1.4 末尾）。
  - **规则四必红**：`TokenizerFamilyRegistry` 搬出 `./driver/nmtp`、`SecretStore` 搬出 `./driver/sksp`（或类型换服务接口）都要同步这两张契约表；两端 runtime 里的 `typeof TokenizerFamilyRegistry` 字段类型（desktop `desktop-runtime-singleton.ts:108`、mobile `runtime.port.ts:110`）随之改。
  - 入口路径从 `package.json exports` 反推（`entrySrcRel :230-244`），出口键不变则不涉路径问题。

### 1.2 手机端守卫（apps/mobile/__tests__）

#### chat-sessions-static-guard.test.ts（1612 行，主守卫，jest）
五组守卫（行号为当前 HEAD）：

| 组 | 位置 | 查什么 | 写死路径 |
|---|---|---|---|
| T-U0 目录迁移 | `:594-825` | `GONE_PATHS`（`:366-516`，130+ 条逐条 `existsSync === false`，含 3 个旧 holder 与平铺仓储老位置 `:508-515`）；`DEAD_PATH_TOKENS`（`:116-363`）全仓字符串扫描（`:604-616`）；各片区 `readdirSync` 清单精确相等断言 | 大量。与规则三/六直接相关：`lib/service/chat/impl` 六件清单（`:657-661`，toContain）；17 个服务域根锁 `['impl','index.ts','port']`（`SERVICE_DOMAINS :777-780`，**精确相等**）；`lib/service/vfs/impl` 五件清单（`:782`，**精确相等**）；`bootstrap/` 只许 `app-entry.ts` + `create-mobile-runtime.ts`（`:734`，精确相等） |
| T-U0 ui 纯度 | `:827-906` | ui/ 不引 navigation/services/shell、lib/manager、lib/repository（含 type）、业务层运行时值、老 hooks/、退役 theme/ | 正则写死层目录名 |
| T-U1 层方向 | `:908-1013` | screens→components→hooks→service→manager→repository 单向（`importing() :916-919`）；`lib/repository/<功能>/port` 八目录只有类型导出（`REPO_PORTS :946`，九个功能名写死）；各层与 shell 不直引 `lib/repository/<功能>/impl`（`:962-974`，registry.ts 豁免 `:968`）；service 不引 screens/components/hooks（`:992-995`）；manager 不引 screens/components/hooks/service（`:997-1000`，债 `MIGRATION_DEBT_MANAGER_SERVICE :576`）；repository 不引上五层（`:1002-1005`） | 正则 + 层目录名 |
| T-U2 迁移债 | `:1021-1031` | `MIGRATION_DEBT_MOVED_IMPL`（`:589-592`：`src/lib/service/storage/impl/log-sink.mobile.ts` 1 处、`src/lib/infra/db/db-file-path.ts` 1 处）实测集合与登记完全相等 | 键就是文件路径 |
| 服务组装规则十~十三 | `:1033-1298` | 规则十：界面/hooks/logic/model 对 `@/lib/service/<域>/(impl\|port)` 深引为零（`DEEP_SERVICE_IMPORT :1064`，`:1193-1195`）；规则十一① RuntimeHolder 字样零残留（`:1197-1207`）②空参 `Services.get()` 为零（`:1209-1211`）③具名取用 ⊆ 41 个服务行清单（`SERVICE_ROW_NAMES :1072`）+ 白名单一条（`:1074-1076`，`:1213-1222`）；规则十二① lib/service 跨域引 impl\|port 为零（`:1224-1226`）②引仓储 impl 只许 registry.ts 与登记债（`:1228-1230`）④ impl\|port 内不取登记表（`:1232-1234`）；规则十三 扫描面零 `MobileNovelMasterRuntime` 标识符与 runtime 成员访问（`:1236-1242`，豁免 `RUNTIME_EXEMPT :1084` = registry.ts + service-set.port.ts） | 行名清单、白名单文件、豁免清单全按路径/名字记键 |
| mobile-boundary 规则一~九 | `:1301-1612` | 规则一：界面层 `@novel-master/core*` 值符号 ∈ `CORE_UI_TOOLS` 白名单（`:1355`，56 符号；namespace/默认导入一律红）；规则二：import bootstrap/ 只许 `@/bootstrap/app-entry` 且消费方只有 `novel-master-context.tsx`（`:1394-1396`，全仓扩面 `:1511-1516`）；规则五/六：界面与 hooks 不引 lib/manager、lib/repository（值与 type）；规则七：utils 禁引 service/manager/repository；规则九：引 `@/lib` 只许白名单目录（界面 `UI_LIB_DIRS_OK :1378`、hooks `:1379`，infra 仅 i18n/icons 特例 `:1390`） | 白名单与唯一消费方路径写死 |

- **六规则后 mobile 主守卫的红面**：
  - 规则六（工厂改类）：文件名不变则清单锁不红；`SERVICE_ROW_NAMES`（41 行名）不变不红。真正要同步的是 registry.ts 行体从 `createXxx(...)` 改 `new Xxx(...)`——`registry-rows.test.ts` 的三档断言随行体自动跟进（见下），但 (c) 静态档的副作用符号扫描要求**类构造函数同样不抛/不订阅/不定时**，规则六落地时类构造体要满足同一口径。
  - 规则二（手机端服务不引核心包服务）：**主守卫没有任何一条拦「lib/service 引 `@novel-master/core/service`」**——规则十只拦 mobile 自家 impl|port 深引，规则十二①只拦域间互引。这是缺口，也是规则二落地后的新守卫位。
  - 规则三分支：`CORE_UI_TOOLS`（`:1355`）里 `SmartSortParts / SearchParts / ChatParts / VfsParts / ChatPresentationService / PromptService / WorkplaceOpsService` 是按符号封口的——零件符号从 core 出口撤出后白名单条目变冗余（不红，守卫只查 import 是否在名单内），但界面若改引新名字必须先入清单；清单「只增不改」纪律（`:1338-1341` 注释同时给了「旧零件名随出口撤出从本清单删除」的先例口径）。

#### registry-rows.test.ts（登记表逐行，jest）
- 三档：运行时两档经 `__rowEntries`/`__callRow` 逐行直调行工厂（不抛、返回非空普通对象；构造期绑定行真走取件链，互读环红）；静态档从 `registry.ts` 源码解析 import 与行体（`parseRegistrySource :121-...`，扫描 `:297`），断言行体工厂构造体直接语句不含 throw / register( / subscribe( / addEventListener( / setTimeout( / setInterval(（`FORBIDDEN_CONSTRUCTOR_TOKENS :112-120`，抽取函数 `findFactoryBody :192`）。
- 写死路径：`REGISTRY_SOURCE_PATH`（`:108`）、`CORE_TURN_SERVICE_IMPL_PATH` = `packages/core/src/api/service/agent/impl/run-agent-turn.service.ts`（`:109-110`，注释明说「core 职责方搬文件时此表随改」）。
- 六规则后：规则六改行体为 `new` 后三档自动跟上（解析器认「`名: 表达式,` 单行」`:130` 附近口径）；规则三若搬 `run-agent-turn.service.ts` 则 `:109` 必须同步。

#### 其余 mobile 守卫（各 1 行结论）
- `settings-copy-static-guard.test.ts`：CJK 文案守卫，`EXEMPTIONS` 按文件路径+片段记键（`:26-68`，含 `src/lib/service/registry.ts:30`、`src/lib/service/mcp/impl/mcp-runtime.service.ts:48`、`src/lib/service/chat/impl/prompt-preview.service.ts:65` 等 4 条 service impl 条目），「每条豁免都真实命中一处，过期登记要删」（`:145-152`）——**规则二/六改这些 impl 文件时，豁免条目随文件搬家/改名同步，否则悬空红**。
- `lib/placement-rules.test.ts`：lib/ 零 tsx、零 React 运行时值；`ALLOWED_RN_API_FILES`（`:74-83`）按路径记键，含 `lib/service/chat/impl/session-stream-unit-manager.service.ts:80`、`lib/service/mcp/impl/mcp.service.ts:81`、`lib/service/storage/impl/db-backup.service.ts:82`，「豁免登记不悬空」（`:153-157`）——同名风险。
- `tokenizer-driver-import-guard.test.ts`：lib/service + lib/logic 零驱动包内部子路径（白名单 `:27-32`），与规则二/六无关但扫描面是 lib/service。
- `vfs-path-usage-static-guard.test.ts`：自拼根路径禁令，`EXEMPT` 现为空（`:39`），有「登记的豁免文件必须真实存在」反悬空断言（`:102-107`）。
- `webview-asset-guard.test.ts`：Android/iOS 出包与退役包目录清单（写死 `android/app/build.gradle`、`scripts/build-webview.mjs`、`pbxproj` 路径 `:32-34`），与规则无关。
- `chat-tab-provider-static-guard.test.ts`：ChatTabProvider 无运行态标识 + `useChatTabScope` 只走 `Services.get('chatSessions'/'chatProjects')`（`:76-77`），行名写死——规则六行名不变则不红。

### 1.3 桌面端测试（apps/desktop/test 中与架构/装配相关的）

| 测试 | 查什么 | 写死路径 | 六规则后 |
|---|---|---|---|
| `runtime-boundary.test.ts` | src/main/runtime 对外只许引 `desktop-runtime-singleton` 与平台件 `resolve-app-icon`（白名单 `:31`，只减不增断言 `:108-110`）；装配四件必须在位（`ASSEMBLY_FILES :33`） | `src/main/runtime` 目录 + 六个文件名 | 规则四/五改装配不改入口形态——不红；新增装配件进 runtime/ 即红（白名单按文件名封口 `:128-130`） |
| `runtime.test.ts` | 真装配冒烟：SKSP 驱动注册（`:22`）、project.create（`:34`）、secretStore round-trip（`:49`），直接调 `DesktopRuntimeFactory.create()` 与 `runtime.<字段>` | 字段名（`dbPath/projects/secretStore`） | 规则四把 store 字段改服务接口后，断言字段名若变（如 `secretStore`→服务行）要随改；现在这三字段名在两规则下都不动 |
| `chat-prompt-tokens.test.ts` T-T10（`:552-569`） | `src/main/services/` 整目录零 `@novel-master/tokenizer-driver-node` 引用（mobile 半边在 `tokenizer-driver-import-guard.test.ts`） | services 目录名 | 不红 |
| `no-raw-console.test.ts` | src/main 零裸 console（`:30-43`） | src/main 目录 | 不红 |
| `vfs-path-usage-guard.test.ts` | renderer + main 自拼根路径禁令；`EXEMPTIONS` 现为空（`:26`），带反悬空语义（同 mobile 口径） | renderer/、src/main 目录 | 不红 |
| `renderer-typecheck-ratchet-identity.test.ts` | 棘轮身份与行列无关（CR-F13，`:34` 起）；棘轮本体 `scripts/check-renderer-typecheck.mjs` 读 `typecheck-renderer-baseline.json`（`maxErrors/known` 现为 0/`[]`） | 基线 JSON（`file: code: message` 身份键，刻意无行列） | 不红（基线空） |
| `settings-nav-guard` / `readonly-panel-stale-guard` | renderer 行为单元测试，非架构守卫 | — | 不红 |
| `smoke.test.js` / `packaging.test.js` | Electron 入口/preload CJS 形态回归 | — | 不红 |

### 1.4 六条规则 × 现有守卫红面汇总

| 规则 | 现有守卫会红的地方 | 要同步的账本/清单 |
|---|---|---|
| 一（禁别名导出） | **没有守卫会红**（缺口，见 1.5-1） | 无 |
| 二（手机端服务不引核心包服务） | **没有守卫会红**（缺口，见 1.5-2）；改造后 `settings-copy`/`placement-rules` 的按路径豁免若文件改名要同步 | `settings-copy EXEMPTIONS`、`ALLOWED_RN_API_FILES`（若文件名动） |
| 三（壳类合并 + 纯零件搬 api/common） | `service-layer-boundary` ②账内失效边红、④的 2 键失效红；`domain-layer-direction` 的 `MIGRATION_DEBT` 若有键指向被删文件则红（attachment-xml-codec 组件两条 `:309-311` 是同族候选，其去留随零件搬迁定）；`infra-entry-export-snapshot` 的 `COMMON_FACE_CONTRACT` 必红（api/common 新增符号） | `ASSEMBLY_FACES_ALLOWED`、`SERVICE_CALL_DEBT`、`MIGRATION_DEBT`、`COMMON_FACE_CONTRACT`、mobile `CORE_UI_TOOLS`（撤旧符号）、package-exports 子路径快照、desktop `@shared/logic` 转出、metro `coreDistSmokeFiles`（若涉及文件搬家） |
| 四（store 立服务） | `service-layer-boundary` ②新增装配边账外红（每条 factory→service 边都要登记）；`infra-entry-export-snapshot` 的 `./driver/nmtp`、`./driver/sksp` 契约表红（符号搬家）；结构③要求新服务按 port/impl 落位 | `ASSEMBLY_FACES_ALLOWED`（新增条目）、`INFRA_ENTRY_CONTRACT_SNAPSHOT`、`INFRA_ENTRY_PRE_CONTRACT`、两端 runtime 契约类型、package-exports 快照 |
| 五（工厂只返回服务接口） | **没有守卫会红**（缺口，见 1.5-3）；现存反例改掉后 `service-layer-boundary` ②的 skills/workplace 装配边条目形态变化但不失效 | `ASSEMBLY_FACES_ALLOWED`（若 createManager 并入 create 后 bootstrap 的 import 符号变化，边键仍同文件不红；`internal/bootstrap/skills/seed-builtin-skills.ts:179` 是 `createManager` 的唯一 bootstrap 消费方） |
| 六（服务统一类） | `gate bare` **现在就是红的**（见二-4，9 处新增全是规则六要消灭的 createXxx 裸函数——改成类后这 9 键消失，门自动转绿）；`registry-rows.test.ts` 静态档要求类构造体同样零副作用；`chat-sessions-static-guard` 的清单锁在文件名不变时不红 | `bare-exports-baseline.json`（消失键无需重写，减少是改善）、`registry-rows.test.ts`（若 registry 行体解析口径要认 `new`）、`settings-copy`/`placement-rules` 按路径豁免（若文件改名） |

补充（package-exports，`packages/core/test/package-exports/` 5 件，上一轮已盘点）：`public-subpath-allowlist.test.ts` 按 49 个子路径逐个与 `snapshots/*.json` 精确相等——规则三撤 `service/<域>` 符号、规则四新增服务域都要重建对应快照；`exports-resolve-api.test.ts` 需先 `npm run build -w @novel-master/core`（其 `:9-15` 注释）。本轮未实跑该目录（需要 dist 构建产物）。

### 1.5 守卫缺口（六条规则需要新增的守卫）

1. **禁止服务文件直接导出别名**（规则一）：nm-style hygiene 的 `PASS_THROUGH` 只认「单 return 转手函数」，`export const A: Port = B;` 这种无函数体别名明确在其盲区（nm-code-style SKILL §4.1「引用别名」节 `:96-98` 自述并给了 grep 兜底 `:118-122`）；`service-layer-boundary` ④ 只认调用边。建议：core `test/architecture` 新增一条（形态扫 `api/service/*/impl/*.service.ts` 顶层 `export const <名> = <标识符>;`，夹具自证有牙），或进 nm-style。
2. **手机端服务实现不得 import 核心包服务**（规则二）：现状 `lib/service` 对 `@novel-master/core/service` 的 import 无任何守卫（chat-sessions-static-guard 规则十/十二都不覆盖 core 侧说明符）。可挂在 `chat-sessions-static-guard`（服务组装块新规则）或 placement-rules；扫描面 = `src/lib/service/**/impl/**`，放行面要先定（registry.ts 的 `AgentServiceFactory` 引 `@novel-master/core/factory` 是组装侧，impl 层是否保留 type-only 豁免需方案拍板——实测 16 个 impl 文件里有 3 个是 type-only，见五-2）。
3. **工厂返回类型不得是管理器类**（规则五）：现存反例 `api/factory/workplace/create-workplace-service.ts:30`（`create(...): WorkplaceManager`）与 `api/factory/skills/create-skills-service.ts:26`（`createManager(...): SkillsManager`，`:39` 的 `create` 也经它构造 `new SkillsService(createManager(...))`）。无守卫；建议 core `test/architecture` 新增（按 `api/factory/**` 导出函数签名/返回类型 AST 判「返回类型名以 Manager 结尾或解析到 `internal/domain/manager/**` 类声明」，或先 grep 形态门起步）。
4. **「自身没有逻辑、每个方法一行转手」的壳服务判定**（规则三主体）：无机械判据可全自动（与「一行转手 wrapper」同类，靠 hygiene `PASS_THROUGH` 方法版 + 人工）；方案落地时只能靠 `service-layer-boundary` ④（调用边清零）与 `nm-style check` 的方法级 verdict 辅助，无法一次到位——建议方案按「管理器文件删除 + 服务实现合并」为完成判据（manager 目录消失是可断言的），而非按方法行为判。
5. **规则四的「bootstrap 不持有 store」**：现状 store 由 `api/factory`（SearchConfigFactory 等）装配、两端 runtime 组装，`internal/bootstrap` 只有 2 条账内边（`service-layer-boundary.test.ts:156-161`）；规则四落地后若 store 改由服务工厂装配，②的账本自然覆盖，不需要新守卫；但 `TokenizerFamilyRegistry` 这类「core 单例值」的出口形态变化要在 T-L8 快照与 package-exports 快照同步。

---

## 二、按路径记键的基线表与豁免清单

| # | 清单/基线 | 文件 | 键格式 | 搬家/改名怎么更新 |
|---|---|---|---|---|
| 1 | 抛错审计基线 | `scripts/throw-audit-baseline.json`（257 键，实跑统计） | `<仓根相对文件>#<throw 站点原文空白归一>`（note 行 2；行号会漂、文本是身份）；`disposition: ALLOWED/BOUNDARY/KEEP/UNTRIAGED` 同时是抛错豁免账 | 文件搬家后旧键消失（不拦）+ 新键出现（gate 拦）→ 重跑 `nm-style throw-audit --write-baseline`，并人工复核 disposition 随迁。**本轮实测分布**：涉及规则三/六改造面的键有 core `run-agent-turn.service.ts` 4、`skills.service.ts` 2、`smart-sort-rule.service.ts` 1、`message.service.ts` 1、manager 侧 `session.manager.ts` 3、`workplace.manager.ts` 1 等（node 统计脚本实跑）；mobile `cloud-sync-coordinator.ts` 5、`mcp-runtime.service.ts` 3、`db-backup.service.ts` 2、`session-stream-unit.ts` 2、`prompt-preview.service.ts` 1；desktop `desktop-runtime-singleton.ts` 2（IIFE）+ services 4 |
| 2 | 立即函数（IIFE）基线 | `scripts/iife-baseline.json`（15 键） | `<文件>#<IIFE 调用原文空白归一>`；gate 拦「基线里没有的键」，消失是改善不拦 | 同上，`nm-style iife --write-baseline`。desktop 装配 2 键在 `desktop-runtime-singleton.ts`（`DesktopDb.get` 的 async IIFE 与 `connectionSlot` 相关）——规则四改装配时若重写该函数体，键会换，需重建基线 |
| 3 | 重复签名基线 | `scripts/dup-signatures-baseline.json` | 外层 `named`/`shaped` 两组（namedGroups 55 / shapedGroups 141，实测读文件头），组键 = 符号名，值 = `<文件>:<行号>` 数组；`judged` 段 = 人工裁决保留组 | gate 只拦「新增重复组」；成员搬走后组变小不拦。路径子串替换有先例脚本（见 #9） |
| 4 | 裸导出基线 | `scripts/bare-exports-baseline.json`（`files` 现为 `{}`，`:7`） | 文件 → 函数名集合；gate bare 拦「新增文件条目 / 既有文件新增函数名」 | **本轮实跑 `node tools/nm-style/bin/nm-style.mjs gate bare --baseline scripts/bare-exports-baseline.json` → FIND：新增 9 处，全部是 mobile `lib/service/*/impl` 的 `createXxx` 裸函数**（createAgentRunService / createChatTranscriptEngine / createManualCompaction / createMessageRollback / createMessagesService / createPromptPreview / createSessionLifecycle / createSessionPromptInput / createSessionsApi）——即基线（2026-12-06 生成）落后于 service-composition 合并。规则六把这 9 个函数改成类导出后 9 键全消失，门自动转绿，无需重写基线 |
| 5 | namespace 基线 | `scripts/namespace-baseline.json` | `<文件>#<限定名>`（namespace/export namespace 声明）；gate 拦新增 | 本轮实读：`apps/desktop/src/main/runtime/desktop-runtime-singleton.ts#DesktopDbPath/DesktopDb/DesktopRuntimeSingleton` 与 `create-desktop-runtime.ts#DesktopRuntimeFactory` 在基线内——**规则四/五若把这些对象表改成类，键形态变化要重建基线**（`nm-style namespace --write-baseline`） |
| 6 | nm-style 误报清单 | `tools/nm-style/known-false-positives.json`（155 条 entries；`suppressPrefixes` 现为空 `[]`，实跑 node 读出） | `rule + file + symbol`（file 为仓根相对 posix 路径）；尾部 `retired` 段留档不匹配 | 涉及改造面的条目 20 条，集中在 desktop `src/main/services/*.ts`（chat-prompt-tokens 5、cloud-sync 2、db-backup 1 等）——规则六若统一改类会波及 desktop 服务的符号名，条目随符号改名更新；`retired` 段有「确认已不触发的移入留档」纪律（nm-code-style SKILL `:313`） |
| 7 | public-ownership 例外表 | `scripts/check-public-ownership.mjs` `EXCEPTIONS`（`:76` 起，每条 face+domains+symbols+why） | face = 出口名（`model/vfs`、`service/chat`…），domains = 实现来源域 | 本轮实跑 `npm run check:public-ownership` → PASS（439 个 re-export 符号，跨域 0）。规则三分支把零件搬进 api/common 时，零件实现若仍住 `internal/domain` 而出口挂在 api/common 桶，会以「来源域 ≠ 出口域」进检测——需在 EXCEPTIONS 登记或让实现随出口同域 |
| 8 | metro 冒烟清单 | `apps/mobile/metro.config.js` `coreDistSmokeFiles`（`:14-33`，14 条）+ `api/model/chat/message.d.ts` 含 `ChatMessageData` 文本检查（`:44-50`） | `packages/core/dist/` 相对路径，起 Metro 时逐个 `existsSync`（`:35-42`） | 键全是 core dist 路径：规则三/四搬 core 内部文件（如 `internal/domain/manager/tokenizer/count-prompt-llm-input.manager.js`、`family-registry.manager.js` 两键）时先改这张表再搬家；`registry.manager.js → family-registry.manager.js` 是既有先例（`:27-30` 注释） |
| 9 | 网页层白名单 | `apps/mobile/scripts/build-webview.mjs` `WEBVIEW_CORE_ALLOWLIST`（`chat-transcript` 族 6 条 dist 路径 + 3 包空表，`:75-104` 附近）；产物棘轮 `apps/mobile/webview-compat-baseline.json`（5 个老浏览器构造计数） | core dist 路径 + webview 包 id；构建时从 esbuild metafile 实测（无陈旧基线放行面） | 规则三搬零件（attachment-chip/tool-summary 的依赖 `api/common/encoding.js`、`text.js` 已在表内）后跑 `npm run build:webview -w @novel-master/mobile` 让门自检；2026-12-06 有整表重建先例（`:60-64` 注释） |
| 10 | mobile 守卫内清单（无 JSON） | `chat-sessions-static-guard.test.ts` 的 `GONE_PATHS`/`DEAD_PATH_TOKENS`（`:116-516`）、各 readdirSync 清单断言（`:657-661`、`:777-782`）、`SERVICE_ROW_NAMES`（`:1072`）、`MIGRATION_DEBT_MOVED_IMPL`（`:589-592`）、`CORE_UI_TOOLS`（`:1355`）；`settings-copy-static-guard.test.ts` `EXEMPTIONS`（`:26-68`）；`lib/placement-rules.test.ts` `ALLOWED_RN_API_FILES`（`:74-83`）；mobile/desktop `vfs-path-usage-*-guard` 的 `EXEMPT`/`EXEMPTIONS`（均空） | 全部按文件路径或行名记键 | 文件搬家/改名先改清单；反悬空断言（settings-copy `:145-152`、placement `:153-157`、vfs-path-usage `:102-107`）会替你兜底——条目失效即红 |
| 11 | nm-style 基线路径同步脚本 | `apps/mobile/scripts/sync-style-baselines.mjs`（实读 `:1-30`） | 对 `scripts/dup-signatures-baseline.json` 与 `tools/nm-style/known-false-positives.json` 做路径子串替换（「只做路径子串替换，行号与裁决文本不动」`:4-5`） | 大规模目录归位时的既有先例：在 PAIRS 里加新旧路径对跑一遍；本轮的 core 侧搬家（规则三）可照此办理或直接重跑各 `--write-baseline` |
| 12 | desktop renderer 类型棘轮 | `apps/desktop/typecheck-renderer-baseline.json`（`maxErrors`/`known` = 0/`[]`，身份键 `file: code: message` 刻意无行列） | tsc 诊断身份 | 规则三改 core 出口导致 renderer 类型错误时，走 `--update` 前先读 `renderer-typecheck-ratchet-identity.test.ts` 的口径（防幻影红洗白） |
| 13 | 与 mobile 文件路径无关、列出备查 | jest moduleNameMapper（`apps/mobile/jest.config.js`，core dist 深文件映射）；`apps/mobile/test-utils/core-shim.ts`（37 处 dist 深引）；knip.json（entry glob）；`apps/mobile/metro.config.js` 的 zod/shim 别名 | core dist 路径 | core 侧搬家/改名才断（上一轮已盘点，本轮未重测） |

---

## 三、桌面端联动面

### 3.1 运行时契约（`apps/desktop/src/main/runtime/desktop-runtime-singleton.ts`）

`DesktopNovelMasterRuntime` 接口（`:56-124`）字段按规则四/五分三类：

- **store / registry 类字段（规则四目标）**：`compactionConditions: CompactionConditionsStore`（`:75`，类型现住 `internal/domain/repo/compaction-conditions/port/compaction-conditions-store.port.ts:12`）、`abortRegistry: AbortRegistry`（`:97`，类型 re-export 自 `api/model/abort/abort-registry.ts:8`，本体在 `internal/domain/component/abort/abort-registry.js`）、`agentAbortRegistry: AgentAbortRegistry`（`:104`，接口在 `api/model/abort/agent-abort-registry.ts:24`）、`streamRegistry: ReturnType<typeof AgentServiceFactory.createStreamRegistry>`（`:106`）、`tokenCounters: typeof TokenizerFamilyRegistry`（`:108`，**core 单例本体在 `internal/domain/manager/tokenizer/family-registry.manager.ts:80` = `new FamilyRegistryContainer()`**）、`secretStore: SecretStore`（`:85`，接口在 `internal/domain/model/sksp/secret-store.ts:8`）、`searchConfig: SearchConfigStore`（`:114`，接口在 `api/model/search/search-config-store.ts:54`）、`mcpConfig: McpConfigStore`（`:116`，接口在 `internal/domain/repo/mcp/port/mcp-config-store.port.ts:26`）。
- **管理器类派生类型（规则五目标）**：`messageCheckpoint: ReturnType<typeof MessageCheckpointFactory.create>`（`:73`）、`modelRequests: ReturnType<typeof ProviderServiceFactory.create>['modelRequests']`（`:90`）、`mcp: { readonly connectionManager: McpConnectionManager }`（`:121`）、`savedModelRepo/providerRepo: ProviderServiceBundle[...]`（`:88-89`）。
- **服务接口字段（规则五的目标态形态）**：kkv/sessionKkv/projects/sessions/messages/usageStats/messageTranscriptEffects/sessionFs/vfs()/vfsIo()/workplace()/skills()/smartSortRule/agentTurn/agentRegistry 等（`:62-95`）。

mobile 侧镜像同构：`apps/mobile/src/lib/manager/runtime.port.ts:43-124` 同样的 store/manager 字段（`compactionConditions :60`、`secretStore :82`、`abortRegistry :92`、`agentAbortRegistry :99`、`streamRegistry :101`、`searchConfig :103`、`tokenCounters :110`、`messageCheckpoint :58`、`modelRequests :87`）——规则四/五改契约是两端同改。

### 3.2 装配（`apps/desktop/src/main/runtime/create-desktop-runtime.ts`）

- 工厂来源：全部 core factory（import `:7-21`）——`PersistentStateFactory/createKkvService/createPersistentPreferences`（`:38-40`）、`SmartSortRuleServiceFactory`（`:46`）、`SkspFactory + SkspRegistry`（`:48-55`）、`SearchConfigFactory.createStore`（`:57`）、`McpConfigStoreFactory.create`（`:64`）+ 桌面侧读缓存包装（`:65-108`，**闭包对象字面量实现 McpConfigStore，是规则四「配置存储要成服务」的直接改造点**）、`McpConnectionManagerFactory/McpOAuthFactory`（`:121-122`）、`ProviderServiceFactory.create`（`:124`）、`TokenizerFamilyRegistry` 直接取单例（`:128`）、`CompactionFactory.createConditionsStore`（`:131`）、`AgentServiceFactory.createRegistry/createStreamRegistry/createTurnService`（`:132/:145/:198-218`）、`AbortRegistryFactory.create` + agent 门面闭包（`:137-144`）、`ChatServiceFactory.createBundle/createMessageTranscriptEffects/createUserVfsTurnBundle`（`:152-156`）、`SessionKkvServiceFactory`（`:155`）、`MessageCheckpointFactory.create`（`:167`）、`VfsRuntimeFactory.createTreeService/createIoService`（`:170/:196`）、`WorkplaceServiceFactory.create`（`:171`，**返回 WorkplaceManager 的规则五反例的调用点**）、`SkillsServiceFactory.create`（`:214/:219`）、`SessionFsServiceFactory.create`（`:192`）。
- 入口唯一性由 `runtime-boundary.test.ts` 守（1.3 表）；`desktop-runtime-singleton.ts` 的 `DesktopDb`（`:164-223`，模块级 `connectionSlot`）与 `DesktopRuntimeSingleton`（`:233-290`，模块级 `runtimeSlot`）自管生命周期。

### 3.3 桌面端自己的分层约定

- **没有** mobile 那套 service/repository/port-impl 分层：main 进程是「runtime 单例 + IPC handlers + 平铺 services」。`src/main/services/` 17 个文件全部是 `export const XxxService = {...}` 对象命名空间单例（实跑 grep `^export` 确认，无 class、无工厂函数、无 port 目录）；`src/main/ipc/handlers/` 22 个 handler 文件经 `desktop-runtime-singleton` 取 runtime 字段；无仓储层（数据面全走 core 服务与 conn）。renderer 不引 core 运行时，经 `@shared/ipc-types` + preload IPC（`apps/desktop/README.md` Layout 节）。
- 桌面对「包装核心包服务」的既有形态：`src/main/services/*.service.ts` 与 `ipc/handlers/*.ts` 直接 import 核心包服务单例——实跑 grep 计 18 个文件（`agent-run.service.ts:8` 引 `agentRulesService`、`cloud-sync.service.ts:13,22` 引 `cloudSyncService/agentActivityService`、`db-backup.service.ts:14` 与 `db-maintenance.service.ts:7` 引 `MaintenanceService`、`session-prompt-input.service.ts` 3 条、`prompt-preview.service.ts` 2 条、handlers 的 `compaction.ts:28`（`DefaultCompactionRunService`）、`mcp.ts:36`（`DefaultMcpConfigService`）、`vfs.ts`、`prompt.ts`、`agent.ts`、`workplace.ts` 等）。**规则三分支搬走零件符号时这些 import 全要改道 api/common**；规则四立 store 服务后，`create-desktop-runtime.ts` 的 store 装配段（`:57-122`）与两端 runtime 字段类型一起改。
- renderer 侧对核心包纯零件的取用经 `apps/desktop/shared/logic/*` 转出（实测 `renderer/features/chat/composer-send-state.ts:4` 引 `@shared/logic/chat` 的 `ChatParts`）——零件搬 api/common 时改的是 shared 层一处转出，不是 renderer 逐文件。

### 3.4 桌面端受六规则影响的测试与类型面

- `runtime.test.ts` 直接消费 `runtime.projects/secretStore/dbPath`（`:39-59`）；`agent-registry-handlers.test.ts` 等用 mock runtime（`agent-prelude-terminal-mock-runtime.mjs` 等 8 个 mock/stub 文件）拼 `DesktopNovelMasterRuntime` 形状——**契约字段改名/改类型时这批 mock 形状同改**（mock 文件清单实跑 ls `apps/desktop/test/*runtime*.mjs|ts`）。
- `typecheck-renderer-baseline.json` 现为空（0 错基线）——规则三改 core 出口若引起 renderer 类型错误，棘轮直接红，修完再 `--update`。

---

## 四、手机端启动入口与重建链路（规则六之后实例缓存怎么清理）

### 4.1 启动链（`apps/mobile/src/bootstrap/app-entry.ts` 的 `startMobileApp`）

装配十步收在 bootstrap（头注 `:1-17`）：重建分支先 detach（`:77-88`：`runtimeSlot.current?.sessionStreamUnitManager.dispose()` → `mcp.connectionManager.closeAll()` → `MobileDb.closeMobileConnection()`）→ `MobileRuntimeFactory.create()`（`:89`，装配体在 `create-mobile-runtime.ts:71-196`）→ `Services.install(rt)`（`:96`）→ `new SessionStreamUnitManager(...)` 挂 runtime 并 `Services.register`（`:103-123`）→ scope 装载（`:126`）→ uiPref 行取件 + 版本纪元（`:130-136`）→ 取消分支再 dispose + 关连接（`:137-143`）→ 启动清理链（`:146`）→ 代次递增 + 通知（`:150-152`）。上一份 runtime 由 bootstrap 模块级 `runtimeSlot` 自管（`:56`，裁决 2），界面壳只拿 `AppHandle.generation`。

### 4.2 登记表机制（`apps/mobile/src/lib/service/registry.ts`）

- 三个模块级容器：`entries`（runtime 条目，`:64`）、`cache`（行实例缓存，`:66`）、`creating`（构造防重入，`:68`）。
- **`install(runtime)` = 换代总闸**（`:83-88`）：`entries.clear()` + `cache.clear()` + 整体重灌——「install 同时清行缓存，上一代构造期绑定的行实例不再复用」（app-entry.ts `:94-95` 注释同口径）。
- 行实例懒解析：`getEntry` 先查 entries 再查 cache（`:227-...`），未命中跑行工厂并写 cache；行工厂签名 `(get: ServiceAccessor) => ...`（`rows :153-220`，41 服务行 + 8 仓储行）。
- **构造期绑定行（攥本代快照）**：`skills`（`:167`，`get('coreSkills')/get('vfs')/get('vfsIo')()` 现取）、`annotateDraft`（`:175`，直接 `() => AnnotateDraftService` 模块常量）、`notifications`/`agentActivity`（`:168-169`，manager 模块单例）、`sessionLifecycle`（`:186`）、`chatSessions`/`chatProjects`（`:189-190`，闭包现取）、`projectComposerStatus`（`:191`）、`uiPref`（`:211`，`UiPrefRepository.create(get('kkv'))` 现取）、`documentIoRepo`/`fileIoRepo`（`:218-219`）。注释明说「真正攥本代快照的是 skills/uiPref/chatSessions/chatProjects/sessionLifecycle 五行；换代通道 = install 清行缓存」（`:147-152` 附近注释）。
- `register(name, value)`（`:89-91`）：组装根补登 manager（`sessionStreamUnitManager`）。

### 4.3 服务改成类之后，换代重建的清理路径（结论）

1. **行实例（绝大多数服务）**：规则六把行体从 `createXxx(get.pick(...))` 改成 `new XxxService(deps)` 后，实例仍由 registry 的 `cache` 持有；重建时 `Services.install()` 清空 `cache`，新一代行体在首次取件时用**新一代 runtime 条目（新 conn、新 store）**重新 `new`——构造期捕获 `conn` 的类（如 uiPref 行）自然拿到新连接。这一条不依赖服务是工厂还是类，机制不变（registry.ts `:83-88` + `getEntry` 懒解析）。
2. **行 deps 的两种取法决定换代语义**：`get.pick(...)` 懒载体行不攥快照（getter 现查 entries）；spread/现取的构造期绑定行攥本代快照，靠 install 清缓存换代。规则六改造时若把现取改成构造参数直传，等价于构造期绑定——只要实例本身经行缓存重建，就仍受 install 保护。
3. **模块级幸存者（install 清不到，需要显式处理）**：
   - `runtimeSlot`/`generationSlot`（app-entry.ts `:56-58`）：重建分支从 runtimeSlot 取上一代做 dispose（`:83-87`），装配合成后更新（`:124`）。
   - `SessionStreamUnitManager`：每代 `new`（`:104-120`），事件订阅/AppState/refcount 由 `dispose()` 收（`:83`、取消分支 `:141`；「模块级 agent-activity 不随 runtime 重建归零，必须 dispose 显式清零」`:80` 注释）。
   - registry 行里的模块单例：`annotateDraft` 行直接返回 core 有状态单例的门面常量（registry.ts `:175`，实现在 `apps/mobile/src/lib/service/chat/impl/annotate-draft.service.ts:17-25`，薄委托 core `annotateDraftService` = `chatAnnotateDraftStore` 同一进程内单例）——**这一行的状态不随换代清零**（core 单例本来就是进程级 bySession 草稿 + listeners）；规则一若把 core 别名导出改成真服务类，mobile 这行要决定「每代 new（换代丢草稿）还是保持进程单例」，这是方案要拍板的语义点，现状（门面转调进程单例）行为是跨代保留。
   - `notifications`/`agentActivity`/`documentIoRepo`/`fileIoRepo` 行（registry.ts `:168-169,218-219`）返回模块级单例——无 per-runtime 状态或已有 dispose 通道，类化时保持「行返回单例」即可不破坏换代语义。
   - MCP 常驻连接：随上一代 runtime 显式 `closeAll()`（app-entry.ts `:86`）；mobile 的 McpRuntimeSlice 由 `McpRuntimeFactory.create` 装配（create-mobile-runtime.ts `:113-117`）。
   - 数据库连接：`MobileDb.closeMobileConnection()`（`:87`）关旧连接；`MobileDb` 是 `lib/infra/db/connection.ts` 的模块级槽，新连接由新一代 `MobileRuntimeFactory.create()` 打开（`:72`）。
4. **规则六落地时要注意的两点**：① 类若在构造函数里订阅事件总线/注册定时器，`registry-rows.test.ts` 的静态档会红（1.2 节 FORBIDDEN_CONSTRUCTOR_TOKENS）——订阅要延后到首次方法调用或提供 dispose，对齐现行「行工厂纯装配、零副作用」（registry.ts 头注 `:2-6`）；② desktop 侧等价机制是 `DesktopRuntimeSingleton.rebootstrap = resetForTest + get`（desktop-runtime-singleton.ts `:270-273`：先 `DesktopDb.close()`（`:286-289`）再 `clearHandle()`（`:280-283`）后整图重装——**没有行缓存层，整图随 runtimeSlot 丢弃**），两端机制不同源，方案别把 mobile 的行缓存语义推到 desktop。

---

## 五、与已知现状数字的核对

| 已知数字 | 本轮实测 | 结论 |
|---|---|---|
| 核心包 api/service 39 个服务实现文件，别名导出只有批注草稿 1 个 | `ls` 数出 impl `.service.ts` = 39（agent 3、chat 11、cloud-sync 1、compaction-conditions 1、kkv 1、maintenance 1、mcp 1、message-checkpoint 1、persistent-preferences 1、prompt 3、provider 2、search 1、session-fs 1、skills 1、smart-sort-rule 2、tokenizer 3、vfs 3、workplace 2）；实跑别名 grep（裸标识符形态）仅 `annotate-draft.service.ts:16` 1 条，`Xxx.yyy` 形态 0 条 | ✅ 对上 |
| 手机端 44 个服务实现文件 | 实跑 `find apps/mobile/src/lib/service -path "*/impl/*" -name "*.ts" | wc -l` = 44（其中 `*.service.ts` 39） | ✅ 对上 |
| 其中直接引用核心包服务的 14 个（chat 5、vfs 2、storage 2、mcp 2、projects/cloud-sync/agents 各 1） | 实跑 grep `@novel-master/core/service` 于 impl：**值导入 13 个文件**（chat 4：annotate-draft/manual-compaction/prompt-preview/session-prompt-input；vfs 2：user-vfs-turn/vfs-entry；storage 2；mcp 2；projects 1；cloud-sync 1；agents 1）+ **type-only 3 个文件**（chat-prompt-tokens、session-stream-unit-manager、vfs-repository），合计 16 | ⚠️ 对不齐：按「值导入」是 13 个（比 14 少 1），按「值+type」是 16 个（比 14 多 2）。已知数字的口径既不是纯值也不是值+type；方案里建议直接用本表 16 文件清单（带逐条 import 语句，见第四节前的 grep 输出）重新定界 |
| 手机端 8 个仓储实现里包装核心包服务的 2 到 3 个 | 实跑 grep：值导入包装 = `vfs.repository.ts`（VfsParts + WorkplaceOpsService）+ `vfs-io.repository.ts`（VfsParts）2 个；type-only 依赖 = `project.repository.ts`（ProjectService/SessionService）、`session.repository.ts`（SessionService）、`ui-pref.repository.ts`（KkvService）3 个 | ✅ 「2 到 3」可对上（2 值 + 3 type） |
| 两端源码引用核心包 internal 路径的行数为 0 | 实跑 grep `@novel-master/core/internal|core/dist/internal` 于 apps/mobile/src、apps/desktop/{src,renderer,shared}：0 条 | ✅ 对上 |

---

## 六、本会话实跑的命令与结果

| 命令 | 结果 |
|---|---|
| `cd /d/worktree/di && git branch --show-current && git log --oneline -1` | `plan/service-rules` / `366b9bc3b` |
| 别名导出扫描：`grep -rnE "^export const [a-zA-Z_]\w* *(:[^=]+)?= *[A-Za-z_]\w* *;" --include=*.ts packages/core/src/api/service` | 仅 `annotate-draft.service.ts:16` |
| 手机端核心包服务引用扫描：`grep -rn "@novel-master/core/service" apps/mobile/src/lib/service/*/impl/*.ts` | 16 文件（13 值 + 3 type，明细见五） |
| 仓储核心包服务引用扫描：`grep -rn "@novel-master/core/service" apps/mobile/src/lib/repository` | 5 impl/port 文件（2 值 + 3 type） |
| 两端 internal 引用扫描：`grep -rn "@novel-master/core/internal\|core/dist/internal" apps/...` | 0 条 |
| `npm run check:throw-audit` | PASS（无未登记站点） |
| `npm run check:iife` | PASS（新增=0 基线消失=0） |
| `npm run check:public-ownership` | PASS（439 符号，跨域 0） |
| `node tools/nm-style/bin/nm-style.mjs gate dup --baseline scripts/dup-signatures-baseline.json` | PASS（形态 141→141，新增 0） |
| `node tools/nm-style/bin/nm-style.mjs gate bare --baseline scripts/bare-exports-baseline.json` | **FIND：新增 9 处**（全是 mobile impl 的 createXxx 裸函数，清单见二-4） |
| `npm run check:dup` / `npm run check:bare`（根 package.json scripts） | 不存在（根 scripts 只有 `check:throw-audit`、`check:iife`、`check:public-ownership` 等六件，实读 `:26-47`）；gate 用 tools/nm-style 直调 |
| 基线键分布统计（node 读 JSON 按路径前缀分桶） | throw-audit 257 键 / iife 15 键；改造面命中分布见二-1 |

未实跑：typecheck / 全量测试 / core 构建 + package-exports 快照（需 dist 产物与较长构建，摸底不产改动；命令形态沿用上一轮 inventory-guards.md 第五节，该节出处逐条标了 package.json 行号）。

## 七、uncertainties（没查清、需要方案撰写者注意）

1. **已知数字「14 个」与本轮实测（13 值 / 16 值+type）口径对不齐**：差额集中在 chat 域的 type-only 文件（chat-prompt-tokens、session-stream-unit-manager）。规则二的扫描面/放行面以哪个口径定，需要方案拍板；逐文件 import 明细已在第五节。
2. **`gate bare` 当前 FIND 是否为「已知存量红」未确认**：本轮用 `--baseline scripts/bare-exports-baseline.json` 直调（根 package.json 无 `check:bare` script），9 处新增全是 service-composition 合并新增的 createXxx——没有查 CI 是否用了别的调用口径（如 `check-ci-gates.mjs`，本轮 grep 该文件无 bare/dup 相关行）。若它是门禁红，规则六完成即顺带转绿；若 CI 口径不同，先对齐口径再动。
3. **`MIGRATION_DEBT`（domain-layer-direction）与规则三的重叠面只做了键级核对**：`attachment-xml-codec` 组件→vfs XML 的两条（`:309-311`）在规则三分支动 AttachmentXmlCodec 时大概率要清账，但「零件搬 api/common 后组件层引用是否随迁」是方案决策，本文只登记不预判。`R3_CROSS_MANAGER_ALLOWED` 是无失效断言的放行集合，条目冗余不红——清除时机的纪律本仓没有成文规则。
4. **desktop `@shared/logic/*` 对核心包零件的转出面只抽验了 1 个文件**（`composer-send-state.ts:4` 经 `@shared/logic/chat` 引 ChatParts）；shared 层完整的转出清单与 renderer 全部消费点未逐一枚举，规则三分支改 import 时按「grep ChatParts 等 9 个符号于 apps/desktop/shared + renderer」重扫即可（main 侧清单已在 3.3 列全）。
5. **registry-rows.test.ts 的行体解析器对 `new Xxx(...)` 形态的兼容性未实测**：解析口径是「四空格缩进的 `名: 表达式,` 单行」（`:121-144` 附近），`new` 表达式理论上同为表达式，但副作用符号扫描对类构造体的抽取函数（`findFactoryBody`）是否认 class 声明没读实现——规则六落地第一轮跑该测试即知，必要时改解析器。
6. **`webview-compat-baseline.json` 与 `WEBVIEW_CORE_ALLOWLIST` 的现状计数未重测**（需要跑 `npm run build:webview`），本文只登记位置与更新方式；规则三不动 web 深引的 4 条展示件路径的话预计不受影响。
7. **上一轮底本的第三、五节（测试替身现状、命令表）本round未重测**：holder 退役后替身手法大改（RuntimeHolder 32 文件的统计已过时），本轮任务不要求；方案若要动测试替身，需重新盘点 `__tests__` 的 mock 形态。
