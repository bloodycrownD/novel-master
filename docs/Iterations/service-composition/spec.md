# 服务组装范式统一（service-composition）方案 v6

- 工作区：`D:/worktree/di`（分支 `refactor/2.0-di`），底账基线 HEAD `07b511a8e`。
- 依据：`inventory-mobile.md`、`inventory-core.md`、`inventory-guards.md`（同目录三份摸底）+ 本会话对关键代码的逐点复核（下文引用的行号凡未注明「底账」的均经本会话实读核对；第 5 轮审查纠出 v5 的三处行号误订正——ui-pref.port/agent-run 两处——本版已按 grep 实测恢复正确值）。
- v5 → v6：按第 5 轮审查 26 条意见修订（2 阻断 + 24 其余），逐条处理记录见 `review-record.md` 第五节。核心变化：**§16 补入决定 8 指定的 core 登记表裁决项（追加 §16.23-§16.30，不重排既有编号）并修正 5 处正文引用漂移**；**测试替身现状补盘域 impl jest.mock 33 处/24 文件并落批次**（域工厂化后必红的盲区）；**hook 换代纪律**（get 结果不得缓存进 useMemo/useRef）；**规则十三扩面界面层 + REGISTRY_CONSUMERS 退役**；**assertSavedModelUuid 组并入整改面**；**行号与底数订正**。
- 风格依据：`.agents/skills/nm-code-style/SKILL.md`、`.agents/skills/nm-rn-style/SKILL.md`；本方案不夹带与范式无关的重构（行为不变，见 §1.3）。

---

## 1. 目标与范围

### 1.1 目标

把负责人拍板的决定 1–10 落成可并发执行的改造：手机端全量服务/仓储进一张静态登记表（懒创建 + 懒解析 deps）、RuntimeHolder 退役、`lib/repository` 按功能分包、核心包工厂入参收成具名依赖对象并对齐签名整改，新守卫把范式钉死。

### 1.2 桌面端是否在范围内（明确）

**桌面端主进程不做登记表化，本迭代只做「核心包整改的直接调用点联动」。** 理由：

- 桌面端的运行时单例 `DesktopRuntimeSingleton`（`apps/desktop/src/main/runtime/desktop-runtime-singleton.ts:224-288`，文件头 :6-8 声明「main 进程其余代码只许 import 本文件」，有专属守卫 `test/runtime-boundary.test.ts`）本身就是桌面端的组装根形态，与手机端三条 holder 并存的状态不同质；
- 148 处 `DesktopRuntimeSingleton.get(` 与 32 处 `runtime: DesktopNovelMasterRuntime` 参数签名（inventory-core §6.1）是一次独立的大迁移；
- 联动面封闭且已盘全（§8.4）；渲染层零波及——preload 桥的 9 个成员（version/platform/customTitleBar/inWindowMenuBar/invoke/on/off/getPathForFile/startDrag，preload.ts:13-29）全是平台通道而非服务集合。

### 1.3 行为不变（决定 10）的五个已识别边界点

1. **重建注册时序前移**：今天「注册（Repositories/Services/RuntimeHolder）只在全部装配步成功后发生」（app-entry.ts:11 注释、:101-104）；新方案 `Services.install(rt)` 必须在 manager 构造与 scope 装载之前（scope 服务走登记表，见 §4.2）。装配段内的失败/取消路径不再「不注册」，登记表里已是新代条目。可接受性论证：装配段内没有任何已挂载的 UI 消费者（hooks/screens 只在 status ready 后挂载），生产异步外呼 `onRebootstrap` 在 `startMobileApp` 返回、`setRuntime` 之后才继续（novel-master-context.tsx:92-97 等待者 settle 时序，inventory-mobile §4.4）。**待裁决确认（§16.6）**。
2. **行缓存随 install 清空**：新登记表在 install 时清空懒创建缓存（§4.1），与今天「每次重建 ServiceFactory.create 重建全部 14 个服务」（service-factory.ts:25-42 被 app-entry.ts:103 每代调用）语义一致；**hook 侧的换代纪律见 §7.2 着落原则**——hook 不得把 get 结果缓存进与换代无关的 useMemo/useRef/模块变量（行缓存只保证下一次 get 拿到新行，救不了已缓存的旧行实例，构造期绑定行尤甚），§16.26 待确认。
3. **在途方法的混代读取（待裁决，§16.8）**：决定 4 的懒解析语义下，一个在途异步操作在 install 前读 `deps.A`（旧条目）、install 后读 `deps.B`（新条目）是可能的；今天服务攥构造期引用，全程旧代。受影响面：重建窗口期的在途发送/回滚链、在途 cloud-sync pull/push 与 db-backup 导入（它们的 `deps.conn/abortRegistry/secretStore` 同样会换新，不止 kkv——cloud-sync-coordinator.ts:320 的 abortRegistry.register 捕获自构造期 deps）。方向上：旧 conn 已被 `MobileDb.closeMobileConnection()`（app-entry.ts:64）关闭后旧引用必然失败，新代继续反而更接近既有注释口径「重建优先于报错」（cloud-sync-coordinator.ts:384-387）。方案按「接受混代读取为懒解析的自然推论」写；若负责人不接受，懒解析需收窄成「方法入口快照 deps」，与决定 4 字面冲突，见 §16.8 两选项。
4. **服务构造时点从「每代急创建」变为「首次 get 才创建」**：今天装配段同步构造全部 14 个服务（service-factory.ts:25-42，工厂抛错沿 startMobileApp 的 `Result.err` 通道走失败终屏——app-entry.ts:66-69），新方案延后到首次 get。两者等价的前提是**所有行工厂纯装配、无可观察副作用、工厂体不抛**——本会话抽查过的工厂（storage.service.ts:29-33/:88、cloud-sync 的 register 在方法体 :320）均满足，41 行未逐行盘点，写进行表纪律（§3.2）与 W0 自校验。**派生边界点：行工厂一旦抛错，失败呈现从「启动失败终屏」变「UI 渲染中途崩溃」——接受建议见 §16.25**（不接受则要 bootstrap 段预热全部行，回到急创建语义，与懒创建拍板冲突）。
5. （并入第 4 条，无独立第 5 点——v5 编号「五个边界点」的表述合并为四点 + 派生点，§16.25 承接。）

### 1.4 拍板口径与代码的对齐（以代码为准；本节的重述与延伸本身列 §16 待确认）

- 决定 1/2 说「核心包是 NovelMasterBootstrap.init、init 返回的服务集合」——代码里 `init(conn, hooks?)` 返回 `Promise<void>`，只做 DDL+迁移+seed+维护（`packages/core/src/internal/bootstrap/novel-master-bootstrap.ts:263-269`，inventory-core §2 同结论）；服务集合真身是端侧 runtime：desktop `DesktopNovelMasterRuntime`（desktop-runtime-singleton.ts:56 起 37 成员）、mobile `MobileNovelMasterRuntime`（lib/manager/runtime.port.ts:42-123，35 成员）。本方案据此把「组装根」落为：核心包 = `api/factory` 各工厂 + `NovelMasterBootstrap.init`；mobile = `apps/mobile/src/bootstrap`（app-entry + create-mobile-runtime）；desktop = `DesktopRuntimeFactory` + `DesktopRuntimeSingleton`。**这条重述列 §16.17 待负责人确认**。
- 决定 3 说登记表名字集合由 ServiceSet 锁死——本方案 ServiceSet = 底层条目 ∪ 手机端服务行 ∪ 仓储行（§3.2 最终态 84 名字）。**ServiceRows 按批次逐批扩充**（§3.3 中间态），最终态仍由接口锁死。
- 决定 4 的三处延伸解读（不翻案，§16.18 待确认）：① deps 成员类型除「端口/核心包接口」外含**工厂签名**（runtime.port.ts:63-81 本来就如此声明）；② **core 实现类窄切片**（`Pick<DefaultSessionManager,…>` 等）——core 的「实现宿主 + 结构化兼容」是既定口径（inventory-core.md:37），AgentTurnRuntimePort/AgentRunServiceDeps 沿用它；③ 完全无状态对象保留字面量**但仍登记一行常量函数**——界面/hooks 只许经 get 取用（决定 5/6）要求它们可被 get 到。
- 决定 6 的延伸（§16.24 待确认）：界面/hooks 引类型除各域出口外，**根枢纽 `@/lib/service/service-set.port` 是第二类型入口**（跨域 deps 类型与 UiPrefStore 等 8 文件现存消费，守卫 :1025 现存口径「注册表之外的类型入口只有 service-set.port」的延续）。

---

## 2. 范式定义（六件套，各配贴合本仓的示例）

### 2.1 端口（port）与域出口

端口只为「对外稳定契约」存在（nm-code-style §6.1）。手机端延续 `lib/service/<域>/port/<名>.port.ts` 的现行布局；每个域新增一个**域出口** `lib/service/<域>/index.ts`：re-export 该域端口类型，外加**零依赖纯函数值**的唯一例外（`isSettled`，被 ChatStreamMetricsBarLive.tsx:24 以 impl 值引消费；机器面见 §14.9 的出口白名单 grep）。**跨域依赖类型的来处约定**：XxxDeps 成员需要别的域的端口类型时，一律经根枢纽 `@/lib/service/service-set.port` 取（§16.24）；跨域**直接**引 `<域B>/port/...` 或 `<域B>/impl/...` 由规则十二拦（§9.1）。现存违例一处：`skills/port/skills.port.ts:18` 改经根枢纽。

```ts
// apps/mobile/src/lib/service/chat/index.ts（新增，域出口：界面/hook 只许从这里引类型）
export type {MessagesService} from './port/messages.port';
export type {SessionsApi, SessionsService} from './port';
export type {ManualCompactionHooks} from './port/manual-compaction.port';
export type {SessionStreamUnitManager, SessionStreamUnitView} from './port/session-stream-unit-manager.port';
export {isSettled} from './impl/session-stream-unit';   // 零依赖纯函数值（唯一例外，§14.9 钉死）
```

### 2.2 依赖类型（XxxDeps）

端口文件里声明 `XxxDeps`，成员**一律是端口、核心包接口、工厂签名或 core 实现类窄切片**（决定 4 + §1.4 延伸①②），且**成员名 = 登记表条目名**（§3.3 的 `pick` 按名解析要求成员名与条目名一致，否则编译不过）。撞名条目（5 个 core 前缀成员）经行体 lazySlice 载体手工键映射解决（§3.2 agentTurn/agentRun 先例），**不改 core 端口的成员名**（§16.10）。跨域成员的类型经根枢纽取（§2.1）。

```ts
// lib/service/chat-config/port/chat-config.port.ts（成员改名：compaction→compactionConditions、store→uiPref）
export interface ChatConfigServiceDeps {
    readonly preferences: PersistentPreferences;          // 条目 preferences（core PersistentPreferences）
    readonly compactionConditions: CompactionConditionsStore;
    readonly uiPref: UiPrefStore;
}
```

### 2.3 工厂（createXxx(deps)）

有依赖的服务/仓储统一「实现文件导出 `createXxx(deps)`，方法体里用 `deps.X`」（决定 4）。deps 是**懒解析**的：`deps.X` 是 getter，读到那一刻才查表拿当前那套。

**工厂体口径（§16.3 待确认）**：工厂体**允许一次性私有装配读 deps**（projects.service.ts:25 与 sessions.service.ts:22 的既有分层设计），**换代由 install 清行缓存兜底**；**禁止的是**：① 解构收细粒度成员（五处构造期取值即此形态）；② 构造体内的副作用（§1.3.4）；③ 构造期攥「连接类」条目（conn/kkv/sessionKkv）进长生命周期闭包——连接类一律方法体现取；④ **工厂体不抛**（§1.3.4/§16.25——抛错的呈现位置从失败终屏变渲染崩溃）。

```ts
// lib/service/chat-config/impl/chat-config.service.ts
export function createChatConfigService(deps: ChatConfigServiceDeps): ChatConfigService {
    return {
        richText: {
            // 方法体里现取 deps.uiPref：重建后读到的是新 store，不攥旧连接
            read: (): Promise<boolean> => deps.uiPref.readBoolPref(APP_UI_KEY_CHAT_RICH_TEXT, false),
            ...
        },
        ...
    };
}
```

### 2.4 无状态对象（不进登记表，但登记一行常量函数）

完全无状态、零登记表依赖的对象保留 `export const Xxx: XxxPort = {...}` 字面量（决定 4；仍登记一行常量函数的理由见 §1.4 延伸③）。现存例：`AnnotateDraftService`（annotate-draft.service.ts:16）、`ProjectComposerStatusService`（project-composer-status.service.ts:14）。判据是「方法体是否要读登记表条目」——`ChatTranscriptEngine` 每方法读 `Repositories.get().uiPref`（chat-transcript-engine.service.ts:47），**不是**本类，它按 §3.2 排 `pick('uiPref')` 工厂行。它们登记的行体是不取依赖的常量函数：`annotateDraft: () => AnnotateDraftService`。

### 2.5 登记表与组装根

登记表 = 一张静态行表 + 一张底层条目表（§3）；组装根 = `bootstrap/app-entry.ts`，只做「建 runtime → `Services.install(rt)` → 按登记表取件完成装配」，没有几百行的组装函数（决定 1/2/3）。

```ts
// apps/mobile/src/bootstrap/app-entry.ts（目标形态节选，完整顺序见 §4.2）
Services.install(rt);                                        // 拆底层条目登记进登记表（决定 2）
const runtime = Object.assign(rt, {
    sessionStreamUnitManager: new SessionStreamUnitManager({runtime: rt, runAgentTurn: Services.get('agentRun').run, /* 同今 app-entry.ts:74-83 其余参数 */}),
});
Services.register('sessionStreamUnitManager', runtime.sessionStreamUnitManager);   // 条目补登（组装根专用）
```

### 2.6 核心包侧的同构范式

核心包实现是类（构造收 deps）或无状态 namespace（决定 8 不强求统一）；工厂位置参数收成具名依赖对象（§8.1，单 conn 工厂不动见 §16.19）；B 组元组族收成 `createXxxOps(deps)` 闭包（§8.2）；**core 是否建懒创建登记表列 §16.23（决定 8 指定裁决项，建议不建）**。

---

## 3. 静态登记表：全貌、ServiceSet、get 与懒解析 deps

### 3.1 放哪个文件

- `apps/mobile/src/lib/service/registry.ts`（**新增**）：行表 `rows` + 条目表 `entries` + `Services`（install/register/get/pick）。
- `apps/mobile/src/lib/service/service-set.port.ts`（**重写**）：`ServiceRows` 接口 + `ServiceSet` 并集 + **跨域类型根枢纽 re-export 段**（§2.1；守卫 :1025-1026 现存口径延续，§16.24）。
- 删除（分批，§13）：`services.ts`（holder）、`service-factory.ts`（C4 末）、`runtime-holder.ts`（**C4 末**，与 6 个 W4 域生产消费方对表）、`lib/repository/repositories.ts`、`lib/repository/repository-factory.ts`（C5）。

### 3.2 全貌（**最终态**：35 条目 + 49 行 = 84 个名字；ServiceRows 按 §3.3 中间态逐批扩充到本表）

**底层条目（35，组装根 install/register 登记；名字 = `runtime.port.ts:42-123` 成员名，5 个与服务行撞名的改名）：**

conn、state、preferences、kkv、sessionKkv、projects、sessions、messages、**coreUsageStats**（原 usageStats）、messageTranscriptEffects、sessionFs、messageCheckpoint、eventBus、compactionConditions、compactionConditionEvaluator、vfs（工厂 `() => VfsService`，原样登记不调用）、vfsIo（工厂）、workplace（工厂，含 forProject/forSession）、**coreSkills**（原 skills，工厂）、secretStore、**coreProviders**（原 providers）、providerModels、savedModelRepo、providerRepo、modelRequests、**coreSmartSortRule**（原 smartSortRule）、agentRegistry、abortRegistry、agentAbortRegistry、streamRegistry、searchConfig、**coreMcp**（原 mcp）、tokenCounters、userVfsTurn、sessionStreamUnitManager。

> 改名理由：手机端服务行沿用现 ServiceSet 成员名（usageStats/smartSortRule/skills/mcp/providers）+ UI 调用点零改动；撞名的核心条目加 `core` 前缀，install 里显式改名（§3.4）。这 5 个核心条目的消费方只有服务 impl 的 deps 与行体（本会话 grep 实测：`runtime.skills()` 在 lib/service 与 bootstrap 之外零命中；`.mcp/.providers` 的界面命中全是 `Services.get()` 的**服务行**）。

**服务行（41，最终态；标 ◆ 的是构造期绑定行——判定标准与 §3.3 清单一致：行体内出现 spread `get.pick(...)` 或 `get(...)` 直接赋值即构造期读死，懒载体（lazySlice/getter 对象整传）不算；agentTurn/agentRun 用 lazySlice 载体故不标 ◆）：**

| 行名 | 行体（rows 表中的一行） | 声明的依赖 |
|---|---|---|
| appearance | `get => createAppearanceService(get.pick('appearancePref'))` | appearancePref |
| chatConfig | `get => createChatConfigService(get.pick('preferences','compactionConditions','uiPref'))` | 同左 |
| updates | `get => createUpdatesService(get.pick('uiPref'))` | uiPref |
| storage | `get => createStorageService(get.pick('conn','abortRegistry','dbBackup','fileIoRepo','documentIoRepo'))` | 同左。kkv/secretStore 是死依赖（storage.port.ts:14-15 声明、impl 与 db-backup 零消费，本会话 grep 实测），随本次改造删除；fileIoRepo 供 :33 blobFs().stat；documentIoRepo/fileIoRepo 经懒 deps 下传 createLogExport（§5.1） |
| agents | `get => createAgentsService(get.pick('agentRegistry','state','sessions','coreProviders','providerModels','yamlDocumentManager'))` | 同左 |
| cloudSync | `get => createCloudSyncService(get.pick('conn','abortRegistry','kkv','secretStore','dbBackup'))` | 同左（dbBackup 取代今天的相对路径跨域引，cloud-sync-coordinator.ts:31） |
| usageStats | `get => createUsageStatsService(get.pick('coreUsageStats'))` | coreUsageStats |
| smartSortRule | `get => createSmartSortRuleService(get.pick('coreSmartSortRule','yamlDocumentManager'))` | 同左 |
| providers | `get => createProvidersService(get.pick('coreProviders','providerModels','state','savedModelRepo','sessions'))` | 同左 |
| search | `get => createSearchService(get.pick('searchConfig'))` | searchConfig |
| mcp | `get => createMcpService(get.pick('coreMcp','secretStore'))` | coreMcp, secretStore |
| ◆ skills | `get => createSkillsService({skills: get('coreSkills'), vfs: get('vfs'), vfsIo: get('vfsIo')(), vfsIoRepo: get('vfsIoRepo'), projects: get('projects')})` | 行体内经 `get` 现取条目。**vfsIo 求值一实例（对齐现状 service-factory.ts:38 的 `runtime.vfsIo()`）**：impl :39 `deps.vfsIo.import(req)`（core import 通道保留）、:42 `deps.vfsIoRepo.exportBytes(...)`——**:42 的 io 形参 W1 过渡期仍传**（`{io: deps.vfsIo, …}`，vfsIoRepo 行 C1-C3 为字面量直包、io 形参 W4 随 §6.2 收拢才消除），v5「:42 直接去 io 形参」的 W1 写法编译不过，已订正 |
| notifications | `() => AgentFinishedNotification` | 无（模块单例直露，service-set.port.ts:37 注释口径不变） |
| agentActivity | `() => agentActivity` | 无 |
| chatMessages | `get => createMessagesService(get.pick('messages','abortRegistry','manualCompaction','coreMcp','sessionStreamUnitManager'))` | 同左 |
| chatSessionsApi | `get => createSessionsApi(get.pick('sessions','state','agentRegistry','coreProviders','providerModels'))` | 同左（loadAgentMeta 链：sessions-api.service.ts:18 `ChatAgentMeta.load(runtime,…)`；chat-agent-meta.ts:56,:61,:66,:93；修法 = ChatAgentMeta.load 签名窄化为收 `{sessions, agentRegistry, state, providers, providerModels}`，服务方法体转接 `{providers: deps.coreProviders, …}`——**撞名键转接，进 §14.10 核销清单**；draft 三薄委托见 §7.2） |
| annotateDraft | `() => AnnotateDraftService` | 无 |
| chatPromptTokens | `get => createChatPromptTokens(get.pick('tokenCounters','sessions','providerModels','sessionKkv','abortRegistry','messages','state','sessionPromptInput'))` | 同左（实现使用点 chat-prompt-tokens.service.ts:62,110,**:312**,132,150,160,196,241,252,290,302,307/:90——v5 漏 :312 的第二处 sessions 使用点，已补；abortRegistry 兼供 §7.2 的 isAgentRunInFlight 薄委托） |
| promptUpgrade | 同文件同族，`get.pick(同 chatPromptTokens)` | 同上（:402 起；**UpgradeRequest.runtime 字段（chat-prompt-tokens.port.ts:37）随方法去 runtime 退役**——preciseUpgrade 调用链的 runtime 来源改 deps，v5 未点名已补） |
| chatTranscriptEngine | `get => createChatTranscriptEngine(get.pick('uiPref'))` | uiPref（read() 去掉 appUi 形参） |
| manualCompaction | `get => createManualCompaction(get.pick('abortRegistry','compactionConditionEvaluator','sessionKkv','messages'))` | 同左（manual-compaction.service.ts:33,43,55） |
| messageRollback | `get => createMessageRollback(get.pick('sessionFs','messageCheckpoint'))` | 同左（message-rollback.service.ts:9；messageCheckpoint 供 §7.2 回滚失败分流三查询） |
| promptPreview | `get => createPromptPreview(get.pick('coreSkills','sessions','preferences','savedModelRepo','providerRepo','state','agentRegistry','sessionPromptInput'))` | 同左（prompt-preview.service.ts:32,52,55,69-74） |
| sessionPromptInput | `get => createSessionPromptInput(get.pick('messages','workplace','vfs','sessionKkv','coreSkills','state','agentRegistry','sessions'))` | 同左（session-prompt-input.service.ts:32,44,49-50,56,70,79） |
| sessionLifecycle | `get => createSessionLifecycle({...get.pick('sessionRepo','sessions'), forgetSession: id => get('sessionStreamUnitManager').forgetSession(id)})` | 同左。SessionEvictContext 的组装从 hook 收进本行（现状 useChatTabScope.ts:118-121） |
| ◆ chatSessions | `get => createSessionsService({...get.pick('sessionRepo'), activeSessionIds: () => get('sessionStreamUnitManager').activeSessionIds(), interruptedSessionIds: () => get('sessionStreamUnitManager').interruptedSessionIds(), subscribe: listener => get('sessionStreamUnitManager').subscribe(listener), stop: key => get('sessionStreamUnitManager').stop(key), evict: (targetSessionId, targetProjectId) => get('sessionLifecycle').evict(targetSessionId, targetProjectId)})` | **deps 六成员 = sessions.service.ts:22,39,52,56-58 实测消费面**；闭包成员在调用时 get（懒），spread 的 sessionRepo 是构造期绑定 |
| ◆ chatProjects | `get => createProjectsService({...get.pick('projectRepo','projects'), forgetSession: id => get('sessionStreamUnitManager').forgetSession(id)})` | projects.service.ts:25 改直用 deps.projectRepo（ProjectsServiceDeps 改 {projectRepo, projects, forgetSession}）；projects 供 §7.2 useChatTabScope:513,525 薄委托 |
| projectComposerStatus | `() => ProjectComposerStatusService` | 无 |
| scope | `get => createScopeService(get.pick('state','projects','sessions'))` | 同左（scope.service.ts:36-100 的 runtime 使用点） |
| vfsApi | `get => createVfsRepositoryApi(get.pick('vfsRepo','vfsIoRepo'))` | 同左（§6.2 收拢后 vfs-repository.service.ts:20,:30,:35 的实参进仓储行懒 deps；vfsRepo/vfsIoRepo 两行的真化随 W4） |
| vfsEntries | `get => createVfsEntryManager(get.pick('vfs','workplace','vfsRepo','userVfsTurnManager','userVfsTurn'))` | 同左。vfs-entry.service.ts:**:31** `runtime.userVfsTurn.delete(sessionId, path, recursive)` 由 deps.userVfsTurn 供；**workplace 可空语义见 §5.2 行注** |
| vfsList | `get => createVfsListManager(get.pick('vfs','workplace'))` | 同左（reloadRows 的 workplace 可空语义同上） |
| userVfsTurnManager | `get => createUserVfsTurnManager(get.pick('userVfsTurn','projectComposerStatus','vfs'))` | 同左（user-vfs-turn.service.ts:47,54,61,71；vfs 供 :66-71） |
| workplaceBlock | `get => createWorkplaceBlock(get.pick('sessionKkv','projectComposerStatus'))` | 同左（workplace-block.port.ts:17） |
| dbBackup | `get => createDbBackupService(get.pick('conn','abortRegistry','fileIoRepo','documentIoRepo'))` | 同左（db-backup.port.ts:11-14；内部 7 处 Repositories.get() @ db-backup.service.ts:56,88,100,187,196,242,278 改 deps） |
| yamlDocumentManager | `get => createYamlDocumentManager(get.pick('documentIoRepo','fileIoRepo'))` | 同左（yaml-document.manager.ts:28,31,51,67；消费方 agents.service.ts:16、smart-sort-rule.service.ts:8 改 deps 成员） |
| files | `get => createFilesService(get.pick('vfs','workplace','sessions','userVfsTurnManager','vfsIoRepo'))` | 同左（files.service.ts:18,31,47,70,75 ✓） |
| fileHistory | `get => createFileHistoryService(get.pick('conn'))` | conn（file-history.service.ts:19,:29） |
| vfsMarkdownPreview | `get => createVfsMarkdownPreview(get.pick('uiPref'))` | uiPref（read() 去掉 appUi 形参） |
| agentTurn | **C1-C6 不进 ServiceRows**（行表只声明工厂就绪的行，core 工厂化在 C7）；**C7 真化行体**：`get => createTurnServiceLazy(get)`——registry 私有 helper，Object.defineProperty 造 getter 对象，键名照 core 的 AgentTurnRuntimePort（撞名键显式映射 skills←coreSkills、mcp←coreMcp），整体懒解析；必需成员经 satisfies 字面量防漏键。**工厂名统一为 `AgentServiceFactory.createTurnService`**（agent-service-factory.ts:36）。不能直接 pick('coreSkills','coreMcp')：core 端口成员名是 `skills?/mcp?`（run-agent-turn.service.ts:148,:173，缺省 = 无技能工具/无 MCP，:339/:422 空安全分支），键名错配编译器查不到、运行时静默降级 |
| agentRun | **C3 真化**：`get => createAgentRunService(lazySlice(get))`——registry 私有 helper，键名照 core 的 AgentTurnRuntimePort（撞名键显式映射 skills←coreSkills、mcp←coreMcp），整体懒解析；必需成员 satisfies 防漏键（进 §14.10）。**C3 批随 manager 三件套一并落真行**：agent-run.port.ts:**:26** 与 agent-run.service.ts:**:15** 的 `run(runtime, scope, userContent, options)` 签名同步瘦身为 `run(scope, userContent, options)`，impl 改 `createAgentRunService(deps: AgentRunServiceDeps)`（deps = AgentTurnRuntimePort 形状，含实现类窄切片 §1.4 延伸②）。**生产消费方唯一**：chat/impl/session-stream-unit-manager.service.ts:110（import）与 :280（`const defaultTurn = AgentRunService.run as RunAgentTurnFn`）；hooks/screens 零引用（本会话 grep 实测） |

**仓储行（8，最终态）：**

| 行名 | 行体 | 声明的依赖 |
|---|---|---|
| ◆ uiPref | `get => UiPrefRepository.create(get('kkv'))` | kkv（每代新 store：今天 app-entry.ts:88 `uiPref.create(runtime.kkv)`） |
| appearancePref | `get => createAppearancePrefRepository(get.pick('uiPref'))` | uiPref（方法去 store 形参） |
| ◆ projectRepo | `get => createProjectRepository(get('projects'), get('sessions'))` | projects, sessions（现工厂位置签名保留，C1 即可用——repository-factory.ts:41-43） |
| ◆ sessionRepo | `get => createSessionRepository(get('sessions'))` | sessions（同上，:47-49） |
| vfsRepo | `get => createVfsRepository(get.pick('vfs','sessionKkv','workplace'))` | vfs（工厂）, sessionKkv, workplace（工厂）（vfs.repository.ts:27,37,48,59-64 形参收拢） |
| vfsIoRepo | `get => createVfsIoRepository(get.pick('vfsIo'))` | vfsIo（工厂）（io 形参收拢；**行真化随 W4**） |
| documentIoRepo | `() => DocumentIo` | 无 |
| fileIoRepo | `() => RnFileIo` | 无 |

> 命名冲突检查：49 行 + 35 条目共 84 名字，两两不同（撞名的 5 个核心条目已加 core 前缀；`chatSessions/chatProjects` 避开条目 `sessions/projects`；`userVfsTurnManager` 避开条目 `userVfsTurn`；`vfsApi/vfsEntries/vfsList/vfsRepo/vfsIoRepo` 避开条目 `vfs/vfsIo`）。

> **行表制作纪律（五轮审查教训收口）**：① pick 名单 = 该 impl 文件内 `runtime.*` 与跨域/同域服务使用点的全集，且与同方案其他节的收拢决议同步；② 行工厂纯装配零副作用**且不抛**（§1.3.4/§16.25）；③ W0 起每次 rows/ServiceRows 变更后跑 `tsc --noEmit` 自校验当前已声明行；④ impl 使用点 grep 是行表交付前的必跑动作（少列/错型 tsc 红、**多列只有 grep 兜**——§3.3 第 3 条）；⑤ 行依赖关系入图查环（W0 自校验脚本附带）。

### 3.3 get 与懒解析 deps 的签名与实现、中间态

```ts
// apps/mobile/src/lib/service/service-set.port.ts（重写）
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';
// ……各域 port 类型 import

/** 底层条目：名字 = runtime.port 成员名（5 个撞名者改 core 前缀）；manager 由组装根 register 补登。 */
export type RuntimeEntries = Omit<MobileRuntimeCore, 'skills' | 'mcp' | 'providers' | 'usageStats' | 'smartSortRule'> & {
    readonly coreSkills: MobileNovelMasterRuntime['skills'];
    readonly coreMcp: MobileNovelMasterRuntime['mcp'];
    readonly coreProviders: MobileNovelMasterRuntime['providers'];
    readonly coreUsageStats: MobileNovelMasterRuntime['usageStats'];
    readonly coreSmartSortRule: MobileNovelMasterRuntime['smartSortRule'];
    readonly sessionStreamUnitManager: SessionStreamUnitManager;
};

/** 手机端服务与仓储的登记行：名字集合锁死在这里（决定 3）。ServiceRows 按批次逐批扩充到 §3.2 最终态。 */
export interface ServiceRows {
    // C1 首批 22 行（清单见 §12 W0）：12 服务行（过渡行体形态 3）+ 2 常量行 + 8 仓储行（5 静态直包 + 3 形态 3）
    // C2-C4：域行随域改造逐批加入；C3：agentRun 真化行；C4：scope 行；C7：agentTurn 真化行
    readonly appearance: AppearanceService;
    // …… §3.2 全部 49 行（最终态），逐行声明
}

/** 全表：底层条目 ∪ 登记行。 */
export interface ServiceSet extends RuntimeEntries, ServiceRows {}

// —— 跨域类型根枢纽 re-export 段（§2.1，§16.24）——
export type {VfsServiceHandle, WorkplaceHandle} from './files/port/files.port';
export type {UserVfsTurnService as UserVfsTurnPort} from './vfs/port/user-vfs-turn.port';
export type {AgentRunScope} from './agents/port/agent-run.port';
export type {ExportBytesParams} from './vfs/port/vfs-repository.port';
export type {MoveBatchParams} from './vfs/port/vfs-entry.port';
export type {ProvidersServiceDeps} from './providers/port/providers.port';
// ……按需增补（§9.1 规则十迁移清单的全部类型）
```

```ts
// apps/mobile/src/lib/service/registry.ts（新增）
const entries = new Map<string, unknown>();
const cache = new Map<string, unknown>();
const creating = new Set<string>();

export interface ServiceAccessor {
    /** 懒解析依赖：返回对象的每个属性都是 getter，方法体读 deps.X 的那一刻才查表。 */
    pick<K extends readonly (keyof ServiceSet)[]>(...names: K): Pick<ServiceSet, K[number]>;
    /** 行体内现取条目（组装侧专用；允许范围与登记清单见下）。 */
    get<K extends keyof ServiceSet>(name: K): ServiceSet[K];
}

function getEntry(name: string): unknown {
    const installed = entries.get(name);
    if (installed !== undefined) return installed;
    const cached = cache.get(name);
    if (cached !== undefined) return cached;
    if (creating.has(name)) throw new AssertionError(`Services 登记行构造期互读/自读：${name}`);
    const row = rowMap.get(name);
    if (row == null) throw new AssertionError(`Services 未登记：${name}`);
    creating.add(name);
    try {
        const created = row(accessor);
        cache.set(name, created);
        return created;
    } finally {
        creating.delete(name);
    }
}

export const Services = {
    install(runtime: MobileRuntimeCore): void {
        entries.clear();
        cache.clear();
        for (const [name, value] of Object.entries(runtime)) {
            entries.set(RENAMED[name as keyof typeof RENAMED] ?? name, value);
        }
    },
    register(name: 'sessionStreamUnitManager', value: ServiceSet['sessionStreamUnitManager']): void {
        entries.set(name, value);
    },
    get<K extends keyof ServiceSet>(name: K): ServiceSet[K] {
        return getEntry(name) as ServiceSet[K];
    },
} as const;

const RENAMED = {skills: 'coreSkills', mcp: 'coreMcp', providers: 'coreProviders', usageStats: 'coreUsageStats', smartSortRule: 'coreSmartSortRule'} as const;

const accessor: ServiceAccessor = {
    pick(...names) {
        const out: Record<string, unknown> = {};
        for (const name of names) {
            Object.defineProperty(out, name, {enumerable: true, get: () => getEntry(name)});
        }
        return out;
    },
    get: name => getEntry(name),
};

type RowFactory = (get: ServiceAccessor) => unknown;
const rowMap = new Map<string, RowFactory>();
const rows: {[K in keyof ServiceRows]: (get: ServiceAccessor) => ServiceSet[K]} = {
    // §3.2 全部行（最终态）；逐批扩充期 = 当前 ServiceRows 的已声明行
};
for (const [name, row] of Object.entries(rows)) rowMap.set(name, row as RowFactory);
```

**中间态与过渡行体（C1-C7 的可编译演进路径）：**

`ServiceRows` 与 `rows` 表**只声明当前批次工厂已就绪的行**，随批扩充到 §3.2 最终态。过渡期行体四种形态，全部零副作用、不抛、行为不变：

1. **常量行**（现成）：`annotateDraft: () => AnnotateDraftService`。
2. **静态对象直包**（仅适用于无状态字面量，C1 的 5 个仓储行）：`vfsRepo: () => VfsRepository`。
3. **现工厂 + 行体内 get 现取**：`sessionRepo: get => createSessionRepository(get('sessions'))`、`appearance: get => createAppearanceService({store: get('uiPref')})`。
4. **真行 + 撞名键懒载体**：agentTurn/agentRun 两行的 lazySlice/`createTurnServiceLazy(get)` 载体——registry 私有 helper 用 Object.defineProperty 造 getter，撞名键显式映射，对象整体懒解析；必需成员经 satisfies 字面量防漏键（§3.2 agentRun 行注）。

**薄壳三段式（旧三 holder 的退役路径；C1 取件切换按消费方对表，§16.2 待确认）**：

- **C1 双轨**：`services.ts`/`runtime-holder.ts` 原样保留（旧路径全部照旧），app-entry **同时**调 `Services.install(rt)` + `Services.register(manager)` + 旧三件。**C1 的新取件只切 StartupCleanup 链两件**：app-entry.ts:105 改 `StartupCleanupManager.run(Services.get('sessionRepo'), ui, Services.get('fileIoRepo'))`；**scope/ui 的取件随各自域批次切换**（ui 随 C2 的 uiPref fold、scope 随 C3 的 scope 行真化）——C1 不动 `MobileScope.load(runtime)` 与旧 ui 构造。registry 行在 C1 的消费方仅 StartupCleanup 两件。
- **C2 转发**：W1 把 14 个 impl pick 化后，`service-factory.ts` 同步改为**从 registry 行取值组装**——旧 `Services.get()` 空参返回的 ServiceSet 成员 = 行实例（单一实例源）。**ui 取件随本批切换**。
- **C3 scope 取件切换**（scope 行随 W3 真化）；**C4 末删** `runtime-holder.ts`（与 6 个 W4 域生产消费方对表：files.service 5 处、vfs-repository 3 处、file-history 2 处、useVfsEntryActions 8 处、useVfsDirNavigation 1 处、useChatTabController 1 处全在 W4）与 `services.ts`/`service-factory.ts`（界面 201 处空参 get 改写完、41 mock + 33 域 impl mock 迁移完）。GONE_PATHS/DEAD_PATH_TOKENS/规则十一①全部随 **C4 末**。
- 薄壳实现**不用 Proxy**（Hermes 顾虑）：C2 后的 ServiceFactory 组装就是普通对象字面量。

**构造期绑定行清单（判定标准：行体内出现 spread `get.pick(...)` 或 `get(...)` 直接赋值；懒载体不算）**：**skills、uiPref、projectRepo、sessionRepo、chatSessions、chatProjects、sessionLifecycle 共 7 行**（agentTurn/agentRun 用懒载体不算）。它们的换代通道是 **install 清行缓存**。§3.2 ◆ 标记 = 本清单。**行体内 get/spread-pick 一律允许，但逐行登记进本清单**。

**hook 换代纪律（使用侧配套，§16.26 待确认）**：hook/界面层的 `Services.get(...)` 结果**不得缓存进 useMemo/useRef/模块变量**（改造后 runtime 不再是 useMemo deps，`[]` 依赖会把 ◆ 行实例攥死在本代——行缓存清空救不了已缓存的实例）——**render body 或事件回调内现取**。落在 §7.2 着落原则与规则十一③的说明；review 面把关（不立机器门）。

**类型安全的保证（决定 4 的「类型安全」，两形态差异写明）：**
1. `pick`/`get` 的 K 约束 `keyof ServiceSet`——名字拼错编译不过；
2. 行的返回类型 `ServiceSet[K]` 由 rows 声明的映射类型逐行锁定；
3. `pick` 赋给 `createXxx(deps: XxxDeps)`——**少列成员或成员类型不匹配是编译错误；多列成员不报错**（excess property check 只对字面量生效）——多列靠行表纪律④ grep 兜底。
4. **编译器查不到、必须人工核对四处（进 §14.10 核销清单）**：agentTurn/agentRun 两行的 lazySlice 载体（必需成员 satisfies 防呆）+ skills 行撞名键映射 + chatSessionsApi 服务体 providers 改名转接。

**懒解析的引擎可行性证据（决定 4）**：机制只有 ES5 的 `Object.defineProperty` getter 与对象字面量 getter——本仓 Hermes 已启用（`apps/mobile/android/app/build.gradle:212-213`），对象字面量 getter 已有上机先例（`scope-key-cache.ts:47,91`、`repositories.ts:15,19`），TS 目标 ESNext（`apps/mobile/tsconfig.json:7`）；没用 Proxy、没用装饰器/反射（决定 1）。core 侧：tsconfig.base.json:3 `target ES2022`——字段初始化器引用参数属性会 TS2729，B 组 ops 写法必须「字段只声明类型 + 构造体内赋值」（§8.2）。

**两个取用通道的分工**：`pick` 给 impl 方法体（懒，主通道）；`get`/spread-pick 允许出现在**行体内**（逐行登记）与组装根 app-entry。**impl 文件里的 `Services.get(`（代码语句）由规则十二④拦**（注释不误伤）。

---

## 4. 运行时重建：条目替换、缓存清理、旧对象释放

### 4.1 替换与清理（决定 2「运行时重建后自动换新」）

- **底层条目替换**：`Services.install(rt)` 对 `entries` 整体 clear + 重灌（单线程同步，无窗口），撞名的 5 个成员经 `RENAMED` 改名登记；manager 由 `Services.register` 补登。
- **行缓存清理**：`cache.clear()`。构造期绑定行（§3.3 清单）的换代通道就是本条；**hook 侧配套纪律见 §3.3**（get 结果不缓存进 useMemo/useRef）。
- **deps 懒解析是兜底**：对懒载体/纯 pick 行，方法体里的 `deps.X` 在换代后拿到新条目。构造期绑定行无此兜底，代价已并入 §1.3.3（待裁决）。

### 4.2 重建流程逐段（app-entry.ts 目标顺序；恢复今天的 load→ui 原序；取件切换按批次对表）

```
1. rebuild 分支：previous.sessionStreamUnitManager.dispose() → mcp.connectionManager.closeAll() → MobileDb.closeMobileConnection()   （app-entry.ts:56-65 原样）
2. rt = MobileRuntimeFactory.create()                                                                                                （:66 原样）
3. Services.install(rt)                              ← 新：拆条目登记 + 清行缓存
4. runtime = Object.assign(rt, {sessionStreamUnitManager: new SessionStreamUnitManager({
       runtime: rt,                                                  // params.runtime 保留（§16.11 裁决豁免）
       runAgentTurn: Services.get('agentRun').run,                   // ← 接芯：C3 落地（C1-C2 期间 impl :280 旧默认强转继续工作）
       runStateService: createSessionRunStateService(rt.conn),
       tokenEstimatorFactory: sessionId => StreamTokenEstimator.createForSession(rt, sessionId),   // :81 原样
   })})
5. Services.register('sessionStreamUnitManager', runtime.sessionStreamUnitManager)
6. loaded = …load()                                  ← 原 :84；**C1-C2 保持 MobileScope.load(runtime)**（C3 随 scope 行真化切 Services.get('scope').load()）
7. ui = …；版本同步                                  ← 原 :88-89；**C1 保持旧形态（uiPref.create(runtime.kkv) + 双参 syncAppVersionForRichRender）**，**C2 随 uiPref fold 切 Services.get('uiPref') 与单参 ui.syncAppVersionForRichRender(mobilePackage.version)**
8. isCancelled 收尾分支                              （:93-100 原样；差异=登记表已是新代，见 §1.3.1）
9. StartupCleanupManager.run(...)                    ← 原 :105；**C1 即切**：Services.get('sessionRepo'), ui, Services.get('fileIoRepo')
10. Result.ok({runtime, appUi: ui, ...})             （AppHandle 形状不变）
```

**manager 接芯三件套（C3，与 W3 对齐）+ agent-run 签名瘦身同批**：
- `SessionStreamUnitManagerParams.runAgentTurn` 可选改必填（port:330）；`RunAgentTurnFn` 首参 runtime 删除（port:214-220）；impl :110/:280 删 + 调用点实参瘦身；
- **agent-run.port.ts:26 与 agent-run.service.ts:15 的 `run(runtime, scope, …)` 同批瘦身为 `run(scope, userContent, options)`**（§3.2 agentRun 行）；
- UI 消费取 manager 只走 `Services.get('chatMessages').streamUnits()`——规则十一③白名单定案为 `messageTranscriptEffects` 一条（§9.1）。

### 4.3 旧对象释放与跨代存活单例

- **释放动作不变**：manager dispose、MCP closeAll、`MobileDb.closeMobileConnection()`（app-entry.ts:56-65）。旧行实例与旧条目值由 GC 回收。
- **跨代存活的模块级单例**（W2/W3 换代论证以此清单为据）：`agentActivity`（app-entry.ts:59 注释）、`AgentFinishedNotification` 四个模块状态槽（agent-finished-notification.manager.ts:32-84）、core `annotateDraftService`、`copyLocks`（projects.service.ts:14、sessions.service.ts:15）、`pendingAuthorization`（mcp.service.ts:34）、`syncBusy`（cloud-sync-coordinator.ts:49）、`maintenanceBusy`、`requestFnCache`（mcp-runtime.service.ts:61）、`promptUsage`（chat-prompt-tokens.service.ts:40）、**preciseUpgrade 槽族五件**（:344/:367/:372/:378/:387 区域——sessionRefreshGen :234-235 使用）、`turnService`（agent-run.service.ts:9 随行装配退役）。
- **cloud-sync 的手工重绑收敛**：cloud-sync-coordinator.ts:379,395,428 的 kkv 重绑随懒解析删除，`onRebootstrap` 保留；conn/abortRegistry/secretStore 同样静默换新——**待裁决（§16.8）**。

---

## 5. 手机端逐域改造清单（每服务一行）

现状行号出自 inventory-mobile §1（本会话抽查过的行已标 ✓）。`Services.get().X` → `Services.get('X')` 的机械改写不逐文件列出（分布：screens 144、components 37、ThemeProvider 5、useAutoUpdateCheck 2、lib/service 注释 13——inventory-mobile §3.2）。

### 5.1 注册表内 14 成员

| 服务 | 现状形态 | 目标形态 | 调用点改动 |
|---|---|---|---|
| appearance | 工厂 @ appearance.service.ts:26 ✓；构造期解构（:27 ✓）；**模块级 persist helper 读 Repositories（:15-22，:16 是 write 实参来源、:30 才是 read）** | 工厂不变；deps {store}→{appearancePref}；解构删除；**persist 挪进工厂体闭包**（闭包捕获 deps，persist 内 `deps.appearancePref` 调用时懒取）；`:30` 改 `deps.appearancePref.read()`；**fold 联动六处**：:38/:41/:44/:47/:50-52 的 `pref.writeXxx(store, …)` 去 store 实参（appearancePref fold，§6.1） | ThemeProvider.tsx:31,67,73,78,89 ✓、ThemePickerScreen 等 |
| chatConfig | 工厂 @ chat-config.service.ts:14 ✓；构造期解构（:15 ✓） | deps 改名 {preferences, compactionConditions, uiPref}；解构删除；readBool/writeBool 改 `deps.uiPref.readBoolPref(key, fallback)` | ChatConfigScreen（5 处）、novel-master-context.tsx:219,252 |
| updates | 工厂 @ updates.service.ts:21；工厂体取 `Repositories.get().uiPref`（:23 ✓） | 工厂体取值删除；`deps.uiPref.readBoolPref(...)` 方法体现取 | AboutScreen（9 处）、useAutoUpdateCheck.ts:41,53 |
| storage | 工厂 @ storage.service.ts:29 ✓；内部构造 dbBackup（:88）；:33 `Repositories.get().fileIo.blobFs().stat`；LogExport 静态成员（:23,94） | deps = pick('conn','abortRegistry','dbBackup','fileIoRepo','documentIoRepo')（kkv/secretStore 死依赖删除）；dbBackup 改 deps；:33 改 deps.fileIoRepo；LogExport 改工厂 createLogExport(deps) | StorageConfigScreen（8 处） |
| agents | 工厂 @ agents.service.ts:21 ✓；构造期解构五成员（:22 ✓） | deps 改名 + 加 yamlDocumentManager；解构删除 | AgentList/AgentEditorForm/AgentPickerModal/AgentsSettingsScreen |
| cloudSync | 工厂 @ cloud-sync.service.ts:14 ✓；flow 构造期攥 conn/kkv | 工厂不变；deps 加 dbBackup；重绑收敛（§4.3 + §16.8） | CloudSyncConfigScreen（6）、CloudSyncProgressScreen（6）、CloudSyncStorageScreen（3） |
| usageStats | 工厂 @ usage-stats.service.ts:10；构造期 `const core = deps.usageStats`（:11 ✓） | deps {usageStats}→{coreUsageStats}；解构删除 | TokenUsageStatsScreen（5）、MetricDetailSheet（2） |
| smartSortRule | 工厂 @ smart-sort-rule.service.ts:15 ✓ | deps {rule}→{coreSmartSortRule} + yamlDocumentManager（:8） | SmartSortRulesScreen（9）、SmartSortRuleEditorScreen（3） |
| providers | 工厂 @ providers.service.ts:11 ✓ | deps {providers}→{coreProviders} | ProvidersScreen 等 6 屏 |
| search | 工厂 @ search.service.ts:12 ✓ | deps {store}→{searchConfig} | SearchEngineDetailScreen（9）、SearchEnginesScreen（3） |
| mcp | 工厂 @ mcp.service.ts:38 ✓ | deps {mcp}→{coreMcp}；pendingAuthorization 槽原样 | McpServerDetailScreen（10）、McpServersScreen（2）、novel-master-context.tsx:272 |
| skills | 工厂 @ skills.service.ts:11 ✓；:39 `vfsIo: {import: req => deps.vfsIo.import(req)}` ✓；:42 `exportZip → exportBytes({io: deps.vfsIo, …})` ✓ | deps {skills, vfs, vfsIo（求值一实例）, vfsIoRepo, projects}；:39 改 `deps.vfsIo.import(req)`；**:42 W1 过渡保持 `{io: deps.vfsIo, …}`（io 形参 W4 随 §6.2 收拢才消除，v5 的 W1 直改编译不过已订正）**，W4 改 `deps.vfsIoRepo.exportBytes({...})` | SkillFormScreen（11）等 5 屏 |
| notifications | manager 单例直露（service-factory.ts:39） | 行 `() => AgentFinishedNotification`；lib/service 内部两个消费点保留直引（session-lifecycle.service.ts:10,71、session-stream-unit-manager.service.ts:112；§16.12） | novel-master-context.tsx:257 |
| agentActivity | manager 单例直露（service-factory.ts:40） | 行 `() => agentActivity` | SessionDetailScreen、ChatTabProvider 等 |

### 5.2 注册表外（本次全部入表）

| 服务 | 现状形态 | 目标形态 | 调用点改动 |
|---|---|---|---|
| MessagesService | 静态对象，RuntimeHolder 7 处（messages.service.ts:17-25 ✓） | 工厂 + 行 chatMessages；streamUnits() 返回 deps.sessionStreamUnitManager | ChatTabScreen:25、SessionDetailScreen:25、SubagentSessionScreen:42、ChatStreamMetricsBarLive:22、ChatTabProvider:59、useChatComposerController:48、useChatTabController:17、useChatTabMessageActions:24 |
| SessionsApi | 静态对象，RuntimeHolder 5 处（sessions-api.service.ts:14-20 ✓） | 工厂 + 行 chatSessionsApi；ChatAgentMeta.load 签名窄化；draft 三薄委托（§7.2） | novel-master-context.tsx:13、ChatTabScreen:26、SessionDetailScreen:26 |
| AnnotateDraftService | 静态对象包 core 单例（annotate-draft.service.ts:16） | 字面量保留 + 行 annotateDraft | FileMarkdownPreview:15、useChatComposerController:47、useChatTabMessageActions:18 |
| ChatPromptTokenLabel + PreciseUpgrade | 静态对象，runtime 首参（chat-prompt-tokens.service.ts:62-290 ✓，:312 第二处 sessions）；**UpgradeRequest.runtime 字段（chat-prompt-tokens.port.ts:37）随方法去 runtime 退役**（preciseUpgrade 调用链的 runtime 来源改 deps） | 工厂 + 两行；方法去 runtime 形参与 runtime 载体字段；端口加 isAgentRunInFlight 薄委托 | useChatTabScope.ts:16 |
| ChatTranscriptEngine | 静态对象，uiPref.readEnumPref(appUi,…)（chat-transcript-engine.service.ts:47 ✓） | 工厂 + 行 chatTranscriptEngine；read() 去形参 | ChatTabProvider.tsx:58 |
| ManualCompactionService | 静态对象，run(runtime, scope, hooks)（manual-compaction.service.ts:33-72 ✓） | 工厂 + 行 manualCompaction；run(scope, hooks) | messages.service.ts:10,23 |
| MessageRollbackService | 静态对象单行薄委托（message-rollback.service.ts:9 ✓） | 工厂 + 行 messageRollback（deps 加 messageCheckpoint）；rollback(scope, messageId, options) | useChatTabMessageActions.ts:23 |
| PromptPreviewService | 静态对象，RuntimeHolder（prompt-preview.service.ts:32,52,55,69-74 ✓） | 工厂 + 行 promptPreview | RealPromptScreen.tsx:21 |
| SessionPromptInputService | 静态对象，build(runtime, scope, …)（session-prompt-input.service.ts:32,44-79 ✓） | 工厂 + 行 sessionPromptInput；build(scope, definition?, options?) | prompt-preview.service.ts:14、chat-prompt-tokens.service.ts:30 |
| SessionLifecycleManager | 静态对象，repo/evict 形参注入（session-lifecycle.service.ts:33,51,67） | 工厂 + 行 sessionLifecycle（ctx 组装收行）；:71 直引保留（§16.12） | sessions.service.ts:9、useChatTabScope.ts:27 |
| SessionsService | 工厂，hook 内 useMemo 装配（useChatTabScope.ts:110-122 ✓）；工厂体私有装配 repo（sessions.service.ts:22 ✓） | 行 chatSessions（§3.2）；工厂体私有装配保留 | useChatTabScope.ts:30,111 |
| SessionStreamUnitManager（class） | 组装根构造 + 挂 runtime（app-entry.ts:74-83 ✓）；impl :110/:280（✓ 实读） | 构造移到 install 之后（**C3**）；runAgentTurn 必填注入；RunAgentTurnFn 首参删除；impl :110/:280 删。params.runtime 待裁决（§16.11）；其余 1838 行不动 | app-entry.ts:74-83；消费走 chatMessages.streamUnits() |
| SessionStreamUnit（class） | manager 内部件；isSettled 被 UI impl 值引（ChatStreamMetricsBarLive.tsx:24 ✓） | manager 内部件不动；isSettled 经 chat 域出口转出（§2.1） | ChatStreamMetricsBarLive.tsx:24 改域出口 |
| FilesService | 静态对象，RuntimeHolder 5 处 + 跨域引 vfs impl（files.service.ts:18-75 ✓） | 工厂 + 行 files | SubagentSessionScreen:41、FileEditorScreen:15、GlobalTemplateScreen:19、FileReferencePicker:17、useChatTabScope:17、use-skill-zip-pick:9、useVfsFileManager:17、useVfsTemplateSync:11 |
| FileHistoryService | 静态对象，RuntimeHolder.conn 现拼（file-history.service.ts:19,:29 ✓） | 工厂 + 行 fileHistory | FileHistoryScreen.tsx:17 |
| VfsMarkdownPreviewEngine | 静态对象，read(appUi)（vfs-markdown-preview-engine.service.ts:23 ✓） | 工厂 + 行 vfsMarkdownPreview；read() 去形参 | FileMarkdownPreview.tsx:84,98 |
| ProjectsService | 工厂，hook 内 useMemo 装配（useChatTabScope.ts:549-551）；工厂体私有装配 repo + evictCtx（projects.service.ts:25-31 ✓） | 行 chatProjects（§3.2）；工厂体私有装配保留 | useChatTabScope.ts:30,551 |
| ProjectComposerStatusService | 静态对象包 core 单例 | 字面量保留 + 行 projectComposerStatus | SessionDetailScreen:36、useChatComposerController:52、useChatTabMessageActions:21、vfs/impl 两处改 deps |
| MobileScope | 静态对象，load/setMobileProject/setMobileSession 收 runtime（scope.port.ts:16,22,25 ✓） | 工厂 + 行 scope（**W3/C3 真化**）；方法去 runtime 形参 | bootstrap/app-entry.ts:16,84、novel-master-context.tsx:11,200,238,245,290,306 |
| VfsRepositoryApi | 静态对象，RuntimeHolder 现拼（vfs-repository.service.ts:19-35 ✓） | 工厂 + 行 vfsApi（pick('vfsRepo','vfsIoRepo')）；vfsRepo/vfsIoRepo 行真化随 W4 同批 | useVfsDirNavigation.ts:11、useVfsTransfer.ts:19 |
| VfsEntryManager | 静态对象，Params 携 runtime/vfs/workplace（vfs-entry.port.ts:16-73 ✓；workplace?: WorkplaceService \| null 可空 @ :33,:48,:60，分支 :55/:82）；impl :31 直用 runtime.userVfsTurn（✓） | 工厂 + 行 vfsEntries；**Params 删 runtime/vfs；workplace 字段改可空 rootPath 业务参数**（`workplaceRootPath?: string`——非工作区宿主不传，服务内部 null 保持既有跳过分支（:55/:82 行为不变）；有值时 deps.workplace(rootPath) 现建；DeleteEntryParams 已有 rootPath?: :24 统一改名）；cycleFileInclusion/toggleDirRuleEnabled（port:94,:96 收 workplace 实例）改收 rootPath、内部现建；:31 由 deps.userVfsTurn 供 | useVfsEntryActions.ts:15（:158/:256/:368 条件构造改传 workplaceRootPath，:214/:309/:373/:410 null 早退不变）、useVfsFileManager.ts:17 |
| VfsListManager | 静态对象，reloadRows 参数携 vfs/workplace（vfs-list.port.ts:14-21；workplace?: \| null 可空 @ :17-18、分叉 vfs-list.service.ts:25 ✓） | 工厂 + 行 vfsList；**reloadRows 参数改可空 workplaceRootPath?: string**——null 分支（纯 VFS 排序）行为不变 | useVfsDirNavigation.ts:13（:63 条件构造改传 workplaceRootPath） |
| UserVfsTurnManager | 静态对象，方法/Params 携 runtime（user-vfs-turn.service.ts:47-71 ✓） | 工厂 + 行 userVfsTurnManager；sessionSaveFile 的 vfs 由 deps.vfs() 现建 | files.service.ts:10、vfs-entry.service.ts:16 |
| WorkplaceBlockService | 静态对象，clearSessionKkv(runtime, scope)（workplace-block.port.ts:17） | 工厂 + 行 workplaceBlock；clearSessionKkv(scope) | useChatTabController.ts:16,28 |
| AgentRunService（agents 域） | 模块级单例包 core `AgentTurnService.run(runtime,…)`（agent-run.service.ts:**:15** ✓；port:**:26** ✓） | **C3 真化**：impl `createAgentRunService(deps: AgentRunServiceDeps)`（deps = AgentTurnRuntimePort 形状）、`run(scope, userContent, options)`；port:26 同步瘦身；行体 lazySlice 载体（§3.2）。C7 起 deps 简化为 pick('agentTurn') | manager :110/:280（接芯） |

> 命名冲突检查：49 行 + 35 条目共 84 名字，两两不同（§3.2 末注）。

---

## 6. 手机端仓储按功能分包落位表（决定 7）

```
lib/repository/
├── ui-pref/            （port|impl + app-ui-keys.ts——键常量随 ui-pref 功能走，挪入随 W1）
├── appearance-pref/    （port|impl）
├── project/            （port|impl）
├── session/            （port|impl）
├── vfs/                （port|impl）
├── vfs-io/             （port|impl）
├── document-io/        （port|impl）
└── file-io/            （port|impl）
删除（C5）：repositories.ts、repository-factory.ts、port/repositories.port.ts
```

**契约随分包的两处收拢（第 2 处提前 W4，第 1 处随 W1）**：

1. **UiPrefPort 收拢（W1/C2）**：四个 helper（ui-pref.port.ts:**:19-22**——create 在 :18，v5 的「:20-23 实读」是误订正，本版恢复）折进 `UiPrefStore`（ui-pref.repository.ts:47,60,75,93）；`UiPrefPort` 只剩 create（:18）。消费方：chat-config（:16-17）、updates（:62,126,138）、chat-transcript-engine（:47）、vfs-markdown-preview（:23）、app-entry（:88-89）。`UiPrefStore` 类型经根枢纽 re-export。
2. **VfsPort/VfsIoPort 形参收拢（W4/C4）**：vfs.repository.ts:27-64 与 vfs-io 的 io 形参收进仓储行懒 deps；**vfsRepo/vfsIoRepo 两行的真化与消费方 vfs-entry.service.ts:37,69,79、vfs-repository.service.ts:20,30,35、skills.service.ts:42 同批落 W4**——C5 只搬家不改造。

**app-ui-keys.ts 挪 ui-pref/（W1 同批）的 4 个生产消费方 import 改路径**（v5 漏盘）：chat-config.service.ts:8、chat-transcript-engine.service.ts:26、vfs-markdown-preview-engine.service.ts:6、updates.service.ts:10——各随其域批次（前两 W1、后两 W2），grep 口径 `@/lib/repository/app-ui-keys` 不在 :444 的 21 文件 port 清单内，单独列。

**W5 的 import 改名清单（口径）**：生产代码引 `@/lib/repository/port/…` 的文件实测 **21 个**（含 app-entry.ts、lib/manager/project-lifecycle.manager.ts、startup-cleanup.manager.ts、yaml-document.manager.ts、service-set.port.ts 及多个域 port 文件）——C5 搬家后全部改新路径；`port/repositories.port.ts` 删除时其类型消费方去向：`RepositorySet` → service-set.port.ts 的 ServiceRows，`RepositoryDeps/StatelessRepositories` 删。**W5 执行前先跑全量 grep（别名 + 相对两种形态）落清单**。

**守卫与基线的路径同步（按批次对表）**：chat/impl 六件（:635-638）不动；**vfs 域根整目录锁（:752 `toEqual(['impl', 'port'])`）在 W4 建 vfs 域出口 index.ts 时必红，随 W4 改 `['impl', 'port', 'index.ts']`——v4/v5 把 :752 当成「impl 五件清单」漏了域根层；W0 建 12 域出口前先 grep 守卫内全部域根 readdir 锁，逐域随出口批次改（chat 域根无整目录锁，:635 只 toContain）**；vfs/impl 五件（:753）不动；GONE_PATHS 分批见 §9.2；「有牙」:599 随 C5；**T-U1 的 port 纯度断言（:913-921 `collectFiles(join(SRC, 'lib/repository/port'))`）C5 删目录后 ENOENT 必红，随 C5 改遍历 `<功能>/port`**；`MIGRATION_DEBT_MOVED_IMPL`（:567-570）不动；placement-rules `ALLOWED_RN_API_FILES`（:74-83）不改。

---

## 7. RuntimeHolder 退役与运行时只进组装根：逐处清单 + hook 条目消费着落表

### 7.1 RuntimeHolder.get() 的 37 处（inventory-mobile §3.2；set 唯一调用方 app-entry.ts:104）

| 层 | 文件 | 处数（行号） | 改法（批次） |
|---|---|---|---|
| lib/hooks | useVfsEntryActions.ts | 8（:109,154,189,219,230,255,345,367） | Params 去 runtime/vfs；workplace 改传 workplaceRootPath；**W4** |
| lib/hooks | useChatTabMessageActions.ts | 2（:83,370） | :370 改白名单条目；:83 见 §7.2；**W2** |
| lib/hooks | useChatComposerController.ts | 1（:234） | 见 §7.2；**W2** |
| lib/hooks | useChatTabController.ts | 1（:28） | clearSessionKkv(scope)；**W3** |
| lib/hooks | useChatTabScope.ts | 1（:82 ✓） | 装配改 Services.get('chatSessions')/get('chatProjects')；**W2/W3** |
| lib/hooks | useVfsDirNavigation.ts | 1（:62） | 改 vfsApi/vfsList 行；**W4** |
| lib/service | messages.service.ts | 7（:17-25 ✓） | chatMessages 行 deps；**W2** |
| lib/service | files.service.ts | 5（:18,31,47,70,75 ✓） | files 行 deps；**W4** |
| lib/service | sessions-api.service.ts | 5（:14-20 ✓） | chatSessionsApi 行 deps；**W2** |
| lib/service | vfs-repository.service.ts | 3（:20,30,35 ✓） | vfsApi 行 deps；**W4** |
| lib/service | file-history.service.ts | 2（:19,:29） | fileHistory 行 deps；**W4** |
| lib/service | prompt-preview.service.ts | 1（:51） | promptPreview 行 deps；**W2** |
| bootstrap | app-entry.ts | set（:104） | install/register 取代；**W0** |

> 批次对表结论：13 个生产 import 文件中 W0-W3 清 7 个，**W4 清剩余 6 个**——因此 **runtime-holder.ts 的删除在 C4 末**（§16.22 待确认）。

### 7.2 hook 拿到 runtime 之后的条目成员消费着落表（**核销清单**）

着落原则：① hook 需要 core 成员时经「归属服务行的端口薄委托成员」获取，不得直取条目（白名单外）；归属按域就近。② **hook/界面层的 `Services.get(...)` 结果不得缓存进 useMemo/useRef/模块变量——render body 或事件回调内现取**（构造期绑定行攥本代快照，行缓存救不了已缓存实例；§16.26 待确认）。

| 消费点 | 现状 | 着落 | 认领 |
|---|---|---|---|
| useChatTabScope.ts:208,235,270 | `runtime.abortRegistry.has(ABORT_KEY.agent(sessionId))` | `Services.get('chatPromptTokens').isAgentRunInFlight(sessionId)` | W2 |
| useChatTabScope.ts:425 | `ChatAgentMetaService.load(runtime, projectId, sessionId)` | `Services.get('chatSessionsApi').loadAgentMeta(projectId, sessionId)` | W3 |
| useChatTabScope.ts:432 | `runtime.state.getCurrentModelId()` | chatSessionsApi 端口薄委托 | W3 |
| useChatTabScope.ts:445 | `ModelDisplayLabel.resolve({providers, providerModels}, modelId)` | chatSessionsApi 端口薄委托 | W3 |
| useChatTabScope.ts:513,525 | `runtime.projects.list()` / `get(pid)` | `Services.get('chatProjects').listProjects() / getProject(pid)` | W3 |
| useChatComposerController.ts:78,80,434（+329,523） | `hydrateComposerDraft(sessionId, rt, …)`（只消费 rt.sessions） | **方案定 A（收窄）**：签名改收 `{sessions: SessionRuntimeService}`；draft 三操作经 chatSessionsApi 薄委托（writeComposerDraft 先例 :27）；§16.15 | W2 |
| useChatComposerController.ts:535 | `runtime.preferences.getLlmStreamEnabled()` | `Services.get('chatConfig').preferences.getLlmStreamEnabled()`（ChatPreferencesHandle @ chat-config.port.ts:23） | W2 |
| useChatTabMessageActions.ts:83,235 | `ChatComposerDraft.writeState(sessionId, restoreDraft, runtime.sessions)` | chatSessionsApi 的 writeComposerState 薄委托 | W2 |
| useChatTabMessageActions.ts:257,258,271 | `runtime.messageCheckpoint.isRevisionBackfillRequired / readRevisionBackfillMissingPaths / isVfsDegradable` | messageRollback 行 deps 补 messageCheckpoint；端口三查询薄委托 | W2 |
| useChatTabMessageActions.ts:370 | `RuntimeHolder.get().messageTranscriptEffects.setMessageFloorAtMessage(…)` | 白名单条目 | W2 |
| useChatComposerController.ts:46 | `import type {AgentRunScope}` | agents 域出口 / 根枢纽 | W2 |

**运行时只进组装根的收口**：`runtime.port.ts` 类型仅剩 registry.ts、service-set.port.ts、bootstrap、create-mobile-runtime 可引。

**保留的 runtime 触点清单（4 处）**：① app-entry manager 构造（:74-83，params.runtime 豁免 §16.11）；② create-mobile-runtime 装配（:71-198）；③ AppHandle.runtime 回传 React 壳（§16.7）；④ StreamTokenEstimator（stream-token-estimator.ts:86,118,161，app-entry.ts:81；维持现状建议，§16.14）。

---

## 8. 核心包对齐清单（决定 8）

### 8.1 工厂入参收成具名依赖对象

判据：**≥2 个依赖/装配参数的工厂**收 deps 对象；单 `conn` 工厂不动（§16.19）。

| 工厂 | 现签名 | 目标 | 调用点（生产 8 处，两端装配全列） |
|---|---|---|---|
| ChatServiceFactory.createBundle | `(conn, sessionDeps, options?)` chat-service-factory.ts:94 ✓ | `createBundle(deps: {conn, sessionDeps}, options?)` | desktop create-desktop-runtime.ts:152、desktop-runtime-singleton.ts:193；mobile create-mobile-runtime.ts:128；core 测试 5 文件 |
| AgentServiceFactory.createRegistry | `(conn, state?)` agent-service-factory.ts:55 | `createRegistry(deps: {conn, state?})` | desktop create-desktop-runtime.ts:132；mobile create-mobile-runtime.ts:82；core 测试 **14 文件 + 装置 helpers/novel-master.ts:53**（15 个 grep 命中含装置本身，v5 多计 1——实数沿用第 5 轮审查员口径） |
| ProviderServiceFactory.create | `(conn, secretStore)` provider-service-factory.ts:35 | `create(deps: {conn, secretStore})` | desktop :124；mobile :99；core 测试 5 文件 |
| VfsRuntimeFactory.createIoService | `(conn, sessionKkv?)` vfs-runtime-factory.ts:44 | `createIoService(deps: {conn, sessionKkv?})` | desktop :189；mobile :186 |
| WorkplaceServiceFactory.create | `(conn, rootPath)` create-workplace-service.ts:30 | `create(deps: {conn, rootPath})` | desktop :190；mobile :151,:153,:154 |

core 测试适配面：`createBundle(` 5 文件、`createRegistry(` 14 文件 + 装置、`ProviderServiceFactory.create(` 5 文件、`WorkplaceServiceFactory.create(` 22 文件、装置 helpers/novel-master.ts:53 与 :78——全部随 C7（**mobile 装配点 5 处同批**，§13 C7）。apps/desktop/test 零命中（实查）。

不动：`create(conn)` 族、`create(conn, options?)`、已收 deps 的 createRunner/createEvaluator/createStore。

### 8.2 签名归类整改

> 口径（v6 诚实化）：底账自称「完整重搜共 66 组签名」（inventory-core §3.1）但其 §3.2-3.4 三表实列 **56 行**（A21+B12+C23），差 10 组无清单支撑；另有底账未收录的真 B 形态一组（assertSavedModelUuid，见下）。**W7 的整改对账以「三表 56 行 + 本方案新增组 + §8.1 工厂面」为可枚举清单**，收口时以 `grep 重搜 + 三表` 复核，不宣称「66 组整改完成」。散漏例证（归 A/C 口径不入 B）：vfs-parts.port.ts:24,27,30,33 收 `vfs: VfsService` 的端口方法、smart-sort-rule.service.ts:78 私有 `rules(conn)`。

**B 组三条总纲**：
> **① ops 工厂与其 deps 类型都落 internal/domain/manager 层**——ops 住 api/service/*/impl 则 manager 持有者 import 它是 R4 反向边（domain-layer-direction.test.ts:162-163、:474-485 夹具，type-only 不豁免 :8/:136）；**ops 的 deps 参数类型（如 RunCompactionDeps）真源随 ops 迁 manager 层**——internal 全树引 api/service 类型会被 service-layer-boundary ②（:351）抓，type-only 也不豁免；port 从 manager type-import 是 service→manager 向下方向，合法（judgeRule 对 service 恒放行，:162-170 实读）。落点先例：checkpoint-repo-deps.manager.ts:35、session-repo-deps.manager.ts:27。
> **② 对外入口签名不变**：desktop handler 每次现拼调端口（compaction.ts:83-86,:100；workplace.ts:39-42），没有可固定 deps 的持有者，**不改**。
> **③ 内部元组族收 ops**：B1-10 的持有者构造体绑 ops；**B11 降级为不动**。

- **A 组 21 处：不动**。
- **B 组 12 处 + 账外新增 1 组**（ops 写法统一「字段只声明类型 + 构造体内赋值」——TS2729 规避）：

| # | 位置 | 整改 |
|---|---|---|
| 1-2 | Compaction.run + AgentRunnerCompaction 切片 | `createCompactionOps` 落 manager 层（deps 类型同迁）；`DefaultAgentRunner` 构造体绑（messages 可选，子代理不注入；assert 保留） |
| 3 | message-floor-compensation.manager.ts:49 | ops 落 manager 层；effects service 构造体绑 |
| 4 | message-fork.manager.ts:43 | ops 落 manager 层；`DefaultMessageManager` 构造体绑 |
| 5 | session-copy-machine.manager.ts:79 | ops 落 manager 层；`DefaultSessionManager` 构造体绑；resumeSlot 保留模块级（§16.13） |
| 6 | backfill-baseline-checkpoints.manager.ts:123 | 回填族 ops 落 manager 层 |
| 7 | message-checkpoint.manager.ts:43 + backfill-runner.manager.ts:44 | `DefaultMessageCheckpointService` 构造体绑 ops |
| 8-9 | restore-path.manager.ts:58 + revive-deleted-entry.manager.ts:46 | 回滚族 ops 落 manager 层 |
| 10 | rollback-flow.manager.ts:137/149/260/385 | 同上 |
| 11 | refresh-rule-snapshot.manager.ts:26 | **降级不动** |
| 12 | search-config.manager.ts:285/349 vs :176 | deps 对象统一（manager 层内部） |
| 13（账外新增） | **assertSavedModelUuid 组**：provider-model.port.ts:**:60** 端口方法收 `savedModels: SavedModelRepository` 参数、impl provider-model.service.ts:**:235-237** 单行转调 `SavedModelUuid.assert(savedModelId, savedModels)` 而服务 deps 已持同一仓储（**:35**，:107/:114/:128/:147 全用 this.deps.savedModels）；唯一生产消费方 desktop handlers/agent.ts:**:256** 每调用传 rt.savedModelRepo（grep 实测唯一） | **并入 W7**：port 删参、impl 改 `SavedModelUuid.assert(savedModelId, this.deps.savedModels)`（同库对照 model-request.manager.ts:157 持有者自传先例）、desktop handler :256 去实参、apps/desktop/test/model-toggle-handlers.test.ts:79-84 替身同步——四处，行为与错误码 PROVIDER_INVALID_SAVED_MODEL_ID 不变；**§16.27 待确认** |

**B 组测试适配面**：~12 文件（run-compaction.test.ts 5 处、decideShortCircuit 族 4 文件、RestorePath 3 件、search-config 2 件；RuleSnapshot 2 件因 B11 不动不断）——C7 逐件核对。

- **C 组 23 处（底账表实列；「C≈33」为底账自称口径，差 10 组并入上面对账说明）：只整改 AgentTurnService**。配套五件：
  1. port 文件重写（run 去 runtime）；**`mapResolveError`（impl:436，port:34）拆为 impl 文件内独立导出 + 经 `AgentServiceFactory` 挂静态成员转出**（desktop 经 @novel-master/core/factory 引）；
  2. `AgentServiceFactory.createTurnService()`（agent-service-factory.ts:36-38）改签名 `createTurnService(deps: AgentTurnDeps)`；
  3. desktop OrThrow 壳（agent-run.service.ts:20,:43,:49）改经 `AgentServiceFactory.mapResolveError`；
  4. namespace 内部 helper 随工厂化变闭包：**runChildAgent（:282）、assembleSkillsToolContext（:256,:338）、assembleSearchToolContext（**:258,:363**，收 SearchConfigStore 参数——v5 漏列已补）、assembleMcpTools（:263,:420）、safePublish 族（:271,:275,:277）**；
  5. core 测试 **11 件**（test/service/agent/ 8 + test/tool/ 3）随 C7。
  mobile 侧：agentTurn 行（C7 真化）+ agentRun 行（C3 真化）。
- **端口文件声明依赖类型但真源在 impl 的形态**：随 B 组纠正（compaction-run.port.ts:10-16 转口删除，deps 类型真源随 ops 迁 manager 层，port 从 manager type-import 向下合法）。mojibake 不修（§16.20）。

**C-4 族存续**：`agentRulesService.resolveCurrentId(runtime,…)` 等四个 core 服务方法收 runtime 切片（agent-parts.service.ts:38/41/44/47，落点 agent-run-shared.manager.ts:37/50/76、resolve-agent-for-project.manager.ts:38），desktop handlers/agent.ts:158 经它传整包 rt——**随 §16.1（桌面端不做登记表化）保留，下一迭代 desktop 登记表化时首批整改**（§16.28 待确认）。

### 8.3 核心包内部是否建懒创建登记表（决定 8 指定裁决项）

**建议：不建（§16.23）。** 论证：core 无重建生命周期（inventory-core §2/§6）；既有形态 16 个构造注入类 + 20 个无状态 namespace + 4 个模块单例（inventory-core.md:161-162 实数）；B 组 ops 已收敛元组族；与 demotion-stage2 撞车。

### 8.4 桌面端联动面（§1.2）

1. `DesktopRuntimeFactory.create`（:164-204）增配 `agentTurn: AgentServiceFactory.createTurnService({…})`——**deps 字段必须复用装配函数的局部变量（同一实例/同一闭包）**：vfs 在 :188 是 IIFE 进程内单例（:186-187 注释），deps.vfs 必须引用该局部闭包；`DesktopNovelMasterRuntime` 接口加 agentTurn 成员；
2. `services/agent-run.service.ts`：`:20` 退役，mapResolveError 改经 `AgentServiceFactory.mapResolveError`（:43,:49）；`:52` → `runtime.agentTurn.run(scope, …)`；
3. `desktop-runtime-singleton.ts:193` 的 `createBundle(c, startupOnlySessionDeps)` 随 §8.1 改；
4. core 测试：AgentTurnService 11 件 + B 组 ~12 件 + §8.1 工厂直调 40+ 文件与装置 + **assertSavedModelUuid 的 desktop test（model-toggle-handlers.test.ts:79-84）**，全部随 C7；**mobile 侧同批**（§8.1 的 5 处装配点，mobile typecheck/测试随 C7，§13）；
5. `ipc/handlers/agent.ts`（:25,:167,:256,:408,:427）——**:256 的 assertSavedModelUuid 调用随 §8.2 第 13 组去实参**，其余经 AgentRunService 间接消费不改；`apps/desktop/shared/ipc-types.ts` 仅注释提及；`handlers/agent.ts:158` 的 C-4 直引保留（§16.28）；
6. 148 处 `DesktopRuntimeSingleton.get(` 与 32 处 runtime 参数本迭代不动。

---

## 9. 守卫：四条新增 + 旧守卫改动（断言按批次对表；**W0 两项豁免**）

### 9.1 四条新守卫（加进 chat-sessions-static-guard.test.ts，编号规则十~十三）

**规则十：界面/hooks/logic/model 对 `@/lib/service/<域>/` 的深引（impl 与 port）一律红。C6 启用（迁移清单 C2-C4 逐批清零）。**
- 正则 `/from\s+['"](?:@\/lib\/service\/|(?:\.\.\/)+(?:lib\/)?service\/)[a-z-]+\/(?:impl|port)(?:\/|['"])/`。放行面三个：域出口 index、根枢纽 service-set.port（§16.24）、registry。
- 迁移清单（**65 条语句 / 33 文件**：port 深引 24 条/21 文件 + impl 值引 41 条/22 文件，第 4 轮审查员全量实测）。认领：chat 类型 W2/W3、vfs 类型 W4、projects/model/logic W2/W4、**skills 类型（SkillDetailScreen.tsx:23）W4**——v5 认领段漏 skills 域已补。
- 反例：hook 引 sessions.service 红；hook 引 port 深引红；screens 相对形态红；无尾斜杠 barrel 红；域出口 + get 绿。

**规则十一：取用形态唯一（决定 5）。①②③ C4 末启用（runtime-holder 删除同批）。**
- ① `RuntimeHolder` 字样全仓红（C4 末，§7.1 对表）；② 界面/hooks 空参 get 红（C4 末）；③ **单向 ⊆ 断言**：界面/hooks 的 `Services.get('<名字>')` ⊆ 清单（全部服务行 + 白名单仅 messageTranscriptEffects），清单外即红需登记；白名单条目单独成员锁。**清单真源 = service-set.port.ts 的 ServiceRows 键集合**（守卫内清单注释标注真源，ServiceRows 改名时同步——W6 维护纪律，§16 沿规则十一③条目）。
- 反例：空参 get 红；`Services.get('updates')` 绿；`Services.get('projectRepo')` 红；`Services.get('sessionStreamUnitManager')` 红；hook 里 `RuntimeHolder.get()` 红。

**规则十二：域间 impl/port 互引禁（值与 type）+ 服务禁引仓储 impl + 实现禁触登记表。C6 启用。**
- ① 跨域引 `<域B>/(impl|port)/` → 红；引根枢纽放行。② `lib/service/**` 引 `lib/repository/…/impl/` → 红，豁免 registry.ts。③ 同域放行。④ `lib/service/<域>/impl/**` 与 `lib/repository/<功能>/impl/**` 出现 `Services.get(` 或 import registry → 红（registry.ts 豁免）——**语句级抽取（剥注释）**：现存量字样全在注释（messages.service.ts:6、sessions-api.service.ts:5、skills.service.ts:3,:41、storage.service.ts:3，grep 实测），反例加注释绿样本。
- 反例：cloud-sync 引 storage/impl/db-backup 红；impl 代码内 get 红、注释绿；registry.ts 引仓储 impl 绿。

**规则十三：runtime 标识符封口。C6 全开（agent-run 已在 C3 瘦身）。**
- 查什么：`lib/service/**`、`lib/repository/**`、`lib/hooks/**` **+ 界面层四目录（screens/components/ui/shell）与 App.tsx**（v5 扫描面不含界面层——设置页块 C6 退役后 RUNTIME_TOKEN 断言的承接缺口，§16.29 已选定扩面）出现 `MobileNovelMasterRuntime` 标识符（值或类型）即红；豁免清单 = §16.11 保留项（**SessionStreamUnitManager 的 port/impl/params——含 session-stream-unit-manager.port.ts:23 的 import type 与 :205 的 Pick 真源**，grep 实测两处）+ registry.ts + service-set.port.ts + bootstrap/ + **AppHandle.runtime 回传点（novel-master-context.tsx，§16.7）**；`RUNTIME_TOKEN` 成员访问断言以同豁免清单扩大重挂。「依赖对象形参」半边不立常设门（§16.16）。
- **收口底数（W6 前必跑）**：全量 grep 落清单——扫描面内实测 **21 文件 64 处**（v4 的「23 文件 72 处」含扫描面外 manager 层，已订正），其中 8 个 port 文件（chat-prompt-tokens/manual-compaction/message-rollback/session-prompt-input/scope/user-vfs-turn/vfs-entry/workplace-block）签名随 §5.2 隐含同步、session-stream-unit-manager.port.ts 属豁免保留。
- 反例：hook 里 `import type {MobileNovelMasterRuntime}` 红；port 里 run(runtime,…) 形参红（agent-run.port.ts:26 C3 瘦身后不命中）；novel-master-context 的 AppHandle 回传绿。

### 9.2 旧守卫改动（每条标注启用批；W0 两项豁免）

| 守卫 | 现在查什么 / 启用批 |
|---|---|
| T-U1 `IMPL_IMPORT_PATH`（:557）+ 扫描面（:926）| **W0**：registry.ts 文件级豁免 + 设置页块两断言适配；**C4 末**：REGISTRY_CONSUMERS **退役**（消费方封闭交给规则十一③ ⊆ 断言 + 规则十出口限制——旧断言语义已被取代，§16.30）；**C5**：路径段改 `<功能>/impl`；**C6 起**：T-U1 拦截面保留双保险；MIGRATION_DEBT（:567-570）不动 |
| T-U1 port 纯度断言（:913-921） | **C5** 改遍历 `<功能>/port`（删目录后 ENOENT 必红） |
| 规则三 + GONE_PATHS/DEAD_PATH_TOKENS | runtime-holder.ts 进表——**C4 末**（§7.1 对表）；规则十一①随 C4 末 |
| 规则四/五（:1279-1285） | services/service-factory 进 GONE_PATHS——**C4 末**；repositories 三件——**C5** |
| 规则六放行样本（:1357-1358） | 反例化——C6 |
| 规则九白名单（:1135-1136） | 不改 |
| 设置页块（:994-1056） | **W0 两断言豁免**（REGISTRY_CONSUMERS 排除面纳 bootstrap/ + DOMAIN_SERVICE_IMPORT 豁免 registry/service-set.port 形态）→ **C4 末** REGISTRY_CONSUMERS 退役 → **C6** 整块退役 + RUNTIME_TOKEN 接回规则十三（界面层扩面） |
| T-U0 片区清单 + **域根整目录锁（:752）** | **各域出口创建同批改域根锁**（W4 的 vfs 域出口改 :752 `['impl','port','index.ts']`；W0 建 12 域出口前先 grep 全部域根 readdir 锁逐域随批改）；lib/repository 新清单 C5；GONE_PATHS 分批见上 |
| 「有牙」（:595-601，:599） | :599 改新路径 C5；规则十扫描面样本 C6 |
| placement-rules（:74-83） | 不改 |
| core service-layer-boundary / domain-layer-direction | 账本随 C7 登记（B 组 ops 与 deps 类型落 manager 层不触发 R4/②） |

---

## 10. 测试替身的统一写法（含批次对表）

现状（v6 补盘）：jest.mock '@/lib/service/…' 总 **83 处** = services holder **41** + runtime-holder **9** + **各域 impl 33 处/24 测试文件**（files.service 5、project-composer-status 5、db-backup 4、vfs-markdown-preview-engine 3、log-export/cloud-sync-config/prompt-preview/message-rollback/chat-prompt-tokens 各 2、workplace-block/mcp/file-history/session-stream-unit-manager/session-prompt-input/chat-transcript-engine 各 1——grep 实测；形态样例 use-vfs-file-manager.test.tsx:168-174）+ jest.mock repository 12（9 个 impl 路径键）+ provide 4；无公共假服务集合。统一写法：

1. **公共 helper（fake-services.ts 模块槽版）**：
   ```ts
   // apps/mobile/test-utils/fake-services.ts
   const slots = new Map<string, unknown>();
   export function fakeServices(p: Record<string, unknown>): void { for (const [k, v] of Object.entries(p)) slots.set(k, v); }
   export function fakeGet(name: string): unknown { const hit = slots.get(name); if (hit === undefined) throw new Error(`fakeServices 未登记：${name}`); return hit; }
   export function resetFakeServices(): void { slots.clear(); }
   ```
   ```ts
   // 测试文件顶部（工厂内 require；相对路径从 __tests__/ 出发是 ../test-utils/）
   jest.mock('@/lib/service/registry', () => ({Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
   beforeEach(() => fakeServices({updates: {checkForUpdates: jest.fn()}}));
   afterEach(resetFakeServices);
   ```
2. **服务 impl 单测**：直引 `createXxxService` + 字面量假 deps——provide 4 文件主线改直接工厂调用（§16.21）。
3. **迁移映射与批次（v6 补域 impl mock 与整树规则）**：
   - **C2**：mock repositories holder 3 文件 + ui-pref fold 4 文件 + provide 4 文件 + **域 impl mock 中 storage 域件（db-backup 4、log-export 2）与 W1 域相关件（cloud-sync-config 2、vfs-markdown-preview-engine 3、chat-transcript-engine 1、mcp 1）**——对应 impl 在 W1 pick 化后 mock 失效；**同时按「被测树已具名化的组件」补 fake-services 槽填充**（规则见 4）。
   - **C3**：RuntimeHolder hooks 侧装置 + runAgentTurn 80 处/15 文件 + **chat 域 impl mock（prompt-preview 2、message-rollback 2、chat-prompt-tokens 2、session-stream-unit-manager 1、session-prompt-input 1、file-history 1、workplace-block 1）**。
   - **C4**：RuntimeHolder 装置全清（vfs/files 域：files.service 5、project-composer-status 5）+ 41 mock services 迁移完成 + **三 holder 文件删除**。
   - **C5**：其余 5 个 repository impl 路径 mock。
4. **整树迁移规则（v6 补）**：一棵测试树跨域是常态（ThemeProvider/UpdateCheckResultModal 留在树里）——**mock services 与 mock registry 可并存（两条 jest.mock 语句）**：被测树内组件仍走 services 薄壳空参 get 的（薄壳活到 C4），旧 mock 继续拦；树内任一组件切 registry 后，该测试文件**同批**加 fake-services 槽填充对应域假件；C4 全部迁移完删旧 mock。**W2/W3 工单含此适配**（§12）。
5. **manager 测试装置**：80 处/15 文件 mock RunAgentTurnFn 改新签名，随 C3。

---

## 11. 按路径记键的基线对照清单（搬家/删除波次必查）

| 清单 | 键（实测） | 动作（批次） |
|---|---|---|
| throw-audit 基线 | 17 键：7 键 C5 路径替换；repositories.ts 1、services.ts 1 删键；prompt-preview 1、cloud-sync-coordinator 5、db-backup 2 保住 | C5 |
| iife 基线 | **apps/mobile 共 4 键**：session-stream-unit.ts ×2（改造面但不搬家）+ lib/hooks/common/bottom-capsule-occupancy.ts 与 useBatchDeleteConfirm.ts（不在改造面）——v5 写「2 键」口径不准已订正 | 不动 |
| nm-style KFP | 2 条 project.repository.ts | C5 路径替换 |
| dup 基线 | **named 56 组 + shaped 139 组（195 组，实测）**——v5「133 行值」口径不准已订正；失真从 C2-C4 工厂化开始 | **C4 起每批 gate dup**，C5 搬家后路径替换回填 |
| namespace / bare-exports | 0 键 / 空 | 不动 |
| 测试 impl 路径 mock | repository 9 文件（3+4 随 C2、5 随 C5）+ **域 impl 33 处/24 文件（3/8/13/9 随 C2/C3/C4/C4，§10.3）** | 分批 |
| 守卫内嵌清单 | GONE_PATHS/DEAD_PATH_TOKENS、readdir（:629-764）、**域根整目录锁（:752）**、T-U1 port 纯度（:913-921）、MIGRATION_DEBT（:567-570 不动）、SETTINGS/REGISTRY_CONSUMERS、有牙 :599 | 按 §9.2 批次 |
| placement-rules | 8 键（:74-83） | 不改 |
| metro / webview / mapper / knip / core-shim / renderer 棘轮 | core dist 键 | C7 快照对齐 |
| mobile eslint 死 glob | 四个落空 glob | 不搭车（§16.20） |

---

## 12. 并发拆活建议（一条目一人；公共文件唯一管家；守卫/测试/基线批次随单）

| 条目 | 内容 | 依赖 | 人 |
|---|---|---|---|
| W0 底座 | registry.ts + service-set.port.ts 重写 + install/register/get/pick + **ServiceRows 首批 22 行点名清单**：12 服务行（appearance、chatConfig、updates、storage、agents、cloudSync、usageStats、smartSortRule、providers、search、mcp、skills——过渡行体形态 3）+ 2 常量行（notifications、agentActivity）+ 8 仓储行（5 静态直包：vfsRepo/vfsIoRepo/documentIoRepo/fileIoRepo/appearancePref；3 形态 3：uiPref/projectRepo/sessionRepo）+ app-entry（install/register + StartupCleanup 两件取件 + 双轨）+ fake-services.ts + **守卫两项豁免** + 行工厂零副作用/不抛 grep + 行表 impl 使用点 grep + 行依赖入图查环 + **域根 readdir 锁 grep（建出口前）** + README 重写 + runtime.port.ts:117-120 注释修正 | — | 1 人串行 |
| W1 注册表内 14 服务 + 2 公共件 | 14 impl pick 化 + service-factory 转发化 + ui 取件切换 + 构造期解构清零 + uiPref/appearancePref fold（**含 appearance persist 挪工厂体 + 六处 writeXxx 去 store**）+ **app-ui-keys 挪 ui-pref/（4 消费方随域改 import）** + storage 死依赖删 + dbBackup 行（含 log-export 工厂化）+ yamlDocumentManager 行 + **测试适配：provide 4、mock repositories 3、ui-pref fold 4、域 impl mock storage/log-export/cloud-sync-config/chat-transcript-engine/mcp/vfs-markdown-preview-engine 相关 + 树内具名化槽填充** | W0 | 1 人 |
| W2 chat 域 A | chatMessages/chatSessionsApi（ChatAgentMeta.load 窄化 + draft 三薄委托）/annotateDraft/chatTranscriptEngine/manualCompaction/messageRollback（三查询）/chatPromptTokens（isAgentRunInFlight + **UpgradeRequest.runtime 字段退役**）/promptPreview/sessionPromptInput/sessionLifecycle（ctx 组装收行）/promptUpgrade + 消费屏/hooks + §7.2 W2 条 + chat 类型深引迁移 + **chat 域 impl mock 8 处 + 树内槽填充** | W0 | 1 人 |
| W3 chat 域 B + manager 接芯 + agents 瘦身 | chatSessions/chatProjects/**scope 行真化 + scope 取件切换**/projectComposerStatus/agentRun 真行 + agent-run.port/impl 瘦身 + manager 三件套 + app-entry 接芯 + 80 处 mock 适配 + §7.2 W3 条 + 3 处类型迁移 | W0 | 1 人 |
| W4 files + vfs 域 + holders 收尾 | files/fileHistory/vfsMarkdownPreview/vfsApi/**vfsRepo/vfsIoRepo 真化（收拢提前）**/vfsEntries（workplaceRootPath）/vfsList（同）/userVfsTurnManager/workplaceBlock + 六 hooks + **skills 类型深引迁移（SkillDetailScreen:23）** + vfs 类型深引迁移 + skills.port.ts:18 改根枢纽 + **RuntimeHolder 装置全清** + **域根锁 :752 改** | W0 | 1 人 |
| W5 仓储分包 | 搬家 + 21 port 消费方改路径 + 三文件删除 + repositories.port 消费方去向 + **T-U1 port 纯度断言改** + 5 个 impl mock + GONE_PATHS 两件 + :599 + T-U1 路径段 + 基线（7 替换 2 删键 + KFP + gate dup） | W0；最后合入 | 1 人 |
| W6 守卫收紧 | 规则十~十三全开（**W6 前跑 MobileNovelMasterRuntime 全量 grep 落核销清单**——扫描面内 21 文件 64 处实测底数）+ 规则十一③清单对齐 ServiceRows + 旧守卫清理 + nm-rn-style SKILL.md 更新 | W1-W5 | 1 人 |
| W7 core 对齐 | §8.1 五工厂（**含 mobile 装配点 5 处** + core 测试适配）+ §8.2 B 组 ops（落 manager 层、B1-12 含账外 assertSavedModelUuid 组、B11 不动、core 测试 ~12 件）+ AgentTurnService 五件套（11 件）+ agentTurn 行真化 + agentRun 行简化 + desktop 联动（§8.4） | 与 W1-W5 并行起步；先与 demotion-stage2 对表 | 1 人 |

管家：registry.ts/service-set.port.ts/app-entry.ts/runtime.port.ts 归 W0；fake-services.ts 归 W0；基线 JSON 归 W6；域出口随 W1-W4；nm-rn-style SKILL.md §6 随 C6 归 W6。

---

## 13. 分批提交节点（每批守卫/测试/基线动作随批；**测试适配含域 impl mock 与树内槽填充**）

| 批 | 内容 | 批内必须全绿 |
|---|---|---|
| C1 底座 | W0：install/register + 首批 22 行 + 双轨 + StartupCleanup 两件取件 + 守卫两项豁免；manager 构造参数不动 | typecheck + mobile 全量测试 + 旧守卫（两项豁免后）+ check:iife/throw-audit |
| C2 注册表内域 | W1：14 impl pick 化 + 转发化 + ui 取件 + dbBackup/yamlDocumentManager 行 + fold + **测试适配（3+4+provide 4 + 域 impl mock storage 等 12 处 + 树内槽）** + gate dup | 同上 + 设置页手测 |
| C3 chat/scope 域 | W2+W3：域行真化 + scope 取件 + manager 三件套 + agent-run 瘦身 + agentRun 真行 + 接芯 + 80 处 mock + **chat 域 impl mock 8 处 + 树内槽**；设置页块退役启动 | 同上 + chat 主链手测 |
| C4 files/vfs 域 + holders 收尾 | W4：域行真化（收拢提前）+ **RuntimeHolder 装置全清 + 三 holder 文件删除 + GONE_PATHS + 规则十一①②③** + 41 mock services 迁移完成 + REGISTRY_CONSUMERS 退役 + **vfs/files 域 impl mock 13 处** + 域根锁 :752 改 + gate dup | 同上 + 文件手测 |
| C5 仓储分包 | W5：搬家 + 21 port 消费方改路径 + T-U1 port 纯度改 + 5 impl mock + GONE_PATHS 两件 + :599 + 基线（7 替换 2 删键 + KFP + gate dup） | 同上 + 全量测试 + gate dup |
| C6 守卫收紧 | W6：规则十~十三全开（**W6 前全量 grep 底数清单**——21 文件 64 处）+ 规则十一③清单对齐 + 规则六样本反例化 + 设置页块退役 + RUNTIME_TOKEN 接回（界面层扩面）+ skill 文档 | 守卫反例夹具全绿 + 全量测试 + gate dup |
| C7 core 对齐 | W7：core 工厂 deps 化（含 mobile 5 处 + assertSavedModelUuid 组）+ core 测试适配 + agentTurn 行真化 + agentRun 行简化 + desktop 联动 | **mobile typecheck + mobile 全量测试** + desktop typecheck/test + core 守卫 + package-exports 快照 + gate dup |

每批遵循 nm-code-style §7 验证节奏与 §8 脚本循环。

---

## 14. 统一收口的检查清单

1. **grep 清零**（排除 `__tests__`）：`RuntimeHolder` 0；`Repositories.get(` 0；`Services.get()` 空参 0；退役文件 import 0；`@/lib/service/[a-z-]+/(impl|port)/` 在界面/hooks/logic/model 0 条；`MobileNovelMasterRuntime` 0 命中（豁免外，含界面层）；impl 内 `Services.get(` 0（registry 除外）。
2. **§7.1 的 37 处 + §7.2 着落表逐条核销**。
3. **基线门全绿**：check:iife、check:throw-audit、gate dup、gate bare（C4 起每批）。
4. **风格门**：nm-style check --all 循环到 0。
5. **两端验证**：mobile typecheck/test/build:webview；C7 加 desktop typecheck/test（未实跑声明）。
6. **守卫**：chat-sessions-static-guard + placement-rules + core architecture 四件 + package-exports 五件全绿。
7. **文档同步**：lib/service/README.md、nm-rn-style SKILL.md §6（:99-102）、runtime.port.ts:117-120 注释。
8. **域出口白名单 grep**：各域 index.ts 的 impl re-export 仅 `isSettled` 一条。
9. **手工键映射核销清单（四处）**：agentTurn/agentRun 的 lazySlice 载体（satisfies 防呆）+ skills 行撞名键映射 + chatSessionsApi 服务体 providers 转接。
10. **手测链**（Metro dev server，AGENTS.md 硬规则）：启动 → 设置页 → 聊天全链 → 文件 → 云同步 pull 重建 → 重建后可用。

---

## 15. 验收标准

1. 决定 2 机器面：全仓（豁免外，**含界面层**）grep 不到 `MobileNovelMasterRuntime` 值使用与 `RuntimeHolder`；服务/仓储/hook/界面签名无 runtime 形参（管理器按 §16.11）；§7.2 着落表核销为零；「依赖对象形参」按 §16.16 口径 review + 一次性核销。
2. 决定 3 机器面：ServiceSet 最终态（84 名字）外无取用路径；rows 一行一对象；新名字编译不过；行依赖无环。
3. 决定 4 机器面：XxxDeps 成员 = 端口/核心包接口/工厂签名/**core 实现类窄切片**（§1.4 延伸②）；单测有字面量假 deps 样本；工厂体允许一次性私有装配、禁解构/副作用/攥连接/**不抛**（§16.3/§16.25）；构造期绑定行 7 行登记；hook 换代纪律执行（§16.26）。
4. 决定 6 机器面：规则十五样本全红、放行样本绿。
5. 决定 7 机器面：lib/repository 无平铺；8 功能目录各含 port|impl。
6. 决定 10 机器面：全量测试过、无断言语义修改（vfs workplace 可空分支、assertSavedModelUuid 错误码不变）；§1.3 边界点提交说明声明。
7. §14 全绿。

---

## 16. 待负责人裁决（30 条；23-30 为本轮追加，不重排既有编号；标注「方案已选定待确认」的为方案内自洽解）

1. **桌面端范围**（§1.2）：A. 只做核心包联动（建议）；B. 同步登记表化。
2. **薄壳三段式与 C1 取件切换**（§3.3/§4.2）：**方案已选定**——C1 只切 StartupCleanup 链两件，scope/ui 随域批次。确认。
3. **工厂体 deps 口径**（§2.3/§15.1）：**方案已选定**——允许一次性私有装配，禁解构/副作用/攥连接/不抛。确认。
4. **core 实现类窄切片算不算决定 4 许可形态**：**方案已选定** A——算。确认。
5. **vfs 域 workplace 可空语义**（§5.2）：**方案已选定** A——Params 保留可空 rootPath 业务字段。确认。
6. **装配段注册时序前移**（§1.3.1）：确认接受。
7. **AppHandle.runtime 回传 React 壳**：维持现状，确认。
8. **在途混代读取**（§1.3.3）：A. 接受（建议）；B. 方法入口快照。
9. **UI 可 get 名单**（规则十一③）：**方案已选定**——单向 ⊆ + 白名单仅 messageTranscriptEffects。确认。
10. **agentTurn 键映射方向**：**方案已选定**——lazySlice 手工键映射、core 键名不改。确认。
11. **SessionStreamUnitManager 的 params.runtime**（port:328-331）：A. 豁免保留（建议，**豁免清单含 session-stream-unit-manager.port.ts:23/:205**）；B. 本迭代改 deps 注入。
12. **notifications 内部两消费点**：A. 保留直引（建议）；B. 改 deps。
13. **B-5 resume 单飞槽**：A. 保留模块级（建议）；B. 收实例闭包。
14. **StreamTokenEstimator 切片签名**：A. 维持（建议）；B. 改工厂收 deps。
15. **hydrateComposerDraft 归类**：**方案已选定** A（收窄 {sessions}）。确认。
16. **「依赖对象形参」常设门**：A. 不立（建议）；B. 本迭代新写。
17. **§1.4 对拍板口径的重述**：请明确确认。
18. **决定 4 的三处延伸**：① 工厂签名类；② core 实现类窄切片；③ 无状态对象仍登记常量行。请确认。
19. **决定 8 的单 conn 工厂**：A. 不动（建议）；B. 按字面收对象。
20. **两个不搭车项**：mojibake、eslint 死 glob——不修。
21. **provide 4 文件替身主线**：**方案已选定**——直接工厂调用 / registry mock 为主线。确认。
22. **runtime-holder.ts 删除批次**：**方案已选定** a——推迟 C4 末同批。确认。
23. **core 是否建懒创建登记表**（决定 8 指定裁决项，v5 漏列本轮补）：A. 不建（建议——core 无重建生命周期、既有形态 16 类 + 20 namespace + 4 单例、B 组 ops 已收敛、与 demotion-stage2 撞车）；B. 建（core 需自建 install 语义与生命周期 owner）。
24. **根枢纽作为第二类型入口**（决定 6 延伸，§2.1/§1.4）：A. 确认放行（建议——跨域 deps 类型与 UiPrefStore 等 8 文件现存消费、守卫 :1025 现存口径延续）；B. 坚持仅域出口（8 文件类型 import 改回各域出口，波及面见第 1 轮 R3 清单）。
25. **行工厂抛错的失败呈现位置变化**（§1.3.4）：A. 接受（失败终屏 → 渲染崩溃；与「工厂体不抛」一起写进等价前提，建议）；B. 不接受则 bootstrap 段预热全部行（回到急创建，与懒创建拍板冲突）。
26. **hook 换代纪律**（§3.3/§7.2）：A. 补纪律条款「get 结果不得缓存进 useMemo/useRef/模块变量」（建议，零新机制）；B. 允许缓存 + 另设换代信号（React context 版本号）。
27. **assertSavedModelUuid 组并入 W7**（§8.2 第 13 组）：A. 并入（建议——四处小改、行为与错误码不变，桌面 runtime 面上唯一还在「仓储当方法参数」的端口方法）；B. 不并入（§8.2 如实补记账外遗留）。
28. **C-4 族存续**（agentRulesService.resolveCurrentId 等四方法收 runtime 切片，desktop handlers/agent.ts:158 传整包 rt）：A. 随桌面豁免保留、下迭代 desktop 登记表化时首批整改（建议）；B. 本迭代窄化签名（波及 desktop handler 与 mobile chatSessionsApi 转接）。
29. **规则十三扩面界面层**（§9.1）：**方案已选定** A——扫描面加界面层四目录 + App.tsx，豁免 AppHandle 回传点与 §16.11 保留项。确认。
30. **REGISTRY_CONSUMERS 断言退役**（§9.2）：**方案已选定** A——C4 末退役（消费方封闭交给规则十一③ ⊆ 断言 + 规则十出口限制，旧断言语义已被取代）。确认；若 B（重写为等价断言）请明示形态。

---

## 17. 未查清 / 风险

1. `Services.get()` 201 处未逐处标域——各域自行 grep；行表 tsc 自校验兜底。
2. useVfsFileManager 内部装配未逐行读——W4 以实现为准。
3. session-stream-unit.ts（1540 行）不动；manager 整改面 = 接芯三件套 + :112 直引保留；isSettled 经域出口转出。
4. dup 门组内换文件口径未验证——C4 起每批实跑回填。
5. demotion-stage2 在途——W7 前 rebase 对表。
6. typecheck/test/build 未实跑；本会话实跑：域 impl mock 33 处/24 文件 grep、守卫 :750-755 域根锁、ui-pref.port.ts:17-23（v5 误订正的恢复依据）、agent-run.service.ts:15 与 agent-run.port.ts:26、assertSavedModelUuid 四处（port:60/impl:235-237,:35/handler:256）、assembleSearchToolContext :258/:363/:954、iife 4 键 node 解析、session-stream-unit-manager.port.ts:23,:205、chat-prompt-tokens.service.ts:312。
7. §7.2 着落表的端口薄委托形状是建议形状，W2/W3 落地以 impl 实际为准。
8. 行工厂零副作用/不抛前提：41 行逐行盘点是 W0 自校验第一件事。
9. TS2729 规避写法经审查员实测验证，本会话只核 tsconfig.base.json:3 前提。
10. 规则十迁移清单 65 条/33 文件由第 4 轮审查员全量扫描产出，本会话未独立复扫；§14.1 grep 清零兜底。
11. 「底账 66 组」与三表 56 行的差额（10 组）无清单支撑——W7 对账以可枚举清单（三表 + 新增组）为准，§8.2 已诚实化。
