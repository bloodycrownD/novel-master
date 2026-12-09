# 摸底报告：守卫、按路径基线表与测试替身现状

service-composition 前置调查（2026-12-09）。工作区 `D:/worktree/di`，分支 `refactor/2.0-di`，HEAD `07b511a8e`。本次只读不写代码；除特别标注「未实跑」的命令外，文中统计与存在性结论都来自本会话实跑的 grep / ls / node。

风格依据：已读 `.agents/skills/nm-code-style/SKILL.md`（内联→简化→收敛、错误走 Either、keep-* 豁免与基线门禁）与 `.agents/skills/nm-rn-style/SKILL.md`（mobile 层序 shell → screens → components → hooks → service → manager → repository/port、port/impl 分置）。

---

## 一、apps/mobile/__tests__/chat-sessions-static-guard.test.ts 的规则清单

文件共 1367 行，读源码字符串匹配的静态守卫（自述见 1-96 行头注与 11-15 行）。除「规则一~九」外，文件还有四组更早的守卫，先列全貌：

| 组 | 位置 | 查什么 |
|---|---|---|
| T-U0 目录迁移 | 572-796 | `GONE_PATHS` 逐条断言老位置不存在（355-495 列表，573-575 逐条 `existsSync === false`）；`DEAD_PATH_TOKENS` 全仓（src/__tests__/e2e 三目录，103 行）字符串扫描旧路径 token（109-352 列表，582-594 执行）；各片区 `readdirSync` 清单锁定（多一件少一件都红：629-643、648-670、673-687、692-697、701-728、730-764）；样式专区断言（components/screens/shell 零 `.ts` 零 `StyleSheet.create`，774-780；ui/ 零 StyleSheet、theme/** 豁免，782-788；src/styles/ 只许 `.styles.ts`，792-795） |
| T-U0 ui 纯度 | 798-877 | ui/ 不引 navigation/services/shell（799-808）、不引 lib/manager、lib/repository 含 type（812-821）、不引业务层运行时值 type-only 豁免（827-836，判定器 `isTypeOnlyImport` 521-527）、不引老 hooks/（839-850）、不引退役 theme/（854-863）；ui/vfs-file-manager 不引 shell/navigation/runtime/services/useRuntime（867-876） |
| T-U1 层方向 | 885-974 | screens→components→hooks→service→manager→repository 单向（887-889 正则构造器 `importing()`）；repository/port 只有类型零值 import（914-920）；各层与 shell 不直引 `lib/repository/impl`（924-935，豁免账 `MIGRATION_DEBT_MOVED_IMPL` 567-570）；logic/hooks/service/manager/repository 各自的下引禁区（937-966）；「守卫有牙」扫描面非空断言（969-973，其中 599 行钉住 `src/lib/repository/impl/vfs.repository.ts` 在扫描面内） |
| T-U2 迁移债登记 | 982-992 | 归位文件对 repository/impl 的非 type import 实测集合与 `MIGRATION_DEBT_MOVED_IMPL` 完全相等——多一处、少一处都红（`IMPL_IMPORT_PATH` 正则 557 行，只认 `@/lib/repository/impl/` 与 `(../)+repository/impl/` 两种形态，**不含 service impl**） |
| 设置页 runtime 块 | 994-1056 | 见下文「放行点」第 3 条 |
| mobile-boundary 规则一~九 | 1058-1366 | 规则注释 1063-1089；逐条测试 1244-1366；「守卫有牙（反例）」对合成内容验证守卫真的会红（1318-1366） |

### 规则一~九逐条（mobile-boundary §8）

**规则一：界面层 @novel-master/core 的值符号封口白名单**（1255-1257；判定器 `auditCoreImport` 1177-1195）
- 检查对象：界面层四目录 screens/components/ui/shell + `src/App.tsx`（`UI_AREA_DIRS` 1093、`uiSources()` 1169-1174）里所有 `from '@novel-master/core...'` 语句（`CORE_MODULE_FROM` 1114）。
- 放行面：import type 与 inline type（1178、1190）；符号在 `CORE_UI_TOOLS` 白名单内（1112，含 Result/AppError/Path/Text/四零件单例 ChatParts 等约 60 符号）；namespace import 与默认导入不在机制内一律红（1179-1186）；side-effect import 红（1219）。
- 反例：1320-1322（`ToolRegistry`/`BuiltinTools` 带状态类白名单外红）、1327（namespace import 红）；放行面样本 1324-1325。

**规则二：bootstrap 装配唯一入口**（1259-1264，全仓扩面 1266-1273）
- 检查对象：界面层之外扩大到 bootstrap/ 目录外的**全部** src 文件里 import `bootstrap/` 的语句（`BOOTSTRAP_FROM` 1116；判定器 1198-1203）。
- 放行面：只许 `@/bootstrap/app-entry`（`BOOTSTRAP_APP_ENTRY` 1151）且消费方只有 `src/components/app/novel-master-context.tsx`（`ONLY_BOOTSTRAP_CONSUMER` 1153）；bootstrap 内部互引豁免（1270）。
- 反例：1329（create-mobile-runtime 直引）、1331（app-entry 第二消费方）、1333（lib 层直引装配）。

**规则三：界面层不 import lib/service/runtime-holder**（1275-1277）
- 检查对象：界面层 import `@/lib/service/runtime-holder` 的语句（`RUNTIME_HOLDER_FROM` 1118），**含 type**（1213 不做 type-only 判定）。
- 放行面：无例外（lib 层自己取 runtime 走 holder 合法，本规则只扫界面层）。
- 反例：1335。

**规则四：界面层不 import lib/repository/repositories 的值**（1279-1281）
- 检查对象：界面层 import `@/lib/repository/repositories` 的语句（`REPOSITORIES_FROM` 1120），type-only 放行（1214）。
- 放行面：`import type`；但同一语句会撞规则五（1343-1345 反例说明 repository 的 type 引实际也被 manager-repository 拦下）。
- 反例：1337（值引 Repositories）。

**规则五：界面层不 import lib/manager、lib/repository**（1283-1285）
- 检查对象：界面层四目录 + App.tsx；值与 type、`@/lib/...` 别名与 `(../)+lib/...` 相对形态都算（`MANAGER_REPOSITORY_FROM` 1122）。
- 放行面：无。
- 反例：1340-1342（值引 AgentActivity、type 引 RuntimePort、相对引 MobileScope 全红）。

**规则六：lib/hooks 不 import lib/manager、lib/repository**（1293-1295）
- 检查对象：`src/lib/hooks` 目录全部文件，同一形态正则。
- 放行面：**hooks 引 service 任意深度不在此规则范围内**——反例测试明确以 `import {SessionsApi} from '@/lib/service/chat/impl/sessions.service'` 作放行面样本（1358）。
- 反例：1355-1356（hooks 引 manager 别名 + repository 相对 type 引都红）。

**规则七：lib/utils 不 import lib/service、lib/manager、lib/repository**（1297-1299）
- 检查对象：`src/lib/utils`（`UTILS_BANNED_FROM` 1124）。
- 放行面：utils 只许引更下游（core / logic 等）。
- 反例：1360-1361。

**规则八：src/lib/common 解散不复辟**（1305-1316）
- 检查对象：`src/lib/common` 目录存在性（`commonDirViolations` 1225-1227）+ 搬家件新址清单断言（lib/utils 11 项、lib/logic 五目录、hooks/common 登记，1307-1315）。
- 反例：1362-1363（exists 注入 true 即红）。

**规则九：界面层与 lib/hooks 引 @/lib 只许白名单目录**（界面 1287-1289；hooks 1301-1303）
- 检查对象：两条 import 路径的 lib 子目录名（`LIB_DIR_FROM` 1126 抓别名与相对两种形态；`offLibDir` 1139-1149）。
- 放行面：界面 `UI_LIB_DIRS_OK` = service/hooks/logic/utils/errors/app-confirm/app-toast/icons/model（1135）；hooks `HOOKS_LIB_DIRS_OK` 同清单减 icons（1136）；infra 整层不放行、仅 `/i18n` 与 `/icons` 两个子目录特例（1145-1147）。
- 反例：1347-1348（界面引 infra/db、lib/common 红）、1364-1365（hooks 引 icons 红）；放行面样本 1350。

### 明确放行「界面或 hook 直接引 lib/service/<域>/impl/」的地方

1. **规则六的放行面样本**：`__tests__/chat-sessions-static-guard.test.ts:1357-1358` 把 hook 值引 `@/lib/service/chat/impl/sessions.service` 明确作为「不红」的对照样本写入测试。规则六只禁 manager/repository，service 深引（含 impl）不在判定内。
2. **规则九的白名单把 service 整层放行**：`chat-sessions-static-guard.test.ts:1135` —— `offLibDir` 只判子目录名（1139-1149），`@/lib/service/<域>/impl/...` 与 `@/lib/service/services` 同等待遇，界面引 impl 不红。
3. **设置页 runtime 块的负向前瞻豁免**：`chat-sessions-static-guard.test.ts:1028` 的 `DOMAIN_SERVICE_IMPORT = /from\s+['"]@\/lib\/service\/(?!(?:services|service-set\.port|files\/|chat\/|projects\/))/`——`files/`、`chat/`、`projects/` 三个域（连同各自 impl/）被明确豁免，理由写在 1026 行注释「聊天树的老式服务（依赖当首参、未进注册表），随聊天页重构收口，这里先不拦」。反向面：该正则只约束 `PORT_CONSUMERS` 清单内的界面文件（1027、1053-1055），其它域（如 vfs/storage/agents）的单域服务文件直引对清单内文件是红的；清单外界面文件不受这条管。`REGISTRY_CONSUMERS` 清单本身在 1020 行、维护语义见 1013-1019 注释（新增消费方不登记即红，1030-1039 反向精确相等断言）。
4. **T-U1 没有对应的 service-impl 限制**：`chat-sessions-static-guard.test.ts:924-935` 只拦各层直引 `lib/repository/impl`（`IMPL_IMPORT_PATH` 557 同样只认 repository）；service 方向只有反向禁区——service 不引 screens/components/hooks（953-956），没有任何规则拦「界面/hooks → `lib/service/<域>/impl/`」。

---

## 二、packages/core/test/architecture 与 test/package-exports 的守卫

### test/architecture（4 件，node:test + 夹具自证有牙）

**api-factory-layout.test.ts**（54 行）
- 查：`src/api/factory` 根下除 `index.ts` 外不许有平铺 .ts（收集器 21-26，断言 29-36；夹具 38-54）。不涉 impl 互引与参数。

**domain-layer-direction.test.ts**（789 行）
- R1-R5 层方向（infra → model → component → repo → manager → service；`judgeRule` 155-168；**type-only 不豁免**，8 行头注与 `importSpecs` 136-146 把 `import type` 一并收边）。账本两个：`R3_CROSS_MANAGER_ALLOWED`（manager 跨功能登记表，39-113）与 `MIGRATION_DEBT`（288-325），键 = `<文件相对路径 posix> -> <import 说明符>`（254-259）。
- T-L1 旧层目录禁令（179-225）：domain 树下禁 `logic/repositories/impl/ports/builtin` 目录名；`repo/<功能>/` 一级 port/impl 豁免（212）。
- T-L6 component 纯度（227-252，356-359）：component 层无 `TdbcConnection/TdbcTemplate/*.mapper.generated/node: import/fetch(`。
- 接口归位结构守卫（504-577）：结构① domain/{model,component,manager} 无 `*.port.ts`（505-511）；② repo/<功能>/ 一级子目录只有 port/、impl/（513-525，豁免子组 usage-stats/search 517）；③ service/<功能>/ 一级只有 port/、impl/（527-534）；④ service/** 无 logic 目录（536-543）；命名① manager 只 `*.manager.ts`（545-551）；② repo impl 只 `*.repository.ts`（553-564）；③ service impl 只 `*.service.ts` + index.ts（566-577）。
- test 树 import 存在性（595-619）；api 声明面只引 api/**、internal/**（621-646）；生成物专区 generated/ 三规则（657-717）；sksp 闭包零 node:（744-789）。

**infra-entry-export-snapshot.test.ts**（324 行，T-L8 出口符号快照）
- 查：driver 入口 4 个（`INFRA_ENTRY_PRE_CONTRACT` 40-70）、`./driver/nmtp` 收敛契约（187-206）、`src/api/common/index.ts` 具名导出全集 `COMMON_FACE_CONTRACT`（87-177，约 88 符号）、`./model/chat/presentation/*` 文件清单 + 逐文件符号面（208-225、311-323）。入口路径从 package.json exports 反推（227-244）。键 = 入口说明符 + 符号名，与 mobile 文件路径无关。

**service-layer-boundary.test.ts**（524 行，服务降级阶段二目标态，2026-12-08）
- ① api/service 跨域互引**绝对禁止、无账本**（211-218 判定，341-349 断言）：import 边不分 type/值——夹具 413-419 证明 `import type {B} from '@/api/service/beta/port.js'` 也被记违规。
- ② internal 全树与 api/factory 对 api/service、api/factory 声明面的引用按 `ASSEMBLY_FACES_ALLOWED` 账本逐条登记（96-157，账外即红、账内失效也红，351-366）。
- ③ 仓储禁引管理器/服务（220-227 判定，368-384 断言）；`REPO_DOWNWARD_DEBT` 当前为空（229-234 注释「本表保空后，仓储任何对管理器/服务的 import 都是账外即红」）。
- ④ 服务实现不得调用另一服务（386-404）：走 TypeScript 编译器类型解析（`collectServiceToServiceCalls` 248-287），「另一服务」= `port/*.port.ts` 的接口与 `impl/*.service.ts` 的类（238-245）；键 = `<impl 文件> -> <服务类型>.<成员> ×<次数>`（270-271，多调少调都红，20 行头注）；`SERVICE_CALL_DEBT` 当前为空（301-307）；this 自调用与文件内本地窄结构放行（260-268）。

### test/package-exports（5 件 + helpers + snapshots/55 个快照 JSON）

- **duplicate-export-consistency.test.ts**（13 行）：`@novel-master/core/service/compaction-conditions` 子入口导出的 `DefaultCompactionRunService` 与 impl 源文件（`run-compaction.service.ts`）是同一引用（10-12）。
- **exports-resolve-api.test.ts**（229 行，X4）：package.json exports 恰 9 键且全部解析到 `dist/api/` 不进 src（90-115）；撤键旧桶 import 必须失败（117-146）；service 出口不漏工厂符号（148-157）；`/factory` 桶导出工厂全集（159-194）；src 侧与 dist 侧导出集合逐键一致（196-228）。前置：先 `npm run build -w @novel-master/core`（9-15 注释、83-88 断言「缺少 dist 就是假绿」）。
- **main-entry-allowlist.test.ts**（12 行）：主入口 runtime named exports 与 `snapshots/main-entry-allowlist.json` 精确相等。
- **public-no-config-forms.test.ts**（36 行）：`src/api/**` 不 import config-forms（23-31，`KNOWN_LEAKS` 现为空 7）；`src/config-forms` 目录不复活（33-35）。
- **public-subpath-allowlist.test.ts**（102 行）：`SUBPATHS` 列出的 49 个子路径（factory/common/两 catalog/21 个 service 域/19+3 个 model 域/6 个 driver，10-67）逐个与 `snapshots/public-<名>-allowlist.json` 快照精确相等（69-81）；workplace 快照无 markDirty 遗留 API 的专项断言（83-101）。

### 「impl 不许引别处 impl 的值」「方法参数里不许出现依赖对象」覆盖情况

- **跨域 impl→impl：已覆盖**。规则①对 `api/service/<域A>/**` → `<域B>/**` 的**任何** import（含 impl 值、含 type）账外即红（`service-layer-boundary.test.ts:341-349`；夹具 408-420）。同 impl 树内调用另一服务形态声明的方法，被 ④ 拦（含同域，夹具 486-523 断言 `AlphaHelper.ping` 同域也红）。
- **同域 impl→impl 的「值」引用：未覆盖**。④ 只认 port 接口与 impl 类两种声明形态（238-245），非服务形态的值（如 impl 里 export 的 const 对象）被引时不产生 ④ 的键；①②③ 都不判同域 import 边；`SERVICE_CALL_DEBT`/`REPO_DOWNWARD_DEBT` 当前均为空。mobile 侧也没有对应规则（`chat-sessions-static-guard.test.ts:953-956` 只拦 service→界面三层，域间互引无守卫）。
- **方法参数里不许出现依赖对象：没有守卫覆盖**。通读四份 architecture 与五份 package-exports 守卫，没有任何按方法签名参数判定的检查。最接近的只有：nm-style 的 signatures 段（管「参数是否写在一行」，`nm-code-style` SKILL §8 段表）、§2 的「>4 参收 params 对象」风格规则、§9.4 的签名盘点（`node scripts/list-all-signatures.mjs` 人工流程，非门禁）。若本迭代要把「依赖不进方法参数」立成机器门，需要新写。

---

## 三、手机端测试替身现状

统计（grep 实跑于 `D:/worktree/di/apps/mobile`，对象 `__tests__/`）：

| 替身手法 | 文件数 | 说明 |
|---|---|---|
| `jest.mock('@/lib/service/services'` | 41 | mock 掉注册表模块，页面按域给假对象 |
| `Services.provide` | 4 | storage-config-screen-cancel / theme-picker-screen / theme-provider-persist / unistyles-theme-sync |
| `RuntimeHolder` 字样 | 32 | 其中 `jest.mock('@/lib/service/runtime-holder'` 9 个；`RuntimeHolder.set(` 17 个；其余 6 个是 3 个守卫测试扫描字符串 + prompt-editor-screen / real-prompt-screen-scope / vfs-character-card-menu（后三者具体形态未逐个细读） |
| `jest.mock('@/lib/repository` | 12 | 仓储模块级 mock |

**典型写法三例**：

1. **mock 整个注册表（界面测试主流）** — `__tests__/about-screen.test.tsx:8-19`：顶层造 `mockUpdates` 假域对象（8-16，每个方法 `jest.fn()`），然后
   ```ts
   jest.mock('@/lib/service/services', () => ({
       Services: {get: () => ({updates: mockUpdates})},
   }));
   ```
   只提供被测页面用到的域，其余域缺省。
2. **真服务工厂 + 假底层依赖** — `__tests__/theme-picker-screen.test.tsx:28,79`：`import {createAppearanceService} from '@/lib/service/appearance/impl/appearance.service'` 直接引 impl，beforeEach 里 `Services.provide({appearance: createAppearanceService({store: mockAppUi as unknown as UiPrefStore})} as unknown as ServiceSet)`——假的是 `UiPrefStore`（17-25 的 Map + jest.fn），服务编排逻辑走真实现。这条写法意味着测试 import 了 impl 路径，搬家必改测试。
3. **runtime holder 双形态** — `__tests__/template-sync-button.test.tsx:34-40`：`jest.mock('@/lib/service/runtime-holder', () => ({RuntimeHolder: {get: () => mockRuntime}}))`，mockRuntime 就地拼（34-37）；同一文件还直接 mock 了 impl 模块 `@/lib/service/files/impl/files.service`（27-33，mock `FilesService` 对象的方法）。hook 侧主流则是 `__tests__/use-chat-tab-scope-projects.test.tsx:162` 直接 `RuntimeHolder.set(mockRuntime as unknown as Parameters<typeof RuntimeHolder.set>[0])` 注入、收尾 `RuntimeHolder.clear()`（153）。

**公共假服务集合：没有。** `apps/mobile/test-utils/` 下 17 个文件全部是 core barrel 替身（`core-shim.ts`）与原生模块 mock（reanimated/gesture-handler/webview/op-sqlite/notifee 等），没有任何「全套假 ServiceSet / 假 Repositories」；`__tests__/helpers/` 下只有按功能簇的共享假件（`vfs-file-manager-fakes.ts` 的 FakeVfs + runtime stub，1-50 行；`memory-kkv.ts` 等）。每个测试文件手拼自己的 mock 对象是现状——若 service-composition 要统一替身，这是一块空白。

---

## 四、按路径记键的清单与基线表

「会不会失效」一列的判定基准：键里是否含 `apps/mobile/src/lib/repository/**` 或 `apps/mobile/src/lib/service/**` 的路径。

| # | 清单/基线 | 文件 | 键格式 | mobile lib/repository、lib/service 搬家会失效吗 |
|---|---|---|---|---|
| 1 | 抛错审计基线 | `scripts/throw-audit-baseline.json`（1574 行） | `<仓根相对文件>#<throw 站点原文>`（空白归一；note 行 2）；`disposition: ALLOWED/BOUNDARY/KEEP/UNTRIAGED` 同时是抛错站点的豁免账 | **会**。实查 17 键落在两目录下（`document-io/rn-file-io/vfs-io/repositories.ts` 277-319、`prompt-preview/cloud-sync-coordinator/services.ts/db-backup` 475-589）：文件一搬，站点变成「未登记新站点」直接红（gate 语义见 note；实测门 `npm run check:throw-audit` PASS，2026-12-09 本会话跑） |
| 2 | iife 基线 | `scripts/iife-baseline.json`（72 行） | `<文件>#<IIFE 调用原文>`（note 行 2：gate 拦「基线里没有的键」，消失算清理不拦） | **会**。2 键在 `apps/mobile/src/lib/service/chat/impl/session-stream-unit.ts`（35-39）：搬走即新键红。实测门 `npm run check:iife` PASS（本会话跑） |
| 3 | namespace 基线 | `scripts/namespace-baseline.json`（272 行） | `<文件>#<限定名>`（namespace/export namespace 声明，note 行 2） | 现状**不会**（grep 实查 0 键在这两目录），但键格式含路径，将来登记即纳入失效面 |
| 4 | nm-style 误报清单 | `tools/nm-style/known-false-positives.json`（1435 行） | 匹配键 = `rule + file + symbol`（可选 line），file 为仓根相对 posix 路径（`matching` 字段行 3）；`suppressPrefixes` 现为空（1246）；尾部 `retired` 段留档不匹配（1247 起） | **会**。实查 2 条 entries 的 file 是 `apps/mobile/src/lib/repository/impl/project.repository.ts`（383、391）——搬家后条目不再命中，对应假阳性重新变报出 |
| 5 | nm-style 豁免账（构成） | ①上述 KFP 清单；②各基线 JSON 的裁决字段（throw-audit 的 disposition、dup 的 judged 段）；③现场注释 `nm-style: keep-public/keep-local/keep-bare/keep-top-let/keep-ternary` 与 `nm-throw: keep`（nm-code-style SKILL §1.1/§2/§8） | ①②按文件路径记键，③按源码位置 | ①②随搬家失效；③跟着源码走不失效。既有先例：`apps/mobile/scripts/sync-style-baselines.mjs:1-10`——目录归位时对 `dup-signatures-baseline.json` 与 KFP 清单做路径子串替换同步（「只做路径子串替换，行号与裁决文本不动」）；再搬家照此办理即可 |
| 6 | dup 签名基线 | `scripts/dup-signatures-baseline.json`（1972 行） | 外层键 = 符号名（`named`/`shaped` 两组），值 = `<文件>:<行号>` 数组 | **部分会**。实查 133 行值落在两目录（如 37、89、101-112、372-377 行）；行号列与文件路径随搬迁失真；gate 只判「新增重复组」（note 行 2-3），组内成员换文件是否判新组未读实现（见 uncertainties）。同类的 `scripts/bare-exports-baseline.json`（7 行）`files` 现为空 `{}`，不失效 |
| 7 | metro 冒烟清单 | `apps/mobile/metro.config.js:14-33` `coreDistSmokeFiles` | `packages/core/dist/` 下相对文件路径 14 条；起 Metro 时逐个 `existsSync`（36-41），另有 `api/model/chat/message.d.ts` 含 `ChatMessageData` 的文本检查（43-49） | **不会**（键全是 core dist 路径）。core 内部搬家/改名才红——已有先例：`registry.manager.js → family-registry.manager.js` 改名把冒烟基线打红后对齐（27-30 注释） |
| 8 | 网页层白名单 | `apps/mobile/scripts/build-webview.mjs:75-104` `WEBVIEW_CORE_ALLOWLIST` | 键 = webview 包 id（chat-transcript/rich-document/code-editor/composer-input），值 = 允许进 bundle 的 core 模块相对 dist 路径；构建时从 esbuild metafile 实测（59-63 注释），「不存在陈旧基线放行新直连的面」 | **不会**（键是 core dist 路径 + webview 包名）。core 归属变化需重建——2026-12-06 整表重建先例（36-38 注释）。同族产物棘轮 `apps/mobile/webview-compat-baseline.json`：键 = webview 包名 + 5 个老浏览器构造名计数（`$comment` 行 1），审计 webview-dist 产物，与 mobile src 路径无关 |
| 9 | jest moduleNameMapper | `apps/mobile/jest.config.js:50` 起 | 键 = 模块说明符正则：`@novel-master/core` 系映射到 `packages/core/dist/api/...` 深文件（含 presentation 文件粒度键须排在 model 通配之前的顺序约束，注释 79-89）；`^@/(.*)$ → <rootDir>/src/$1`；`^@web/(.*)$ → src/web/$1` | **不会**。没有按 mobile 文件逐个记的键；搬家失效的是**测试文件里的 import 字符串**（如 `theme-picker-screen.test.tsx:28` 直引 impl）和守卫里的清单断言，不是 mapper |
| 10 | knip 配置 | `knip.json` | 按 workspace 记 entry 路径 glob；apps/mobile 段 33-42：`index.js`、`src/App.tsx`、`src/bootstrap/create-mobile-runtime.ts`、`scripts/build-webview.mjs`、`e2e/**`、`src/web/*/webview/**` | **不会**（entry 键不含 lib/repository、lib/service）；但 knip 的未用导出报告会随搬家整体重算（本职行为，非失效） |
| 11 | eslint 规则范围 | 根 `eslint.config.base.mjs:27-43`（srcFiles glob + sharedTsRules）；`apps/mobile/eslint.config.mjs` | files glob 块 | **glob 失配即静默失去覆盖**（不是基线红）：实测 `src/services/**`、`src/runtime/**`、`src/storage/**` 三个目录已不存在（2026-12-09 ls 实查），mobile eslint 的类型感知 lint 块（`eslint.config.mjs:238-240`，no-floating-promises 等）与门 A 的 `src/webview-host/**` glob（`eslint.config.mjs:272`，目录已退役）**落空为死 glob**；门 A 实际覆盖只剩 `src/web/**`（271）与 `src/components/**`（273）。见 uncertainties 第 2 条 |
| 12 | core-shim 深引路径 | `apps/mobile/test-utils/core-shim.ts:14-57` | 37 处 `'../../../packages/core/dist/<深层路径>.js'` 直连 dist 深文件（44-45 注释：仅测试使用的符号不再从 core 桶流出，走 shim 直连） | **不会**（键全是 core dist 路径）；core 内部归位/改名才断。mobile 搬家无影响 |
| 13 | （补充同类）desktop renderer typecheck 棘轮 | `apps/desktop/typecheck-renderer-baseline.json` | 身份键 = `file: code: message`，**刻意无行列**（`$comment`：行列身份在 79 错文件上产出 78 个幻影红）；`maxErrors`/`known` 现为 0/`[]`（4-6 行） | 与 mobile 无关；将来登记了 renderer 文件后，renderer 搬家会失效 |

**守卫测试内部的清单也按路径记键**（与第 1-6 条同风险，但没有 JSON 可脚本同步）：`chat-sessions-static-guard.test.ts` 的 `GONE_PATHS`/`DEAD_PATH_TOKENS`（109-495）、各 `readdirSync` 清单断言（含 `lib/service/vfs/impl` 五件清单 752-753、`lib/service/chat/impl` 六件 635-638）、`MIGRATION_DEBT_MOVED_IMPL`（567-570，键就是 `src/lib/service/storage/impl/log-sink.mobile.ts` 与 `src/lib/infra/db/db-file-path.ts`）、设置页 `SETTINGS_SOURCES`/`REGISTRY_CONSUMERS`（997-1020）、`coreDistSmokeFiles`。`lib/repository` 与 `lib/service` 下任何文件搬家，最先红的就是这一组（守卫有牙断言 596-625 还反向钉住了新家路径必须在扫描面内）。

---

## 五、两端的类型检查、全量测试、打包冒烟命令

以下命令从各 `package.json` 的 scripts 转录（转出处逐条标注）；**本会话未实跑 typecheck/test/build**（摸底任务不改动产物，且全量构建耗时长），只实跑过 `npm run check:iife` 与 `npm run check:throw-audit` 两个根级门（均 PASS）。所有 `-w` 命令在仓根 `D:/worktree/di` 执行。

### 手机端（apps/mobile，包名 `@novel-master/mobile`）

| 用途 | 命令 | 实际内容与出处 |
|---|---|---|
| 类型检查 | `npm run typecheck -w @novel-master/mobile` | pretypecheck 先构建 core/cloud-sync-driver-s3/llm-sse-native/sksp-android/tdbc-driver-op-sqlite/tokenizer-driver-rn 六包，然后 `tsc --noEmit -p tsconfig.build.json && tsc --noEmit -p src/web/tsconfig.json && npm run e2e:tsc`（`apps/mobile/package.json:20-21`） |
| 全量测试 | `npm test -w @novel-master/mobile` | pretest 先构建 core/cloud-sync-driver-s3/llm-sse-native + `npm run build:webview`，然后 `jest`（`apps/mobile/package.json:14-17`） |
| 打包冒烟（web） | `npm run build:webview -w @novel-master/mobile` | `node scripts/build-webview.mjs`（15 行）；门 B 白名单 + 门 C 棘轮在该脚本内执行（`build-webview.mjs:75、130` 起） |
| 打包冒烟（APK） | `npm run e2e:build-apk -w @novel-master/mobile` | `npm run build:webview:native && node scripts/run-gradlew.mjs assembleDebug`（25 行）。metro 冒烟（coreDistSmokeFiles 14 条 existsSync）在 Metro 配置加载时即跑（`metro.config.js:36-41`）。debug 包跑真机的硬规则见根 AGENTS.md：只走 Metro dev server，不打内嵌 bundle |

### 桌面端（apps/desktop，包名 `@novel-master/desktop`）

| 用途 | 命令 | 实际内容与出处 |
|---|---|---|
| 类型检查 | `npm run typecheck -w @novel-master/desktop` | `tsc --noEmit -p tsconfig.json`（`apps/desktop/package.json:11`）；renderer 面另有 `npm run typecheck:renderer -w @novel-master/desktop`（12）与棘轮门 `npm run typecheck:renderer:ratchet -w @novel-master/desktop`（13，读 `typecheck-renderer-baseline.json`） |
| 全量测试 | `npm test -w @novel-master/desktop` | pretest `node scripts/ensure-test-native.mjs`，然后 `node scripts/run-tests.mjs`（25-26 行）；收集护栏 `npm run test:collect-guard -w @novel-master/desktop`（27） |
| 打包冒烟 | `npm run build -w @novel-master/desktop` | prebuild 先构建 core/cloud-sync-driver-s3/tdbc-driver-better-sqlite3/tokenizer-driver-node/sksp-windows/sksp-mac/sksp-linux 七包（9 行），本体 = `npm run build:icons && vite build && npm run build:main && npm run build:preload`（10 行） |

### core 与全仓（守卫与基线门所在）

- core 测试：`npm run test:core:fast`（根 `package.json` scripts，= `npm run test:fast -w @novel-master/core`）；package-exports 的 X4 件需先 `npm run build -w @novel-master/core`（`exports-resolve-api.test.ts:9-15`）。
- nm-style 门：`npm run check:throw-audit`、`npm run check:iife`（根 `package.json` scripts；两命令本会话实跑 PASS）。
- 全仓：`npm run typecheck`（根，`scripts/typecheck-workspaces.mjs`）、`npm test`（workspaces 串行）。

---

## 六、uncertainties

1. **dup 门对组内成员换文件是否判「新增重复组」未验证**：`scripts/dup-signatures-baseline.json` 的 note 只写「新增重复组会被 gate 打红；存量允许保留」，没写组形态变化的比较口径；本次没读 `tools/nm-style/src/rules/dup.ts` 实现。lib/repository、lib/service 下搬家对 dup 基线的实际红/不红待实测或读实现确认。
2. **mobile eslint 的落空 glob 是否已知遗漏未查**：`src/services|runtime|storage`（`eslint.config.mjs:233-243`）与 `src/webview-host/**`（270 行）指向的目录实测已不存在——类型感知 lint 与门 A 的源码级覆盖对现役目录（lib/service、lib/infra、lib/logic/webview-host、lib/hooks）有缺口。这是本次实测的存在性结论；「是否登记过、是否有意留旧」没查 git 历史与相关 plan 文档。
3. **32 个 RuntimeHolder 文件中 6 个非 mock 非 set 的具体形态**：3 个是守卫测试扫描字符串（已确认），prompt-editor-screen / real-prompt-screen-scope / vfs-character-card-menu 三个未逐个打开看，只知含该字样。
4. **`__tests__/lib/placement-rules.test.ts` 未读**：nm-rn-style §6 提到它与 chat-sessions-static-guard 共同守 lib 边界（老目录禁区、toast 真源、lib 零 tsx/零 React）。本次 ask 只点名后者；若方案要动 lib/service、lib/repository，需补读它的清单是否也按路径记键。
5. **core 侧快照是当日状态**：服务降级（demotion-stage2）仍在进行，`api/service` 与 `internal/domain/manager` 的边界、`ASSEMBLY_FACES_ALLOWED` 账本还会变；本报告全部结论对应 HEAD `07b511a8e`（2026-12-09）。
6. **第五节命令未实跑**：typecheck/test/build 命令是从 scripts 转录的可执行形态，是否在当前 worktree 上一次通过没有验证（尤其 mobile pretest 需要 webview-dist 构建链）。
