# 布局统一四份执行方案（目标一/二/三/四）· r2 修订

> 迭代：core-api-internal ｜ 分支：refactor/2.0-layout ｜ 工作目录：D:/worktree/layout
> 初稿 2026-12-08；r2 同日修订——按审查意见修正 5 项阻断（方案四零消费清单证伪、方案二 webview-adapter 踩守卫规则七、守卫写死路径遗漏成片、边界守卫④自有夹具必红、E6 漏第三个消费方）并吸收 6 项应改（清单补漏、引用面全量口径、stays 补全、E8 参数化、desktop shim 路径、RET 类型枚举补全）。修订处均已用脚本/读码重新核实，核实方式见各节。
> 硬约束重申：只搬位置、改引用路径；抽取逐条行为逐位不变；守卫只换路径不加宽；移动用 `git mv`，批量引用改写用 python 按字节读写（保换行符），单点用编辑工具；不留临时文件。

---

## 方案一：接口布局统一（core 服务层 ↔ 仓储层、mobile 服务层 ↔ mobile 仓储层）

### 1.0 命名裁定（已查证仓储层现有惯例后选定）

仓储层现状（`packages/core/src/internal/domain/repo/`，19 个功能目录全部为 `port/` + `impl/` 两目录）：

- 接口文件一律 **`<主体>.port.ts`**，一个接口主体一个文件：`repo/chat/port/{message,project,session}.port.ts`、`repo/provider/port/{provider,saved-model,model-suggestion}.port.ts`、`repo/tokenizer/port/`（5 个）、`repo/vfs/port/`（4 个）、`repo/session-kkv/port/session-kkv.port.ts`、`repo/mcp/port/{mcp-config-store,mcp-connection}.port.ts`。
- 文件名 = 接口名去掉 `Service`/`Repository` 后缀后的 kebab-case（`VfsIoService` → `vfs-io.port.ts`）。

**选定：core 服务层拆分后用 `<主体>.port.ts`**（不用 `xxx.service.port.ts`——仓储层没有这种后缀形态）。

### 1.1 core 侧：9 个 `port.ts` 拆成 `port/` 目录（一接口一文件）

现状：16 个域目录中 9 个有单文件 `port.ts`。其中 7 个域（agent、chat、persistent-preferences、provider、session-fs、skills、smart-sort-rule）的 `impl/` 已是目录且实现文件与接口一一对应；**session-kkv 与 session-run-state 两域只有 `port.ts`、无 `impl/`**（实现是仓储形态/工厂侧装配，见 `internal/bootstrap/`），本轮只平移其 `port.ts`，不新建空 impl/。**已有 impl 的域，impl 文件名一律不改。**

拆分后 `api/service/<域>/` 一级 = `port/` 目录（+ 有实现域的 `impl/` 目录），与仓储层形状一致。无 `port.ts` 的 7 个域（compaction-conditions、kkv、message-checkpoint、prompt、tokenizer、vfs、workplace）接口本就住 model 层或已降级管理器（nm-code-style §6.1 拍板的设计内落位），**不动**。

| 旧路径 | 新路径（git mv + 拆分） | 内容归属 |
|---|---|---|
| `api/service/agent/port.ts` | `agent/port/agent-registry.port.ts` | 唯一接口 `AgentRegistryService`（:28） |
| `api/service/chat/port.ts` | `chat/port/message.port.ts` | `MessageService`（:36） |
| | `chat/port/session.port.ts` | `SessionService`（:99） |
| | `chat/port/message-transcript-effects.port.ts` | `MessageTranscriptEffectsService`（:192）+ `SetMessageFloorResult` 转出（:189，该接口 :206 签名使用） |
| | `chat/port/project.port.ts` | `ProjectService`（:214） |
| | `chat/port/usage-stats.port.ts` | `UsageStatsService`（:246）+ :238 的 10 个 `UsageStats*` 类型转出 |
| | `chat/port/user-vfs-turn.port.ts` | `UserVfsTurnService`（:309）+ :304 的 3 个 `UserVfsTurn*` 类型转出 |
| `api/service/persistent-preferences/port.ts` | `persistent-preferences/port/persistent-preferences.port.ts` | 整文件平移 |
| `api/service/provider/port.ts` | `provider/port/provider-model.port.ts` | `ProviderModelService`（:24）+ :20 `ModelRetryPolicy` 转出（provider-model 域数据类型） |
| | `provider/port/provider.port.ts` | `ProviderService`（:62）+ :22 `CreateProviderInput/EditProviderPatch/ProviderListItem` 转出 |
| `api/service/session-fs/port.ts` | `session-fs/port/session-fs.port.ts` | 整文件平移 |
| `api/service/session-kkv/port.ts` | `session-kkv/port/session-kkv.port.ts` | 整文件平移（该域无 impl/，仅平移） |
| `api/service/session-run-state/port.ts` | `session-run-state/port/session-run-state.port.ts` | 整文件平移（该域无 impl/，仅平移；`SessionRunStateSettleInput` 随接口同文件） |
| `api/service/skills/port.ts` | `skills/port/skill.port.ts` | `SkillService`（:32）+ :18 的 7 个类型转出跟随 |
| `api/service/smart-sort-rule/port.ts` | `smart-sort-rule/port/smart-sort-rule.port.ts` | `SmartSortRuleService`（:25）+ :17 的 4 个类型转出跟随 |

文件头 `@module` 注释随落点同步（仅注释行）。

### 1.2 core 侧引用改写清单（批量 python 字节替换）

实测消费方（grep `api/service/<域>/port` 全仓，2026-12-08 r2 复核）：

1. **api 桶文件 8 个**（改 `from "./service/<域>/port.js"` → `from "./service/<域>/port/<主体>.port.js"`；导出符号名不变，`package.json` 36 键不动）：
   - `api/agent.ts:7`；**`api/chat.ts` 共 6 处行段：:63-65（`UserVfsTurnService`/`UserVfsTurnOp`）、:67-69、:81-82（UserVfsTurn 系归 user-vfs-turn.port，其余按接口归属拆行）**；`api/provider.ts:45-46`；`api/session-fs.ts:9`；`api/session-run-state.ts:13`；`api/skills.ts:17`；`api/smart-sort-rule.ts:26`；`api/index.ts:94`。
2. **bootstrap 装配 9 文件**：`internal/bootstrap/agent/agent-service-factory.ts`、`internal/bootstrap/chat/chat-service-factory.ts`、`internal/bootstrap/persistent-preferences/create-persistent-preferences.ts`、`internal/bootstrap/provider/provider-service-factory.ts`、`internal/bootstrap/compaction-conditions/compaction-factory.ts`、`internal/bootstrap/session-fs/create-session-fs-service.ts`、`internal/bootstrap/session-run-state/create-session-run-state-service.ts`、`internal/bootstrap/skills/create-skills-service.ts`、`internal/bootstrap/smart-sort-rule/create-smart-sort-rule.service.ts`。
3. **同域 impl 11 文件**（`from "../port.js"` → `from "../port/<主体>.port.js"`）：`api/service/chat/impl/{message,session,project,usage-stats,message-transcript-effects,user-vfs-turn}.service.ts`、`persistent-preferences/impl/persistent-preferences.service.ts`、`provider/impl/provider-model.service.ts`、`session-fs/impl/session-fs.service.ts`、`skills/impl/skills.service.ts`、`smart-sort-rule/impl/smart-sort-rule.service.ts`。
4. **JSDoc `{@link import("…/port.js")}` 注释——model 层共 6 处**：`internal/domain/model/` 下 chat/usage-stats.ts、chat/user-vfs-turn-op.ts、provider/model-retry-policy.ts:2、provider/provider-service-types.ts、skills/skill-service-types.ts、smart-sort-rule/smart-sort-rule-service-types.ts，另有 `internal/domain/repo/persistent-state/port/persistent-state.port.ts:41`——逐条改指新文件（仅注释文字）。
5. **守卫跟随（只换路径，检查内容不变；守卫文件单独处理，不进批量盲替脚本）**：
   - `test/architecture/service-layer-boundary.test.ts`：
     - 规则②白名单 `BOOTSTRAP_ASSEMBLY_ALLOWED` 中 9 条 `-> @/api/service/<域>/port.js` 键改为对应 `port/<主体>.port.js`（:92、:106、:108、:114、:118、:121、:123、:126、:129）；
     - 规则④ `isServiceFormDecl` 判定 `m[2] === "port.ts"` 改为 `m[2].startsWith("port/") && m[2].endsWith(".port.ts")`——同一件事（api/service 下端口接口声明的识别）换路径；
     - **规则④自有夹具必须同批改（否则验收必红）**：夹具④（:442-470）写的平铺 `api/service/beta/port.ts`/`api/service/alpha/port.ts` 改为 `port/beta.port.ts`/`port/alpha.port.ts` 目录形态，夹具内说明符 `"../../beta/port.js"` → `"../../beta/port/beta.port.js"`、`"../port.js"` → `"../port/alpha.port.js"`——夹具验证的仍是「服务实现对另一服务形态声明的调用被报出」，只换布局；**夹具①（:380-391）用平铺 port.ts 验证规则①跨域互引（按域目录判定，不受④判定改动影响），保持平铺不动**。因此批量盲替脚本不得触碰本守卫文件，白名单 9 键与夹具④按上面的精确映射单独编辑。
   - 可选加严（建议，不强制）：`domain-layer-direction.test.ts` T-L5 结构断言可扩展到 `service/<域>`——本轮拆分后对 9 个域恒真。
6. **测试 17 文件** import port 的说明符按域替换（test/architecture/service-layer-boundary.test.ts **除外**——它按第 5 条单独编辑；其余 test/tool/subagent-*、test/chat、test/agent、test/provider、test/helpers/checkpoint-db.ts 等进批量替换）。

**验收**：`npx tsc --noEmit -p packages/core/tsconfig.json` 0 错；`node scripts/run-tests.mjs test/architecture` 全绿（含改后夹具④）；test/package-exports 快照零 diff；全仓 grep 旧路径 `service/<域>/port.js`（精确串）零残留（夹具①的 `beta/port.js` 字面量属守卫自身内容，单独确认）。

### 1.3 mobile 侧：12 个域服务统一成 `port/` + `impl/`（对照 `apps/mobile/src/lib/repository`）

mobile 仓储层样板：`repository/port/<主体>.port.ts` 8 个 + `repository/impl/<主体>.repository.ts` 8 个 + 根部 `repositories.ts`/`repository-factory.ts`/`app-ui-keys.ts`。

mobile service 现状三种写法（逐文件定性）：**RET 反推**（`export type XService = ReturnType<typeof createXxxService>`）8 个域服务；**手写 interface 与实现同文件** 4 个域服务；**namespace 形态无接口**的聊天树/文件树/项目树服务——无接口可抽，**保持 namespace 形态**（openQuestion 3）。

**12 个域服务**（都有 `createXxxService` 工厂且是 `ServiceSet` 成员）统一搬成 `port/<主体>.port.ts`（显式 interface）+ `impl/<主体>.service.ts`（实现平移）。**类型枚举口径：`XxxServiceDeps` 与接口签名使用的全部成员类型（含未导出的句柄类型）随接口进 port**——留在 impl 会造 port→impl 反向引用。下表类型清单是**最低集**，执行时以 tsc 报错为准逐域补齐（漏抄方法面会被「工厂保留显式返回类型」这道保险在编译期爆红，不会静默丢失；不按表逐字执行）：

| 功能 | port 新文件（interface + 随迁类型，r2 补全） | impl 新文件 | 反推改显式 |
|---|---|---|---|
| agents | `agents/port/agents.port.ts`：`AgentsService`、`AgentsServiceDeps`、`AgentPickerRow`、`AgentPickerRows`（agents.service.ts:18-76 的全部句柄/行类型；工厂 return :226-237） | `impl/agents.service.ts` | 是 |
| agents | `agents/port/agent-run.port.ts`：`AgentRunScope`、`AgentRunOptions`（原 agent-run.service.ts 纯类型 45 行） | —（纯类型文件） | — |
| appearance | `appearance/port/appearance.port.ts`：`AppearanceService`、`AppearanceServiceDeps`(:14) | `impl/appearance.service.ts` | 是 |
| chat-config | `chat-config/port/chat-config.port.ts`：`ChatConfigService`、`ChatConfigServiceDeps`(:17)、`ChatPreferencesHandle`、`CompactionConditionsHandle` | `impl/chat-config.service.ts` | 是 |
| cloud-sync | `cloud-sync/port/cloud-sync.port.ts`：`CloudSyncService` + **展开枚举**（工厂返回对象含 `...createCloudSyncFlow(deps)` 展开，cloud-sync.service.ts:20——interface 需把 flow 成员逐个写出） | `impl/cloud-sync.service.ts` | 是 |
| mcp | `mcp/port/mcp.port.ts`：`McpService`、`McpServiceDeps`(:57)、`McpConnectionHandle`、`BearerSecretHandle`、`McpRuntimeHandle` | `impl/mcp.service.ts` | 是 |
| providers | `providers/port/providers.port.ts`：`ProvidersService` + `ProvidersServiceDeps` + 全部 `*Handle` | `impl/providers.service.ts` | 否（已显式） |
| search | `search/port/search.port.ts`：`SearchService` + 两个 Input | `impl/search.service.ts` | 否 |
| skills | `skills/port/skills.port.ts`：`SkillsService` + `SkillsServiceDeps` + 各 `*Handle` | `impl/skills.service.ts` | 否 |
| smart-sort-rule | `smart-sort-rule/port/smart-sort-rule.port.ts`：`SmartSortRuleDomainService`、`SmartSortRuleServiceDeps`(:14)、`SmartSortRuleHandle` | `impl/smart-sort-rule.service.ts` | 是 |
| storage | `storage/port/storage.port.ts`：`StorageService`、`StorageServiceDeps`(:28) | `impl/storage.service.ts` | 是 |
| updates | `updates/port/updates.port.ts`：`UpdatesService`、`UpdatesServiceDeps`(:38)、`UpdatesAboutState`、`UpdateCheckResultKind`(:19)、`UpdateCheckSideEffects`(:21) | `impl/updates.service.ts` | 是 |
| usage-stats | `usage-stats/port/usage-stats.port.ts`：`UsageStatsDomainService` + Deps | `impl/usage-stats.service.ts` | 否 |

接口成员签名逐字照抄反推类型的形状，不改任何方法行为；`XxxServiceDeps` 是装配契约随接口进 port。

域内子件（非 ServiceSet 成员但属域实现）**留域根**：cloud-sync 的 `cloud-sync-config.store.ts`、`cloud-sync-coordinator.ts`、`cloud-sync-progress-log.ts`、`cloud-sync-progress-ui.ts`；storage 的 `db-backup.service.ts`、`log-export.ts`、`log-sink.mobile.ts`、`db-maintenance-busy.ts`；updates 的 `app-meta.ts`、`check-for-updates.ts`；providers 的 `model-display-label.ts`（r2：去向随方案二）；mcp 的 `mcp-request-adapter.ts`（r2：去向随方案二）。

### 1.4 mobile 侧引用改写清单

1. `service-set.port.ts`：:7-20 的 12 行成员类型 import 改指 `./<feature>/port/<主体>.port`；:43 再导出符号名不变。
2. `service-factory.ts`：:9-21 的 14 行 import 改指 `./<feature>/impl/<主体>.service`。
3. 域间横向引用（storage.service 引 cloud-sync config store、updates.service 引 app-meta/check-for-updates、skills.service 引各 Handle 类型）按 1.3 落点改写。
4. 页面：`chat-sessions-static-guard.test.ts` 的「页面不 import 单域服务文件」放行清单不变——本轮不改任何页面 import。聊天树 namespace 服务直 import 的存量不受影响。
5. **守卫写死路径跟随（r2 补全，全部只换路径）**：
   - `__tests__/settings-copy-static-guard.test.ts:30` 的豁免键 `src/lib/service/storage/storage.service.ts` → `src/lib/service/storage/impl/storage.service.ts`（豁免文案 `run 未接入取消来源` 不变；:148 的「每条豁免都真实命中」检查会因旧键文件不存在而红，必须同批换）；
   - `__tests__/raw-console-baseline.test.ts:34` 的 `src/lib/service/agents/agent-run.service.ts`（→ `port/agent-run.port`，console 计数 1 原样随迁）、`:43` 的 `appearance/appearance.service.ts`（→ `impl/appearance.service.ts`）—— BUSINESS_BASELINE 旧键文件不存在即红、新路径不在基线「新增即红」，两键同批换路径、计数值不变（仍检查同一件事：该文件的 console 调用计数）；
   - `__tests__/chat-sessions-static-guard.test.ts`：若断言清单里点名单域服务文件路径（agent-run.service 等聊天树外域文件），逐条换路径。
6. 测试：`__tests__/` 直 import 域服务文件的（agents.service、smart-sort-rule.service、storage.service、usage-stats、search、skills、projects.service、cloud-sync.service 等约 12 个测试文件）说明符改新路径；mock `@/lib/service/services` 的页面测试零改动。
7. `apps/mobile/src/lib/service/README.md` 更新为 port/impl 形态描述。

**验收**：`npx tsc --noEmit -p apps/mobile/tsconfig.build.json` 0 键错误（注：该 tsconfig exclude 了 `__tests__/**/*`，**测试 import 的覆盖靠下面的守卫与测试复跑兜住**）；`settings-copy-static-guard`、`raw-console-baseline`、`chat-sessions-static-guard`、`placement-rules` 全绿；直 import 域服务的测试文件全量复跑（清单按 1.4.6 的 grep 生成）降并发 `--maxWorkers=2` 全绿。

### 1.5 执行顺序与批量改写方式

1. core 与 mobile 两波可并行；先 `git mv` 落文件，再跑 python 字节替换（按「精确旧说明符 → 新说明符」映射逐文件断言替换次数，保 CRLF/LF），守卫测试文件一律**排除在盲替脚本外**、按精确映射单独编辑（r2 教训：守卫夹具里的平铺 `port.js` 字面量是夹具语义的一部分）。
2. 不做任何其他 git 写操作；替换脚本用后即删。

---

## 方案二：手机端 service 目录非服务文件归位

### 2.0 定性判据与守卫底账

判据：纯函数/纯类型/进程内缓存（无 runtime 持有、无 core 服务编排、无 RN 平台 API）→ `lib/logic/<功能>/`；React 钩子 → `lib/hooks/`——**实测 `lib/service` 下 `use*` 导出为 0，本类为空**；只在手机平台有意义的工具 → `lib/platform/`；确实是服务的留下。

守卫底账（r2 按当前代码逐条核实）：
- `__tests__/lib/placement-rules.test.ts`：lib/ 零 .tsx、零 react/react-native 运行时值（`ALLOWED_RN_API_FILES` 三条 service 键——session-stream-unit-manager/mcp.service/db-backup——三者**不搬**，名单不动）；`MIGRATION_DEBT_HOOKS_UI` 的 `lib/service/chat/session-stream-webview-adapter.ts` 键随搬家换路径。
- `__tests__/chat-sessions-static-guard.test.ts` **规则七（:1255-1257）**：`lib/platform 不 import lib/service、lib/manager、lib/repository`（`PLATFORM_BANNED_FROM` :1096，type import 不豁免、无账本 `toEqual([])`）——**这是 r2 修订的核心约束：凡搬 platform 的文件，其 import 不得含 lib/service|manager|repository 任何形态**。
- 同文件写死路径断言（r2 补全的跟随清单，见 2.3）：:609-610、:627-630、:704、:706、:1262-1263。
- `__tests__/settings-copy-static-guard.test.ts` EXEMPTIONS 写死 4 个搬家文件路径（:30、:61、:68、:69）+ :148「每条豁免都真实命中」。
- `__tests__/raw-console-baseline.test.ts` BUSINESS_BASELINE 写死 2 个搬家文件键（:36、:38）+「新增文件即红 / 计数只许下降」双向检查。

### 2.1 搬家清单（r2 修订：webview-adapter 与 WebViewHandle 改归 logic/chat）

**r2 关键修正**：`session-stream-webview-adapter.ts` 与 `ChatTranscriptWebViewHandle.ts` **不搬 platform，改归 `lib/logic/chat/`**。原因（已核实）：adapter :14-20 import type 自 `./session-stream-unit`、`./stream-wire-queue`、`./ChatTranscriptWebViewHandle`——session-stream-unit 是 1713 行状态机实现**留在 service**，搬 platform 会形成 platform→service 的 type import，踩规则七必红；「只引 handle 契约类型」的原定性有误。改归 logic/chat 后：与 stream-wire-queue/ChatTranscriptBridge 同层同迁，剩余 `./session-stream-unit` 的 type import 是 logic→service 的 type-only 引用——placement-rules 不拦（只拦界面层引用）、规则七不适用（不在 platform），与 model-display-label 的 `ProvidersServiceDeps` 同形态登记既有债（见 openQuestion 5）。审查员给的两个可解路径中选前者（adapter 归 logic），后者（session-stream-unit 类型一并迁出）是内容重组超布局轮，不取。

**去 `lib/logic/chat/`**（18 个文件；引用方计数为实测 r2）：

| 旧（lib/service/chat/） | 新 | 定性依据 | 实测引用方 |
|---|---|---|---|
| `message-paging.ts` | 同名 | namespace 纯函数 | test 1 |
| `session-default-title.ts` | 同名 | 纯函数 | test 1 + settings-copy EXEMPTIONS :61 |
| `scope-key-cache.ts` | 同名 | 进程内 LRU 缓存工厂 | prod 1（hooks/enrich-transcript-rows）+ test 1 |
| `chat-session-view-cache.ts` | 同名 | 模块级单例缓存 | prod 2（session-lifecycle/projects.service）+ test 8 |
| `chat-transcript-scroll-cache.ts` | 同名 | 滚动快照缓存 | prod 4（components 1/hooks 1/Bridge/projects.service）+ test 6 |
| `snapshot-complete-signal.ts` | 同名 | 内存信号盒 | prod 2（hooks/chat 两件）+ test 1 |
| `stream-wire-queue.ts` | 同名 | 纯函数族 | prod 2（components 1/WebViewHandle 1）+ test 1 |
| `chat-transcript-telemetry.ts` | 同名 | dev 打点（`__DEV__` 全局非 RN import）；raw-console 基线键随迁 | prod 2（components 1/logic 1）+ test 2 |
| `stream-apply-buffer.ts` | 同名 | create 闭包缓冲 | test 1 |
| `stream-token-estimator.ts` | 同名 | core 计数纯包装 | prod 2（bootstrap 2）+ test 1 |
| `run-finish-calibration-probe.ts` | 同名 | 轮询探针工厂 | test 1 |
| `run-state-writethrough.ts` | 同名 | 写穿透合并器；raw-console 基线键随迁 | test 1 |
| `chat-link-nav.ts` | 同名 | 纯函数 | prod 2（hooks 1/screens 1）+ test 1 |
| `chat-agent-meta.ts` | 同名 | 纯函数 | prod 5（components 3/hooks 1/screens 1）+ test 5 |
| `ChatTranscriptBridge.ts` | 同名 | 纯类型桥 | prod 10（components 2/hooks 4/service 内 4）+ test 11 |
| `types.ts` | 同名 | 纯类型（SessionMenuAction/SessionBadge） | prod components + lib |
| `session-stream-webview-adapter.ts` | 同名 | **r2 改归 logic**（理由见上） | prod 2（components 1/screens 1）+ test 1 |
| `ChatTranscriptWebViewHandle.ts` | 同名 | **r2 改归 logic**（import 全部随本组迁移，零跨层） | prod 2 + test 内 1 |

**去 `lib/logic/providers/`**：`providers/model-display-label.ts`（纯展示解析；`import type {ProvidersServiceDeps}` 改指方案一落点 `providers/port/providers.port`，type-only 跨层登记既有债）。
**去 `lib/logic/cloud-sync/`**（新建目录）：`cloud-sync/map-cloud-sync-sdk-error.ts`（纯错误映射；logic/chat 目录清单同步在 2.3 ⑤ 换新真值）。
**去 `lib/platform/`**（r2 收窄为 2 个，均只 import `@novel-master/llm-sse-native` 与彼此，规则七不触）：
- `mcp/mcp-request-adapter.ts` → `lib/platform/mcp-request-adapter.ts`（:28-30 import 外部包 + LlmNativeFetchShim——后者同迁 platform，platform 内部互引合法）；settings-copy EXEMPTIONS :68 键随迁。
- `providers/llm-native-fetch-shim.ts` → `lib/platform/llm-native-fetch-shim.ts`（:26-27 仅外部包）；settings-copy EXEMPTIONS :69 键随迁。
**删除**：`chat/chat-list-scroll-cache.ts`（r2 更正：实测零 import 消费方，仅 2 处注释提及——`useChatTabScrollCache.ts:5`、`scope-cache-lru-bound.test.ts:5`；两处注释顺带更新措辞）。

### 2.2 留下的（r2 补全定性备查，防止执行轮重新逐个定性）

域服务 12 件（方案一）；聊天树 namespace 服务（core 有状态单例封口）：messages、sessions、annotate-draft、composer-draft、manual-compaction、message-rollback、prompt-preview、session-lifecycle、session-prompt-input、chat-prompt-tokens、file-history、vfs-list、vfs-entry、vfs-repository、user-vfs-turn、workplace-block、scope；**r2 补列 8 件**：`chat/chat-transcript-engine.ts`（退役开关读取、读 KKV，服务性质留 service）、`files/files.service.ts`、`files/vfs-markdown-preview-engine.ts`（读 UiPrefStore 的域设置读取）、`projects/projects.service.ts`、`projects/project-composer-status.service.ts`（namespace 服务留域）、`projects/types.ts`（**转出 manager 类型 ProjectDeleteVerdict/ProjectEvictContext——按「纯类型进 logic」会造 logic→manager 违规边，必须留 service**）、`runtime-holder.ts`（持 runtime 的 holder，界面层禁引有守卫，留 service）、`chat/session-stream-unit.ts`（1713 行状态机实现 + adapter 的类型宿主，留 service——r2 因它未迁而改判 adapter 归 logic）。其余 storage/log-export、log-sink.mobile、db-maintenance-busy、cloud-sync 四子件、updates/app-meta+check-for-updates 域成员均留（理由同初稿）。

### 2.3 引用改写与守卫跟随（r2 按最终搬家集全量重算）

改写前执行一次全量 grep（与本方案同口径：import 说明符含 `/service/` 且命中搬家文件名），生成精确清单再批量替换——**实测最终搬家集直接消费方：39 个测试文件 + 33 个生产文件（lib 20、components 8、bootstrap 3、screens 2）**；r1 表内计数普遍偏小（如 chat-agent-meta test 实为 5 且 prod 5、Bridge prod 实为 10），以脚本清单为准、本表计数作规模参考。

守卫跟随（**全部只换路径/换清单真值，不放宽**；r2 成片补全）：
1. `placement-rules.test.ts`：`MIGRATION_DEBT_HOOKS_UI` 的 webview-adapter 键改 `lib/logic/chat/session-stream-webview-adapter.ts`。
2. `chat-sessions-static-guard.test.ts`：
   - :609-610 `sources.toContain('src/lib/service/chat/ChatTranscriptBridge.ts'/'ChatTranscriptWebViewHandle.ts')` → logic/chat 新路径（该断言检查「桥文件在 lib 层、界面经它取」的同件事）；
   - :627-630 `serviceChat.toContain` 13 件中 7 件搬（chat-agent-meta/scope-key-cache/session-stream-webview-adapter/snapshot-complete-signal/stream-wire-queue/两桥）→ 清单删除这 7 件（同批核查剩余 6 件仍在 service）；
   - :704 `lib/logic` 一级目录精确 toEqual → 加 `'cloud-sync'`；
   - :706 `lib/logic/chat` 精确 toEqual（15 件）→ 加 18 件新真值；
   - :1262-1263 `lib/platform` 精确 toEqual（6 件）→ 加 `mcp-request-adapter.ts`、`llm-native-fetch-shim.ts` 8 件新真值；
   - `:1263` 同段 `lib/logic/providers` toEqual `['model-key.ts']` → 加 `'model-display-label.ts'`。
3. `settings-copy-static-guard.test.ts` EXEMPTIONS 4 键换路径（:61 session-default-title→logic/chat、:68 mcp-request-adapter→platform、:69 llm-native-fetch-shim→platform；:30 storage.service 归方案一；豁免文案片段不变——仍检查同一处 throw 文案命中）。
4. `raw-console-baseline.test.ts` BUSINESS_BASELINE 2 键换路径（:36 telemetry、:38 writethrough → logic/chat，计数值 1 不变）。
5. `chat-sessions-static-guard` :711 的 `lib/service/vfs` toEqual 清单不动（vfs 五件全留）；设置页不碰单域服务文件的放行清单不动（本轮不改任何页面 import）。

### 2.4 验收（r2 修正覆盖缺口）

1. `git mv` + 按脚本清单批量 python 字节替换（含生产 33 文件与测试 39 文件）。
2. `npx tsc --noEmit -p apps/mobile/tsconfig.build.json` 0 错——**注意该 tsconfig exclude 了 `__tests__/**/*`，测试 import 不在其覆盖内**；
3. **因此测试面验收改为：`__tests__` 全量复跑**（`npx jest --maxWorkers=2`，或最少覆盖 2.3 清单的 39 个测试文件）——这是唯一兜得住「漏改测试 import」的检查；
4. 守卫全绿：placement-rules、chat-sessions-static-guard（含规则七）、settings-copy-static-guard、raw-console-baseline；
5. 全仓 grep 搬家文件旧路径 `@/lib/service/chat/(message-paging|…)`、`@/lib/service/(mcp/mcp-request-adapter|providers/llm-native-fetch-shim)` 零残留（注释提及的两处 chat-list-scroll-cache 顺带更新）。

---

## 方案三：重复逻辑抽取（demotion-report「同名方法查重」+ 独立复核，r2 仅改 E8）

r1 的 8 项抽取 + 1 项组合替换、3 项撤案全部维持（逐条当前代码行号已验证，见 r1；此处保留要点）：

- **E1 renameChatEntity**（component/chat）：project.service.ts:71 与 session.manager.ts:161 的 14 行逐字同构；错误文案参数化逐字透传；两成员均不在事务回调。
- **E2 事务回调→Result 助手**（infra/tdbc/logic/transaction-helper.ts 的 TdbcTransaction 新成员，直用 conn.transaction 不走 runInTransactionOrConn）：project.service.delete(:86-100) 与 session.manager.delete(:183-200) 改调。
- **E3 seedOnceFromKkv**（repo/tokenizer/seed-once-kkv.ts）：prompt-whole-cache:231 与 token-chunk-cache:341 附近的 seed-once 协议收敛；Set 不合并、warn 文案参数化、解析失败钩子回调化。
- **E4 ToolWiring.requireContext**（component/tool）：skill(:105)/subagent(:151-154) 原样改调、search(:167) 经 opts.cause 且 log.warn 留体内；超预算落盘片段不抽。
- **E5 buildAgentSessionMessage**（component/agent）：in-memory(:28-45) 与 ephemeral-overlay(:56-68) 改调，id/seq 各自产生；成员 2 保持。
- **E6 SavedModelIdFormat 收敛单份**：见下方 r2 修订。
- **E7 AbortScopeFactory.interruptOf**（component/abort）：agent-runner.manager.ts:457 改调；SignalView.checkpoint 改转调。
- **E9 createAbortRegistry 组合 AbortRegistry**：agent-service-factory.ts:118-148 改组合；WeakMap memoize 语义保持；unregister(2) 提案的否决理由（降级轮约束）在本轮不成立。
- **撤案**：runChildAgent(3)（当前代码已抽权威实现、收益为零）、execute(0)（复核不成立）、has(1)（换名零收益）、import(2) 骨架层等（维持现状）。

**E6 r2 修订（补第三个生产消费方）**：保留 model/provider 的 `SavedModelIdFormat` 唯一实现，删 `assert-saved-model-uuid.manager.ts` 的 `SavedModelUuid.isFormat` 与本地 uuidSchema(:13,17-18)，`SavedModelUuid.assert`(:29) 改调它。`api/provider.ts:13` 把 SavedModelUuid 转出改为再导出 `SavedModelIdFormat` 后，**消费方共 3 处生产 + 2 处测试**（r1 漏 1）：
1. `apps/desktop/shared/config-forms/agent-editor-state.ts:5/:358`（已核实）；
2. `apps/mobile/src/lib/logic/agents/agent-editor-state.ts:5/:351`（已核实）；
3. **`apps/desktop/src/main/ipc/handlers/agent.ts:7` import SavedModelUuid、`:200` 调 `.assert`**（r2 补，已核实）——改引 SavedModelIdFormat（该处调的是 assert 不是 isFormat，断言语义不变）。
core 内部消费方（`api/service/provider/impl/provider-model.service.ts:40`、`internal/domain/manager/provider/model-request.manager.ts:157`）直引 manager 文件不受影响。专属直测改走新位置；`public-provider-allowlist.json:10` 的 SavedModelUuid 随快照重生成。

**E8 r2 修订（共享 helper 的错误构造参数化补明）**：zip 侧模块本地 `assertDirectoryPathNotFile`（vfs-zip-io.manager.ts:66-73，实测：错误码 `VFS_ZIP_INVALID_PATH`、detail `` `ZIP target path is a file, not a directory: ${directoryPath}` ``）挪 manager 层共享供 card 复用时，**错误码与文案必须作为参数由调用方各自传入**——card inline 版（character-card-import.manager.ts:100-105，实测：`VFS_CHARACTER_CARD_INVALID_PATH` + `` `character card target path is a file, not a directory: ${directoryPath}` ``）保持自己的错误码与文案，照抄共享会让 card 改报 zip 的错误码、违反行为逐位不变。①层 component 校验器的参数化要求（错误码/文案/detail 形状由调用方传入）同理覆盖此 helper；②骨架层维持不抽；两边事务段（B0/B1/段R/段C 对称）零触碰。

验收：每项抽完各自验证（tsc、对应测试树实跑、`nm-style check --changed`、错误码与文案逐字 diff）。

---

## 方案四：公开面收口（r2 全面修订：清单重实测 + 消费方落点落档）

### 4.0 盘点脚本缺陷与修正（如实记录）

r1 盘点脚本有一处缺陷：**转出侧解析未剥 `type` 前缀**——`export { Outcome, type Interrupt }` 里 Interrupt 被记成键 `type Interrupt`，而引用侧按剥前缀后的 `Interrupt` 查询，导致凡以 `type X` 内联形式转出的符号全部漏计引用（r1 ZERO 清单里 14 条「type X」条目即是这些漏报符号）。r2 修正后重跑（同一口径：解析 src/api/** 全树、处理 as 别名、排除 node_modules/dist/worktree、**core 自身不计对外消费方**、re-export 链计入）：

- **api 面 457 符号：外部生产用 396、仅测试用 15、零消费 46。**
- r1 的 60 个「零消费」中 15 个被证伪（与审查员逐点吻合）：14 个 type 前缀漏报符号（Interrupt/UpdateCheckData/CompactionConditionEvaluator/MessageLike/MessageCatalog/TokenRateSampler/McpConfigStore/McpDisabledTools/ChatTokenMessage/RunCompactionDeps/ErrorKey/FetchFn/EncodingHandle/McpConnectionManagerDeps）+ SLIDING_TOKEN_RATE_WINDOW_MS（desktop shared/logic/format.ts:19 有生产 import，r1 引用扫描漏检）。**「生产引用面零变化」的撤行前提对这 15 个不成立，已从撤导出清单移除。**

### 4.1 被证伪 15 符号的消费方落点（防执行轮再犯，全部已核实）

| 符号 | 生产消费方（实测） |
|---|---|
| Interrupt（转出点唯一：api/common/errors.ts:23） | apps/desktop/src/main/services/{chat-prompt-tokens,cloud-sync,db-backup,db-maintenance,session-prompt-input}.service.ts 等 8 处（抽查 db-backup.service.ts:17、cloud-sync.service.ts:12 属实） |
| UpdateCheckData | desktop ipc/app-info.ts、update-check.service.ts；mobile UpdateCheckHost.tsx、AboutScreen.tsx、updates/check-for-updates.ts、updates.service.ts |
| CompactionConditionEvaluator | desktop src/main/runtime/types.ts:22、mobile src/lib/manager/runtime.port.ts:23、src/bootstrap/create-mobile-runtime.ts |
| MessageLike | desktop shared/logic/core-i18n.ts、mobile src/i18n/core.ts、lib/logic/chat/transcript-labels.ts、lib/logic/webview-host/rich-document/rich-document-labels.ts |
| MessageCatalog | desktop shared/logic/chat-i18n.ts:8、settings-i18n.ts |
| TokenRateSampler | desktop shared/logic/format.ts:20、mobile session-stream-unit.ts |
| McpConfigStore / McpDisabledTools | desktop src/main/runtime/（2+1） |
| ChatTokenMessage | packages/tokenizer-driver-node/src/impl/web-tokenizer-prompt.ts:10（生产）+ 2 测试 |
| RunCompactionDeps | desktop src/main/ipc/handlers/compaction.ts:28/:83（已核实） |
| SLIDING_TOKEN_RATE_WINDOW_MS | desktop shared/logic/format.ts:19 |
| ErrorKey | desktop shared/ipc-types.ts:13/:248 |
| FetchFn | mobile updates/check-for-updates.ts |
| EncodingHandle | desktop shared/logic/encoding.ts:14 |
| McpConnectionManagerDeps | mobile __tests__/mcp-config-store.test.ts（滑入「仅测试用」清单） |

其余 45 个零消费符号与 r1「仅测试用」14 个清单经复核无误（含 PromptTokenUsage 原名零命中、别名 CurrentPromptTokens 确有生产消费 apps/mobile/src/lib/service/chat/chat-prompt-tokens.service.ts:22）。

### 4.2 「只有测试在用」15 个 —— 撤导出 + 测试改深路径

Release、promptWholeCache、sessionApiPromptTokenCache、tokenChunkCache、TokenChunkCache、ChunkSplitter、TokenCountTools、ContextWindow、HeuristicTokenCounter（tokenizer 桶）、ATTACH_PROMPT_CHAR_BUDGET、MessageAttachmentSchema（chat 桶）、CORE_MESSAGE_KEYS、LABEL_KEY_DOMAINS（i18n 桶）、RuleSnapshotCodec（workplace 桶）、**McpConnectionManagerDeps（mcp 桶，r2 新增）**。

测试消费方约 22 个文件（Release 4、promptWholeCache 4、sessionApiPromptTokenCache 3、tokenChunkCache/TokenChunkCache/ChunkSplitter 各 2、TokenCountTools 2、CORE_MESSAGE_KEYS/ContextWindow/HeuristicTokenCounter/LABEL_KEY_DOMAINS/RuleSnapshotCodec/McpConnectionManagerDeps 各 1；明细同 r1，McpConnectionManagerDeps → mobile __tests__/mcp-config-store.test.ts）。

**desktop 侧手段（r2 修正）**：desktop **现无 core shim**（test/ 下只有 core-at-alias-hook.mjs 管 core dist 内的 @/ 别名）——需**新建 desktop 测试 shim**（形态对齐 `apps/mobile/test-utils/core-shim.ts`）：用**相对路径指 `packages/core/dist/...` 深文件**（package.json exports 无 dist 通配键，深 subpath import 会被 Node 拒，shim 文件本身经 jest moduleNameMapper 或相对路径引 dist 是既有通行做法——mobile core-shim 同款），测试改引 shim；**不新增 package.json exports 键**。mobile 侧同 r1（test-utils/core-shim.ts 增行）。断言零改动。

### 4.3 「谁都不用」46 个 —— 撤导出（桶删行），符号留 internal 原处

- **门面类 13**：DefaultVfsService、DefaultWorkplaceService、DefaultKkvService、DefaultMessageService、DefaultMessageTranscriptEffectsService、DefaultPersistentPreferences、DefaultProjectService、DefaultProviderModelService、DefaultSessionFsService、DefaultSessionService、DefaultSmartSortRuleService、DefaultUsageStatsService、DefaultUserVfsTurnService。
- **端口/服务类型 4**：MessageService、SessionRunStateService、ModelRetryPolicy、AgentTurnRuntimePort。
- **chat 域类型 4**：SetMessageFloorResult、UserVfsTurnToolSpec、UserVfsTurnExecuteResult、UserVfsTurnServiceDeps。
- **tokenizer 4**：PromptTokenUsage（原名；别名 CurrentPromptTokens 有生产消费，撤原名）、LastPromptUsage、ResolvedPromptTokens、ResolveCurrentPromptTokensOptions。
- **session-kkv 常量 6**（与 plan.md §3 session-kkv 桶「不再导出」清单完全吻合）：SESSION_KKV_DOMAIN_FILE_CACHE、SESSION_KKV_DOMAIN_RULE_SNAPSHOT、SESSION_KKV_DOMAIN_USER_VFS_PENDING、SESSION_KKV_COMPOSER_STATUS_DOMAINS、RULE_SNAPSHOT_CANON_KEY、USER_VFS_PENDING_QUEUE_KEY。
- **skills 3**：SkillFileContent、SkillInfoChanges、SkillWriteParams。**smart-sort 3**：SmartSortRulePreviewDraft/Line/Result。**prompt 2**：PromptWorkplaceFileCardData、ResolvePreviewThinkingContextInput。
- **message-checkpoint 5**：IntegrityRepair、IntegrityRepairRegistry、IntegrityRepairDetection、IntegrityRepairOperation、IntegrityRepairKind。
- **杂项 2**：Logger（log 桶）、SessionUsageLastRequest（session-run-state 桶）。

精确合计 46 = 13+4+4+4+6+3+3+2+5+2；执行前以修正版脚本对账（符号数应为 46、名单以本节各组为准）。r1 清单中被证伪移出的 15 个符号不得随本节撤行：Interrupt、UpdateCheckData、CompactionConditionEvaluator、MessageLike、MessageCatalog、TokenRateSampler、McpConfigStore、McpDisabledTools、ChatTokenMessage、RunCompactionDeps（compaction 桶）、SLIDING_TOKEN_RATE_WINDOW_MS（prompt/format 桶）、ErrorKey、FetchFn、EncodingHandle（生产消费落点见 4.1 表）与 McpConnectionManagerDeps（已归 4.2 仅测试用）。

### 4.4 要跟着改的测试与守卫

1. 测试改 import：4.2 的约 22 个文件（mobile 经 test-utils/core-shim.ts 增行；**desktop 新建 test shim，相对路径指 packages/core/dist 深文件**，见 4.2）；零消费符号无测试引用。
2. **快照守卫：test/package-exports 下 JSON 共 29 份（snapshots/ 28 个 public-* + main-entry-allowlist）**（r1 写 37 份有误），撤导出后按脚本重生成——守卫形态与断言强度不变，只换基准。
3. public-vfs-allowlist.json / public-provider-allowlist.json（:10 含 SavedModelUuid，随 E6）/ infra-entry-export-snapshot 涉及桶同步删行。
4. scripts/check-public-ownership.mjs 的 EXCEPTIONS 不动。
5. metro.config 的 coreDistSmokeFiles 不受影响。
6. 与方案一/E6 同批动 api/provider.ts，一次验收。

**验收**：撤行后 `node scripts/run-tests.mjs test/package-exports` 全绿（新快照）；apps 两端生产代码 `tsc --noEmit` 0 错（撤行前提 = 4.3 名单在 apps/packages 生产代码零命中，修正版盘点已证）；全量测试仅 4.2 名单文件改动且断言零变化。

---

## openQuestions（r2 更新）

1. 方案四 13 个 DefaultXxxService 门面：撤导出后类本体是否连删？装配链还在 new 它们，删除牵动 bootstrap——本轮只撤导出，删除另立决定。
2. ModelRetryPolicy 转出归属 provider-model.port.ts（两接口签名都不用它）；若认为属独立主体可单拆 model-retry-policy.port.ts。
3. mobile 聊天树 namespace 服务不抽接口、维持 namespace 形态——待拍板。
4. ~~webview-adapter 归 platform 还是 logic~~ r2 已定：归 logic/chat（规则七约束下的唯一自洽解，2.1 已论证）；若负责人倾向把 session-stream-unit 的类型一并迁出 service，需内容重组另立轮次。
5. logic→service 的 type-only 引用（chat-agent-meta→ProvidersServiceDeps、session-stream-webview-adapter→session-stream-unit 类型，均改指新落点）与 mobile-boundary 已清账的「logic 对桥类型 type 引用」同形态——登记迁移债还是收为本地结构化类型（内容改动超布局轮），待拍板。
6. E9 若负责人按原 unregister(2) 提案口径否决，则整条撤（createAbortRegistry 届时按方案四处理：它不在零消费名单——api/agent.ts 桶转出的 AgentServiceFactory.createAbortRegistry 在 TEST_ONLY 15 个之外，维持导出；仅 E9 落空）。
7. 方案二 adapter 与 session-stream-unit 的类型边界：若后续轮次把 SessionStreamUnitStreamPayload/SessionStreamWebviewHandle 等类型抽到独立类型文件，adapter 即可零跨层——本轮不做。
