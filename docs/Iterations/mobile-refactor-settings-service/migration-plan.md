# mobile 设置页后端依赖迁移：文件级方案

> 工作位置：`D:/worktree/refactor-mobile`（分支 `refactor/mobile`，HEAD `da0bf0e87`）。下文路径省略前缀 `apps/mobile/`；行号取自本次写方案时的工作树。
>
> 依据：`nm-code-style` / `nm-rn-style §6`（`D:\Dev\Js\novel-master\.agents\skills\`，只读）、`src/runtime/{types.ts,novel-master-context.tsx,create-mobile-runtime.ts}`、`src/lib/repository/*`、`src/lib/service/*`、`src/shell/providers/ThemeProvider.tsx`、`src/storage/*`、`src/update-check/*`、任务点名的 `src/services/*`、两个守卫测试，以及各设置页与它们的业务组件里 `runtime.` / 旧模块的调用行。
>
> **没读到的部分先说清楚**：各测试文件只查了它们 import / `jest.mock` 的模块路径，测试体只读了 `theme-provider-persist.test.tsx` 前 60 行；`cloud-sync.service.ts` 只扫了签名与 `runtime.` 用点，没通读；`useAgentEditorFormState.ts`、`AgentEditorForm.tsx` 只看了用点。工程师动手前要自己把这些文件的对应段落读一遍。本方案**没有跑过任何检查**（类型检查、jest、eslint、nm-style 都没跑），它是文档。

---

## §0 目标形态与约定

### 0.1 文件与注册表

| 东西 | 位置 | 说明 |
|---|---|---|
| `ServiceSet` 接口 | `src/lib/service/service-set.port.ts`（新建，纯类型，零运行时导出） | 十二个域成员，每个成员的类型来自各域服务文件。照 `repository/port/repositories.port.ts:14-22` 的写法 |
| 注册表 | `src/lib/service/services.ts`（新建） | `export namespace Services { provide(next: ServiceSet \| null): void; get(): ServiceSet }`，模块级 `holder`，照 `repositories.ts:25-37` |
| 工厂 | `src/lib/service/service-factory.ts`（新建） | `ServiceFactory.create(runtime: MobileNovelMasterRuntime): ServiceSet`。**全仓唯一同时 import 各域 `createXxxService` 的地方**，照 `repository-factory.ts:15-48` |
| 装配点 | `src/runtime/novel-master-context.tsx:291` 之后紧跟一行 | `Services.provide(ServiceFactory.create(runtime))`，放在 `Repositories.provide(repositories)`（:291）之后、`setStatus('ready')`（:293）与 `RebootWaiter.settle`（:294）之前 |

**`provide` / `get` 语义（参照 Repositories）**

- `provide(next)`：装配方在 runtime 就绪时调用一次；retry 重建时同一行会再跑一次，自然换上新 runtime 的服务。传 `null` 注销（测试清理）。
- `get()` 未注册时**直接 `throw new AssertionError('Services 未注入：…')`**，不给回退对象。与 Repositories 的差别是刻意的：Repositories 有五个不依赖 runtime 的无状态仓储可以回退（`repositories.ts:13-23`），而 ServiceSet 里没有一个成员不依赖 runtime，回退对象只能是十二个只会 assert 的 getter，那是一层没有信息量的壳。写法照 `repositories.ts:15-18`（`AssertionError` + `// nm-throw: keep` 理由「装配顺序错了才可达」）。
- 需要单独测某个域服务的单测**不走注册表**，直接 `createXxxService(mockDeps)`。

### 0.2 各域服务统一形态

**选 `createXxxService(deps)` 依赖注入，不选「传 runtime 工厂」。** 理由有三条：nm-rn-style §6 对仓储的同一要求（第 90 行「以参数只收它封装的那几个 core 服务对象，不持整个 runtime」），服务层没有理由更松；deps 写成显式的 `<Domain>ServiceDeps` 类型后，测试的 mock 不用再拼整个 runtime；服务拿了整个 runtime 就会重新长成「什么都能调」的杂物袋，这次迁移要拆的正是它。每个域的 deps 字段在 §2 各节列出，字段直接从现有函数体里 `runtime.xxx` 的用点抄出来。

三种成员，按「有没有手机侧逻辑」分：

1. **纯 core，没有手机侧逻辑 → 把 core 服务对象作为成员直接露出，不写转发函数。** 例：`createProvidersService` 返回 `{providers: deps.providers, providerModels: deps.providerModels, …}`，页面写 `Services.get().providers.providers.list()`。
2. **有手机侧逻辑（过滤、编排、绑定 key / 默认值）→ 成员是闭包函数**，原函数体的逻辑原样搬进来，只把首参 `runtime` 换成闭包里的 `deps`，调用时少传一个参数。例：`AgentPicker.loadRows(runtime)` → `agents.picker.loadRows()`。
3. **模块级单例（带模块状态、不能按 runtime 重建）→ 成员直接是那个 namespace 对象。** 例：`notifications: AgentFinishedNotification`。

**错误形态约定**：纯搬家，现有的 `Result` / reject 形态一个都不动。服务成员的签名就是原函数去掉 `runtime` 之后的签名。页面继续在事件回调 / effect 里解包（`if (!x.ok) { toast; return; }`），不新增 try/catch，不把 reject 改成 Result，也不把 Result 改成 reject。逐个收口点的核对见 §4.3，**本轮一个都不做**，只登记。

### 0.3 页面取用写法

```ts
// 事件回调 / effect 里现取，不在模块顶层缓存
const listed = await Services.get().providers.providers.list();

// 纯 core 域
const config = await Services.get().search.readConfig();          // search 成员就是 core SearchConfigStore
const list = await Services.get().skills.service.listSkills('global');

// useNovelMaster 仍可用于 status / retry / retryAndWait；页面里不出现 runtime 这个变量
const {retry} = useNovelMaster();
Services.get().storage.backup.importViaPicker(retry);
```

规则两条：`Services.get()` **在调用时取**（回调体、effect 体内），这样 retry 换代后拿到的一定是新的；原先 `[runtime]` / `[appUi]` 这类依赖项随之从 `useCallback` / `useEffect` 的依赖数组里删掉，不补别的。`App.tsx:23-31` 在 `status === 'loading'` 时渲染加载屏、整棵页面树卸载，所以页面不存在「拿到旧代服务」的窗口。

---

## §1 地基

先做 §1，再做 §2 各域；§2 每一节都依赖 §1.1 的 ui-pref 仓储与 §0 的注册表。

### 1.1 ui-pref 仓储（合并 AppUiPrefIo + UpdatePrefs + AppVersionGuard）

| 动作 | 文件 | 改什么 |
|---|---|---|
| 新建 | `src/lib/repository/port/ui-pref.port.ts` | 纯类型。`UiPrefStore`（原 `AppUiPreferences`，`storage/app-ui-prefs.ts:12-16` 三个方法）；`UiPrefPort` 成员：`create(kkv): UiPrefStore`、`readEnumPref`、`readBoolPref`、`writeBoolPref`、`syncAppVersionForRichRender`、`isSnoozed` 之外的八个更新偏好读写（见下） |
| 新建 | `src/lib/repository/impl/ui-pref.repository.ts` | `export const UiPrefRepository: UiPrefPort`。函数体逐字搬：`app-ui-prefs.ts:28-49`（create）、`app-ui-pref-io.ts:14-49`（三个 pref 读写）、`update-prefs.ts:20-64`（八个更新读写，`UPDATE_SNOOZE_MS` 常量一起搬）、`app-version-guard.ts:18-33`（syncAppVersionForRichRender） |
| 新建 | `src/lib/repository/app-ui-keys.ts` | `storage/app-ui-keys.ts` 全文原样搬入（`APP_UI_KKV_MODULE`、全部 `APP_UI_KEY_*`、`APP_UI_DEFAULTS`）。放在 `port/` 旁边而不是 `port/` 里面，因为守卫要求 `port/` 零运行时导出（`chat-sessions-static-guard.test.ts:337-343`）；它是仓储的数据契约，和 `repositories.ts` 一样属于仓储层的根 |
| 删除 | `src/storage/app-ui-keys.ts`、`app-ui-prefs.ts`、`app-ui-pref-io.ts`、`update-prefs.ts`、`app-version-guard.ts` | 内容都进了上面三个文件 |
| 改 | `port/repositories.port.ts:21,25` | `RepositorySet` 加 `readonly uiPref: UiPrefPort`；`StatelessRepositories` 的 Pick 加 `'uiPref'`；注释「七个 / 五个」改「八个 / 六个」 |
| 改 | `repository-factory.ts:6,17-27` | import `UiPrefRepository`，`stateless()` 加 `uiPref: UiPrefRepository`；文件头与 :16 的「五个」改「六个」 |
| 改 | `port/appearance-pref.port.ts:7,18-23` | `import type {AppUiPreferences} from '@/storage/app-ui-prefs'` → `import type {UiPrefStore} from './ui-pref.port'`；五个方法的 `appUi: AppUiPreferences` 改名 `store: UiPrefStore`。这就是「切断对 storage 类型的反向依赖」 |
| 改 | `impl/appearance-pref.repository.ts:10-11,15-50` | 键名从 `@/lib/repository/app-ui-keys` 取，类型从 `../port/ui-pref.port` 取；形参名 `appUi` → `store`。逻辑不动（含 :32 的 `store == null` 分支，纯搬家不摘） |

`UiPrefPort` 的更新偏好成员（原 `UpdatePrefs`）：`readDismissedVersion(store)`、`writeDismissedVersion(store, version)`、`readLastCheckStatus(store)`、`readLastCheckRemoteVersion(store)`、`readSnoozeUntil(store)`、`writeSnoozeUntil(store)`、`persistUpdateCheckResult(store, data)`、`persistFailedUpdateCheck(store)`。**写方法保持 reject 形态、读方法保持 Result 形态**——与 `writeBoolPref` 的 Result 形态不一致，但那是现状，见 §4.3 第 1 条。`isSnoozed` 是不碰 KKV 的纯函数，归 §1.4 的 updates 服务。

**任务说明里「合并 UpdatePrefs」与「lib/service/updates = update-check-flow + update-prefs + update-check」两句话这样对齐**：`update-prefs.ts` 里碰 KKV 的八个读写归仓储（数据访问），`isSnoozed` 连同 flow 与 check 归 updates 服务（逻辑）。两处都照顾到，不重复实现。

### 1.2 appearance 服务与 ThemeProvider

ui/ 不能在运行时值上依赖 lib/（`chat-sessions-static-guard.test.ts:256-265`），所以 **`ui/theme/ThemeContext.tsx` 与 `useTheme()` 签名一个字不动**；React 状态留在 provider 里，存取与仲裁下沉到服务。

- 新建 `src/lib/service/appearance/appearance.service.ts`：`createAppearanceService(deps: {store: UiPrefStore})`，成员：
  - `read(): Promise<AppearancePref>`（= `AppearancePrefRepository.read(store)`，`ThemeProvider.tsx:30`）
  - `persistSeedColor(seedColor)`、`clearSeedColor()`、`setFollowSystem(next)`、`setMode(next)`：把 `ThemeProvider.tsx:63-94` 四个回调里「归一化种子色 + 调仓储写 + 失败只 warn 不冒泡」的部分搬进来。`persist` 包装（:44-54，含日志文案 `[ThemeProvider] persist theme mode failed`）成为服务文件内的私有函数，日志文案不改。`setMode` 保持原顺序：先写 mode，`followSystem` 为真再写 `followSystem=false`。
  - `resolveMode(pref: {followSystem: boolean; manualMode: ThemeMode}, system: 'light' | 'dark' | null | undefined): ThemeMode`：把 :84 的仲裁 `followSystem && (system === 'dark' || system === 'light') ? system : manualMode` 原样搬成方法。
  - `setFollowSystem` / `setMode` 需要知道当前 `followSystem`：给它们加第二个参数 `current: boolean`，由 provider 传入（原闭包变量）。
- 改 `src/shell/providers/ThemeProvider.tsx`：删 :9、:13 的 import；:17 改 `const {status} = useNovelMaster()`；:24-42 的 effect 依赖 `[appUi]` → `[status]`，守卫改 `status !== 'ready'`；:63-94 四个回调改成「先 set 本地状态，再 `Services.get().appearance.xxx(...)`」；:84 改 `Services.get().appearance.resolveMode({followSystem, manualMode}, system)`；:96 的 `seedColor = previewSeed ?? savedSeed ?? Scheme.DEFAULT_SEED_COLOR` 与 :97-98 两个 `useMemo` 留在 provider（纯展示派生）。`ThemeContextValue`（`ui/theme/ThemeContext.tsx:11-29`）不变，`ChatConfigScreen.tsx:453` 与 `ThemePickerScreen.tsx:15` 的解构不用动。
- `shell/` 引 `@/lib/service` 合法（方向 shell → lib）。

### 1.3 chat-config 服务

- 新建 `src/lib/service/chat-config/chat-config.service.ts`：`createChatConfigService(deps: {preferences: PersistentPreferences; compaction: CompactionConditionsStore; store: UiPrefStore})`，成员：
  - `preferences: deps.preferences`、`compaction: deps.compaction`（纯 core，直接露出）
  - `richText: {read(): Promise<boolean>; write(next: boolean): Promise<Result<void, Error>>}`，默认值 `false`，键 `APP_UI_KEY_CHAT_RICH_TEXT`
  - `notifications: {read(): Promise<boolean>; write(next: boolean): Promise<Result<void, Error>>}`，默认值 `false`，键 `APP_UI_KEY_MESSAGE_NOTIFICATION`
  - 这两组是绑定「store + key + 默认值」的闭包，键名从此只住在服务与仓储里。
- 改 `src/screens/stack/ChatConfigScreen.tsx`：

| 行 | 现在 | 改成 |
|---|---|---|
| 17, 19-20, 29 | import useRuntime / AppUiPrefIo / 键 / AgentFinishedNotification | 全删 |
| 49 | `const {appUi} = useNovelMaster()` | 删 |
| 456-457 | `useRuntime()` / `useNovelMaster()` | 删 |
| 63, 72, 81 | `runtime.preferences.getXxxEnabled()` | `Services.get().chatConfig.preferences.getXxxEnabled()` |
| 117, 208 | `runtime.compactionConditions.get/setConditions(...)` | `Services.get().chatConfig.compaction.…` |
| 245, 259, 273 | `runtime.preferences.setXxxEnabled(enabled)` | `Services.get().chatConfig.preferences.setXxxEnabled(enabled)` |
| 501, 508 | `AppUiPrefIo.readBoolPref(appUi, KEY, false)` | `Services.get().chatConfig.richText.read()` / `.notifications.read()`；上面的 `appUi == null` 早退（:498、:505）删 |
| 696, 714 | `AppUiPrefIo.writeBoolPref(appUi, KEY, enabled)` | `.richText.write(enabled)` / `.notifications.write(enabled)`；:694、:711 的 `if (appUi)` 与 733 行闭合括号删 |
| 517, 554-555, 720, 725 | `AgentFinishedNotification.xxx(...)` | `Services.get().notifications.xxx(...)`（§2.8） |
| 477, 486, 495, 502, 509, 534, 623 | 依赖数组里的 `runtime` / `appUi` | 删 |
| 571 | 注释「（runtime.preferences 的 setter）」 | 改成「（偏好的 setter）」，否则触发 §3 的新守卫 |

  `persistSwitchWithRollback`（:570-585）不动：它同时接 reject 与 Result 两种失败，注释里的「两种失败都回滚」仍然成立。

### 1.4 updates 服务

- 搬家：`src/services/update-check-flow.ts` → `src/lib/service/updates/updates.service.ts`；`src/update-check/check-for-updates.ts` → `src/lib/service/updates/check-for-updates.ts`；`src/update-check/app-meta.ts` → `src/lib/service/updates/app-meta.ts`（:5 的 `'../../package.json'` 改 `'../../../package.json'`）。`src/update-check/` 目录删空。
- `updates.service.ts`：`createUpdatesService(deps: {store: UiPrefStore})`，成员：
  - `isSnoozed(snoozeUntil)`（`update-prefs.ts:37-42` 的纯函数搬来）
  - `run(fx: UpdateCheckSideEffects)`、`snoozeToday()`：`UpdateCheckFlow.run/snoozeToday`（`update-check-flow.ts:39-110`）原样搬，所有 `AppUiPrefIo` / `UpdatePrefs` 调用改走 `Repositories.get().uiPref.xxx(store, …)`，`CheckForUpdates` 从同目录引。`UpdateCheckResultKind` / `UpdateCheckSideEffects` 类型随文件走。
  - `readAboutState(): Promise<{autoCheck: boolean; lastStatus: string | undefined; lastRemote: string | undefined}>`：`AboutScreen.tsx:273-276` 的三路并行读与「失败按无记录」收口搬来。
  - `setAutoCheck(next): Promise<Result<void, Error>>`（`AboutScreen.tsx:358`）；`dismiss(version): Promise<void>`（:305）；`persistFailed(): Promise<void>`、`persistResult(data): Promise<void>`（:291、:297、:308）——这四个是绑定 store 的闭包。
  - `check()`：`= CheckForUpdates.check()`，页面的 `runManualCheck`（:283-314）里的 try / `!checked.ok` / 持久化 / catch **原样留在页面**，只把五处调用换成上面的成员。这样 reject 与 Result.err 两条失败路径还由页面同一个 catch 收口，可见表现不变。
- 改 `src/screens/stack/AboutScreen.tsx`：:12-17 的 import 删，改从 `@/lib/service/updates/app-meta` 引 `APP_LINKS, APP_VERSION`；:45 `useNovelMaster` 删；:273 → `readAboutState()`；:287 → `check()`；:291、:297、:308 → `persistFailed()` / `persistResult(data)`；:305 → `dismiss(...)`；:356-358 → `setAutoCheck(next).then(...)`，`if (!appUi) return`（:270、:284、:356）删；依赖数组里的 `appUi`（:277、:314）删。
- 改 `src/hooks/useAutoUpdateCheck.ts`：:27 import 换成 `@/lib/service/updates/updates.service`；:40 `{status, appUi}` → `{status}`；:53、:56 → `Services.get().updates.snoozeToday()`；:64 守卫去掉 `!appUi`；:68 → `Services.get().updates.run({...})`；:75 依赖 `[status]`。`ranRef` 保留（仍是一生只跑一次）。

### 1.5 storage/ 其余文件的去向

| 文件 | 去向 | 理由 |
|---|---|---|
| `app-version-guard.ts` | 并入 ui-pref 仓储（§1.1），删 | 只有一个调用方 `novel-master-context.tsx:269`，是 KKV 偏好的写入过程；并入后键名不出仓储 |
| `chat-composer-draft.ts` | **原样保留** | 聊天输入框的草稿缓存，与设置页无关；消费方全在聊天链路（`useChatComposerController.ts:47`、`useChatTabMessageActions.ts:20`、`session-lifecycle.manager.ts:10`、`user-vfs-turn.manager.ts:11`、`project-composer-status.service.ts:9`、`ChatTabScreen.tsx:20`、`FileMarkdownPreview.tsx:15`）。随 chat 功能迁移时落到 `lib/manager/chat/` |
| `chat-transcript-engine.ts` | **保留，只改 :26 的 import** | 文件头 :22 明写「本文件不删」，唯一消费方 `ChatTabProvider.tsx:422`。:26 的 `AppUiPrefIo` 改成 `Repositories.get().uiPref.readEnumPref(...)` |
| `vfs-markdown-preview-engine.ts` | **保留，只改 :8 的 import** | 唯一消费方 `FileMarkdownPreview.tsx:97`，不是设置页；随 VFS 迁移。:8 同上改 `Repositories.get().uiPref` |

### 1.6 地基阶段的其它接线点

- `novel-master-context.tsx`：:9-10、:25-26 import 删；:268 `AppUiPrefs.create(runtime.kkv)` → `Repositories.get().uiPref.create(runtime.kkv)`（此时 `Repositories` 还没 provide，走的是 `stateless()` 回退，成立）；:269 `AppVersionGuard.sync…` → `Repositories.get().uiPref.syncAppVersionForRichRender(ui, mobilePackage.version)`。**context 的 `appUi` 值本轮保留**，`ChatTabProvider.tsx:198`、`FileMarkdownPreview.tsx:82`、`SubagentSessionScreen.tsx:62` 还在用。
- :108-138 的两个通知偏好辅助（`ensureKeepAliveResidentBoot` / `createNotificationPrefBridge`）改吃 §1.3 的 `notifications.read()`：给装配处直接传 `services.chatConfig.notifications.read`（context 里 `const services = ServiceFactory.create(runtime)` 之后，:327 与 :358 用 `services.chatConfig.notifications.read`）。:112、:135 两行 `AppUiPrefIo.readBoolPref` 随之消失。
- 旧模块的非设置页消费方跟着改 import（各一行）：
  - `ChatTabProvider.tsx:62-63`（import 改 `@/lib/repository/repositories` + `@/lib/repository/app-ui-keys`）、:413 → `Repositories.get().uiPref.readBool(appUi, APP_UI_KEY_CHAT_RICH_TEXT, false)`
  - `SubagentSessionScreen.tsx:42-43, 141` 同上（它是会话详情页，不在 §3.2 的设置页清单里，所以只换 import、不要求去掉 `appUi`）
  - §1.5 保留的 `chat-transcript-engine.ts:26`、`vfs-markdown-preview-engine.ts:8` 改经 `Repositories.get().uiPref`

### 1.7 地基阶段要改的测试

只列我确认过 import / mock 路径的；改法统一是「路径指向新家 + mock 注册表」。

| 测试 | 现在 mock / import | 改成 |
|---|---|---|
| `app-ui-keys.test.ts` | `../src/storage/app-ui-keys` | `../src/lib/repository/app-ui-keys` |
| `app-ui-prefs.test.ts` | `../src/storage/app-ui-keys`、`app-ui-prefs` | 新建仓储路径；用例改走 `UiPrefRepository.create` |
| `app-ui-pref-io.test.ts` | `@/storage/app-ui-pref-io`、`app-ui-prefs` | `@/lib/repository/impl/ui-pref.repository` |
| `app-version-guard.test.ts` | `../src/storage/{app-ui-keys,app-ui-prefs,app-version-guard}` | 并入 `ui-pref.repository` 的用例（文件名可改 `ui-pref.repository.test.ts`） |
| `theme-provider-persist.test.tsx` | `@/storage/app-ui-keys`；mock context `{appUi: mockAppUi}` | 键从新路径引；`Services.provide(createAppearanceService({store: mockAppUi}))`，mock context 改 `{status: 'ready'}` |
| `theme-picker-screen.test.tsx` | `@/storage/app-ui-keys` | 键路径 |
| `chat-config-screen-switch.test.tsx`、`chat-config-screen-theme.test.tsx` | mock `@/storage/app-ui-pref-io`、`@/storage/app-ui-keys`、`@/services/agent-finished-notification` | 删前两个，改 `Services.provide(createChatConfigService({...mocks}))` 或 `jest.mock('@/lib/service/services')` |
| `about-screen.test.tsx`、`use-auto-update-check.test.tsx`、`update-check/check-for-updates.test.ts` | `@/storage/update-prefs`、`@/update-check/check-for-updates` 等 | 路径改 `@/lib/service/updates/*`；hook/页面测试 mock 注册表 |
| `novel-master-context-scope-bridge.test.tsx` | mock `../src/storage/app-version-guard`、`@/storage/app-ui-prefs`、`@/storage/app-ui-pref-io`、`@/services/mcp-oauth.service` | 前三个合并成 mock `@/lib/repository/impl/ui-pref.repository`；第四个见 §2.4 |
| `keepalive-resident-boot.test.ts` | `@/storage/app-ui-prefs` | `@/lib/repository/impl/ui-pref.repository` |
| `chat-rich-text-pref.test.ts`、`message-notification-pref.test.ts` | `@/storage/{app-ui-keys,app-ui-pref-io,app-ui-prefs}` | 改断言 `createChatConfigService(...).richText / notifications` |
| `chat-tab-screen.integration.test.tsx`、`composer-fullscreen.test.tsx` | mock `@/storage/app-ui-pref-io` | `@/lib/repository/impl/ui-pref.repository` |

页面测试统一写法（后续各节不再重复）：

```ts
jest.mock('@/lib/service/services', () => ({
    Services: {get: () => ({providers: {providers: mockProviders, providerModels: mockModels}})},
}));
```

原先 `jest.mock('@/hooks/useRuntime', () => ({useRuntime: () => mockRuntime}))` 里的 `mockRuntime` 按域拆成上面的对象即可，断言对象（`jest.fn`）不变。

---

## §2.1 providers

**旧 → 新**

- `src/services/model-display-label.ts` → `src/lib/service/providers/model-display-label.ts`，函数签名 `resolve(runtime, savedModelId)` → `resolve(deps: Pick<ProvidersServiceDeps, 'providers' \| 'providerModels'>, savedModelId)`，逻辑不动。
- 新建 `src/lib/service/providers/providers.service.ts`：`createProvidersService(deps: {providers: ProviderService; providerModels: ProviderModelService; state: PersistentState; savedModelRepo: ProviderServiceBundle['savedModelRepo']})`，成员全部是直接露出：`providers`、`providerModels`、`state`、`savedModelRepo`，外加一个绑定闭包 `modelLabel(savedModelId) = ModelDisplayLabel.resolve(deps, savedModelId)`。`ServiceSet.providers` 即它。
- 老目录 `src/services/chat-agent-meta.ts:14` 还在引 `ModelDisplayLabel`：改成从 `@/lib/service/providers/model-display-label` 引，调用点补一个 deps（它拿得到什么由工程师读文件确认）。

**页面 / 组件改法**

| 文件 | 行 | 改成 |
|---|---|---|
| `ProviderCreateScreen.tsx` | 12, 21, 34 | `Services.get().providers.providers.create(input)` |
| `ProviderDetailScreen.tsx` | 23, 48, 81, 86, 130, 139, 152, 180, 354, 364, 368, 415 | `runtime.providers.*` → `Services.get().providers.providers.*`；`runtime.providerModels.*` → `.providerModels.*`；:48、:354 两处 `useRuntime()` 与依赖数组里的 `runtime` 删 |
| `ProvidersScreen.tsx` | 20, 37, 51, 57, 81, 86, 90, 92, 95, 98, 102 | 同上；`runtime.state.*` → `Services.get().providers.state.*` |
| `ModelSamplingScreen.tsx` | 25, 50, 75, 83, 133, 148, 166, 169 | 同上 |
| `FetchModelsSheet.tsx` | 7, 30, 71, 74, 84, 111 | 同上 |
| `ModelPickerModal.tsx` | 13, 41, 48, 53, 57, 68, 95, 103, 108, 114, 127 | `runtime.sessions.*` → `Services.get().providers.sessions.*`——**这个组件用到 sessions，deps 要加 `sessions: SessionService` 并露出**（它挂在「我的」页的模型选择弹窗上，归 providers 域） |
| `ProfileTabScreen.tsx` | 15-16, 138, 161, 173 | `Services.get().providers.state.getCurrentModelId()`、`.modelLabel(currentId)`；`runtime` 依赖（:158、:178）删 |
| `TokenUsageStatsScreen.tsx` | 233, 243 | `Services.get().providers.providers.list()`、`.savedModelRepo.listByProvider(p.id)` |

`ProvidersScreen.tsx:19` 的 `Result, AppError` import 保留。

**测试**：`provider-create-screen`、`providers-screen-error`、`providers-screen-delete-current-model`、`fetch-models-sheet`、`model-picker-modal-error`、`agent-list-tabs` / `agent-list-delete-confirm`（mock `@/services/model-display-label` → 改 mock 注册表或新路径）、`chat-agent-meta.test.ts`（同）、`token-usage-stats-screen.test.tsx`。

**接线**：`ServiceFactory` 里 `providers: createProvidersService({providers: runtime.providers, providerModels: runtime.providerModels, state: runtime.state, savedModelRepo: runtime.savedModelRepo, sessions: runtime.sessions})`。无收口点。

---

## §2.2 agents

**旧 → 新**

- `services/agent-create.ts`、`agent-picker.ts`、`agent-display-label.ts`、`agent-yaml.service.ts` → `src/lib/service/agents/` 同名文件。每个导出函数的首参 `runtime: MobileNovelMasterRuntime` 换成 `deps: AgentsServiceDeps`，函数体里 `runtime.` → `deps.`，其余不动。`agent-create.ts:4` 引的 `@/config-forms/agent` 不动。
- `services/yaml-shared.ts` + `yaml-document-pick.ts` → 合并为 `src/lib/manager/yaml-document.manager.ts`（namespace `YamlDocumentManager`：`exportWithDialog`、`importWithDialog`、`importPickTypes`；`assertFileName` 收成私有）。它是 agents 与 stats-rules 两个域共用的文档编排，按 §6「跨功能的复用流程下沉到 lib/manager」。两处 `DocumentIo` / `RnFileIo` 的 impl 直引（`yaml-shared.ts:10,12`、`yaml-document-pick.ts:5`）改 `Repositories.get().documentIo / .fileIo`。
- 新建 `src/lib/service/agents/agents.service.ts`：`createAgentsService(deps: {registry: AgentRegistryService; state: PersistentState; sessions: SessionService})`，成员：
  - `registry: deps.registry`、`state: deps.state`、`sessions: deps.sessions`（直接露出）
  - `createBlank(mode?)`：`agent-create.ts:17-29` 搬来，`id` 默认值 `agent-${Date.now()}` 在成员内生成
  - `picker: {loadRows(), loadSessionRows(sessionId), selectWorkspace(agentId), selectSession(sessionId, agentId), isRowSelected(agentId, index, currentId)}` 与常量 `AGENT_PICKER_EMPTY_MESSAGE`（`agent-picker.ts:8`）：`agent-picker.ts:21-81` 搬来
  - `currentDisplayLabel()`：`agent-display-label.ts:10-27` 搬来。注意 :21 的 `AgentRunShared.resolveCurrentId(runtime)` 要的是 core 的 `AgentRunRuntimePort`（`packages/core/src/service/agent/logic/agent-run-shared.ts:44`），**它从入参里读哪些字段我没查**；工程师先读 `agent-run-shared.ts:44-80`，把它实际读的字段列进 deps
  - `exportYaml(agentId)` / `importYaml(agentId)`：`agent-yaml.service.ts:18-59` 搬来，`YamlShared` → `YamlDocumentManager`。`agent-yaml.service.ts` 搬完后只剩这两个函数且都以 `runtime` 为首参，**并入服务文件**，不单独留文件（否则就是 §0.2 第 1 类的转手）。`agent-create` / `agent-picker` / `agent-display-label` 三个小文件同理并入，`lib/service/agents/` 最终只有 `agents.service.ts`
  - `isRowSelected` 是纯函数，随 picker 一起走

**页面 / 组件改法**

| 文件 | 行 | 改成 |
|---|---|---|
| `AgentsSettingsScreen.tsx` | 11, 13, 20 | `Services.get().agents.createBlank(mode)`；删 `useRuntime` |
| `AgentEditorForm.tsx` | 25, 64, 91, 114, 119, 128, 141, 147, 162, 184, 199, 207, 218, 232 | `runtime.agentRegistry.*` → `Services.get().agents.registry.*`；`AgentYamlService.exportYaml(runtime, agentId)` → `.exportYaml(agentId)`，import 同理 |
| `useAgentEditorFormState.ts` | 20, 23, 139, 189, 205, 208, 279, 303 | 第 2 参 `runtime` 改成 `agents: AgentsService`，体内 `runtime.providers.list()` → `agents.providers.list()`——**这里用到 `providers`，deps 加 `providers: ProviderService` 与 `providerModels`**，:208 的 `runtime.providerModels.savedList` 同改；:23 的 `MobileRuntime` 类型删 |
| `AgentList.tsx` | 24, 86, 107-108, 116, 124, 138, 168, 205, 377, 381, 397, 423, 426 | `runtime.agentRegistry.*` → `.registry.*`；`runtime.state.getCurrentModelId()` → `.state.*`；`ModelDisplayLabel.resolve(runtime, id)` → `Services.get().providers.modelLabel(id)` |
| `AgentPickerModal.tsx` | 12, 42, 49-50, 59, 61, 70 | `Services.get().agents.picker.loadSessionRows(sessionId)` / `.loadRows()` / `.selectSession(...)` / `.selectWorkspace(...)`；`AGENT_PICKER_EMPTY_MESSAGE` 与 `AgentPickerRow` 从 `@/lib/service/agents/agents.service` 引 |
| `ProfileTabScreen.tsx` | 17, 154 | `Services.get().agents.currentDisplayLabel()` |

**测试**：`agent-yaml.service.test.ts`（改成 `createAgentsService(mockDeps).exportYaml(id)` 的断言）、`agent-picker-modal.test.ts` / `agent-picker-modal-error.test.tsx` / `agent-picker-session.test.ts`、`agent-editor-form-dirty` / `agent-editor-form-delete-confirm`（mock `@/services/agent-yaml.service` → mock 注册表）、`agent-list-tabs` / `agent-list-delete-confirm`、`session-detail-screen.test.tsx`（mock `@/services/agent-picker`）、`yaml-document-pick.test.ts`（→ `lib/manager/yaml-document.manager`）。注意 :16、:35 两处 `keep-public` 注释写着「测试锁名」，搬完后注释里的文件名要同步或删除。

**接线**：`agents: createAgentsService({registry: runtime.agentRegistry, state: runtime.state, sessions: runtime.sessions, providers: runtime.providers, providerModels: runtime.providerModels, …resolveCurrentId 要的字段})`。无收口点。

---

## §2.3 search

- `services/search-config.store.ts` 整个是 `get(runtime) → runtime.searchConfig` 的单行转手（:25-27），**删除**，不写服务文件。`ServiceSet.search: SearchConfigStore`（core 类型，`runtime/types.ts:52` 已引），工厂里 `search: runtime.searchConfig`。这就是「纯 core 域以成员露出」。
- 页面：`SearchEngineDetailScreen.tsx:33, 42, 96-97` → 删三行，`searchStore` 的九处调用（:159, 275, 290, 330, 333, 336, 497, 568, 612）改成 `Services.get().search.xxx(...)`；`SearchEnginesScreen.tsx:6`（注释）、`:26, 34, 45-46` 同改，调用点 :88, 110, 195, 285。
- 测试：`search-engine-detail-screen-save-reload.test.tsx`（:25 import、:223 mock useRuntime）、`search-engines-screen-reorder.test.tsx` → mock 注册表 `search: mockSearchStore`。
- 接线：工厂一行。无收口点。

---

## §2.4 mcp

- `services/mcp-config.store.ts` 里的 `McpRuntimeSlice`（:31-56）与 `McpRuntimeFactory`（:69-170）是 runtime 装配，不是页面依赖：**搬到 `src/runtime/mcp-slice.ts`**。`runtime/types.ts:53` 与 `create-mobile-runtime.ts:31` 的 import 改 `./mcp-slice`。`McpRuntimeSlice` 类型给 mcp 服务与工厂声明 deps 用，从 `@/runtime/mcp-slice` 引——页面不引它。
- `services/mcp-oauth.service.ts` → `src/lib/service/mcp/mcp-oauth.service.ts`，`(runtime, …)` 首参换 `deps: {mcp: McpRuntimeSlice; secretStore: SecretStore}`；`handleCallbackUrl`（:31-68）同理。
- 新建 `src/lib/service/mcp/mcp.service.ts`：`createMcpService(deps: {mcp: McpRuntimeSlice; secretStore: SecretStore})`，成员：`mcp: deps.mcp`、`secretStore: deps.secretStore`（直接露出），`oauthStart(serverId)`、`oauthAuthorized(serverId)`、`listen()`（绑定 `McpOauthService.start / authorized / listen`）。
- 页面：

| 文件 | 行 | 改成 |
|---|---|---|
| `McpServersScreen.tsx` | 26, 67-68 | 删 `useRuntime`，`const mcp = Services.get().mcp.mcp`；:105, 108, 109, 124, 148, 152, 225, 290 的 `mcp.*` 调用不用动 |
| `McpServerDetailScreen.tsx` | 35, 43, 77-78 | 同上；:162 `runtime.secretStore.has(McpSecretRefs.bearer(serverId))` → `Services.get().mcp.secretStore.has(...)`，:256、:407 同；:162、:432 `McpOauthService.authorized/start(runtime, serverId)` → `Services.get().mcp.oauthAuthorized / oauthStart(serverId)`；:172 依赖里的 `runtime` 删。:121, 122, 133, 154, 224, 261, 266, 270, 278, 495 的 `mcp.*` 不动 |
| `novel-master-context.tsx` | 24, 368 | import 删；`McpOauthService.listen(runtime)` → `Services.get().mcp.listen()`。:240 的 `runtimeRef.current?.mcp.connectionManager.closeAll()` 是装配侧的收尾，留在 context |

- 测试：`mcp-oauth-service.test.ts`（改 deps 形参）、`mcp-config-store.test.ts`（import 改 `@/runtime/mcp-slice`）、`novel-master-context-scope-bridge.test.tsx`（mock `@/services/mcp-oauth.service` → mock 注册表）、`mcp-servers-screen-connect-round.test.tsx`。
- 接线：`mcp: createMcpService({mcp: runtime.mcp, secretStore: runtime.secretStore})`。
- 收口点：无。`mcp-config.store.ts:17-18` 的注释说 core 写路径失败「在本边界转 throw、由 UI 收口」，那是 core 切片的行为，这轮不碰。

---

## §2.5 skills

- 新建 `src/lib/service/skills/skills.service.ts`：`createSkillsService(deps: {skills: () => SkillService; globalMetaVfs(): VfsService; projectMetaVfs(projectId): VfsService; projects: ProjectService; vfsIo: VfsIoService})`，成员：
  - `service: deps.skills`（保持惰性工厂，页面每次 `Services.get().skills.service.listSkills(...)`，与现在的 `runtime.skills()` 逐次新建一致）、`metaVfs: {global, project}`、`projects`、`vfsIo`（直接露出）
  - `exportZip(scope, options)`：`FilesService.exportZip` 的函数体（`files.service.ts:29`）搬来。`FilesService.exportZip` 唯一调用方是 `SkillsSettingsScreen.tsx:205`，搬完**删除** `files.service.ts:28-32`；`FilesService.sessionSaveFile` / `pickBytes` 不动
- 页面 / 组件（全部是 `runtime.skills()` → `Services.get().skills.service`，其余成员同名替换）：

| 文件 | 行 |
|---|---|
| `SkillsSettingsScreen.tsx` | 33, 73, 92, 98, 181-187, 193, 205 |
| `SkillDetailScreen.tsx` | 18, 57, 70, 88, 106 |
| `SkillPanelScreen.tsx` | 32, 48, 62, 72, 101, 109 |
| `NewSkillModal.tsx` | 20, 49, 83, 98, 153, 170, 175（`runtime.vfsIo.import` → `.vfsIo.import`）, 182, 185 |
| `SkillInfoEditModal.tsx` | 15, 38, 82 |
| `SkillPicker.tsx` | 18, 37, 42, 45 |

- 测试：`skill-panel-screen.test.tsx`、`skill-info-edit-modal-contract.test.ts`，以及 grep `@/hooks/useRuntime` 命中的 skills 组件测试。接线一行。
- 收口点：无。

---

## §2.6 storage

- 搬家到 `src/lib/service/storage/`：`services/db-backup.service.ts`、`db-maintenance.service.ts`、`log-export.ts`、`db-maintenance-busy.ts`（模块级 `maintenanceBusy`，cloud-sync 也引）。`(runtime, …)` 首参换 `deps: {conn: TdbcConnection; abortRegistry: AbortRegistry}`（`db-maintenance.service.ts` 只用这两个，`db-backup.service.ts` 另有 :73 的 `runtime.conn` 与 :236、:261、:279、:311 的 abortRegistry）。`log-export.ts` 不吃 runtime，原样搬。
- impl 直引改经注册表：`db-backup.service.ts:26-27`（用点 :49、:73、:290）、`db-maintenance.service.ts:23`、`log-export.ts:9-10` → `Repositories.get().documentIo` / `.fileIo`。搬进 `lib/service` 后这些 import 会被「lib 各层不直接 import impl」守卫拦（`chat-sessions-static-guard.test.ts:347-358`），必须同批改掉。
- `services/log-sink.mobile.ts` **原样保留**：入口装配（`index.js:13,18-19`），与设置页无关；`MIGRATION_DEBT_OLD_DIR_IMPL` 里它的那一行保留。
- 新建 `src/lib/service/storage/storage.service.ts`：`createStorageService(deps: {conn; abortRegistry; kkv; secretStore})`，成员：`backup: {exportViaPicker(), importViaPicker(onRebootstrap)}`、`maintenance: {getStats(), run()}`、`exportLogs()`、`cloudSyncLocalStatus()`（= `CloudSyncConfigStore.getLocalStatus`，绑定 cloud-sync 的 deps）、`cancelBackup()`（= `deps.abortRegistry.abort(ABORT_KEY.backup('local'))`）。`importViaPicker` 的 `onRebootstrap: () => void` 保持，页面传 `retry`。
- 页面 `StorageConfigScreen.tsx`：:21-26 import 删（:27 `agentActivity` 保留）；:42 `useRuntime()` 删，:43 保留 `retry`；:59 → `Services.get().storage.cloudSyncLocalStatus()`；:64 → `.maintenance.getStats()`；:78 → `.cancelBackup()`；:134 → `.maintenance.run()`；:164 → `.backup.exportViaPicker()`；:194 → `.exportLogs()`；:221 → `.backup.importViaPicker(retry)`；依赖数组里的 `runtime`（:61, 69, 79）删。
- 测试：`db-backup.service.test.ts`、`db-maintenance.service.test.ts`、`db-maintenance-busy.test.ts`、`log-export.test.ts`、`storage-config-screen-cancel.test.tsx`（mock 的四个 `@/services/*` 改注册表）、`storage-config-screen-source.test.ts`（:16 import 改新路径；它是读源码断言的测试，改完页面后要同步断言串）。
- 接线：`storage: createStorageService({conn: runtime.conn, abortRegistry: runtime.abortRegistry, kkv: runtime.kkv, secretStore: runtime.secretStore})`。
- 收口点：`db-backup.service.ts:73` 一行超长的 `DatabaseBackupExport.toPath(...)` 调用，搬的时候不要顺手拆行也不要改参数；其余无。

---

## §2.7 cloud-sync

- 搬家到 `src/lib/service/cloud-sync/`：`services/cloud-sync.service.ts`、`cloud-sync-config.store.ts`、`cloud-sync-progress-ui.ts`、`cloud-sync-progress-log.ts`、`map-cloud-sync-sdk-error.ts`（文件名不变，互相之间的相对 import 不变）。
- 首参换 deps：`cloud-sync-config.store.ts` 只用 `{kkv, secretStore}`（:100、:223）；`cloud-sync.service.ts` 我确认到的用点是 `runtime.abortRegistry`（:314、:438、:466、:538）与 :76、:109 两个内部函数收 `runtime`——**`createCoordinator`（:109-211）里还用了什么我没通读**，工程师用 `grep -n "runtime\.\|{.*} = runtime" cloud-sync.service.ts` 把字段列全再定 `CloudSyncServiceDeps`。`accountingRuntime = await onRebootstrap()`（:375、:391、:424）**保持原样**：pull 换库后用 `retryAndWait` 返回的新 runtime 记账，这个语义不经过注册表，行为不变。
- 新建 `src/lib/service/cloud-sync/cloud-sync.service.ts`（聚合文件，同名会冲突——原 `cloud-sync.service.ts` 搬来时**改名为 `cloud-sync-coordinator.ts`**）：`createCloudSyncService(deps: CloudSyncServiceDeps)`，成员：`getConfig()`、`getLocalStatus()`、`setConfig(input)`、`readSecretKey()`（= `cloud-sync-config.store.ts:215` 的 `readSecretKey(secretStore)`）、`getStatusView()`、`testConnection(input?)`、`pull(onRebootstrap, options?)`、`push(options?)`、`cancel()`（= `deps.abortRegistry.abort(ABORT_KEY.cloudSync('local'))`）。类型 `CloudSyncConfigInput` / `CloudSyncLocalStatus` / `CloudSyncProgressUiState` / `CloudSyncProgressListener` 从聚合文件再导出，页面只引这一个文件。
- 页面：

| 文件 | 行 | 改成 |
|---|---|---|
| `CloudSyncConfigScreen.tsx` | 6-7, 15, 46 | import 改 `@/lib/service/cloud-sync/cloud-sync.service`；:55 → `getConfig()`；:95 → `testConnection(toInput())`；:120 `runtime.secretStore.get('cloud-sync/s3-secret-key')` → `readSecretKey()`；:127 → `setConfig(input)`；依赖里的 `runtime` 删 |
| `CloudSyncProgressScreen.tsx` | 18-21, 31-32, 55, 149, 171, 192 | :55 → `Services.get().cloudSync.cancel()`；:149 → `.pull(retryAndWait, pullOptions)`；:171 → `.push(pushOptions)`；`const runtime = useRuntime()` 删，`retryAndWait` 保留；依赖里的 `runtime` 删 |
| `CloudSyncStorageScreen.tsx` | 11, 22, 38, 60 | `.getStatusView()` |

- 测试：`cloud-sync.service.test.ts`、`cloud-sync-config.store.test.ts`、`cloud-sync-config.service.integration.test.ts`、`cloud-sync-progress-log.test.ts`、`map-cloud-sync-sdk-error.test.ts`（路径改新家、首参改 deps）、`cloud-sync-progress-screen-cancel.test.tsx`（mock `@/services/cloud-sync.service` → 注册表）。
- 接线：`cloudSync: createCloudSyncService({abortRegistry: runtime.abortRegistry, kkv: runtime.kkv, secretStore: runtime.secretStore, …列全的字段})`。
- 收口点：`cloud-sync-progress-ui.ts:10-20` 的 `CloudSyncProgressUiState` 是给页面用的展示模型，纯搬家；无。

---

## §2.8 notifications

- `services/agent-finished-notification.ts` **原样保留，不搬**：502 行的模块级单例（:32 `lastFailedNotifyAt`、:84 `keepAliveLabels` 是模块状态，不能按 runtime 重建），消费方一半在聊天流水线（`session-stream-unit-manager.service.ts:112`、`session-lifecycle.manager.ts:11`），8 个测试 mock 这个路径。搬它只换 import 路径、不产生任何分层收益，却要动 11 个文件。
- `ServiceSet.notifications: typeof AgentFinishedNotification`，工厂里 `notifications: AgentFinishedNotification`（§0.2 第 3 类）。不新建服务文件。
- 页面：`ChatConfigScreen.tsx` :517 → `Services.get().notifications.getPermissionStatus()`，:554-555 → `requestPermissionManually()`，:720 → `setResidentEnabled(enabled)`，:725 → `ensurePermission()`（§1.3 表里已列）。
- context 的两个通知偏好辅助改吃 §1.6 的 `services.chatConfig.notifications.read`。
- 测试：`agent-finished-notification.test.ts`、`session-lifecycle.manager.test.ts` 与 5 个 `session-stream-unit-*.test.ts` 的 mock 路径都不变；`chat-config-screen-switch` / `-theme` 两个页面测试原来 mock `@/services/agent-finished-notification`，改成在注册表 mock 里给 `notifications` 一个同名对象。
- 收口点：无。

---

## §2.9 stats-rules

- 新建 `src/lib/service/stats-rules/stats-rules.service.ts`：`createStatsRulesService(deps: {rule: SmartSortRuleService})`，成员：
  - `rule: deps.rule`（直接露出；`SmartSortRuleService` 类型 `runtime/types.ts:39` 已引）
  - `importRules(): Promise<Result<number \| null, Error>>`——把 `SmartSortRulesScreen.tsx:197-205` 的 `YamlShared.importWithDialog(async yaml => {...})` 连同 `importedCount` 的记录搬来，**取消（`yaml == null`）返回 `Result.ok(null)`，成功返回导入条数**；页面的 Alert 确认、`.then` 里的两种 toast（:212-215 及其后）留在页面
  - `exportRules(): Promise<'saved' \| 'cancelled'>`——`SmartSortRulesScreen.tsx:228-230` 的 `rule.exportRules().then(doc => YamlDocumentManager.exportWithDialog(SerializationStringifyText.stringify(doc, 'yaml'), 'smart-sort-rules.yaml'))` 搬来；文件名常量随函数走
  - `YamlShared` → `YamlDocumentManager`（§2.2）
- 页面 `SmartSortRulesScreen.tsx`：:22、:29 import 删；:36 `useRuntime()` 删；:46、:67、:85、:127、:143、:168 → `Services.get().statsRules.rule.*`；:197-205 → `importRules()`（页面的 `.then(async imported => ...)` 结构不变，`importedCount` 局部变量删，改读 `imported.value`）；:228-230 → `exportRules()`；:244-259 `resetDefaults()` 链 → `.rule.resetDefaults()`；依赖数组里的 `runtime`（:48, 73, 92, 132, 145, 177, 259）删。
- `SmartSortRuleEditorScreen.tsx`：:46、:154、:214、:229、:306、:308 → `Services.get().statsRules.rule.listRules / updateRule / createRule`。
- 测试：`smart-sort-rule-editor-screen.test.tsx` 及 grep 命中的其它 smart-sort 测试 → mock 注册表。
- 接线：工厂里 `statsRules: createStatsRulesService({rule: runtime.smartSortRule})`。
- 收口点：`importRules` 把「用户取消」从「`importedCount == null`」改成返回值的 null 位，页面的「取消不提示」分支判断条件变了但表现一样；工程师改完要对一遍 :216 之后那段 `.then`。

---

## §3 接线与守卫

### 3.1 novel-master-context 的装配改动

1. import 增 `ServiceFactory`（`@/lib/service/service-factory`）与 `Services`；删 §1.6 列出的 storage / 旧服务 import。
2. :291 之后加一行 `Services.provide(ServiceFactory.create(runtime));`（§0.1）。`ServiceFactory.create` 内部构造顺序：先 `storage`、`agents`，再 `cloudSync`、`statsRules`（后两者用到前者的产物 / `YamlDocumentManager`）；全部同步、无 IO。
3. :268-269 改走 `Repositories.get().uiPref`；:327、:358 改吃 `services.chatConfig.notifications.read`；:368 改 `Services.get().mcp.listen()`。
4. `failBootstrap` / cancelled 分支不调 `Services.provide(null)`——与 Repositories 一致，卸载清理交给测试。

### 3.2 新增守卫「设置页源码不出现 runtime.」

加在 `__tests__/chat-sessions-static-guard.test.ts`，新 `describe('设置页不直接碰 runtime / 旧服务目录')`：

```ts
const SETTINGS_SOURCES = [
    'screens/tabs/ProfileTabScreen.tsx',
    'screens/stack/AboutScreen.tsx', 'screens/stack/AgentsSettingsScreen.tsx', 'screens/stack/ChatConfigScreen.tsx',
    'screens/stack/CloudSyncConfigScreen.tsx', 'screens/stack/CloudSyncProgressScreen.tsx', 'screens/stack/CloudSyncStorageScreen.tsx',
    'screens/stack/McpServerDetailScreen.tsx', 'screens/stack/McpServersScreen.tsx', 'screens/stack/ModelSamplingScreen.tsx',
    'screens/stack/ProviderCreateScreen.tsx', 'screens/stack/ProviderDetailScreen.tsx', 'screens/stack/ProvidersScreen.tsx',
    'screens/stack/SearchEngineDetailScreen.tsx', 'screens/stack/SearchEnginesScreen.tsx', 'screens/stack/SkillDetailScreen.tsx',
    'screens/stack/SkillPanelScreen.tsx', 'screens/stack/SkillsSettingsScreen.tsx', 'screens/stack/SmartSortRuleEditorScreen.tsx',
    'screens/stack/SmartSortRulesScreen.tsx', 'screens/stack/StorageConfigScreen.tsx', 'screens/stack/TokenUsageStatsScreen.tsx',
    'components/agent/AgentEditorForm.tsx', 'components/agent/agent-editor/useAgentEditorFormState.ts', 'components/agent/AgentList.tsx',
    'components/agent/AgentPickerModal.tsx', 'components/provider/FetchModelsSheet.tsx', 'components/provider/ModelPickerModal.tsx',
    'components/sheet/MetricDetailSheet.tsx', 'components/skills/NewSkillModal.tsx', 'components/skills/SkillInfoEditModal.tsx',
    'components/skills/SkillPicker.tsx',
];
const RUNTIME_TOKEN = /\bruntime\./;
const OLD_SOURCE_IMPORT = /from\s+['"](?:@\/|\.\.\/)+(?:hooks\/useRuntime|services\/|storage\/|update-check\/)/;
```

两条断言：每个文件 `readFileSync` 后不匹配 `RUNTIME_TOKEN`、不匹配 `OLD_SOURCE_IMPORT`；再写一条「守卫有牙」断言 `SETTINGS_SOURCES` 每个文件都存在（`existsSync`），防止清单里的路径失效后静默空转。**允许的例外为零**：`useNovelMaster`（`retry` / `retryAndWait` / `status`）不在拦截范围里，因为 `novel-master-context` 不在 `OLD_SOURCE_IMPORT` 的目录清单里；`@/runtime/agent-activity` 同理。`RUNTIME_TOKEN` 连注释也拦，所以 `ChatConfigScreen.tsx:571`、`SearchEnginesScreen.tsx:6`、`McpServersScreen.tsx:3` 这类提到 `runtime.xxx` 的注释要改写。

### 3.3 守卫常量增删

`chat-sessions-static-guard.test.ts`：

- `DEAD_PATH_TOKENS`（:29-90）**增**：`'services/search-config.store'`、`'services/agent-create'`、`'services/agent-picker'`、`'services/agent-display-label'`、`'services/agent-yaml.service'`、`'services/model-display-label'`、`'services/yaml-shared'`、`'services/yaml-document-pick'`、`'services/update-check-flow'`、`'services/mcp-oauth.service'`、`'services/mcp-config.store'`、`'services/cloud-sync-'`、`'services/db-backup.service'`、`'services/db-maintenance.service'`、`'services/db-maintenance-busy'`、`'services/log-export'`、`'storage/app-ui'`、`'storage/update-prefs'`、`'@/update-check/'`、`'src/update-check/'`。
- `DEAD_PATH_TOKENS` **删**：无。
- `GONE_PATHS`（:93-141）**增**（与上面一一对应，`src/` 前缀）：`src/services/search-config.store.ts`、`src/services/agent-create.ts`、`agent-picker.ts`、`agent-display-label.ts`、`agent-yaml.service.ts`、`model-display-label.ts`、`yaml-shared.ts`、`yaml-document-pick.ts`、`update-check-flow.ts`、`mcp-oauth.service.ts`、`mcp-config.store.ts`、`cloud-sync-*.ts` 五个、`db-backup.service.ts`、`db-maintenance.service.ts`、`db-maintenance-busy.ts`、`log-export.ts`、`src/storage/app-ui-keys.ts`、`app-ui-prefs.ts`、`app-ui-pref-io.ts`、`update-prefs.ts`、`app-version-guard.ts`、`src/update-check`（目录）。
- `MIGRATION_DEBT_OLD_DIR_IMPL`（:185-194）**删**六行：`services/db-backup.service.ts`、`db-maintenance.service.ts`、`log-export.ts`、`yaml-document-pick.ts`、`yaml-shared.ts`；**保留** `db-file-path.ts: 1`、`log-sink.mobile.ts: 1`、`webview-asset-uri.ts: 1`。删掉的那些文件搬进 `lib/service` / `lib/manager` 后必须同批把 impl 直引改成 `Repositories.get()`，否则「lib 各层不直接 import impl」那条先红。
- `placement-rules.test.ts`：`MIGRATION_DEBT_OLD_UI`（:40）与 `MIGRATION_DEBT_SHELL_OLD_UI`（:44）**都不动**——ThemeProvider 没有引老目录界面层，lib/ 下也没有新增对 `components/` / `screens/` 的引用。
- `__tests__/update-check/check-for-updates.test.ts` 的目录名不含被拦的 token（拦的是 `@/update-check/` 与 `src/update-check/`），文件可以不挪，只改 import。

### 3.4 README 与 skill 建议文字

- `src/lib/repository/README.md`：结构图里 `port/` 一行改「八个 *.port.ts」；表格加一行 `ui-pref.port | ui-pref.repository | 手机本地偏好（KKV `nm-mobile-ui`）的读写、更新偏好、版本纪元` 状态「无状态函数包」；「怎么用」补一句 `app-ui-keys.ts` 放键名常量、`port/` 放不下所以与注册表同级。
- 新建 `src/lib/service/README.md`：照 repository README 的口吻写四件事——出口只有 `Services.get().<域>` 与 `ServiceFactory`；`ServiceSet` 在 `service-set.port.ts`；服务用 `createXxxService(deps)` 形态、deps 只收它封装的 core 服务、不持整个 runtime；未注册时 `Services.get()` 直接 assert，单测直接 `createXxxService(mockDeps)`。
- **建议补进 nm-rn-style §6 的文字**（本轮不改 skill 文档，等用户审批）：

  > **服务经注册表取，与仓储同构**：`lib/service/<feature>/` 里的域服务用 `createXxxService(deps)` 工厂创建，`deps` 只收它封装的那几个 core 服务对象，不持整个 runtime；纯 core 的域不写转发函数，把 core 服务作为成员直接露出。应用启动时 `Services.provide(ServiceFactory.create(runtime))`，页面写 `Services.get().<域>.<成员>`，服务自己持有 core 服务，页面里不出现 `runtime`。`ServiceSet` 放 `lib/service/service-set.port.ts`。

---

## §4 风险与保持不变的行为

### 4.1 风险

1. **retry 换代的时序**。`Services.provide` 必须在 `setStatus('ready')` 之前（:293）；页面在 loading 期间整树卸载（`App.tsx:23-31`），所以不存在拿到旧代服务的窗口。云同步 pull 换库后的记账不经过注册表，仍由 `retryAndWait` 的返回值承担。要盯的只有一处：**`ServiceFactory.create` 里不能有 await**，否则会插到 `setStatus` 之后。
2. **搬进 `lib/service` 的文件会触发 impl 守卫**。`db-backup` / `db-maintenance` / `log-export` / `yaml-*` 四组文件搬进新层后，它们对 `repository/impl` 的直引必须同批改成 `Repositories.get()`，并删 `MIGRATION_DEBT_OLD_DIR_IMPL` 对应行；漏一处守卫就红。
3. **`useAutoUpdateCheck` 的「一生只跑一次」**。现在靠 `ranRef` + `[status, appUi]`；改成 `[status]` 后，首次 ready 时 `appUi` 与 `Services` 同时就位（`novel-master-context.tsx:286-294` 同一批），`ranRef` 仍只放行一次，不会重复弹窗。
4. **测试迁移面大**。按 §1.7 与各域「测试」行统计约 45 个测试文件要改 import / mock 路径。各域工程师只跑自己改的测试文件（`npx jest --maxWorkers=2 <文件>`），全量由脚本统一跑。
5. **`AgentRunShared.resolveCurrentId` 读哪些字段没查**。`agent-display-label.ts:11` 把整个 runtime 传给 core（签名是 `AgentRunRuntimePort`，`packages/core/src/service/agent/logic/agent-run-shared.ts:44`）；改成 deps 之前先读该文件 :44-80，把实际读的字段列进 `AgentsServiceDeps`。列不全会改变「当前智能体」的解析结果。
6. **`cloud-sync.service.ts` 的 `createCoordinator`（:109-211）与 `readRemoteRev`（:76）没通读**。deps 字段要 grep 列全；漏一个在运行期才炸，而这条链路上是用户的同步数据。
7. **行尾风格**。仓库里 CRLF 与 LF 混用：实测 `AboutScreen.tsx`、`update-prefs.ts`、`mcp-config.store.ts` 是 CRLF，`repositories.ts`、`files.service.ts`、`novel-master-context.tsx`、`ThemeProvider.tsx` 是 LF。搬文件用整文件内容迁移、保留原行尾；改 LF 文件时不要混进 CRLF。
8. **context 的 `appUi` 本轮还在**。`ChatTabProvider.tsx:198`、`FileMarkdownPreview.tsx:82`、`SubagentSessionScreen.tsx:62` 仍从 `useNovelMaster()` 取 `appUi` 并直接调 `Repositories.get().uiPref`，这是 chat / vfs / 会话详情页的迁移债，不在本次范围。

### 4.2 保持不变的行为（工程师改完逐条对照）

- 设置页每一条 toast 的文案 key 与触发条件不变；通知开关的「存储已写、常驻服务失败只 toast 不回滚」（`ChatConfigScreen.tsx:713-728`）不变。
- 「乐观更新 + 失败回滚」的回滚时机不变（`ChatConfigScreen.tsx:570-585`），`persistSwitchWithRollback` 仍同时接 reject 与 Result 两种失败。
- 主题：读失败回退默认（浅色 / 不跟随 / 默认种子色，`appearance-pref.repository.ts:31-37`）；写失败只 `console.warn` 不冒泡不回滚（`ThemeProvider.tsx:49-52`）；`setMode` 在跟随系统开启时顺带写 `followSystem=false`（:89-92）；手选值 `manualMode` 与仲裁值 `mode` 的区分（:84）不变。
- 云同步：pull 换库后用 `retryAndWait` 返回的新 runtime 记账（`cloud-sync.service.ts:375,391,424`）；取消走 `ABORT_KEY.cloudSync('local')`。
- 存储备份：导入换库后调用页面的 `retry`（`db-backup.service.ts:301,305`）；`maintenanceBusy` 的 acquire / release 配对不变。
- MCP：OAuth 回调的 scheme / host 判定、`pendingAuthorization` 进程内单例、授权成功后作废连接并重连（`mcp-oauth.service.ts:33-37,65-66`）不变。
- 搜索引擎：API key 明文只经 SKSP 写入，页面只消费 `hasKey`（`search-config.store.ts:8-11` 的口径），改法不涉及。
- 更新检查：`!checked.ok` 与 reject 两条失败路径仍由 `AboutScreen.runManualCheck` 的同一个 catch 收口，snooze 判定（`update-prefs.ts:37-42`）不变。

### 4.3 收口点登记（本轮一个都不做，只列出来）

| # | 位置 | 现状 | 为什么本轮不动 |
|---|---|---|---|
| 1 | `storage/update-prefs.ts:24,48,54,62` vs `app-ui-pref-io.ts:42` | 更新偏好的写方法 reject，`writeBoolPref` 返回 Result，同一个仓储里两种形态 | 统一成 Result 会改 `AboutScreen` / `useAutoUpdateCheck` 的失败处理路径（现在靠 try/catch），拿不准可见表现，保持原样 |
| 2 | `McpServersScreen.tsx:225,290`、`McpServerDetailScreen.tsx:261-278` | MCP 写调用失败走 catch / `.catch`，不是 Result | 这是 `mcp-slice`（原 `mcp-config.store.ts:17-18`）的既定口径，改它要连 core 切片一起看 |
| 3 | `StorageConfigScreen.tsx:134,164,221` | 备份 / 清理是 JSX 属性里的 `.then/.catch` 链 | 纯搬家，链式调用不动 |
| 4 | `ProvidersScreen.tsx:81-98`、`TokenUsageStatsScreen.tsx:180,233-243` | `runtime.state` / `savedModelRepo` 直接在页面里解包 | 「纯 core 成员露出」的既定形态，转发函数不写；要收口得先给 core 加聚合接口，不在本轮 |
| 5 | `storage/app-ui-prefs.ts:41-44`（并入仓储后同位置） | `set` reject、`get` 返回 Result | 同 #1 |
| 6 | `SmartSortRulesScreen.tsx:197-216` | 导入用 `importedCount` 外层变量记录条数 | §2.9 改成返回值里的 null 位，是「取消」的表达方式变了、表现相同；工程师要对一遍 `.then` 之后的分支 |
