# 服务组装范式统一（service-composition）方案 v10

- 工作区：`D:/worktree/di`（分支 `refactor/2.0-di`），底账基线 HEAD `07b511a8e`。
- 依据：`inventory-mobile.md`、`inventory-core.md`、`inventory-guards.md`（同目录三份摸底）+ 本会话对关键代码的逐点复核（下文引用的行号凡未注明「底账」的均经本会话 grep -n/cat -n 实测；第 5-8 轮纠出的全部行号漂移已按实测值订正，两轮审查员冲突处（ui-pref.port、appearance persist、projects.service 工厂行、chat-service-factory 乱码字节）以本会话实读/od 定分晓并在 `review-record.md` 第八节留痕）。
- v9 → v10：裁决复审第三轮 31 条意见逐条落地（逐条记录见 `review-record.md` 第八节）。核心变化：**C1 首批 24 行的行体全部点名（12 服务行一律「现成员名 + get 现取」中间态，消除与 W1 前 impl 签名的编译缺口；storage/agents/cloudSync/smartSortRule 四行同款；dbBackup 现签名行与 yamlDocumentManager 直包行已在首批）**；**界面壳去 runtime 的批次过渡写死（previous 形参与 AppHandle.runtime 字段保留至 W3、W0 仅改拆卸来源；守卫行九处统一 generation === 0）**；**实现类引用清零的验收三档精确化（实现类标识符枚举 + 位置形态限定 + new/import 与本文件声明类型名豁免）并补第 5 处字段清零（session-fs.service.ts:15）**；**workplaceBlock 行提前 W3（消除 useChatTabController 清零的批次互斥）**；**eslint 死 glob 并入 W6 整改、乱码注释随 W7 同文件重写修复（od 字节级证实仍在）**；**§16.1 补裁决 9 去向说明、§16.2 计数订正 20 条**。
- **文档获取说明**：本文「同 v6」引用指 `git show HEAD:docs/Iterations/service-composition/spec.md`（HEAD `1050fbea6` 即 v6）；**v10 先行提交后开工**，v6 只取骨架代码，行体一律以本版 §3.2 行表为准。

---

## 1. 目标与范围

### 1.1 目标

把负责人拍板的决定 1–10 与第 5 轮负责人裁决（裁决 1–8 与裁决 9 的清单改写指令，见 §16.1）落成可并发执行的改造：手机端全量服务/仓储进一张静态登记表（懒创建 + 懒解析 deps）、界面壳去 runtime、RuntimeHolder 退役、`lib/repository` 按功能分包、核心包工厂入参收成具名依赖对象（含单 conn 族）并对齐签名整改（含实现类引用清零），新守卫把范式钉死。

### 1.2 桌面端是否在范围内（裁决 1 已定）

**桌面端主进程不做登记表化，本迭代只管核心包与手机端；核心包的签名整改不因桌面端有调用点而豁免——桌面端调用点只做「让它编译通过、行为不变」的最小改动，逐处清单见 §8.1/§8.2/§8.4。** 理由与边界：

- 桌面端的运行时单例 `DesktopRuntimeSingleton`（`apps/desktop/src/main/runtime/desktop-runtime-singleton.ts:224-288`，文件头 :6-8「main 进程其余代码只许 import 本文件」，守卫 `test/runtime-boundary.test.ts`）本身就是桌面端的组装根形态，与手机端三条 holder 并存的状态不同质；`DesktopRuntimeSingleton.get(` 实测 148 处（apps/desktop/src 排除测试）、`DesktopNovelMasterRuntime` 类型标注实测 34 处——是一次独立的大迁移；
- **core 签名整改的桌面端最小改动面已逐处列全**：§8.1 五工厂 + 单 conn 族的 desktop 装配行（**含单 conn 族 desktop 12 处逐处行号**）、§8.2 B 组 ops（desktop handler 零改动——对外入口签名不变）、账外组（assertSavedModelUuid）的 handler :256 一处、C-4 窄化后五处调用点**零改动**（结构兼容论证 §8.4 第 5 项）；渲染层零波及——preload 桥的 9 个成员（preload.ts:13-29）全是平台通道而非服务集合。

### 1.3 行为不变的边界点（裁决后收敛，全部为事实声明或已确认做法）

1. **重建注册时序前移**（做法确认 §16.2-5）：今天「注册只在全部装配步成功后发生」（app-entry.ts:11 注释、:101-104）；新方案 `Services.install(rt)` 提前到 manager 构造与 scope 装载之前。装配段内的失败/取消路径登记表已是新代条目。可接受性论证：装配段内没有任何已挂载的 UI 消费者（hooks/screens 只在 status ready 后挂载），生产异步外呼 `onRebootstrap` 在 `startMobileApp` 返回、界面状态更新之后才继续（novel-master-context.tsx:92-97 等待者 settle 时序）。
2. **行缓存随 install 清空 + hook 换代纪律**（§16.2-19）：新登记表在 install 时清空懒创建缓存（§4.1），与今天「每代重建全部服务」语义一致。**hook 侧配套纪律：`Services.get(...)` 结果不得缓存进 useMemo/useRef/模块变量——render body 或事件回调内现取**（行缓存只保证下一次 get 拿到新行，救不了已缓存的旧行实例，构造期绑定行尤甚）。
3. **在途方法读到新旧两代：事实说明（裁决 6，不再待裁决）**：**重建的生产触发方有三条**——① 云同步拉取（CloudSyncProgressScreen.tsx:142 `pull(retryAndWait, …)`）、② 备份导入（StorageConfigScreen.tsx:202 `importViaPicker(retry)`）、③ **启动失败屏的手动重试（App.tsx:41 retry 按钮 → novel-master-context.tsx:121-129 bootToken 推进 → startMobileApp 的 rebuild 分支，app-entry.ts:42-49/:55-56）**。三条路径里，前两条操作自己跨过了重建、靠依赖懒解析自然拿到新的一套；第三条发生在失败终屏——该态下聊天/文件等业务界面全部卸载（App.tsx:27-44 只渲染失败屏），重建前的拆卸（manager dispose、MCP closeAll、`MobileDb.closeMobileConnection()`，app-entry.ts:54-65）已把旧代收掉，懒解析对新代同样成立。其余在途操作由拆卸收掉，与现状一致。不立「代次快照」之类的专门机制。
4. **服务构造时点从「每代急创建」变为「首次 get 才创建」**：今天装配段同步构造全部 14 个服务（service-factory.ts:25-42；ServiceFactory.create 的抛错沿 Promise reject 上行、由 novel-master-context.tsx:189 的 `bootstrapPromise.catch(… → failBootstrap)` 收进失败终屏——app-entry.ts:66-69 是 MobileRuntimeFactory 的 `Result.err` 路径，两类装配错误终点相同、通道不同），新方案延后到首次 get。等价前提是**所有行工厂纯装配、无可观察副作用、不抛**（硬规则与可执行核对见 §3.4）。**硬规则执行下「渲染中途崩溃」路径不可达；若违规抛错，按违规处理（非可接受行为），不引入兜底预热机制。**
5. **resume 单飞槽收进实例闭包**（裁决 5）：`session-copy-machine.manager.ts:38` 的模块级单飞槽改为 `DefaultSessionManager` 构造体持有——**语义变化声明**：同代并发重复续做仍被拦（单飞本义），跨代不再互拦（旧代 in-flight 不再拦住新代 resume；旧 conn 已被关闭、旧代续做必然失败退出，新代立即续做，语义更正确）；desktop 启动续做是 fire-and-forget（desktop-runtime-singleton.ts:193-195），rebootstrap 后再走一次的现实场景即此。记入决定 10 的边界说明。

### 1.4 拍板口径与代码的对齐（以代码为准；重述与延伸列 §16.2 待确认）

- 决定 1/2 说「核心包是 NovelMasterBootstrap.init、init 返回的服务集合」——代码里 `init(conn, hooks?)` 返回 `Promise<void>`（novel-master-bootstrap.ts:263-269）；服务集合真身是端侧 runtime：desktop `DesktopNovelMasterRuntime`（37 成员）、mobile `MobileNovelMasterRuntime`（35 成员）。组装根落为：核心包 = `api/factory` 各工厂 + `NovelMasterBootstrap.init`；mobile = `apps/mobile/src/bootstrap`；desktop = `DesktopRuntimeFactory` + `DesktopRuntimeSingleton`。**重述确认列 §16.2-10**。
- 决定 3 的 ServiceSet 锁死：§3.2 最终态 84 名字，ServiceRows 按批次逐批扩充（§3.3）。
- 决定 4 的延伸（§16.2-11 待确认）：① deps 成员类型含**工厂签名**（runtime.port.ts:63-81 既有形态）；③ 完全无状态对象仍登记一行常量函数（界面/hooks 经 get 取用要求）。**实现类引用（Pick<实现类> 与实现类构造签名切类型）不在许可形态内（裁决 4：api 层清零，§8.2）**。
- 决定 6 的延伸（§16.2-15 待确认）：界面/hooks 引类型除各域出口外，**根枢纽 `@/lib/service/service-set.port` 是第二类型入口**（守卫 :1025-1026 现存口径延续，8 文件现存消费）。

---

## 2. 范式定义（六件套，各配贴合本仓的示例）

### 2.1 端口（port）与域出口

端口只为「对外稳定契约」存在（nm-code-style §6.1）。手机端延续 `lib/service/<域>/port/<名>.port.ts` 的现行布局；**17 个域目录全部新增域出口** `lib/service/<域>/index.ts`，**只 re-export 该域端口类型——不转出任何实现值**（裁决 7：无纯函数例外，`isSettled` 搬 lib/logic，见 §5.2；**出口 17 个随各域批次 W1-W4 创建，无 W0 统一建出口动作**；各域域根 readdir 锁由 W0 摸底、逐域随出口批次改）。**跨域依赖类型的来处约定**：XxxDeps 成员需要别的域的端口类型时，一律经根枢纽 `@/lib/service/service-set.port` 取（§16.2-15）；跨域**直接**引 `<域B>/port/...` 或 `<域B>/impl/...` 由规则十二拦（§9.1）。现存违例一处：`skills/port/skills.port.ts:18` 改经根枢纽。

```ts
// apps/mobile/src/lib/service/chat/index.ts（新增，域出口：只 re-export 端口类型，裁决 7 零值转出）
export type {MessagesService} from './port/messages.port';
export type {SessionsApi, SessionsService} from './port';
export type {ManualCompactionHooks} from './port/manual-compaction.port';
export type {SessionStreamUnitManager, SessionStreamUnitView} from './port/session-stream-unit-manager.port';
```

### 2.2 依赖类型（XxxDeps）

端口文件里声明 `XxxDeps`，成员**一律是端口、核心包接口或工厂签名**（决定 4 + §1.4 延伸①；实现类引用已被裁决 4 清零），且**成员名 = 登记表条目名**（§3.3 的 `pick` 按名解析要求成员名与条目名一致，否则编译不过）。撞名条目（5 个 core 前缀成员）经行体 lazySlice 载体手工键映射解决（§3.2 agentTurn 先例；agentRun C7 起薄包装收 `pick('agentTurn')`，不再用载体，§5.2），**不改 core 端口的成员名**（§16.2-7）。跨域成员的类型经根枢纽取（§2.1）。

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

**工厂体口径（§16.2-2 待确认）**：工厂体**允许一次性私有装配读 deps**（projects.service.ts:20 工厂、:21 私有装配行——既有分层设计），**换代由 install 清行缓存兜底**；**禁止的是**：① 解构收细粒度成员（五处构造期取值即此形态）；② 构造体内的副作用（订阅/注册——§1.3.4）；③ 构造期攥「连接类」条目（conn/kkv/sessionKkv）进长生命周期闭包——连接类一律方法体现取；④ **工厂体不抛**（硬规则，§3.4 可执行核对——抛错的呈现位置差异在硬规则下不可达）。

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

登记表 = 一张静态行表 + 一张底层条目表（§3）；组装根 = `bootstrap/app-entry.ts`，只做「建 runtime → `Services.install(rt)` → 按登记表取件完成装配」，没有几百行的组装函数（决定 1/2/3）。**上一份 runtime 与重建前的拆卸由 bootstrap 自己保管（裁决 2）——界面壳不持有运行时，见 §4.2 与 §7.3。**

### 2.6 核心包侧的同构范式

核心包实现是类（构造收 deps）或无状态 namespace（决定 8 不强求统一）；**全部工厂的位置参数收成具名依赖对象（裁决 5：含单 conn 族，§8.1）**；B 组元组族收成 `createXxxOps(deps)` 闭包（§8.2）；**core 是否建懒创建登记表列 §16.2-14（决定 8 指定裁决项，建议不建）**。

---

## 3. 静态登记表：全貌、ServiceSet、get 与懒解析 deps

### 3.1 放哪个文件

- `apps/mobile/src/lib/service/registry.ts`（**新增**）：行表 `rows` + 条目表 `entries` + `Services`（install/register/get/pick）+ **测试专用行清单导出**（§3.4）。
- `apps/mobile/src/lib/service/service-set.port.ts`（**重写**）：`ServiceRows` 接口 + `ServiceSet` 并集 + **跨域类型根枢纽 re-export 段**（§2.1；守卫 :1025-1026 现存口径延续，§16.2-15）。
- 删除（分批，§13）：`services.ts`（holder）、`service-factory.ts`（C4 末）、`runtime-holder.ts`（**C4 末**，对表清单见 §7.1 批次结论）、`lib/repository/repositories.ts`、`lib/repository/repository-factory.ts`（C5）。

### 3.2 全貌（**最终态**：35 条目 + 49 行 = 84 个名字；ServiceRows 按 §3.3 中间态逐批扩充到本表）

**底层条目（35，组装根 install/register 登记；名字 = `runtime.port.ts:42-123` 成员名，5 个与服务行撞名的改名）：**

conn、state、preferences、kkv、sessionKkv、projects、sessions、messages、**coreUsageStats**（原 usageStats）、messageTranscriptEffects、sessionFs、messageCheckpoint、eventBus、compactionConditions、compactionConditionEvaluator、vfs（工厂 `() => VfsService`，原样登记不调用）、vfsIo（工厂）、workplace（工厂，含 forProject/forSession）、**coreSkills**（原 skills，工厂）、secretStore、**coreProviders**（原 providers）、providerModels、savedModelRepo、providerRepo、modelRequests、**coreSmartSortRule**（原 smartSortRule）、agentRegistry、abortRegistry、agentAbortRegistry、streamRegistry、searchConfig、**coreMcp**（原 mcp）、tokenCounters、userVfsTurn、sessionStreamUnitManager。

> 改名理由：手机端服务行沿用现 ServiceSet 成员名（usageStats/smartSortRule/skills/mcp/providers）+ UI 调用点零改动；撞名的核心条目加 `core` 前缀，install 里显式改名（§3.4）。这 5 个核心条目的消费方只有服务 impl 的 deps 与行体（本会话 grep 实测：`runtime.skills()` 在 lib/service 与 bootstrap 之外零命中；`.mcp/.providers` 的界面命中全是 `Services.get()` 的**服务行**）。

**服务行（41，最终态；标 ◆ 的是构造期绑定行——判定标准与 §3.3 清单一致：行体内出现 spread `get.pick(...)` 或 `get(...)` 直接赋值即构造期读死，懒载体（lazySlice/getter 对象整传）不算；agentTurn 用 lazySlice 载体、agentRun 用 `pick('agentTurn')` 懒载体整传（impl 方法体才解引用，构造期不攥实例）故不标 ◆）：**

| 行名 | 行体（rows 表中的一行） | 声明的依赖 |
|---|---|---|
| appearance | `get => createAppearanceService(get.pick('appearancePref'))` | appearancePref |
| chatConfig | `get => createChatConfigService(get.pick('preferences','compactionConditions','uiPref'))` | 同左 |
| updates | `get => createUpdatesService(get.pick('uiPref'))` | uiPref |
| storage | `get => createStorageService(get.pick('conn','abortRegistry','dbBackup','fileIoRepo','documentIoRepo'))` | 同左。kkv/secretStore 是死依赖（storage.port.ts:**:13-14** 声明、impl 与 db-backup 零消费，本会话 sed 实测——v9 写 :14-15 偏一行已订正），随本次改造删除；fileIoRepo 供 :33 blobFs().stat；documentIoRepo/fileIoRepo 经懒 deps 下传 createLogExport（§5.1） |
| agents | `get => createAgentsService(get.pick('agentRegistry','state','sessions','coreProviders','providerModels','yamlDocumentManager'))` | 同左 |
| cloudSync | `get => createCloudSyncService(get.pick('conn','abortRegistry','kkv','secretStore','dbBackup'))` | 同左（dbBackup 取代今天的相对路径跨域引，cloud-sync-coordinator.ts:31） |
| usageStats | `get => createUsageStatsService(get.pick('coreUsageStats'))` | coreUsageStats |
| smartSortRule | `get => createSmartSortRuleService(get.pick('coreSmartSortRule','yamlDocumentManager'))` | 同左 |
| providers | `get => createProvidersService(get.pick('coreProviders','providerModels','state','savedModelRepo','sessions'))` | 同左 |
| search | `get => createSearchService(get.pick('searchConfig'))` | searchConfig |
| mcp | `get => createMcpService(get.pick('coreMcp','secretStore'))` | coreMcp, secretStore |
| ◆ skills | `get => createSkillsService({skills: get('coreSkills'), vfs: get('vfs'), vfsIo: get('vfsIo')(), vfsIoRepo: get('vfsIoRepo'), projects: get('projects')})` | 行体内经 `get` 现取条目。vfsIo 求值一实例（对齐现状 service-factory.ts:38）：impl :39 `deps.vfsIo.import(req)`（core import 通道保留）、:42 W1 过渡 `{io: deps.vfsIo, …}`、W4 随 §6.2 收拢改 `deps.vfsIoRepo.exportBytes({...})` |
| notifications | `() => AgentFinishedNotification` | 无（模块单例直露，service-set.port.ts:37 注释口径不变） |
| agentActivity | `() => agentActivity` | 无 |
| chatMessages | `get => createMessagesService(get.pick('messages','abortRegistry','manualCompaction','coreMcp','sessionStreamUnitManager'))` | 同左 |
| chatSessionsApi | `get => createSessionsApi(get.pick('sessions','state','agentRegistry','coreProviders','providerModels'))` | 同左（loadAgentMeta 链：sessions-api.service.ts:18 `ChatAgentMeta.load(runtime,…)`；chat-agent-meta.ts:56,:61,:66,:93；修法 = ChatAgentMeta.load 签名窄化为收 `{sessions, agentRegistry, state, providers, providerModels}`，服务方法体转接 `{providers: deps.coreProviders, …}`——**撞名键转接，进 §14.9 核销清单**；draft 三薄委托见 §7.2） |
| annotateDraft | `() => AnnotateDraftService` | 无 |
| chatPromptTokens | `get => createChatPromptTokens(get.pick('tokenCounters','sessions','providerModels','sessionKkv','abortRegistry','messages','state','sessionPromptInput','agentRegistry'))` | 同左（实现使用点 chat-prompt-tokens.service.ts:62,110,:312,132,150,160,196,241,252,290,302,**:33 import 与 :90/:307 的 SessionPromptInputService.build**；abortRegistry 兼供 §7.2 的 isAgentRunInFlight 薄委托；**primeModelHint 薄委托承接界面预热**，§7.2/§7.3；**pick 第 9 个 agentRegistry 供 primeModelHint 薄委托的 agent pin 回退链——v10 漏盘，负责人裁决 A 补入，以 registry.ts 行表为准**） |
| promptUpgrade | 同文件同族，`get.pick(同 chatPromptTokens)` | 同上（:402 起；UpgradeRequest.runtime 字段（chat-prompt-tokens.port.ts:37）随方法去 runtime 退役） |
| chatTranscriptEngine | `get => createChatTranscriptEngine(get.pick('uiPref'))` | uiPref（read() 去掉 appUi 形参） |
| manualCompaction | `get => createManualCompaction(get.pick('abortRegistry','compactionConditionEvaluator','sessionKkv','messages'))` | 同左（manual-compaction.service.ts:33,43,55） |
| messageRollback | `get => createMessageRollback(get.pick('sessionFs','messageCheckpoint'))` | 同左（message-rollback.service.ts:9；messageCheckpoint 供 §7.2 回滚失败分流三查询） |
| promptPreview | `get => createPromptPreview(get.pick('coreSkills','sessions','preferences','savedModelRepo','providerRepo','state','agentRegistry','sessionPromptInput'))` | 同左（prompt-preview.service.ts:32,52,55,69-74） |
| sessionPromptInput | `get => createSessionPromptInput(get.pick('messages','workplace','vfs','sessionKkv','coreSkills','state','agentRegistry','sessions'))` | 同左（session-prompt-input.service.ts:32,44,49-50,56,70,79） |
| ◆ sessionLifecycle | `get => createSessionLifecycle({...get.pick('sessionRepo','sessions','notifications'), forgetSession: id => get('sessionStreamUnitManager').forgetSession(id)})` | 同左。SessionEvictContext 组装收行；**notifications 裁决 5 改 deps**：session-lifecycle.service.ts:71 的 `AgentFinishedNotification.stopKeepAliveService` 直引改 `deps.notifications.stopKeepAliveService`（**impl 内其余 7 个使用点 :426/:431/:1505/:1512/:1559/:1564/:1816 属 manager 行**，见 §5.2 manager 行） |
| ◆ chatSessions | `get => createSessionsService({...get.pick('sessionRepo'), activeSessionIds: () => get('sessionStreamUnitManager').activeSessionIds(), interruptedSessionIds: () => get('sessionStreamUnitManager').interruptedSessionIds(), subscribe: listener => get('sessionStreamUnitManager').subscribe(listener), stop: key => get('sessionStreamUnitManager').stop(key), evict: (targetSessionId, targetProjectId) => get('sessionLifecycle').evict(targetSessionId, targetProjectId)})` | **deps 六成员 = sessions.service.ts:22,39,52,56-58 实测消费面**；闭包成员在调用时 get（懒），spread 的 sessionRepo 是构造期绑定。**工厂体私有装配改直用 deps.sessionRepo**（sessions.service.ts:22 `RepositoryFactory.session(deps.sessions)` 随 deps 改造退役，同 chatProjects 行口径） |
| ◆ chatProjects | `get => createProjectsService({...get.pick('projectRepo','projects'), forgetSession: id => get('sessionStreamUnitManager').forgetSession(id)})` | projects.service.ts:**:20** 工厂、**:21** 私有装配行改直用 deps.projectRepo（ProjectsServiceDeps 改 {projectRepo, projects, forgetSession}——v9 写 :25-31 偏 4 行已订正）；projects 供 §7.2 useChatTabScope:513,525 薄委托 |
| projectComposerStatus | `() => ProjectComposerStatusService` | 无 |
| scope | `get => createScopeService(get.pick('state','projects','sessions'))` | 同左（scope.service.ts:36-100 的 runtime 使用点） |
| vfsApi | `get => createVfsRepositoryApi(get.pick('vfsRepo','vfsIoRepo'))` | 同左（§6.2 收拢后 vfs-repository.service.ts:**:19**,:30,:35 的实参进仓储行懒 deps——首处 :19，v9 写 :20 偏一行已订正；vfsRepo/vfsIoRepo 两行的真化随 W4） |
| vfsEntries | `get => createVfsEntryManager(get.pick('vfs','workplace','vfsRepo','userVfsTurnManager','userVfsTurn'))` | 同左。vfs-entry.service.ts:**:31** 由 deps.userVfsTurn 供；**workplace 可空语义见 §5.2 行注** |
| vfsList | `get => createVfsListManager(get.pick('vfs','workplace'))` | 同左（reloadRows 的 workplace 可空语义同上） |
| userVfsTurnManager | `get => createUserVfsTurnManager(get.pick('userVfsTurn','projectComposerStatus','vfs'))` | 同左（user-vfs-turn.service.ts:47,54,61,71；vfs 供 :66-71） |
| workplaceBlock | `get => createWorkplaceBlock(get.pick('sessionKkv','projectComposerStatus'))` | 同左（workplace-block.port.ts:17；**行真化随 W3**——useChatTabController 的清零在 W3，见 §12） |
| dbBackup | `get => createDbBackupService(get.pick('conn','abortRegistry','fileIoRepo','documentIoRepo'))` | 同左（db-backup.port.ts:11-14；内部 7 处 Repositories.get() @ db-backup.service.ts:56,88,100,187,196,242,278 改 deps） |
| yamlDocumentManager | `get => createYamlDocumentManager(get.pick('documentIoRepo','fileIoRepo'))` | 同左（yaml-document.manager.ts:28,31,51,67；消费方 agents.service.ts:16、smart-sort-rule.service.ts:8） |
| files | `get => createFilesService(get.pick('vfs','workplace','sessions','userVfsTurnManager','vfsIoRepo'))` | 同左（files.service.ts:18,31,47,70,75 ✓） |
| fileHistory | `get => createFileHistoryService(get.pick('conn'))` | conn（file-history.service.ts:19,:29） |
| vfsMarkdownPreview | `get => createVfsMarkdownPreview(get.pick('uiPref'))` | uiPref（read() 去掉 appUi 形参） |
| agentTurn | **C1-C6 不进 ServiceRows**（行表只声明工厂就绪的行，core 工厂化在 C7）；**C7 真化行体**：`get => createTurnServiceLazy(get)`——registry 私有 helper，Object.defineProperty 造 getter 对象，键名照 core 的 AgentTurnRuntimePort（撞名键显式映射 skills←coreSkills、mcp←coreMcp），整体懒解析；必需成员经 satisfies 字面量防漏键。**工厂名统一为 `AgentServiceFactory.createTurnService`**（agent-service-factory.ts:36）。不能直接 pick('coreSkills','coreMcp')：core 端口成员名是 `skills?/mcp?`（run-agent-turn.service.ts:148,:173，缺省 = 无技能工具/无 MCP，:339/:422 空安全分支），键名错配编译器查不到、运行时静默降级 |
| agentRun | **C7 最终行体**：`get => createAgentRunService(get.pick('agentTurn'))`——薄包装只收 agentTurn 行实例（deps = `{readonly agentTurn: AgentTurnService}` @ agent-run.port.ts:19；onRunFailed 日志增强在 mobile impl，**impl 在 run 方法体读 `deps.agentTurn`，构造期不攥实例**）。C3 中间态 `get => createAgentRunService(lazySlice(get))`（deps = AgentTurnRuntimePort 全套形状、撞名键映射 skills←coreSkills/mcp←coreMcp、satisfies 防漏键）随 W7「agentRun 行简化」退役（§5.2 AgentRunService 行「C7 起 deps 简化为 pick('agentTurn')」），lazySlice 载体归 agentTurn 行专用；`run(runtime, scope, userContent, options)` 签名同步瘦身为 `run(scope, userContent, options)`，impl `createAgentRunService(deps: AgentRunServiceDeps)`（**裁决 4 清零实现类引用后该端口成员为端口/接口类型**）。**生产消费方唯一**：chat/impl/session-stream-unit-manager.service.ts:110（import）与 :280（`const defaultTurn = AgentRunService.run as RunAgentTurnFn`）；hooks/screens 零引用（本会话 grep 实测） |

**仓储行（8，最终态）：**

| 行名 | 行体 | 声明的依赖 |
|---|---|---|
| ◆ uiPref | `get => UiPrefRepository.create(get('kkv'))` | kkv（每代新 store：今天 app-entry.ts:88） |
| appearancePref | `get => createAppearancePrefRepository(get.pick('uiPref'))` | uiPref（方法去 store 形参） |
| ◆ projectRepo | `get => createProjectRepository(get.pick('projects','sessions'))` | projects, sessions（**两仓储工厂的 deps 对象化随 W5**：project.repository.ts:14 `createProjectRepository(projects, sessions)`、session.repository.ts:9 `createSessionRepository(sessions)` 改 `(deps: {projects, sessions})`/`(deps: {sessions})`——消费方仅 registry 行体两处，改动极小；行体 W1-C4 过渡期用现位置签名 get 现取，W5 同批换 pick） |
| ◆ sessionRepo | `get => createSessionRepository(get.pick('sessions'))` | sessions（同上） |
| vfsRepo | `get => createVfsRepository(get.pick('vfs','sessionKkv','workplace'))` | vfs（工厂）, sessionKkv, workplace（工厂）（vfs.repository.ts:27,37,48,59-64 形参收拢） |
| vfsIoRepo | `get => createVfsIoRepository(get.pick('vfsIo'))` | vfsIo（工厂）（io 形参收拢；**行真化随 W4**） |
| documentIoRepo | `() => DocumentIo` | 无 |
| fileIoRepo | `() => RnFileIo` | 无 |

> 命名冲突检查：49 行 + 35 条目共 84 名字，两两不同。

> **行表制作纪律（八轮审查教训收口）**：① pick 名单 = impl 使用点全集且与其他节收拢决议同步；② **行工厂纯装配、零副作用、不抛——硬规则**，配可执行核对（§3.4）；③ `tsc --noEmit` 自校验当前已声明行；④ impl 使用点 grep 必跑（少列/错型 tsc 红、**多列只有 grep 兜**——§3.3 第 3 条）；⑤ 行依赖关系入图查环（W0 自校验脚本附带，检测载体见 §3.4）。

### 3.3 get 与懒解析 deps 的签名与实现、中间态

**registry.ts / service-set.port.ts 的骨架代码同 v6**（`git show HEAD:docs/Iterations/service-composition/spec.md` 的 §3.3——entries/cache/creating 三表、`pick` 的 defineProperty getter、getEntry 的 creating 防重入、install 的 RENAMED 改名、rowMap 字符串索引；**v10 先行提交，v6 即 git HEAD 可取**；行体一律以本版 §3.2 行表为准，v6 的过渡行体示例已被本版取代）。要点重述：

- `ServiceRows`/`rows` 只声明当前批次工厂已就绪的行，随批扩充到最终态。
- `ServiceAccessor.pick(...names)` 返回 defineProperty getter 对象（懒解析主通道）；`ServiceAccessor.get(name)` 供行体现取（组装侧）。
- getEntry：entries → cache → creating 防重入（构造期互读/自读抛 AssertionError）→ rows 查行。
- `install(runtime: MobileRuntimeCore)` 整体替换条目 + 清行缓存 + RENAMED 改名；`register` 补登 manager。

**C1 首批 24 行点名清单（W0 工单直接照此圈行与写行体，无需查其他节）**：

| 行名 | C1 行体（全部「现成员名 + get 现取」中间态；W1-W4 换最终态 pick） |
|---|---|
| appearance | `get => createAppearanceService({store: get('uiPref')})` |
| chatConfig | `get => createChatConfigService({preferences: get('preferences'), compaction: get('compactionConditions'), store: get('uiPref')})` |
| updates | `get => createUpdatesService({store: get('uiPref')})` |
| storage | `get => createStorageService({conn: get('conn'), abortRegistry: get('abortRegistry'), kkv: get('kkv'), secretStore: get('secretStore')})`（现 deps；不含 W1 才加入的 dbBackup/fileIoRepo/documentIoRepo） |
| agents | `get => createAgentsService({registry: get('agentRegistry'), state: get('state'), sessions: get('sessions'), providers: get('coreProviders'), providerModels: get('providerModels')})`（现 deps；不含 yamlDocumentManager） |
| cloudSync | `get => createCloudSyncService({conn: get('conn'), abortRegistry: get('abortRegistry'), kkv: get('kkv'), secretStore: get('secretStore')})`（现 deps；不含 dbBackup） |
| usageStats | `get => createUsageStatsService({usageStats: get('coreUsageStats')})` |
| smartSortRule | `get => createSmartSortRuleService({rule: get('coreSmartSortRule')})`（现 deps；不含 yamlDocumentManager） |
| providers | `get => createProvidersService({providers: get('coreProviders'), providerModels: get('providerModels'), state: get('state'), savedModelRepo: get('savedModelRepo'), sessions: get('sessions')})` |
| search | `get => createSearchService({store: get('searchConfig')})` |
| mcp | `get => createMcpService({mcp: get('coreMcp'), secretStore: get('secretStore')})` |
| skills | `get => createSkillsService({skills: get('coreSkills'), vfs: get('vfs'), vfsIo: get('vfsIo')(), projects: get('projects')})`（现 deps；不含 W4 才加入的 vfsIoRepo） |
| notifications / agentActivity | 常量行：`() => AgentFinishedNotification` / `() => agentActivity` |
| dbBackup | `get => createDbBackupService({conn: get('conn'), abortRegistry: get('abortRegistry')})`（**现工厂现签名 @ db-backup.port.ts:11-14 提前登记**；内部 7 处 Repositories.get() 在 C1-C3 双轨期走旧 Repositories holder，W1 改 deps） |
| yamlDocumentManager | `yamlDocumentManager: () => YamlDocumentManager`（**静态对象直包**；W1 工厂化后换形态 3） |
| uiPref | `get => UiPrefRepository.create(get('kkv'))` |
| projectRepo / sessionRepo | `get => createProjectRepository(get('projects'), get('sessions'))` / `get => createSessionRepository(get('sessions'))`（现位置签名 get 现取） |
| vfsRepo / vfsIoRepo / documentIoRepo / fileIoRepo / appearancePref | 静态对象直包（appearancePref 现为静态对象；W1 fold 后换工厂行） |

- 合计 **12 形态 3 + 2 常量 + 8 仓储 = 24 行**（含 dbBackup 现签名行与 yamlDocumentManager 直包行——v8 的 22 行漏这两行的批次归属已补；storage/agents/cloudSync/smartSortRule 四行 C1 用现成员名、W1 换最终态 pick，§3.2 的最终态行体以「W1 后」为准）。

**薄壳三段式（旧三 holder 的退役路径；§16.2-1 待确认）**：

- **C1 双轨**：`services.ts`/`runtime-holder.ts` 原样保留，app-entry 同时调 `Services.install(rt)` + `Services.register(manager)` + 旧三件。**C1 的新取件只切 StartupCleanup 链两件**（app-entry.ts:105 改 `StartupCleanupManager.run(Services.get('sessionRepo'), ui, Services.get('fileIoRepo'))`）；scope/ui 的取件随各自域批次切换（ui 随 C2、scope 随 C3）。registry 行在 C1 的消费方仅 StartupCleanup 两件。
- **C2 转发**：W1 后 `service-factory.ts` 改为从 registry 行取值组装——旧 `Services.get()` 空参返回的 ServiceSet 成员 = 行实例（单一实例源）。ui 取件随本批切换。
- **C3 scope 取件切换**；**C4 末删** `runtime-holder.ts`（对表：13 个生产 import 文件 = W0 清 app-entry 1、W2 清 5（useChatTabMessageActions/useChatComposerController/messages/sessions-api/prompt-preview）、W3 清 2（useChatTabController/useChatTabScope）、W4 清 5（useVfsEntryActions/useVfsDirNavigation/files/vfs-repository/file-history）——全清是删除前提）与 `services.ts`/`service-factory.ts`（界面 201 处改写完、41 mock + 33 域 impl mock 迁移完）。GONE_PATHS/DEAD_PATH_TOKENS/规则十一①随 **C4 末**。
- 薄壳实现**不用 Proxy**（Hermes 顾虑）。

**构造期绑定行清单（判定标准：行体内 spread `get.pick(...)` 或 `get(...)` 直接赋值；懒载体不算）**：**skills、uiPref、projectRepo、sessionRepo、chatSessions、chatProjects、sessionLifecycle 共 7 行**（§3.2 ◆ 标记与本清单一致——v9 漏标 sessionLifecycle 已补）。换代通道 = install 清行缓存。**行体内 get/spread-pick 一律允许，逐行登记**。

**hook 换代纪律（使用侧配套，§16.2-19 待确认）**：hook/界面层的 `Services.get(...)` 结果**不得缓存进 useMemo/useRef/模块变量——render body 或事件回调内现取**。落在 §7.2 着落原则与规则十一③说明；review 把关。

**类型安全的保证（两形态差异写明）**：① 名字拼错编译不过（K 约束）；② 行返回类型由映射类型锁定；③ `pick` 赋给 `createXxx(deps: XxxDeps)`——**少列成员或成员类型不匹配是编译错误；多列成员不报错**（excess property check 只对字面量生效，pick 返回的是变量）——多列靠行表纪律④ grep 兜底。④ **编译器查不到、必须人工核对三处（§14.9 核销清单）**：agentTurn 行的 lazySlice 载体（必需成员 satisfies 防呆）+ skills 行撞名键映射 + chatSessionsApi 服务体 providers 改名转接（agentRun 行 C7 起薄包装收 `pick('agentTurn')`，无载体形态）。

**懒解析的引擎可行性证据（决定 4）**：机制只有 ES5 的 `Object.defineProperty` getter 与对象字面量 getter——本仓 Hermes 已启用（`apps/mobile/android/app/build.gradle:212-213`），对象字面量 getter 已有上机先例（`scope-key-cache.ts:47,91`、`repositories.ts:15,19`），TS 目标 ESNext（`apps/mobile/tsconfig.json:7`）；没用 Proxy、没用装饰器/反射（决定 1）。core 侧：tsconfig.base.json:3 `target ES2022`——字段初始化器引用参数属性会 TS2729，B 组 ops 写法必须「字段只声明类型 + 构造体内赋值」（§8.2）。

**两个取用通道的分工**：`pick` 给 impl 方法体（懒，主通道）；`get`/spread-pick 允许出现在**行体内**（组装侧，逐行登记进构造期绑定清单）与组装根 app-entry。**impl 文件里的 `Services.get(`（代码语句）由规则十二④拦**（语句级抽取，注释不误伤）。

### 3.4 行工厂硬规则与可执行核对（裁决 8）

**硬规则**：所有行工厂必须**纯装配、零副作用、不抛**——**构造体直接语句**只允许：建闭包、建普通对象/Map/Set 字段、读取 deps 的一次性私有装配（§2.3）；不允许：`throw`、`register(`/`subscribe(`/`addEventListener(`/`setTimeout(`/`setInterval(`、IO、对连接类条目（conn/kkv/sessionKkv）的长生命周期捕获。**抽取口径**：只查工厂体的直接语句（建闭包/建对象/一次性装配）；**返回对象字面量成员的闭包体不算**（方法调用期才执行的合法副作用，如 mcp.service.ts:144 的 `Linking.addEventListener` 与 chat-prompt-tokens.service.ts:502 的 `setTimeout` 都在方法闭包内）。

**可执行核对（双保险，W0 交付、此后每次行表变更随跑）**：
1. **registry-rows 测试**（`apps/mobile/__tests__/registry-rows.test.ts`）：遍历 rows 表逐行调用工厂，**两档**——(a) stub accessor 档（pick/get 返回惰性哨兵对象）：断言「不抛」且「返回非空普通对象」；(b) **真 accessor + stub 条目表档**：临时安装一份 stub 条目表（每个被引用条目给哨兵值），经真 getEntry 链路走构造期绑定行的 get/spread——**构造期互读/自读的环在此红**（creating 防重入抛 AssertionError），覆盖纪律⑤的环检测。**可见性方案**：registry.ts 导出测试专用的行清单访问函数 `__rowEntries(): Array<[name, RowFactory]>` 与 `__callRow(name, accessor)`（生产零消费，nm-style keep 注释登记）——不直接 export rows 本体（避免 TEST_ONLY 公开面）；(a) 档经 `__callRow(name, stubAccessor)` 逐行调用。
2. **构造体 grep**（随行表纪律自校验脚本）：对 rows 涉及的全部 impl 工厂函数抽取**构造体直接语句**（§3.4 抽取口径），断言不含 `throw`/`register(`/`subscribe(`/`addEventListener(`/`setTimeout(`/`setInterval(`——副作用符号清零（含定时器双形态）。

**失败呈现的事实**：硬规则执行下行工厂不抛，「渲染中途崩溃」路径不可达；若违规抛错，按违规处理（非可接受行为），不作为可接受行为描述、不引入兜底预热机制。

---

## 4. 运行时重建：条目替换、缓存清理、旧对象释放

### 4.1 替换与清理（决定 2「运行时重建后自动换新」）

- **底层条目替换**：`Services.install(rt)` 对 `entries` 整体 clear + 重灌（单线程同步，无窗口），撞名的 5 个成员经 `RENAMED` 改名登记；manager 由 `Services.register` 补登。下一次任何 `deps.X` / `Services.get('X')` 读到的就是新代连接与新 core 服务。
- **行缓存清理**：`cache.clear()`。构造期绑定行（§3.3 清单）的换代通道就是本条；hook 侧配套纪律见 §3.3。
- **deps 懒解析是兜底**：对懒载体/纯 pick 行，即使行实例在换代后仍被闭包持有，方法体里的 `deps.X` 也会拿到新条目。构造期绑定行无此兜底（攥本代快照），依赖行缓存清空；其代价已并入 §1.3.3 混代语义（事实说明）。

### 4.2 重建流程逐段（app-entry.ts 目标顺序；**裁决 2：上一份 runtime 由 bootstrap 自管，界面壳不持有**；**批次过渡形态见各步 ★ 注——previous 形参与 AppHandle.runtime 字段保留至 W3**）

```
 0. bootstrap 模块级保管：`let currentRuntime: MobileNovelMasterRuntime | undefined` 与代次计数
    `let generation = 0`、listener 表（对界面的订阅接口 onGenerationChange，见 §7.3——
    界面本期重挂走 generation state 通道，listener 供 React 外消费方预留，keep-public 登记）。
 1. rebuild 分支（bootToken > 0）：★拆卸来源改模块级 currentRuntime（W0 落地）；
    StartMobileAppParams.previous 形参保留至 W3（W3 界面壳九处改完后删形参——
    过渡期界面仍传 previous，bootstrap 优先用模块变量、忽略入参，行为不变）：
    currentRuntime?.sessionStreamUnitManager.dispose() → mcp.connectionManager.closeAll()
    → MobileDb.closeMobileConnection()                                  （原 app-entry.ts:54-65 逻辑原样）
 2. rt = MobileRuntimeFactory.create()                                   （:66 原样）
 3. Services.install(rt)                        ← 拆条目登记 + 清行缓存
 4. runtime = Object.assign(rt, {sessionStreamUnitManager: new SessionStreamUnitManager({
        eventBus: rt.eventBus, abortRegistry: rt.abortRegistry, sessions: rt.sessions,
        projects: rt.projects, messages: rt.messages,
        sessionKkv: rt.sessionKkv,                                       // 生产必传（末值速率落库/读回，port:205-210 注释；? 保留给测试面）
        runAgentTurn: Services.get('agentRun').run,                      // 接芯：C3 落地
        runStateService: createSessionRunStateService({conn: rt.conn}),  // C7 随单 conn 族改目标签名
        notifications: Services.get('notifications'),                    // 裁决 5：notifications 改 deps
        tokenEstimatorFactory: sessionId => StreamTokenEstimator.createForSession(
            {sessions: rt.sessions, agentRegistry: rt.agentRegistry, providerModels: rt.providerModels},
            sessionId),                                                  // 裁决 5：estimator 声明式成员（消费面 stream-token-estimator.ts:88/:95/:102）
    })})                                                                  // 原 :74-83 的 params.runtime 形态退役
 5. Services.register('sessionStreamUnitManager', runtime.sessionStreamUnitManager)   ← 条目补登
 6. currentRuntime = runtime;                                            // bootstrap 自管（裁决 2）
    loaded = Services.get('scope').load()                               ← 原 :84（C3 起走 scope 行；C1-C2 保持 MobileScope.load(currentRuntime)）
 7. ui = Services.get('uiPref'); epoch = ui.syncAppVersionForRichRender(mobilePackage.version)
    ← 原 :88-89（C2 随 uiPref fold 切单参新形态；C1 保持旧形态）
 8. isCancelled 收尾分支                                （:93-100 原样）
 9. StartupCleanupManager.run(Services.get('sessionRepo'), ui, Services.get('fileIoRepo'))   ← 原 :105（C1 即切）
10. generation += 1；通知 listener 表                                     ← 对界面的代次与订阅接口（裁决 2）
    return Result.ok({appUi: ui, richRenderEpoch: epoch.value, scope: loaded.value, generation,
        runtime})   // ★C1-C2 过渡期续传 runtime 字段（novel-master-context 未迁移使用点的值来源）；
                    // C3 界面壳九处改完（§7.3）后删 runtime 字段（裁决 2 落地完成）
```

**manager 接芯三件套（C3，与 W3 对齐）+ agent-run 签名瘦身同批**：
- `SessionStreamUnitManagerParams.runAgentTurn` 可选改必填（port:330）；`RunAgentTurnFn` 首参 runtime 删除（port:214-220）；impl :110/:280 删 + runAgentTurnFn 调用点实参瘦身；
- **agent-run.port.ts:26 与 agent-run.service.ts:16 的 `run(runtime, scope, …)` 同批瘦身为 `run(scope, userContent, options)`**（§3.2 agentRun 行）——规则十三 C6 全开时 agents 域不再带 MobileNovelMasterRuntime；
- UI 消费取 manager 的通道定案：只走 `Services.get('chatMessages').streamUnits()`（messages.service.ts:24），不开 UI 直取 `sessionStreamUnitManager` 条目的口——规则十一③白名单定案为 `messageTranscriptEffects` 一条（§9.1）。

### 4.3 旧对象释放与跨代存活单例

- **释放动作不变**（app-entry.ts:54-65 逻辑）；旧行实例与旧条目值由 GC 回收。
- **跨代存活的模块级单例**（W2/W3 论证依据）：agentActivity（app-entry.ts:59 注释）、AgentFinishedNotification 四槽（agent-finished-notification.manager.ts:32-84）、core annotateDraftService、copyLocks（projects.service.ts:14、sessions.service.ts:15）、pendingAuthorization（mcp.service.ts:34）、syncBusy（cloud-sync-coordinator.ts:49）、maintenanceBusy、requestFnCache（mcp-runtime.service.ts:61）、promptUsage（chat-prompt-tokens.service.ts:40）、**preciseUpgrade 槽族五件**（:344/:367/:372/:378/:387 区域——sessionRefreshGen :234-235 使用）、turnService（agent-run.service.ts:9 随行装配退役）。
- **resumeSlot 收进实例（裁决 5）**：session-copy-machine.manager.ts:38 模块级槽改为 `DefaultSessionManager` 构造体持有的实例闭包槽——跨代不互拦的语义变化见 §1.3.5。
- **cloud-sync 的手工重绑删除**：cloud-sync-coordinator.ts:379,395,428 的 `createCloudSyncConfigStore({...deps, kkv: (await onRebootstrap()).kkv})` 删除——**`Rebootstrap` 类型（cloud-sync-transfer.ts:27）改 `() => Promise<unknown>`**（现 `() => Promise<{kkv: KkvService}>`；**不能改 `() => Promise<void>`——`() => Promise<number>` 对 `() => Promise<void>` 是 TS2345 编译错误（审查员 tsc 实测），`unknown` 才协变兼容 retryAndWait 的 `Promise<number>`**），`onRebootstrap` 只表达「重建完成」，kkv 与其余成员经 deps 懒解析在重建后自动为新（裁决 2/6）；db-backup 的 onRebootstrap 本就是 `() => void`（db-backup.port.ts:41）不动，**其唯一生产调用方是 StorageConfigScreen.tsx:202（传 context 的 retry，无 runtime 依赖，零改动）**——v6 误写「novel-master-context 的传参随 §7.3 改」已订正；CloudSyncProgressScreen.tsx:**:132-134** 的「必须用重建出来的新 runtime 记账」注释随重绑删除过时，W2/C3 批同步更新（§14.7）。

---

## 5. 手机端逐域改造清单（每服务一行）

### 5.1 注册表内 14 成员

| 服务 | 现状形态 | 目标形态 | 调用点改动 |
|---|---|---|---|
| appearance | 工厂 @ appearance.service.ts:26 ✓；构造期解构（:27）；**模块级 persist helper 读 Repositories（签名 :15、:16 是 write 实参、:30 才是 read——第 7 轮审查员的 :14 为空行，本会话 sed :13-17 实读定分晓）** | 工厂不变；deps {store}→{appearancePref}；解构删除；**persist 挪进工厂体闭包**（捕获 deps，调用时懒取）；:30 改 `deps.appearancePref.read()`；**fold 联动六处**：:38/:41/:44/:47/:50-52 的 `pref.writeXxx(store, …)` 去 store 实参（appearancePref fold，§6.1） | ThemeProvider.tsx:31,67,73,78,89 ✓、ThemePickerScreen 等 |
| chatConfig | 工厂 @ chat-config.service.ts:14 ✓；构造期解构（:15 ✓） | deps 改名 {preferences, compactionConditions, uiPref}；解构删除；readBool/writeBool 改 `deps.uiPref.readBoolPref(key, fallback)` | ChatConfigScreen（5 处）、novel-master-context.tsx:219,252 |
| updates | 工厂 @ updates.service.ts:21；工厂体取 `Repositories.get().uiPref`（:23 ✓） | 工厂体取值删除；方法体现取 | AboutScreen（9 处）、useAutoUpdateCheck.ts:41,53 |
| storage | 工厂 @ storage.service.ts:29 ✓；内部构造 dbBackup（:88）；:33 fileIo；LogExport 静态成员（:23,94） | deps = pick('conn','abortRegistry','dbBackup','fileIoRepo','documentIoRepo')（kkv/secretStore 死依赖删除——storage.port.ts:**:13-14** 声明，v9 写 :14-15 偏一行已订正）；LogExport 改工厂 createLogExport(deps) | StorageConfigScreen（8 处） |
| agents | 工厂 @ agents.service.ts:21 ✓；构造期解构（:22 ✓） | deps 改名 + yamlDocumentManager；解构删除 | AgentList/AgentEditorForm/AgentPickerModal/AgentsSettingsScreen |
| cloudSync | 工厂 @ cloud-sync.service.ts:14 ✓；flow 构造期攥 conn/kkv | 工厂不变；deps 加 dbBackup；重绑收敛（§4.3 + §1.3.3） | CloudSyncConfigScreen（6）、CloudSyncProgressScreen（6）、CloudSyncStorageScreen（3） |
| usageStats | 工厂 @ usage-stats.service.ts:10；构造期取值（:11 ✓） | deps {usageStats}→{coreUsageStats}；解构删除 | TokenUsageStatsScreen（5）、MetricDetailSheet（2） |
| smartSortRule | 工厂 @ smart-sort-rule.service.ts:15 ✓ | deps {rule}→{coreSmartSortRule} + yamlDocumentManager（:8） | SmartSortRulesScreen（9）、SmartSortRuleEditorScreen（3） |
| providers | 工厂 @ providers.service.ts:11 ✓ | deps {providers}→{coreProviders} | ProvidersScreen 等 6 屏 |
| search | 工厂 @ search.service.ts:12 ✓ | deps {store}→{searchConfig} | SearchEngineDetailScreen（9）、SearchEnginesScreen（3） |
| mcp | 工厂 @ mcp.service.ts:38 ✓ | deps {mcp}→{coreMcp}；pendingAuthorization 槽原样 | McpServerDetailScreen（10）、McpServersScreen（2）、novel-master-context.tsx:**:273**（oauth listen，v9 写 :272 偏一行已订正） |
| skills | 工厂 @ skills.service.ts:11 ✓；:39/:42 ✓ | deps {skills, vfs, vfsIo（求值）, vfsIoRepo, projects}；:39 改 `deps.vfsIo.import(req)`；:42 W1 过渡带 io、W4 收拢后改 deps.vfsIoRepo | SkillFormScreen（11）等 5 屏 |
| notifications | manager 单例直露（service-factory.ts:39） | 行 `() => AgentFinishedNotification`；**lib/service 直引点改 deps（裁决 5）**：session-lifecycle.service.ts:71、session-stream-unit-manager.service.ts:112 改 params.notifications（impl 内其余 7 使用点 :426/:431/:1505/:1512/:1559/:1564/:1816 同改） | novel-master-context.tsx:257、**ProfileTabScreen.tsx:73/:78/:131/:162**（4 处空参 get 改 `Services.get('notifications')`） |
| agentActivity | manager 单例直露（service-factory.ts:40） | 行 `() => agentActivity` | SessionDetailScreen、ChatTabProvider 等 |

### 5.2 注册表外（本次全部入表）

| 服务 | 现状形态 | 目标形态 | 调用点改动 |
|---|---|---|---|
| MessagesService | 静态对象，RuntimeHolder 7 处（messages.service.ts:17-25 ✓） | 工厂 + 行 chatMessages；streamUnits() 返回 deps.sessionStreamUnitManager | ChatTabScreen:25、SessionDetailScreen:25、SubagentSessionScreen:42、ChatStreamMetricsBarLive:**:23**（v9 写 :22 偏一行已订正）、ChatTabProvider:59、useChatComposerController:48、useChatTabController:17、useChatTabMessageActions:24 |
| SessionsApi | 静态对象，RuntimeHolder 5 处（sessions-api.service.ts:14-20 ✓） | 工厂 + 行 chatSessionsApi；ChatAgentMeta.load 签名窄化（chat-agent-meta.ts:56；**core C-4 族裁决 5 同批**）；draft 三薄委托（§7.2） | novel-master-context.tsx:13、ChatTabScreen:26、SessionDetailScreen:26 |
| AnnotateDraftService | 静态对象包 core 单例（annotate-draft.service.ts:16） | 字面量保留 + 行 annotateDraft | FileMarkdownPreview:15、useChatComposerController:47、useChatTabMessageActions:18 |
| ChatPromptTokenLabel + PreciseUpgrade | 静态对象，runtime 首参（chat-prompt-tokens.service.ts:62-290 ✓，:312 第二处 sessions）；**UpgradeRequest.runtime 字段（chat-prompt-tokens.port.ts:37）随方法去 runtime 退役**（preciseUpgrade 调用链的 runtime 来源改 deps） | 工厂 + 两行；方法与字段去 runtime；端口加 isAgentRunInFlight/primeModelHint 薄委托（§7.2/§7.3） | useChatTabScope.ts:16 |
| ChatTranscriptEngine | 静态对象，uiPref.readEnumPref(appUi,…)（chat-transcript-engine.service.ts:47 ✓） | 工厂 + 行 chatTranscriptEngine；read() 去形参 | ChatTabProvider.tsx:58 |
| ManualCompactionService | 静态对象，run(runtime, scope, hooks)（manual-compaction.service.ts:33-72 ✓） | 工厂 + 行 manualCompaction；run(scope, hooks) | messages.service.ts:10,23 |
| MessageRollbackService | 静态对象单行薄委托（message-rollback.service.ts:9 ✓） | 工厂 + 行 messageRollback（deps 加 messageCheckpoint）；rollback(scope, messageId, options) | useChatTabMessageActions.ts:23 |
| PromptPreviewService | 静态对象，RuntimeHolder（prompt-preview.service.ts:32,52,55,69-74 ✓） | 工厂 + 行 promptPreview | RealPromptScreen.tsx:21 |
| SessionPromptInputService | 静态对象，build(runtime, scope, …)（session-prompt-input.service.ts:32,44-79 ✓） | 工厂 + 行 sessionPromptInput；build(scope, definition?, options?) | prompt-preview.service.ts:14、**chat-prompt-tokens.service.ts:33（import）/:90/:307（build 调用）**——v8 写 :30 单点已按实测补全 |
| SessionLifecycleManager | 静态对象，repo/evict 形参注入（session-lifecycle.service.ts:33,51,67）；:71 直引 AgentFinishedNotification | 工厂 + 行 sessionLifecycle（**deps 加 notifications，裁决 5**；ctx 组装收行） | sessions.service.ts:9、useChatTabScope.ts:27 |
| SessionsService | 工厂，hook 内 useMemo 装配（useChatTabScope.ts:110-122 ✓）；工厂体私有装配 repo（sessions.service.ts:22 ✓） | 行 chatSessions（§3.2）；**工厂体私有装配改直用 deps.sessionRepo** | useChatTabScope.ts:30,111 |
| **SessionStreamUnitManager（class）——裁决 3：不豁免** | 组装根构造 + 挂 runtime（app-entry.ts:74-83 ✓）；**params.runtime 收窄切片（port:328-331）+ SessionStreamManagerRuntime = Pick<MobileNovelMasterRuntime,…>（port:205）+ port:23 import type（✓ 实读三处）**；**impl this.runtime 17 处消费点（✓ 实读枚举）**：:278 构造赋值、:296 eventBus、:441/:1114/:1300/:1304 abortRegistry、:629/:1440 sessionKkv、:901/:952/:1136/:1323/:1354 messages、:1182 `runAgentTurnFn(this.runtime, …)`、:1519/:1553 sessions、:1532 projects；:110 直引 AgentRunService、:112 直引 AgentFinishedNotification（**impl 内其余 7 个使用点 :426/:431/:1505/:1512/:1559/:1564/:1816 同改**，:1172 为注释）；**现 params 全字段（port:327-345 实读）**：runtime、runAgentTurn?、settledGraceMs?、maxSettledUnits?、runStateService?、writethrough?；**impl 另持 tokenEstimatorFactory（**:288**，:1137/:1324/:1355 三处向单元转传）与 yieldQuantum（**:287** `params.yieldQuantum ?? YieldQuantum.create()`——v8/v9 写 :288/:289 偏一行已订正）** | **构造参数声明式化**：`SessionStreamUnitManagerParams = {eventBus, abortRegistry, sessions, projects, messages, sessionKkv（**生产必传**——port:205-210 注释「缺省即速率不落库」为测试/极简面，现状生产实参全量 runtime 恒有值（app-entry.ts:74-82 传 rt），`?` 保留给测试面）, runAgentTurn（必填）, runStateService, notifications（裁决 5）, **tokenEstimatorFactory（保留，:288/:1137/:1324/:1355 消费）**, **yieldQuantum?（保留成员与默认值**——impl:287 `?? YieldQuantum.create()`，现状 app-entry 不传，行为不变）**, writethrough?, settledGraceMs?, maxSettledUnits?}`——**每个成员是端口或核心包接口**（SimpleEventBus/AbortRegistry/SessionRuntimeService/ProjectService/MessageRuntimeService/SessionKkvService/AgentFinishedNotification/SessionStreamRunStateStore/…）；**impl 的 this.runtime 字段删除**，17 处消费点改逐成员字段；**:1182 改 `this.runAgentTurnFn({projectId, sessionId}, content, …)`（去 runtime 实参）**；**:110/:112 直引删除**；**port :23 的 import type 与 :205 的 SessionStreamManagerRuntime 类型删除**（引用清零）；session-stream-unit.ts 不动（:99 注释确认单元不持 runtime）。**其余事件路由逻辑不动** | app-entry.ts:74-83（注入点改造，**含 sessionKkv: rt.sessionKkv**）；消费走 chatMessages.streamUnits()（定案） |
| SessionStreamUnit（class） | manager 内部件，不持 runtime（session-stream-unit.ts:99 注释 ✓）；**isSettled 消费面实测：UI ChatStreamMetricsBarLive.tsx:**:23**（MessagesService import impl）、:25（SessionStreamUnit import impl）与 :54（调用）**、manager impl 内部 8 处（session-stream-unit-manager.service.ts:319,694,721,1201,1249,1259,1583,1799）**；测试仅 1 条注释提及（session-stream-unit-manager.service.test.ts:526，无实际调用——v9 多列已删）** | manager 内部件不动；**isSettled 搬 `lib/logic/chat/`（裁决 7）**——manager impl 8 处与 UI 改引 lib/logic（service impl → lib/logic 方向合法，impl 现存 5 个 ../../../logic/chat/ 值引先例 :114-121）；测试 import 同批改（仅注释提及，随批顺手） | ChatStreamMetricsBarLive.tsx:23,:25,:54、manager impl 8 处 |
| FilesService | 静态对象，RuntimeHolder 5 处 + 跨域引 vfs impl（files.service.ts:18-75 ✓） | 工厂 + 行 files | SubagentSessionScreen:41、FileEditorScreen:15、GlobalTemplateScreen:19、FileReferencePicker:17、useChatTabScope:17、use-skill-zip-pick:9、useVfsFileManager:17、useVfsTemplateSync:11 |
| FileHistoryService | 静态对象，RuntimeHolder.conn 现拼（file-history.service.ts:19,:29 ✓） | 工厂 + 行 fileHistory | FileHistoryScreen.tsx:17 |
| VfsMarkdownPreviewEngine | 静态对象，read(appUi)（vfs-markdown-preview-engine.service.ts:23 ✓） | 工厂 + 行 vfsMarkdownPreview；read() 去形参 | FileMarkdownPreview.tsx:84,98 |
| ProjectsService | 工厂，hook 内 useMemo 装配（useChatTabScope.ts:549-551）；工厂体私有装配 repo + evictCtx（projects.service.ts:**:20** 工厂、**:21** 私有装配行——v8/v9 写 :25-31 偏 4 行已订正 ✓） | 行 chatProjects（§3.2）；工厂体私有装配保留（§2.3） | useChatTabScope.ts:30,551 |
| ProjectComposerStatusService | 静态对象包 core 单例 | 字面量保留 + 行 projectComposerStatus | SessionDetailScreen:36、useChatComposerController:52、useChatTabMessageActions:21、vfs/impl 两处改 deps |
| MobileScope | 静态对象，三方法收 runtime（scope.port.ts:16,22,25 ✓） | 工厂 + 行 scope（**W3/C3 真化**，取件同批切换 §4.2 步骤 6） | bootstrap/app-entry.ts:16,84、novel-master-context.tsx:11,200,238,245,290,306 |
| VfsRepositoryApi | 静态对象，RuntimeHolder 现拼（vfs-repository.service.ts:**:19**,:30,:35 ✓——首处 :19，v9 写 :20 偏一行已订正） | 工厂 + 行 vfsApi（pick('vfsRepo','vfsIoRepo')）；vfsRepo/vfsIoRepo 行真化随 W4 同批 | useVfsDirNavigation.ts:11、useVfsTransfer.ts:19 |
| VfsEntryManager | 静态对象，Params 携 runtime/vfs/workplace（vfs-entry.port.ts:16-73 ✓；workplace?: WorkplaceService \| null 可空 @ :33,:48,:60，分支 :55/:82）；impl :31 直用 runtime.userVfsTurn（✓） | 工厂 + 行 vfsEntries；**Params 删 runtime/vfs；workplace 字段改可空 rootPath 业务参数**（workplaceRootPath?: string——非工作区宿主不传，服务内部 null 保持既有跳过分支（:55/:82 行为不变）；有值时 deps.workplace(rootPath) 现建；DeleteEntryParams 已有 rootPath?: :24 统一改名）；cycleFileInclusion/toggleDirRuleEnabled（port:94,:96 收 workplace 实例）改收 rootPath、内部现建；:31 由 deps.userVfsTurn 供 | useVfsEntryActions.ts:15（:158/:256/:368 条件构造改传 workplaceRootPath，:214/:309/:373/:410 null 早退不变）、useVfsFileManager.ts:17 |
| VfsListManager | 静态对象，reloadRows 参数携 vfs/workplace（vfs-list.port.ts:14-21；workplace?: \| null 可空 @ :17-18「非工作区子树不传：列表退化为纯 VFS 排序」、分叉 vfs-list.service.ts:25 ✓） | 工厂 + 行 vfsList；**reloadRows 参数改可空 workplaceRootPath?: string**——null 分支（纯 VFS 排序）行为不变 | useVfsDirNavigation.ts:13（:63 条件构造改传 workplaceRootPath） |
| UserVfsTurnManager | 静态对象，方法/Params 携 runtime（user-vfs-turn.service.ts:47-71 ✓） | 工厂 + 行 userVfsTurnManager；sessionSaveFile 的 vfs 由 deps.vfs() 现建 | files.service.ts:10、vfs-entry.service.ts:16 |
| WorkplaceBlockService | 静态对象，clearSessionKkv(runtime, scope)（workplace-block.port.ts:17） | 工厂 + 行 workplaceBlock（**行真化随 W3**——useChatTabController 的清零在 W3，批次对齐见 §12）；clearSessionKkv(scope) | useChatTabController.ts:16,28 |
| AgentRunService（agents 域） | 模块级单例包 core `AgentTurnService.run(runtime,…)`（agent-run.service.ts:**:16** ✓；port:**:26** ✓） | **C3 真化**：impl `createAgentRunService(deps: AgentRunServiceDeps)`（deps = AgentTurnRuntimePort 形状，**裁决 4 清零实现类引用后为端口/接口成员**）、`run(scope, userContent, options)`；port:26 同步瘦身；行体 lazySlice 载体（§3.2）。C7 起 deps 简化为 pick('agentTurn') | manager :110/:280（接芯） |
| **YamlDocumentManager（manager，v9 已补入）** | 静态对象直露（yaml-document.manager.ts:**:17** `export const YamlDocumentManager = {`；:28/:31/:51/:67 四处读 Repositories.get()） | 工厂化 + 行 yamlDocumentManager（C1 先静态直包、W1 换工厂行，§3.3）；消费方 agents.service.ts:16、smart-sort-rule.service.ts:8 改 deps 成员 | agents.service.ts:16、smart-sort-rule.service.ts:8 |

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

**契约随分包的三处收拢（第 1 处 W1、第 2 处 W4、第 3 处 W5）**：

1. **UiPrefPort 收拢（W1/C2）**：四个 helper 折进 `UiPrefStore`（ui-pref.port.ts:**:19-22** 首参 store 消除——**create 在 :18**，本会话 cat -n 实测定分晓：第 7 轮审查员意见正文写 :17/:18-21 与其自身 sed 证据（:18/:19-22）矛盾，以证据为准；ui-pref.repository.ts:47,60,75,93）；`UiPrefPort` 只剩 create（:**:18**）。消费方：chat-config（:16-17）、updates（:62,126,138）、chat-transcript-engine（:47）、vfs-markdown-preview（:23）、app-entry（:88-89）。`UiPrefStore` 类型经根枢纽 re-export。
2. **VfsPort/VfsIoPort 形参收拢（W4/C4）**：vfs.repository.ts:27-64 与 vfs-io 的 io 形参收进仓储行懒 deps；**vfsRepo/vfsIoRepo 两行的真化与消费方 vfs-entry.service.ts:37,69,79、vfs-repository.service.ts:19,:30,:35、skills.service.ts:42 同批落 W4**——C5 只搬家不改造。
3. **projectRepo/sessionRepo 两仓储工厂的 deps 对象化（W5/C5，v9 悬空指令本轮落批次）**：project.repository.ts:14 `createProjectRepository(projects, sessions)` 改 `(deps: {projects, sessions})`、session.repository.ts:9 `createSessionRepository(sessions)` 改 `(deps: {sessions})`——消费方仅 registry 行体两处（§3.3 行体 W1-C4 过渡期用现位置签名 get 现取、W5 同批换 pick），改动极小。

**app-ui-keys.ts 挪 ui-pref/（W1 同批）的 4 个生产消费方 import 改路径**（v5 漏盘）：chat-config.service.ts:8、chat-transcript-engine.service.ts:26、vfs-markdown-preview-engine.service.ts:6、updates.service.ts:10——各随其域批次（前两 W1、后两 W2），grep 口径 `@/lib/repository/app-ui-keys` 不在 21 文件 port 清单内，单独列。

**W5 的 import 改名清单（口径）**：`@/lib/repository/port/…` 生产消费 21 文件（含 app-entry.ts、lib/manager/project-lifecycle.manager.ts、startup-cleanup.manager.ts、yaml-document.manager.ts、service-set.port.ts 及多域 port 文件）——C5 搬家后全部改新路径；`port/repositories.port.ts` 删除时其类型消费方去向：`RepositorySet` → service-set.port.ts 的 ServiceRows，`RepositoryDeps/StatelessRepositories` 删。**W5 执行前先跑全量 grep（别名 + 相对两种形态）落清单**。

**守卫与基线的路径同步（按批次对表）**：chat/impl 六件（:635-638）不动；**vfs 域根整目录锁（:752 `toEqual(['impl','port'])`）随 W4 建 vfs 域出口改 `['impl','port','index.ts']`（**17 个域出口随 W1-W4 各域批次创建**，各域域根 readdir 锁由 W0 摸底、逐域随出口批次改——**无 W0 统一建出口动作**）**；GONE_PATHS 分批（runtime-holder/services/service-factory C4 末、repositories 三件 C5）；「有牙」:599 C5；T-U1 port 纯度断言（:913-921）C5 改遍历 `<功能>/port`；MIGRATION_DEBT（:567-570）不动；placement-rules（:74-83）不改。

---

## 7. RuntimeHolder 退役与运行时只进组装根：逐处清单 + 界面壳去 runtime + hook 着落表

### 7.1 RuntimeHolder.get() 的 37 处（批次列）

| 层 | 文件 | 处数（行号） | 改法（批次） |
|---|---|---|---|
| lib/hooks | useVfsEntryActions.ts | 8（:109,154,189,219,230,255,345,367） | Params 去 runtime/vfs；workplace 改传 workplaceRootPath；**W4** |
| lib/hooks | useChatTabMessageActions.ts | 2（:83,370） | :370 改白名单条目；:83 见 §7.2；**W2** |
| lib/hooks | useChatComposerController.ts | 1（:234） | 见 §7.2；**W2** |
| lib/hooks | useChatTabController.ts | 1（:28） | clearSessionKkv(scope)——**着落服务 workplaceBlock 行 W3 同批真化（§12）**；**W3** |
| lib/hooks | useChatTabScope.ts | 1（:82 ✓） | 装配改 Services.get('chatSessions')/get('chatProjects')；**W2/W3** |
| lib/hooks | useVfsDirNavigation.ts | 1（:62） | 改 vfsApi/vfsList 行；**W4** |
| lib/service | messages.service.ts | 7（:17-25 ✓） | chatMessages 行 deps；**W2** |
| lib/service | files.service.ts | 5（:18,31,47,70,75 ✓） | files 行 deps；**W4** |
| lib/service | sessions-api.service.ts | 5（:14-20 ✓） | chatSessionsApi 行 deps；**W2** |
| lib/service | vfs-repository.service.ts | 3（**:19**,:30,:35 ✓） | vfsApi 行 deps；**W4** |
| lib/service | file-history.service.ts | 2（:19,:29） | fileHistory 行 deps；**W4** |
| lib/service | prompt-preview.service.ts | 1（:51） | promptPreview 行 deps；**W2** |
| bootstrap | app-entry.ts | set（:104） | install/register 取代；**W0** |

> 批次对表结论：13 个生产 import 文件中 **W0 清 1（app-entry）、W2 清 5、W3 清 2（useChatTabController/useChatTabScope）、W4 清 5（useVfsEntryActions/useVfsDirNavigation/files/vfs-repository/file-history）**——**runtime-holder.ts 删除在 C4 末**（W4 域 5 文件清零后；v7/v8 把 useChatTabController 误算进 W4 的口径已在 §12 修正——workplaceBlock 行提前 W3，controller 清零随 W3）。

### 7.2 hook 拿到 runtime 之后的条目成员消费着落表（**核销清单**）

着落原则：① 经「归属服务行的端口薄委托成员」获取，不得直取条目；② **get 结果不得缓存进 useMemo/useRef/模块变量——render body 或事件回调内现取**（§16.2-19）。

（表同 v8：abortRegistry 三处→chatPromptTokens.isAgentRunInFlight；useChatTabScope:**:427**（ChatAgentMetaService.load）→chatSessionsApi.loadAgentMeta；:432/:445→chatSessionsApi 薄委托；:513,:525→chatProjects.listProjects/getProject；composer:78,80,434（+329,523）→收窄 {sessions} + draft 三薄委托；:535→chatConfig.preferences（ChatPreferencesHandle @ chat-config.port.ts:23）；actions:83,235→writeComposerState；:257,258,271→messageRollback 三查询；:370→白名单条目；composer:46→agents 域出口。**新增**：novel-master-context:**:282** 的 token 预热→`Services.get('chatPromptTokens').primeModelHint(scope.sessionId)`。）

**运行时只进组装根的收口**：`runtime.port.ts` 类型仅剩 registry.ts、service-set.port.ts、bootstrap、create-mobile-runtime 可引。

### 7.3 界面壳去 runtime：novel-master-context.tsx 全部使用点逐处改法（裁决 2）

| # | 现状（实读行号） | 改法 |
|---|---|---|
| 1 | :58 BootstrapFailUi 类型的 `setRuntime: React.Dispatch<…AppHandle['runtime']…>` 字段 | BootstrapFailUi 删 setRuntime 字段（失败终屏由 status 驱动） |
| 2 | :71 failBootstrap 体内 `ui.setRuntime(undefined)` | 随字段删除移除该行 |
| 3 | :186 `const failUi: BootstrapFailUi = {setRuntime, setAppUi, …}` | 组装处删 setRuntime |
| 4 | :92 `ui.setRuntime(app.value.runtime)` + :102 useState + :116-119 runtimeRef 镜像 | runtime state/ref 整组删除；改 `const [generation, setGeneration] = useState(0)`——成功后 `setGeneration(app.value.generation)` |
| 5 | :87 `startMobileApp({previous: runtimeRef.current, …})` | **previous 形参保留至 W3**（过渡期界面仍传、bootstrap 优先用模块变量并忽略入参，行为不变）；W3 随界面壳九处改完删形参（StartMobileAppParams 收窄）——上一份 runtime 由 bootstrap 模块级自管（§4.2 步骤 0-1） |
| 6 | :97 `RebootWaiter.settle(slot, bootToken, {kind: 'resolve', runtime})` 与 :143-148/:172 | RebootWaiter 泛型实参改 `number`：`retryAndWait(): Promise<number>`（返回新代次）；容器不动，**容器内 `RebootOutcome<T>` 的 resolve 字段名 `runtime: T`（reboot-waiter.ts:161）随 T=number 语义错位，W3 顺手改名为 `generation: T` 并同步 reboot-waiter.test **7 处字面量**（:49,:72,:84,:106,:132-134,:141-145,:174，本会话 grep 实测；v8 误写三处已订正）** |
| 7 | :197-207 refreshScope：`if (!runtime) return` 守卫 + `MobileScope.load(runtime)`，deps [runtime] | deps 去 runtime；**守卫行保留并改 `if (generation === 0) return`**（与同表其余行统一；screens 虽仅 ready 后挂载使守卫实际不可达，保留作一致性防线） |
| 8 | :211-262 桥注入 effect deps [runtime, refreshScope]：`if (!runtime) return` 守卫 + `runtime.sessionStreamUnitManager` 桥三件 | deps 改 `[generation, refreshScope]`；**守卫行改 `if (generation === 0) return`**（装配完成前取 manager 会**在成员解析时**抛——get() 构造懒行不抛、抛点在 `.streamUnits()` 读 deps.sessionStreamUnitManager 那刻；◆ 行的 spread 才在 get() 当刻抛）；manager 经 `Services.get('chatMessages').streamUnits()` 拿；桥三件原样 |
| 9 | :223 `const rt = runtimeRef.current` + :233 `SessionsApi.listByProject(projectId)` + :238 resolveTapTarget + :245 `MobileScope.setMobileSession(rt, …)` | rt 删除；:233 改 `Services.get('chatSessionsApi').listByProject(projectId)`；:238 原样；:245 改 `Services.get('scope').setMobileSession(projectId, target)` |
| 10 | :266-273 MCP OAuth effect deps [runtime]：`if (runtime == null) return` + `Services.get().mcp.oauth.listen()` | deps 改 `[generation]`；**守卫行改 `if (generation === 0) return`**；`Services.get('mcp').oauth.listen()`（mcp 行 deps.coreMcp 懒取当前代连接） |
| 11 | :276-283 token 预热 effect deps [runtime, scope.sessionId]：`if (runtime == null …) return` + **:282** `StreamTokenEstimator.primeModelHint(runtime, scope.sessionId)` | deps 改 `[generation, scope.sessionId]`；**守卫行改 `if (generation === 0 \|\| scope.sessionId == null) return`**；**改 `Services.get('chatPromptTokens').primeModelHint(scope.sessionId)`** |
| 12 | :285-303 setCurrentProject/setCurrentSession deps [runtime, …]：`if (!runtime \|\| scope.projectId == null) return`（**projectId 判空是业务守卫，保留**）+ `MobileScope.setMobileProject(runtime, …)` / `setMobileSession(runtime, …)` | deps 去 runtime；**守卫行改 `if (generation === 0 \|\| scope.projectId == null) return`**；改 `Services.get('scope').setMobileProject(projectId)` / `setMobileSession(scope.projectId, sessionId)` |
| 13 | :312-314 注释「lib 层取 runtime 的唯一口是 RuntimeHolder」 | 注释随 RuntimeHolder 退役更新 |

**配套**：AppHandle = `{appUi, richRenderEpoch, scope, generation}`（runtime 字段 **C3 后删除**，C1-C2 过渡期续传，§4.2 步骤 10 注）；bootstrap 暴露 `onGenerationChange(listener)`——**界面壳本期重挂走 context 内 generation state 通道（§7.3 各行 deps [generation,…]），订阅接口供 React 外消费方预留**（keep-public 登记，§14.11 验收含订阅接口可达性手测）；Rebootstrap 类型（cloud-sync-transfer.ts:27）改 `() => Promise<unknown>`，coordinator 三处重绑删除；CloudSyncProgressScreen.tsx:142 的 `pull(retryAndWait, …)` 兼容（**Promise<number> 可赋 () => Promise<unknown>**——`Promise<void>` 形态则 TS2345，见 §4.3）；db-backup 调用方 StorageConfigScreen.tsx:202 零改动。

**保留的 runtime 触点清单（缩为 2 处，裁决 2/5 后）**：① app-entry manager 构造与模块级 currentRuntime 保管（组装根本体）；② create-mobile-runtime 装配（:71-198）。**StreamTokenEstimator（原触点④）按裁决 5 整改：签名收声明式依赖对象**（消费面 stream-token-estimator.ts:**:88** sessions.getSessionAgentConfig、**:95** agentRegistry.get、**:102** providerModels.getSavedById——**模型成员声明 :5-15**），组装根闭包拼声明式对象传入（app-entry.ts:81）——切片类型退役。

---

## 8. 核心包对齐清单（决定 8 + 裁决 1/4/5）

### 8.1 工厂入参收成具名依赖对象（裁决 5：全部工厂含单 conn 族）

**≥2 依赖参工厂（5 个，两端调用点全列）**：createBundle（desktop :152、singleton :193、mobile :128、core 测试 5 文件）、createRegistry（desktop :132、mobile :82、core 测试 **14 文件 + 装置 :53**）、ProviderServiceFactory.create（desktop :124、mobile :99、core 测试 5 文件）、createIoService（desktop :189、mobile :186）、WorkplaceServiceFactory.create（desktop :190、mobile :151,:153,:154）。

**单 conn 族（裁决 5，19 个全部收 `{conn}`——grep api/factory 实测清单；调用点两端逐处列全）**：
- **desktop 装配调用点 12 处（第 7 轮审查员实测逐处行号，本会话复核一致——create-desktop-runtime.ts）**：:38（PersistentStateFactory.create）、:39（createKkvService）、:40（createPersistentPreferences）、:46（SmartSortRuleServiceFactory.create）、:131（CompactionFactory.createConditionsStore）、:154（createMessageTranscriptEffects）、:155（SessionKkvServiceFactory.create）、:156（createUserVfsTurnBundle）、:183（SessionFsServiceFactory.create）、:184（MessageCheckpointFactory.create）、:188（createTreeService IIFE）、:191（SkillsServiceFactory.create）；
- **mobile 装配调用点（create-mobile-runtime.ts 实测）**：:74（PersistentStateFactory.create）、:75（createKkvService）、:76（createPersistentPreferences）、:81（SmartSortRuleServiceFactory.create）、:120（createConditionsStore）、:131（createMessageTranscriptEffects）、:133（createUserVfsTurnBundle）、:181（MessageCheckpointFactory.create）、:185（createTreeService）、:188（skills create）+ **app-entry.ts:77（createSessionRunStateService）**；
- **工厂内部互调 + core 测试**——全部随 **C7 全量机械改**（`(conn)` → `({conn})`）。

core 测试适配面：五工厂直调 40+ 文件 + 装置 helpers/novel-master.ts:53 与 **:78** + **单 conn 族直调测试随 C7 机械改**。apps/desktop/test 零命中（实查）。

### 8.2 签名归类整改（A21 / B12+账外1 / C23；**实现类引用清零（裁决 4）**）

> 账目口径（诚实化）：底账自称 66 组、三表实列 56 行；W7 对账以「三表 56 行 + 账外新增（assertSavedModelUuid 组）+ 本节实现类引用清零 **11 处**」为可枚举清单。grep 复核：`Pick<Default` 在 packages/core/src 实测 **14 行**（api 层 7 行 = **6 处类型声明 + 1 注释** chat-service-factory.ts:85；manager 层 7 行同层合法）；**另实测 `Pick<[A-Z]` 口径下 api 层还有 4 处 Pick<manager 实现类>（第 7 轮审查员发现，本会话 grep 复核确认）**——清零清单合计 **11 处类型声明 + 4 处 api 层字段类型标注**。

**B 组三条总纲**：① ops 工厂与其 deps 类型真源都落 internal/domain/manager 层（R4 反向边与 boundary ② 论证同 v6，type-only 不豁免）；② 对外入口签名不变（desktop handler 每次现拼调端口，不改）；③ 内部元组族收 ops（B1-10 持有者构造体绑 ops，写法统一「字段只声明类型 + 构造体内赋值」——TS2729 规避）；**B11 refresh-rule-snapshot 降级不动**（设计理由，非工作量：调用方全部每次现拼、没有可固定 deps 的持有者——按裁决 5 口径写明属「设计上本来就不成立」）。

- **A 组 21 处：不动**。
- **B 组 12 处 + 账外 1 组**（编号对齐底账 B 序：**B1-B11 同底账、B12 search-config（v8 误编 11 本轮订正）、账外组 assertSavedModelUuid 不占 B 序号**）：

| # | 位置 | 整改 |
|---|---|---|
| 1-2 | Compaction.run（run-compaction.service.ts:49 ✓ 清零位）+ AgentRunnerCompaction 切片（agent-runner.manager.ts:144 ✓） | `createCompactionOps` 落 manager 层（deps 类型同迁）；`DefaultAgentRunner` 构造体绑（messages 可选 @ :172、子代理不注入 @ :1477；assert 保留 @ :561）。namespace 本体与端口签名不变（②） |
| 3 | message-floor-compensation.manager.ts:49 | ops 落 manager 层；effects service 构造体绑 |
| 4 | message-fork.manager.ts:43 | ops 落 manager 层；`DefaultMessageManager` 构造体绑 |
| 5 | session-copy-machine.manager.ts:79 | ops 落 manager 层；`DefaultSessionManager` 构造体绑；resumeSlot 收实例（§1.3.5） |
| 6 | backfill-baseline-checkpoints.manager.ts:123 | 回填族 ops 落 manager 层 |
| 7 | message-checkpoint.manager.ts:43 + backfill-runner.manager.ts:44 | `DefaultMessageCheckpointService` 构造体绑 ops |
| 8-9 | restore-path.manager.ts:58 + revive-deleted-entry.manager.ts:46 | 回滚族 ops 落 manager 层 |
| 10 | rollback-flow.manager.ts:137/149/260/385 | 同上 |
| **12（底账 B12，v8 误编 11/v9 已归位）** | **search-config.manager.ts:285/349 vs :176——依赖通道统一为 deps 对象（manager 层内部），:176 单参形态并入** | 同左（W7 整改项，无豁免） |
| 账外 | assertSavedModelUuid 组：provider-model.port.ts:**:60**、impl **:235-237** 单行转调而 deps **:35** 已持有（:107/:114/:128/:147）；唯一生产消费方 desktop handlers/agent.ts:**:256** | **并入 W7**：port 删参、impl 改 `SavedModelUuid.assert(savedModelId, this.deps.savedModels)`（先例 model-request.manager.ts:157）、desktop handler :256 去实参、apps/desktop/test/model-toggle-handlers.test.ts:79-84 替身同步——错误码 PROVIDER_INVALID_SAVED_MODEL_ID 不变；§16.2-20 待确认 |

**B 组测试适配面**：~12 文件（run-compaction.test.ts 5 处——namespace 本体保留则直调不断、断言口径随 ops 变化；decideShortCircuit 族 4 文件；RestorePath 3 件；**search-config 2 件（B12 同批）**；RuleSnapshot 2 件因 B11 不动不断）——C7 逐件核对。

- **C 组 23 处：只整改 AgentTurnService + C-4 族窄化（裁决 5）**。配套五件：
  1. port 文件重写（run 去 runtime）；**`mapResolveError`（impl:436，port:34）拆为 impl 文件内独立导出 + 经 `AgentServiceFactory` 挂静态成员转出**；
  2. `AgentServiceFactory.createTurnService()`（agent-service-factory.ts:36-38）改签名 `createTurnService(deps: AgentTurnDeps)`；
  3. desktop OrThrow 壳（agent-run.service.ts:**:20** 无参构造、:**:42-43**/:**48-49**）改经 `AgentServiceFactory.mapResolveError`；
  4. namespace 内部 helper 变闭包：runChildAgent（**:281**）、assembleSkillsToolContext（:256,:338）、**assembleSearchToolContext（:258,:363）**、assembleMcpTools（:263,:420）、safePublish 族；
  5. core 测试 **11 件**随 C7。
  **C-4 族窄化（裁决 5）**：agentRulesService 四方法（agent-parts.service.ts:38/41/44/47）改收声明式 deps `{sessions, agentRegistry, state}`（落点 agent-run-shared.manager.ts:37/50/76、resolve-agent-for-project.manager.ts:38 同步）；**desktop 五处调用点结构兼容零改动**（§8.4 第 5 项）；mobile ChatAgentMeta.load 转接匹配子集（一致）。
- **端口声明真源在 impl 的形态**：随 B 组纠正（转口删除，deps 类型真源迁 manager 层）。**chat-service-factory.ts:75 的乱码注释经 od -c 字节级证实仍在（UTF-8 编码的「杩斿洖鍊笺€?」即「返回值。」的 GBK 误解码回存——第 7 轮审查员的 iconv 校验只验 UTF-8 合法性、验不出语义乱码，其「已不存在」结论撤回）**：**随 W7 重写该文件区域时一并修复（裁决 5 点名的整改在同文件，零额外成本）；eslint 四个死 glob 并入 W6 整改（裁决 5：写不出设计理由就改）**。

**实现类引用清零（裁决 4，api 层 11 处类型声明 + 4 处字段类型标注）**——**收集与验收 grep 已按结构修正（v8 的 `Pick<Default` 口径漏掉 Pick<manager 实现类> 形态，第 7 轮审查员发现 4 处漏网、本会话 grep 复核确认）**。成员现状结论先行：#1 的 Pick 成员**已存在于现有端口**（runtime-slice.port.ts:36-45 已含 listMessageHeadersBySession/listBySessionFromSeq，**hideRange 来自父接口 MessageService（message.port.ts:85）——端口面 = 父接口 & 扩展成员，引用换端口即可、无重复声明**）；#2/#3 的 get/hideRange/showRange/listBySessionTail 同在父接口（message.port.ts:48/:85/:88/:37）；#6 的 capture/backfillMissingBaselines/release 已在 message-checkpoint.port.ts:19/21/29；#8 的 effectiveSkills/listSkills 已在 skill.port.ts:48/:42（readSkillFile 待 W7 核对）；#4 的 list/listAgentIds 已在 agent-registry.port.ts:37/:47（get 待核对）；**#9/#10 的 getThinkingContextEnabled/getSubagentStreamEnabled 已在 persistent-preferences.port.ts:26/:30——换引用即可，无需扩集**；#5 三成员（get/getSessionAgentConfig/createSubSession）与 #7 的 readSkillFile 需 W7 落地时核对、缺则扩端口：

| # | 位置 | 现类型 | 改为 |
|---|---|---|---|
| 1 | run-compaction.service.ts:49 `RunCompactionMessages = Pick<DefaultMessageManager, "listMessageHeadersBySession"\|"listBySessionFromSeq"\|"hideRange">` | 实现类 Pick | **换引用为 MessageRuntimeService（runtime-slice.port.ts:38/:40 两成员直接声明 + hideRange 承自父接口 MessageService:85——引用换端口即可，按父接口核对）** |
| 2 | message-transcript-effects.service.ts:22 `messages: Pick<DefaultMessageManager, "get"\|"hideRange"\|"showRange"\|"listBySessionTail">` | 同上 | **换引用为 MessageRuntimeService（get/hideRange/showRange/listBySessionTail 承自父接口 message.port.ts:48/:85/:88/:37）** |
| 3 | run-agent-turn.service.ts:92-94 `AgentTurnMessages = Pick<DefaultMessageManager,…> & ConstructorParameters<typeof ChatAgentSession>[0] & AgentRunnerMessages`（三重交叉，✓ 实读；AgentRunnerMessages 本体 @ :64 type-import 自 manager） | 三重交叉 | 三成分分别处理：① Pick 成分换 MessageRuntimeService；② `ConstructorParameters<typeof ChatAgentSession>[0]`（实现类构造签名切类型，ChatAgentSession @ chat-agent-session.manager.ts:66）→ **构造参数形状提成 manager 层导出接口**（api 层 type-import manager 向下合法）；③ `AgentRunnerMessages` 本体已是 manager 层类型（:64 type-import）**保留** |
| 4 | run-agent-turn.service.ts:121 `agentRegistry: Pick<AgentRegistryManager, "list"\|"listAgentIds"\|"get">`（**第 7 轮新发现**） | 实现类 Pick | **换引用为 AgentRegistryService 端口（agent-registry.port.ts:37/:47 已含 listAgentIds/list，get 待 W7 核对补口）** |
| 5 | run-agent-turn.service.ts:126 `sessions: Pick<DefaultSessionManager, …3 成员>` | 同上 | **换引用为 SessionRuntimeService（三成员待 W7 核对补口）** |
| 6 | run-agent-turn.service.ts:128 `messageCheckpoint: Pick<DefaultMessageCheckpointService, …3 成员>` | 同上 | **换引用为 MessageCheckpointService 端口（:19/21/29 已含——no-op 换引用）** |
| 7 | run-agent-turn.service.ts:129 `modelRequests: Pick<DefaultModelRequestService, "request">` | 同上 | **新建端口**：`ModelRequestService`（全仓无此接口，实现类 @ model-request.manager.ts:153）——**落点 api/service/provider/port/（provider 域新 port 文件）+ 进包出口（public-subpath allowlist 快照 C7 对齐）** |
| 8 | run-agent-turn.service.ts:148 `skills?: () => Pick<SkillsManager, "effectiveSkills"\|"readSkillFile"\|"listSkills">`（**第 7 轮新发现**） | 实现类 Pick | **换引用为 SkillService 端口（skill.port.ts:48/:42 已含 effectiveSkills/listSkills，readSkillFile 待 W7 核对补口）** |
| 9 | run-agent-turn.service.ts:154 `preferences?: Pick<PersistentPreferencesManager, "getThinkingContextEnabled"\|"getSubagentStreamEnabled">`（**第 7 轮新发现**） | 实现类 Pick | **换引用为 PersistentPreferences 接口（persistent-preferences.port.ts:26/:30 已含两成员——换引用即可，无需扩集）** |
| 10 | resolve-preview-thinking-context.service.ts:29 `preferences: Pick<PersistentPreferencesManager, "getThinkingContextEnabled">`（**第 7 轮新发现**） | 同上 | 同 #9 |
| 11 | chat-service-factory.ts:85 注释 + ChatServiceBundle 的 sessions/messages 成员本体（DefaultSessionManager/DefaultMessageManager，:41-47） | 实现类本体 | bundle 成员类型改端口切片（SessionRuntimeService/MessageRuntimeService）——desktop-runtime-singleton.ts:**:66/:67**（sessions/messages 端口类型声明先例，接口本体 :56）同款同步 |

**api 层字段类型标注清零（5 处，类型标注形态 `: Default[A-Z]`）**：message.service.ts:**:28**、session.service.ts:**:23**、user-vfs-turn.service.ts:**:49**（v8 写 :19 系 import 行偏移已订正）、provider-service-factory.ts:**:23**（随 #7 新端口）、**session-fs.service.ts:**:15**（`readonly messageRollback: DefaultMessageRollbackService`——实现类 @ message-rollback.manager.ts:61，第 8 轮审查员发现、本会话实读确认；v8 漏列本轮补）**——字段类型换端口/接口（随各字段所属服务的端口扩集，W7 同批）。

**实现类引用清零的验收三档（v8 按字面不可执行已修正——精确口径）**：**实现类标识符枚举清单** = DefaultSessionManager、DefaultMessageManager、DefaultMessageCheckpointService、DefaultModelRequestService、DefaultMessageRollbackService、AgentRegistryManager、SkillsManager、PersistentPreferencesManager、ChatAgentSession（九个）。三档验收：
1. `Pick<[A-Z]` **不再作 api 层验收项**（模型 Pick（Pick<AnnotateDraft>、Pick<模型类型> @ attachment-chip.ts:63/:132、agent-prompt-layout.ts:56/:63、provider.ts:33、preset-templates.ts:108）与端口仓储 Pick（Pick<SavedModelRepository> @ count-prompt-llm-input-params.ts:15、run-agent-turn.service.ts:131、resolve-preview-thinking-context.service.ts:31/:33）是决定 4 明文许可的形态，grep 字面命中属合法存量——以「九个实现类标识符」清单为准）；
2. 九个实现类标识符在 `packages/core/src/api/service/*/port/` **0 命中（含注释剥离后）**——port 文件不得出现实现类名（含 session-fs/port/session-fs.port.ts:24 的注释文字形态，剥注释后查）；
3. 九个实现类标识符的**类型标注形态**（`: DefaultXxx` / `: AgentRegistryManager` 等）在 `api/service/*/impl/` 与 api/factory 的 **bundle/字段声明** 0 命中——**豁免**：工厂 `new DefaultXxx(...)` 表达式与 import 语句（组装必要形态）+ **本文件自行声明的类型名**（DefaultProviderModelServiceDeps @ provider-model.service.ts:31、DefaultVfsIoServiceOptions @ vfs-io.service.ts:36 等）。
（§14.1 第 1 条按此三档收口。）

- **C-4 族窄化（裁决 5）的 desktop 波及面（第 6 轮补全）**：生产调用点实测 **五处**——handlers/agent.ts:**:158**、handlers/prompt.ts:**:98**、services/agent-run.service.ts:**:42-43/:48-49**（OrThrow 壳内）、services/prompt-preview.service.ts:**:33** 与 services/session-prompt-input.service.ts:**:54**。**四方法改收 `{sessions, agentRegistry, state}` 后，desktop 传整包 rt 结构兼容零改动**（rt.sessions/rt.agentRegistry/rt.state 声明类型即端口，desktop-runtime-singleton.ts:**:56** 接口、**:66/:67/:93** 端口类型声明）——五处统一零改动，§8.4 第 5/7 项由此支撑。
- **端口声明真源在 impl 的形态**：随 B 组纠正（转口删除，deps 类型真源迁 manager 层）。**chat-service-factory.ts:75 乱码随 W7 同文件重写修复（见 B 组总纲后注）；eslint 四个死 glob 并入 W6 整改（§16.2-12 已改）**。

### 8.3 core 是否建懒创建登记表（裁决项 §16.2-14，建议不建）

论证（v7 口径修订）：core 无重建生命周期（**主理由**）；既有形态 16 个构造注入类 + 20 个无状态 namespace + 4 个模块单例（inventory-core.md:161-162）；B 组 ops 已收敛元组族。~~与 demotion-stage2 撞车~~——排期因素不作为理由（裁决 5 口径），落地时对表即可（排期说明单独注明）。

### 8.4 桌面端最小改动清单（裁决 1：逐处列出）

1. `DesktopRuntimeFactory.create`（:164-204）增配 `agentTurn: AgentServiceFactory.createTurnService({…})`——**deps 复用装配局部变量**（vfs :188 IIFE 进程内单例）；`DesktopNovelMasterRuntime` 接口加 agentTurn；
2. `services/agent-run.service.ts`：:20 无参构造退役、:42-43/:48-49 改经 AgentServiceFactory.mapResolveError、:52 → `runtime.agentTurn.run(scope, …)`；
3. `desktop-runtime-singleton.ts:193` createBundle 随 §8.1 改；
4. **desktop handlers/agent.ts:256** assertSavedModelUuid 去实参（§8.2 账外组）；
5. **C-4 窄化的五处调用点零改动**（结构兼容论证 §8.2）；
6. **单 conn 族 19 个的 desktop 装配调用点 12 处机械改**（§8.1 逐处清单，随 C7）；
7. 其余 desktop 代码零改动（148 处 get 与 34 处类型标注不动；渲染层零波及）。

---

## 9. 守卫：四条新增 + 旧守卫改动（断言按批次对表；**W0 三项豁免**）

### 9.1 四条新守卫（加进 chat-sessions-static-guard.test.ts，编号规则十~十三）

**规则十：界面/hooks/logic/model 对 `@/lib/service/<域>/` 的深引（impl 与 port）一律红。C6 启用（迁移清单 C2-C4 逐批清零；**底数 W6 开工全量重扫**——alias 形态第 6/7 轮两次实测 60-63 条/29-31 文件有差，以重扫为准）。**
- 正则 `/from\s+['"](?:@\/lib\/service\/|(?:\.\.\/)+(?:lib\/)?service\/)[a-z-]+\/(?:impl|port)(?:\/|['"])/`（双兼容相对形态 + 无尾斜杠 barrel 命中，node 九类样本实测与声称一致）。扫 screens/components/ui/shell/App.tsx + lib/hooks + lib/logic + lib/model，值与 type 都红。放行面三个：域出口 index、根枢纽 service-set.port（§16.2-15）、registry。
- 迁移清单（**底数 W6 开工全量重扫落清单**）。认领：chat 类型 W2/W3、vfs 类型 W4、projects/model/logic W2/W4、skills 类型 W4。
- 反例：hook 引 sessions.service 红；hook 引 port 深引红；screens 相对形态红；无尾斜杠 barrel 红；域出口 + get 绿。

**规则十一：取用形态唯一（决定 5）。①②③ C4 末启用。**
- ① `RuntimeHolder` 字样全仓红（C4 末，§7.1 对表）；② 界面/hooks 空参 get 红（C4 末）；③ **单向 ⊆ 断言**：界面/hooks 的 `Services.get('<名字>')` ⊆ 清单（全部服务行 + 白名单仅 messageTranscriptEffects），清单外即红需登记；白名单条目单独成员锁。清单真源 = ServiceRows 键集合（守卫内清单注释标注真源，W6 维护）。
- 反例：空参 get 红；`Services.get('updates')` 绿；`Services.get('projectRepo')` 红；`Services.get('sessionStreamUnitManager')` 红；hook 里 `RuntimeHolder.get()` 红。

**规则十二：域间 impl/port 互引禁（值与 type）+ 服务禁引仓储 impl + 实现禁触登记表。C6 启用。**
- ① 跨域引 `<域B>/(impl|port)/` → 红；引根枢纽放行。② `lib/service/**` 引 `lib/repository/…/impl/` → 红，豁免 registry.ts。③ 同域放行。④ impl 内出现 `Services.get(` 或 import registry → 红（registry.ts 豁免）——语句级抽取剥注释。
- 反例：cloud-sync 引 storage/impl/db-backup 红；impl 代码内 get 红、注释绿；registry.ts 引仓储 impl 绿。

**规则十三：runtime 标识符封口。C6 全开（agent-run 已在 C3 瘦身、SessionStreamUnitManager 已在 C3 声明式化）。**
- 查什么：`lib/service/**`、`lib/repository/**`、`lib/hooks/**` + 界面层四目录 + App.tsx（§16.2-16 已选定）出现 `MobileNovelMasterRuntime` 标识符（值或类型）即红；豁免清单 = registry.ts + service-set.port.ts + bootstrap/ + create-mobile-runtime.ts（组装根）——**无 SessionStreamUnitManager 豁免（裁决 3 清零：port :23/:205 与 impl params 全部改造）、无 AppHandle 回传豁免（裁决 2 界面壳零 runtime）**；RUNTIME_TOKEN 成员访问断言以同豁免清单扩大重挂。「依赖对象形参」半边不立常设门（§16.2-9）。
- 收口底数（W6 前必跑）：全量 grep 落清单——扫描面内实测 **20 文件 64 处**（64 处精确吻合、文件数 20 与 v8 的 21 差 1 为口径边缘文件，本轮审查员实测；底数以 W6 重扫为准）。
- 反例：hook/port/界面层 import type MobileNovelMasterRuntime 全红（novel-master-context 改造后零命中）。

### 9.2 旧守卫改动（批次对表；**W0 三项豁免**）

| 守卫 | 现在查什么 / 启用批 |
|---|---|
| T-U1 `IMPL_IMPORT_PATH`（:557）+ 扫描面（:926）| **W0 三项豁免**：① registry.ts 文件级豁免；② 设置页块 REGISTRY_CONSUMERS 排除面纳 bootstrap（:1030-1039 collectFiles 全仓扫，bootstrap 的 Services.get 在 C1 就进 consumers 而排除面只有 lib/service 与 components/app）；③ **DOMAIN_SERVICE_IMPORT（:1028）改只拦 `(impl|port)/` 深引形态**——域出口裸引（`@/lib/service/<域>` 无更深路径）放行，否则 C2-C6 窗口内按决定 6 主通道写的界面类型引用会被打红（第 7 轮审查员 node 实测：域出口裸引判 RED、现状 port 深引判 green）；**C4 末**：REGISTRY_CONSUMERS **退役**（§16.2-17 已选定）；**C5**：路径段改 `<功能>/impl`；**C6 起**：T-U1 拦截面保留双保险；MIGRATION_DEBT（:567-570）不动 |
| T-U1 port 纯度断言（:913-921） | **C5** 改遍历 `<功能>/port`（删目录后 ENOENT 必红） |
| 规则三 + GONE_PATHS/DEAD_PATH_TOKENS | runtime-holder.ts 进表——**C4 末**；规则十一①随 **C4 末** |
| 规则四/五（:1279-1285） | services/service-factory 进 GONE_PATHS——**C4 末**；repositories 三件——**C5** |
| 规则六放行样本（:1357-1358） | 反例化——C6 |
| 规则九白名单（:1135-1136） | 不改 |
| 设置页块（:994-1056） | **W0 两断言豁免** → **C4 末** REGISTRY_CONSUMERS 退役 → **C6** 整块退役 + RUNTIME_TOKEN 接回规则十三（界面层扩面，§16.2-16 已选定） |
| T-U0 片区清单 + **域根整目录锁（:752）** | **各域出口创建同批改域根锁**（W4 的 vfs 出口改 :752；**17 个域出口随 W1-W4 各域自建**，W0 摸底全部域根 readdir 锁、逐域随出口批次改）；GONE_PATHS 分批见上；lib/repository 新清单 C5 |
| 「有牙」（:595-601，:599） | :599 改新路径 C5；规则十扫描面样本 C6 |
| placement-rules（:74-83） | 不改 |
| core service-layer-boundary / domain-layer-direction | 账本随 C7 登记（B 组 ops 与 deps 类型落 manager 层不触发 R4/②——type-only 不豁免已论证；**实现类引用清零的验收三档见 §8.2 末段**） |

---

## 10. 测试替身的统一写法（含批次对表；**底数按本轮 grep 实测订正**）

现状（grep 实测于 apps/mobile/__tests__）：jest.mock '@/lib/service/…' 总 83 处 = services holder **41** ✓ + runtime-holder **jest.mock 9 文件 + set 注入 17 文件** ✓ + **域 impl 33 处/24 文件**（**分域实测：chat 9、files 9、projects 5、storage 6、cloud-sync 2、mcp 1、vfs 1**）+ jest.mock '@/lib/repository/…' **12 处 + require 形态 1 处**（ui-pref.repository×4、repositories×3、vfs-io.repository×5；**v8 误订正为 8 处已回改**——第 6 轮审查员实测 12 jest.mock + 1 require 成立）+ Services.provide 4 文件 ✓；无公共假服务集合。统一写法：

1. **公共 helper（fake-services.ts 模块槽版）**：同 v8/v9（slots Map + fakeServices 填槽 + fakeGet 读槽抛错 + resetFakeServices；测试文件工厂内 require `../test-utils/fake-services`）。
2. **服务 impl 单测**：直引 `createXxxService` + 字面量假 deps——provide 4 文件主线改直接工厂调用（§16.2-13 已选定）。
3. **迁移映射与批次（分域账订正后）**：
   - **C2**：mock repositories **12 处 + require 1**（ui-pref×4、repositories×3、vfs-io×5）+ provide 4 文件 + 域 impl mock **storage 6 + mcp 1 = 7 处**（storage/mcp 域 W1 同批）+ 树内槽填充；
   - **C3**：runAgentTurn 80 处/15 文件改新签名 + 域 impl mock **chat 9 + projects 5 + cloud-sync 2 = 16 处**（chat/projects 域 W2/W3 同批）+ runtime-holder mock 9 文件；
   - **C4**：`RuntimeHolder.set` 17 文件 + 域 impl mock **files 9 + vfs 1 = 10 处**（files/vfs 域 W4 同批）+ 41 mock services 迁移完成 + 三 holder 删除；
   - **C5**：repository impl 路径 mock 随搬家改。
   （分域合计 7+16+10 = 33 ✓）
4. **整树迁移规则**：mock services 与 mock registry 可并存（双 jest.mock），树内任一组件切 registry 该测试同批加 fake-services 槽；C4 全部迁移完删旧 mock。W2/W3 工单含此适配。
5. **manager 测试装置**：80 处/15 文件 mock RunAgentTurnFn 改新签名 + **params 声明式成员的 mock 装置（逐成员假件替代 runtime 切片对象）**，随 C3。

---

## 11. 按路径记键的基线对照清单

（同 v8/v9：throw-audit 17 键 = 7 替换 + 2 删键 + 8 保住；**iife 4 键**（session-stream-unit.ts ×2 + hooks/common 2 键）不动；KFP 2 条 C5；**dup named 56 + shaped 139 = 195 组（实测），C4 起每批 gate dup**；namespace/bare 不动；测试 mock 分批 §10.3（底数按 §10 订正）；守卫内嵌清单（GONE/域根锁 :752/T-U1 :913-921/MIGRATION_DEBT 不动/SETTINGS/REGISTRY_CONSUMERS/有牙 :599）按 §9.2；placement-rules 8 键不改；metro/webview/mapper/knip/core-shim/renderer C7 对齐；**eslint 四个死 glob 并入 W6 整改（§16.2-12 已改）**。）

---

## 12. 并发拆活建议（一条目一人；**界面壳改写单点认领 W3；workplaceBlock 行提前 W3**；守卫/测试/基线批次随单）

| 条目 | 内容（v10 增量以 ★ 标） | 依赖 | 人 |
|---|---|---|---|
| W0 底座 | registry + service-set.port（根枢纽）+ install/register/get/pick + **首批 24 行点名清单**（§3.3：形态③ 14 服务行含 dbBackup 现签名 + 常量 2 + 形态③ 3 仓储 + 形态② 5 仓储；storage/agents/cloudSync/smartSortRule 四行现成员名中间态）+ app-entry（install/register + StartupCleanup 两件取件 + 双轨 + 模块级 currentRuntime/generation/listener；**previous 形参保留**）+ fake-services.ts + **守卫三项豁免**（registry 豁免 + 设置页块两断言适配）+ **registry-rows 测试双档** + 构造体 grep（含定时器双形态 + 抽取口径）+ 副作用/不抛 grep + 使用点 grep + 入图查环 + **全部域根 readdir 锁摸底** + README + runtime.port 注释 | — | 1 人串行 |
| W1 注册表内 14 服务 + 2 公共件 | 14 impl pick 化（storage/agents/cloudSync/smartSortRule 四行换最终态 pick）+ **dbBackup/yamlDocumentManager 换工厂行** + 转发化 + ui 取件 + 解构清零 + fold（含 appearance persist 挪工厂体 + 六处去 store）+ app-ui-keys 挪（4 消费方）+ storage 死依赖删 + **dbBackup 行改 deps（内部 7 处）+ log-export 工厂化** + **yamlDocumentManager 工厂化** + 测试适配（repositories 12+1 + provide 4 + 域 impl 7 处 + 树内槽） | W0 | 1 人 |
| W2 chat 域 A | chatMessages/chatSessionsApi（窄化 + draft 三薄委托）/annotateDraft/chatTranscriptEngine/manualCompaction/messageRollback（三查询）/chatPromptTokens（isAgentRunInFlight + primeModelHint + UpgradeRequest.runtime 退役）/promptPreview/sessionPromptInput/sessionLifecycle（ctx 收行 + notifications 改 deps）/promptUpgrade + **isSettled 搬 lib/logic + ChatStreamMetricsBarLive:23,:25,:54 改引** + 消费屏/hooks + §7.2 W2 条 + chat 类型深引迁移 + **chat 域 impl mock 9 处** + 树内槽 | W0 | 1 人 |
| W3 chat 域 B + **界面壳去 runtime（单点认领）** + manager 接芯 + agents 瘦身 + **★workplaceBlock 真化** | chatSessions/chatProjects/**scope 行真化 + scope 取件**/projectComposerStatus/**workplaceBlock 行真化（提前，供 useChatTabController W3 清零）**/agentRun 真行 + agent-run.port/impl 瘦身 + **★manager 三件套：params 声明式逐成员（含 sessionKkv 必传/tokenEstimatorFactory/yieldQuantum?/notifications）+ impl this.runtime 17 处逐成员替换 + AgentFinishedNotification 7 使用点改 params.notifications + :1182 去实参 + :110/:112 删 + port :23/:205 清零 + 80 处 mock 装置改声明式** + app-entry 接芯 + **★界面壳九处 + 三处 setRuntime 链 + AppHandle.runtime 字段删除 + previous 形参删除 + RebootWaiter 泛型 number + RebootOutcome 字段改名（7 处断言）+ Rebootstrap 类型改写 + :40-47 注释更新（§7.3 全表）** + §7.2 W3 条 + 3 处类型迁移 + **projects 域 impl mock 5 处** | W0 | 1 人 |
| W4 files + vfs 域 + holders 收尾 | files/fileHistory/vfsMarkdownPreview/vfsApi/vfsRepo/vfsIoRepo 真化/vfsEntries（workplaceRootPath）/vfsList（同）/userVfsTurnManager + 六 hooks（含 useVfsDirNavigation/useVfsEntryActions 的 workplaceRootPath）+ 类型深引迁移（含 SkillDetailScreen）+ skills.port:18 改根枢纽 + **RuntimeHolder 装置全清（本域 5 文件）** + 域根锁 :752 改 + **files 域 impl mock 9 处** | W0 | 1 人 |
| W5 仓储分包 | 搬家 + 21 port 消费方改路径 + 三文件删除 + **★projectRepo/sessionRepo 两仓储工厂 deps 对象化** + T-U1 port 纯度改 + repository impl mock 随搬家 + GONE_PATHS + :599 + 基线 | W0；最后合入 | 1 人 |
| W6 守卫收紧 | 规则十~十三全开（**W6 前全量重扫落底数**）+ 规则十一③清单对齐 ServiceRows + 旧守卫清理 + **★eslint 四个死 glob 删除（裁决 5）** + nm-rn-style SKILL.md 更新 | W1-W5 | 1 人 |
| W7 core 对齐 | §8.1 五工厂 + **单 conn 族 19 个（desktop 12 处 + mobile 11 处逐处改）**（core 测试 + 装置）+ §8.2 B 组 ops（落 manager 层、B1-12 含 B12 恢复、账外组 assertSavedModelUuid）+ **★实现类引用清零 11 处（含 #3 三重交叉、#6 新端口 + exports 快照、api 层字段类型 5 处）** + **★C-4 族窄化四方法（desktop 五处零改动）** + AgentTurnService 五件套（11 件）+ agentTurn 行真化 + agentRun 行简化 + desktop 联动（§8.4）+ **★chat-service-factory:75 乱码注释修复（同文件重写顺手）** | 与 W1-W5 并行起步；先与 demotion-stage2 对表 | 1 人 |

管家：registry.ts/service-set.port.ts/app-entry.ts/runtime.port.ts 归 W0；fake-services.ts 归 W0；基线 JSON 归 W6；**域出口 17 个随 W1-W4 各域自建**；nm-rn-style SKILL.md §6 随 C6 归 W6。

---

## 13. 分批提交节点（每批守卫/测试/基线动作随批）

| 批 | 内容 | 批内必须全绿 |
|---|---|---|
| C1 底座 | W0：install/register + **首批 24 行**（含 dbBackup 现签名行与 yamlDocumentManager 直包行）+ 双轨 + StartupCleanup 两件取件 + **守卫三项豁免** + **registry-rows 测试双档**；manager 构造参数不动；**previous 形参保留** | typecheck + mobile 全量测试 + 旧守卫（三项豁免后）+ check:iife/throw-audit + **registry-rows 测试** |
| C2 注册表内域 | W1：14 impl pick 化 + dbBackup/yamlDocumentManager 换工厂行 + 转发化 + ui 取件 + fold + 测试适配（repositories 12+1 + provide 4 + 域 impl 7 处 + 树内槽）+ gate dup | 同上 + 设置页手测 |
| C3 chat/scope 域 | W2+W3：域行真化 + scope 取件 + **manager 三件套（含 sessionKkv）+ agent-run 瘦身 + agentRun 真行 + 接芯 + 80 处装置改声明式 + 界面壳全表改写 + AppHandle.runtime 字段删除 + previous 形参删除 + RebootWaiter/Rebootstrap 类型改写 + workplaceBlock 行真化（useChatTabController 清零随批）** + chat/projects 域 impl mock 14 处 + runtime-holder mock 9 文件；设置页块退役启动 | 同上（**验收加两条：AppHandle 无 runtime 字段 + novel-master-context 零 runtime 引用**）+ chat 主链手测 |
| C4 files/vfs 域 + holders 收尾 | W4：域行真化（收拢提前）+ **RuntimeHolder set 17 文件改 install/删除 + 域 impl mock vfs/files 域 10 处 + 三 holder 文件删除 + GONE_PATHS + 规则十一①②③** + 41 mock services 迁移完成 + REGISTRY_CONSUMERS 退役 + 域根锁 :752 改 + gate dup | 同上 + 文件手测 |
| C5 仓储分包 | W5：搬家 + 21 port 消费方改路径 + **两仓储工厂 deps 对象化** + T-U1 port 纯度改 + repository impl mock 随搬家 + GONE_PATHS + :599 + 基线 | 同上 + 全量测试 + gate dup |
| C6 守卫收紧 | W6：规则十~十三全开（**W6 前全量重扫底数**）+ 规则十一③清单对齐 + 旧守卫清理 + **eslint 四个死 glob 删除** + skill 文档 | 守卫反例夹具全绿 + 全量测试 + gate dup |
| C7 core 对齐 | W7：五工厂 + 单 conn 族 19 个 + 实现类引用清零 11 处（含 #3 三重交叉与 #6 新端口）+ api 层字段类型 5 处 + C-4 窄化 + B 组 ops + 账外组 + agentTurn 行真化 + agentRun 行简化 + desktop/mobile 联动 + **乱码注释修复** | **mobile typecheck + mobile 全量测试** + desktop typecheck/test + core 守卫 + package-exports 快照 + gate dup |

每批遵循 nm-code-style §7 验证节奏与 §8 脚本循环。

---

## 14. 统一收口的检查清单

1. **grep 清零**（排除 `__tests__`）：`RuntimeHolder` 0；`Repositories.get(` 0；`Services.get()` 空参 0；退役文件 import 0；`@/lib/service/[a-z-]+/(impl|port)/` 在界面/hooks/logic/model 0 条；`MobileNovelMasterRuntime` 0 命中（豁免外，含界面层）；impl 内 `Services.get(` 0（registry 除外）；**实现类标识符九个在 api 层的引用位置清零（§8.2 末段三档口径）**。
2. **§7.1 的 37 处 + §7.2 着落表 + §7.3 界面壳全部使用点逐条核销**（AppHandle 无 runtime 字段、novel-master-context 零 runtime 引用）。
3. **基线门全绿**：check:iife、check:throw-audit、gate dup、gate bare（C4 起每批）。
4. **风格门**：nm-style check --all 循环到 0。
5. **两端验证**：mobile typecheck/test/build:webview；C7 加 desktop typecheck/test（未实跑声明）。
6. **守卫**：chat-sessions-static-guard + placement-rules + core architecture 四件 + package-exports 五件全绿。
7. **文档同步**：lib/service/README.md、nm-rn-style SKILL.md §6（:99-102）、runtime.port.ts:117-120 注释、CloudSyncProgressScreen.tsx:**:132-134** 与 **novel-master-context.tsx:40-47** 的过时注释、**cloud-sync-config.port.ts:25-26 的 patchLocalStatus 过时注释**。
8. **域出口白名单 grep**：各域 index.ts 零 impl re-export（裁决 7 无例外）。
9. **手工键映射核销清单（三处）**：agentTurn 的 lazySlice 载体（satisfies 防呆）+ skills 行撞名键映射 + chatSessionsApi 服务体 providers 转接（agentRun C7 起薄包装收 `pick('agentTurn')`，无载体）。
10. **行工厂硬规则核对**：registry-rows 测试（stub 档 + 真 accessor 档）全绿 + 构造体 grep 清零（含 setTimeout/setInterval，**抽取口径 = 构造体直接语句**）。
11. **手测链**（Metro dev server，AGENTS.md 硬规则）：启动 → 设置页 → 聊天全链 → 文件 → 云同步 pull 重建 → 重建后可用 → **失败屏手动重试路径**（启动失败 → error 屏 retry → 重建成功）。

---

## 15. 验收标准

1. 决定 2 机器面：全仓（豁免外，含界面层）grep 不到 `MobileNovelMasterRuntime` 值使用与 `RuntimeHolder`；**AppHandle 无 runtime 字段、novel-master-context 零 runtime 引用**（§7.3 全表核销）；服务/仓储/管理器/hook/界面签名无 runtime 形参（SessionStreamUnitManager 按裁决 3 声明式化）；§7.2 着落表核销为零；「依赖对象形参」按 §16.2-9 口径 review + 一次性核销。
2. 决定 3 机器面：ServiceSet 最终态（84 名字）外无取用路径；rows 一行一对象；新名字编译不过；行依赖无环（§3.4 真 accessor 档检测）。
3. 决定 4 机器面：XxxDeps 成员 = 端口/核心包接口/工厂签名（**实现类引用——Pick<实现类>、实现类构造签名切类型、字段类型标注——均清零**，§8.2 三档验收）；单测有字面量假 deps 样本；工厂体一次性私有装配允许、禁解构/副作用/攥连接/**不抛**；构造期绑定行 7 行登记；hook 换代纪律执行。
4. 决定 6 机器面：**规则十（深引禁）+ 规则十一③（名字 ⊆）+ 规则十二（域间/仓储 impl 禁）的样本全红、放行样本绿；各域出口零 impl re-export（裁决 7）**。
5. 决定 7 机器面：lib/repository 无平铺；8 功能目录各含 port|impl。
6. 决定 10 机器面：全量测试过、无断言语义修改（vfs workplace 可空分支、assertSavedModelUuid 错误码、resumeSlot 跨代语义、sessionKkv 末值速率读写四处边界已声明）；§1.3 边界点提交说明声明。
7. §14 全绿。

---

## 16. 负责人裁决记录与待确认清单

### 16.1 负责人已裁决（第 5 轮批示 **9 条**：裁决 1-8 为实体裁决、裁决 9 为清单改写指令——**裁决 9 的落实即本节 §16.2 的整体改写：以工作量/撞车为由的保留项全部改为整改（裁决 5 落地），剩余条目按「方案做法 / 替代做法」人话化重写**）

| 裁决 | 内容 | 落点 |
|---|---|---|
| 裁决 1 | 桌面端不做登记表化，本迭代只管核心包与手机端；核心包签名整改不豁免，桌面端调用点最小改动并逐处列出 | §1.2、§8.1（五工厂两端 + 单 conn 族 desktop 12 处 + mobile 调用点逐处）、§8.2（账外组 handler :256）、§8.4（最小改动七项） |
| 裁决 2 | 界面壳不许持有运行时：AppHandle 去 runtime 字段；上一份运行时与拆卸由 bootstrap 自管；对界面只提供代次与订阅接口；RebootWaiter 兑现不回传 runtime；onRebootstrap 不再返回 runtime | §4.2（步骤 0/1/6/10 + 代次订阅接口）、§4.3（Rebootstrap 改 () => Promise<unknown> + 重绑删除）、§7.3（全表 13 处）、§10.3（C4）、§12 W3（单点认领） |
| 裁决 3 | SessionStreamUnitManager 不豁免：构造参数声明式逐成员（端口/核心包接口）；runAgentTurn 去 runtime 实参（impl:1182）；port :23/:205 清零 | §5.2 manager 行（params 重画 + 17 处消费点 + AgentFinishedNotification 7 使用点 + port 清零）、§4.2 步骤 4（含 sessionKkv 必传）、§9.1 规则十三（豁免清单删该文件）、§10 第 5 条（80 处装置改声明式） |
| 裁决 4 | core api 层实现类引用清零：7 处 Pick<DefaultXxx> + 4 处 Pick<manager 实现类> + api 层字段类型 5 处，全仓复核 | §8.2 清零表（11 处映射 + api 层字段 5 处 + manager 层 7 处同层合法 + 验收三档）、§1.4（延伸②删除）、§15 第 3 条 |
| 裁决 5 | 以工作量/撞车为由保留的条目全部本轮整改：notifications 直引改 deps、resumeSlot 收实例、StreamTokenEstimator 签名整改、单 conn 工厂收 {conn}、C-4 族窄化、工厂抛错呈现按硬规则处理；只有「设计上本来就该这样」可保留（B11 refresh-rule-snapshot 即此类——调用方无可固定持有者，理由已写明） | §5.1 notifications 行、§5.2 sessionLifecycle/manager 行、§1.3.5、§4.3、§7.2（primeModelHint）、§7 保留触点④、§8.1（单 conn 族 19 个）、§8.2（C-4 窄化、B5 改实例、账外组）、§7.3（第 11 处 primeModelHint）、**§12 W6（eslint 死 glob 并入）**、**§8.2 乱码随 W7 修复** |
| 裁决 6 | 混代读取为事实说明（**触发方三条：云同步拉取、备份导入、失败屏手动重试**），不立专门机制、不再待裁决 | §1.3.3（事实说明补全）、§4.3（重绑删除）、§14.11（手测链补失败屏路径） |
| 裁决 7 | 域出口不设纯函数例外：isSettled 搬 lib/logic | §2.1、§5.2 SessionStreamUnit 行（调用点清单补全）、§14.8（零 impl re-export） |
| 裁决 8 | 行工厂体不抛、无副作用写成硬规则并配可执行核对 | §3.2 纪律②、§3.4（registry-rows 测试双档 + 构造体 grep 含定时器双形态 + 抽取口径）、§13 C1、§14.10 |
| **裁决 9（清单改写指令）** | 「§16 待裁决清单按以上裁决改写成『已裁决』并记录裁决内容；剩下确实需要负责人定的才留在清单里，每条用人话写清楚」 | **落实于 §16.2 本节**（19 条待确认项全部人话化、裁决 5 点名条目全部移入整改） |

### 16.2 仍待负责人确认（方案已选定一种做法；每条写明两个选择）

以下 **20 条**方案都选定了一种做法并已按它写全正文；每条给出「方案做法 / 替代做法」，负责人逐条确认或改选：

1. **薄壳退役节奏**：方案 = 旧 holder 先与登记表双轨、再变转发壳、最后删除（界面 201 处与 mock 分批迁）；替代 = 一步删除旧 holder（全部改写压进一批）。
2. **工厂体能不能读依赖**：方案 = 允许一次性私有装配（chatSessions/chatProjects 建仓储的既有分层保留）；替代 = 严格禁止，装配下沉每个方法体。
3. **vfs 写操作的「宿主有没有工作区」**：方案 = 参数保留可空的根路径字符串，服务内部空值走既有跳过分支（行为零变化）；替代 = 一律当有工作区（技能目录改名也会跑规则迁移，行为变化）。
4. **C1 先切哪几个取用**：方案 = 只切启动清理链的仓储两件；替代 = 一次性全切（scope 行需提前进首批）。
5. **装配注册提前**：方案 = 注册提前到会话装载前（失败/取消时登记表已是新代）；替代 = 注册留在最后（scope 服务无法去 runtime 形参）。
6. **界面可取用名单**：方案 = 单向断言（名单外即红需登记）+ 白名单一条（**放行的是 messageTranscriptEffects**，仅 useChatTabMessageActions 一处合法）；替代 = 双向精确相等（无界面消费的行会常红）。
7. **agentTurn/agentRun 的撞名键**：方案 = 行体载体手工映射、core 键名不改；替代 = 改 core 端口键名（登记表命名泄漏进 core 公共类型）。
8. **界面组件的草稿三操作**：方案 = 函数签名收窄 + 经会话服务薄委托；替代 = **无（裁决 2 已排除组件继续拿 runtime 的做法）**。
9. **「依赖对象不进方法参数」要不要机器门**：方案 = 不立机器门，review + 一次性核销；替代 = 立机器门（需维护豁免类型表）。
10. **对拍板口径的重述**：init 实际返回 void、组装根落 api/factory + init——按代码现实执行；替代 = 按拍板原文字面（与代码冲突，需改 init 才能满足）。
11. **决定 4 的两条延伸**：deps 成员可以是工厂签名；完全无状态对象仍登记常量行。替代 = 严格按字面（工厂签名成员与常量行都要另想办法）。**实现类引用不在延伸内（裁决 4 已清零）**。
12. **eslint 四个死 glob**：**已按裁决 5 并入 W6 整改（四行删除）**——本条从「待确认」转「已整改」。
13. **provide 4 文件的替身**：方案 = 直接工厂调用为主线（install 全链补假件成本高）；替代 = install 补全链假件。
14. **core 是否建懒创建登记表**（决定 8 指定）：方案 = 不建（主理由：core 无重建生命周期；排期说明：落地时与 demotion-stage2 对表，不构成不做的依据）；替代 = 建（core 需自建 install 语义与生命周期 owner）。
15. **根枢纽第二类型入口**：方案 = 放行（8 文件现存消费 + 守卫现存口径）；替代 = 仅域出口（8 文件类型 import 改回各域出口）。
16. **界面层的 runtime 检查由哪条守卫承接**：方案 = 扩规则十三扫描面到界面层四目录 + App.tsx（设置页块退役后由它承接）；替代 = 界面层检查退役只靠 review。
17. **「哪些文件在用注册表」的旧断言**：方案 = C4 末退役（语义被「界面可取用名单」断言 + 域出口限制取代）；替代 = 重写为等价断言（消费方≈全部界面文件，封闭清单已无约束力）。
18. **runtime-holder 删除批次**：方案 = 与界面壳九处改完同批（C4 末，本域 5 文件清零后）；替代 = 提前（6 文件必须提前并入更早批次，跨域工单）。
19. **hook 里的行实例缓存**：方案 = 补纪律「`Services.get(...)` 的结果不缓存进 useMemo/useRef/模块变量，在渲染过程或事件回调里现取」（零新机制，review 把关）；替代 = 允许缓存并另设换代信号（React context 版本号）——注意即便混代读取按快照处理，缓存住的整行实例（构造期绑定行）仍然攥旧代。
20. **「仓储当方法参数」的最后一个端口方法要不要本轮一并改**（provider-model 端口收仓储参数的校验方法，desktop handler :256 唯一消费）：方案 = 并入 W7（四处小改：端口删参、实现改用自持仓储、desktop handler 去实参、桌面测试替身同步——行为与错误码不变）；替代 = 不并入（则 §8.2 如实补记账外遗留）。

---

## 17. 未查清 / 风险

1. `Services.get()` 201 处未逐处标域——各域自行 grep；行表 tsc 自校验兜底。
2. useVfsFileManager 内部装配未逐行读——W4 以实现为准（含 workplaceRootPath 形态）。
3. session-stream-unit.ts（1540 行）的单元本体不动；manager 整改面 = params 声明式重画 + this.runtime 17 处逐成员替换 + :110/:112/:1182 + **AgentFinishedNotification 7 使用点**；isSettled 搬 lib/logic 是该族唯一出口面变化（调用点清单 §5.2 已列全：manager 8 处 + UI 2 行；测试仅注释提及）。
4. dup 门组内换文件口径未验证——C4 起每批实跑回填。
5. demotion-stage2 在途——W7 前 rebase 对表（排期说明，非不做的理由）。
6. typecheck/test/build 未实跑；本会话实跑：ui-pref.port.ts:16-22 cat -n（第三轮定分晓维持：create :18、helpers :19-22）、appearance.service.ts:13-17（persist 签名 :15）、projects.service.ts:19-29（工厂 :20、装配 :21）、session-fs.service.ts:13-17（字段 :15）、chat-service-factory.ts:73-76 od -c（乱码字节级证实仍在）、run-agent-turn.service.ts:90-95（三重交叉）与 :64、`interface ModelRequestService` 零命中、desktop C-4 五处 grep、域 impl mock 分域账 grep（chat 9/files 9/projects 5/storage 6/cloud-sync 2/mcp 1/vfs 1 = 33）、runtime-holder mock 9 + set 17、repository mock 12+1、DesktopRuntimeSingleton.get 148、类型标注 34。
7. §7.2 着落表的端口薄委托形状是建议形状，W2/W3 落地以 impl 实际为准。
8. 行工厂硬规则的 registry-rows 测试对「副作用」的覆盖是行为级（不抛 + 返回普通对象）与符号级（构造体直接语句 grep 含 setTimeout/setInterval）双保险，**抽取口径 = 构造体直接语句、方法闭包体不算**（§3.4）；不覆盖「订阅后静默」形态；**环检测由真 accessor 档覆盖**（§3.4 第 1 条 (b)）。
9. TS2729 规避写法（字段声明 + 构造体赋值）与 TS2345（Promise<number> ≠ Promise<void>）经审查员 tsc 实测验证，本会话只核 tsconfig.base.json:3 前提。
10. 规则十迁移清单底数两次实测有差（65/33 与 63/31）——**W6 开工全量重扫落底数**（含相对与 mock 字符串形态）；§14.1 兜底。
11. 「底账 66 组」与三表 56 行差额无清单支撑——W7 对账以可枚举清单为准（§8.2）。
12. AppHandle 去 runtime 后 RebootWaiter 泛型实参改 number——容器本体（代际一致/复用/rebind 语义）经 reboot-waiter.test 钉住；**RebootOutcome.resolve 字段名 runtime → generation 随 W3 改名并同步测试 7 处**（§7.3 第 6 处）。
13. desktop 底数口径：`DesktopRuntimeSingleton.get(` 148 处精确吻合；`DesktopNovelMasterRuntime` 类型标注实测 34 处（底账 32 处口径不明，已按本轮实测改写 §1.2）。
