---
date: 2026-11-29
---

# mobile 重构：项目侧边栏 技术规格（SPEC）

## 设计目标

需求来源：`docs/iterations/mobile-refactor-sidebar/prd.md`（前置 PRD：`docs/iterations/mobile-app/prd.md`）。本次只重构项目侧边栏一个页面，外加它离不开的主题地基；其他页面以后逐个迁移。

本规格要达到：

- 侧边栏完全由 react-native-paper 组件搭成，颜色全部来自主题 token，成为后续页面迁移的样板。
- 项目的删除从「同步级联删除」改为「立即标记 + 后台清理」，任意大小的项目都在标记事务内消失；有会话正在生成时拒绝删除。
- 主题 token 由种子色动态生成，Material 组件与导航框架同源；WebView 宿主的底色本来就按 token 字段取（`apps/mobile/src/webview-host/host-theme-from-tokens.ts`），token 变了它自动跟着变，不需要改动。
- 数据库开启 WAL，读写不再互相阻塞。
- 新代码按「页面 → service → manager → repository → core / 本地数据」落地（manager 与 repository 在 `lib/` 下），不引用旧目录的界面层。

## 总体方案

### 一、core：软删除、后台清理、复制去重、WAL

现状：`DefaultProjectService.delete` 在单个事务里级联删除项目下的全部数据（`packages/core/src/service/chat/impl/project.service.ts:91-147`），大项目耗时随会话数线性增长。`chat_project` 现有列：`id, name, agent_config_json, created_at_ms, updated_at_ms`。

改法：

1. `chat_project` 加列 `deleted_at_ms INTEGER NULL`。NULL 表示在用；非 NULL 表示已删、待清理。它等价于一个布尔软删标记，只是存的是删除时间（软删除的通行写法 `deleted_at`）。这一列同时就是「待清理队列」，不需要新表，应用被杀后重启扫一遍非 NULL 的行即可续跑。
2. `delete(ids)` 改为单事务，按顺序做三件事：
   - 存在性检查：任一 id 在 `chat_project` 里不存在**或已被标记**，整个事务回滚并返回 `CHAT_NOT_FOUND`。
   - 忙碌检查：这些项目下只要有 `session_run_state` 处于 `starting` 或 `running`，回滚并返回新错误码 `PROJECT_BUSY`，什么都不改。
   - 界面层在删除请求返回前给这些项目加「删除中」锁，重复触发直接忽略（否则第二次会因「已被标记」报不存在）。这是界面行为，见「三、mobile：侧边栏」第 6 条。
   - 标记：把每个 id 的 `deleted_at_ms` 置为当前时间；删掉这些项目的 `session_run_state` 行（一条带索引的 DELETE，避免重启时把已删项目的运行状态水合成幽灵单元，见 `apps/mobile/src/services/session-stream-unit-manager.service.ts:715`）。
3. 现有的级联删除事务体抽出为内部方法 `purge(conn, project)`，**按会话拆成小事务**：
   - 每个会话一个事务：删消息 → `SessionFsServiceFactory.deleteData`（检查点、引用计数减一、revision 清理）→ 清会话 kkv → 删会话 VFS 前缀 → 删该会话的 workplace 规则（scope 是 `session:{sid}`，注意与 VFS 的 `session:{pid}:{sid}` 不是同一个键）。每个小事务内部保持原代码注释要求的顺序，不跨会话重排。
   - 最后一个小事务：**先再查一次该项目有没有 `starting`/`running` 的运行状态行**（防「标记之后才提交的生成任务」），有则跳过该项目，保留标记等下一轮；没有才删项目级数据（run_state、会话行、技能负清单、项目与 meta 两个 VFS scope 的 revision 清理、项目 scope 的 workplace 规则）和项目行。
   - 每一步都是按 id 或前缀删除，中途被杀后重启从剩下的会话继续。
   - 全部小事务提交后跑 `DeferredBlobGc.run` 与 `DeferredFileCacheGc.run`，异常只记录不抛出。
4. `purgeDeleted()`：列出全部 `deleted_at_ms IS NOT NULL` 的项目，逐个 `purge`；模块级 promise 做单飞守卫；返回清理个数。**无论清了几个项目，结束时都无条件跑一次两个 GC**（防止上一次清到最后一步被杀、项目行已删、blob 没人回收）。
5. `list()`、`get()`、`listAgentConfigs` 只返回未删的行。仓储的 `findById` 保持原样（能查到已删行），供清理路径和会话服务使用。已标记未清理期间，`sessions.listByProject(已删项目)` 仍能返回会话行，界面到不了那里，属已知边界。
6. `copy` 的副本名去重：事务内取现有项目名，依次尝试「原名 (copy)」「原名 (copy) 2」「原名 (copy) 3」…，取第一个未占用的。
7. `SessionService` 增加服务层导出 `listByParentSession(parentSessionId)`（仓储层已有，服务层缺一行转发；见 `apps/mobile/src/screens/tabs/chat-tab/useChatTabScope.ts:683-694` 的 TODO(AM-1) 注释）。
8. **开启 WAL**：
   - `PRAGMA busy_timeout=5000` 与 `PRAGMA journal_mode=WAL` 在 bootstrap 里执行，位置必须是**进入 `conn.transaction` 之前**，并且在 `user_version` 已是新版本时的提前返回之前。原因：事务内切换 WAL 会直接报错；`busy_timeout` 是每个连接的属性，不持久，每次打开连接都要设。WAL 是数据库文件的持久属性，开过一次就一直保持。
   - 导出链路已有「先 checkpoint 再拷贝」（`packages/core/src/infra/db-backup/export-database-backup.ts:42`），两端的 checkpoint 实现现在已是 `PRAGMA wal_checkpoint(FULL)`（`apps/desktop/src/main/runtime/connection.ts:68-70`、`apps/mobile/src/db/connection.ts:98-101`）。本次改为 `PRAGMA wal_checkpoint(TRUNCATE)` 并检查返回的 `busy` 为 0，不为 0 则导出失败并提示。读返回行必须走驱动的查询接口（`conn.query`），现在的 `conn.execute` 拿不到结果，照抄会永远读成 0。
   - 导入覆盖主库文件后，删除主库旁残留的 `-wal`、`-shm` 文件（它们属于旧库）。
   - 导入流程在覆盖前会先拷一份当前库做回退副本（`apps/desktop/src/main/services/db-backup.service.ts:129`、`apps/mobile/src/services/db-backup.service.ts:106`）。WAL 下这份副本必须完整：改为**先关闭连接再拷贝**（关闭时 SQLite 会把 WAL 并回主库）。
   - 导出时的 `scrubInDatabase` 会 ATTACH 导出副本并删三张表（`provider-table-snapshot.ts:65`），WAL 下写入会落在副本的 `-wal` 里，靠 DETACH 时合并；加一条断言保证导出完成后副本旁没有残留 `-wal`。

**为什么清理要拆小事务**：nm 用单个数据库连接，SQLite 同一时刻只允许一个写事务，一个大事务跑 800 ms 期间其他写入只能在后面排队。WAL 解决的是「写的时候不能读」；写入排队仍然存在，所以清理还要拆成每个会话一个小事务，两次事务之间其他写入能插进来。这也是 SQLite 删除大量数据的通行做法。

**为什么忙碌检查挡不住全部竞态**：忙碌检查挡的是「运行状态行已经写入」的生成任务；漏的是「标记事务提交之后才写运行状态行」的生成任务（生成写消息走 `message.service.append`，不查项目）。所以第 3 条的清理末尾再查一次，形成第二道防线。

### 二、mobile：主题地基

现状：`ThemeProvider` 从 KKV 读 `theme` 键（默认 `light`）得到明暗，`Tokens.forMode` 返回 19 个颜色字面量；`PaperProvider` 在 `ThemeProvider` 外层且不传 theme（`apps/mobile/src/App.tsx:31-45`），用的是 paper 默认紫色；导航主题只覆写了背景色（`apps/mobile/src/navigation/RootNavigator.tsx:142-153`）。81 个文件使用 `useTheme`（按调用点统计；含 Provider 自身的文本匹配是 85），全部按字段取色。

改法：

1. **token 结构只增不改名**。`ThemeTokens` 从 19 键增到 26 键：`onPrimary`、`primaryContainer`、`onPrimaryContainer`、`surfaceVariant`、`onSurfaceVariant`、`outline`、`outlineVariant`。
2. **token 值由种子色生成，默认种子色是蓝色**（`#007AFF`，待真机看效果后可调）；用户自定义后换成用户的颜色。全新安装的界面因此从蓝色变成蓝色，背景和表面带一点蓝色调。
3. **种子色 → token 的映射表**（`SchemeTonalSpot(hct, isDark, 0)` 的角色）：

| token 键 | 来源 |
|---|---|
| `primary` / `onPrimary` | `primary` / `onPrimary` |
| `primaryContainer` / `onPrimaryContainer` | 同名角色 |
| `background` | `background` |
| `surface` | `surface` |
| `surfaceVariant` / `onSurfaceVariant` | 同名角色 |
| `headerBackground` / `tabBarBackground` / `bgSecondary` | `surface` |
| `surfaceElevated` | `surface` 与 `primary` 在 RGB 空间混色，`primary` 占 8%（与 paper 的 elevation level2 同公式；算法输出是 ARGB 整数，先用 `hexFromArgb` 转成串，再手写十行以内的 RGB 混色，不引入 `color` 包） |
| `text` | `onSurface` |
| `outline` / `outlineVariant` | 同名角色 |
| `textSecondary` | `onSurfaceVariant` |
| `textTertiary` | `outline` |
| `border` | `outline` |
| `borderLight` | `outlineVariant` 加 60% 不透明度 |
| `selection` | `primary` 加 33% 不透明度（现在是 `#007AFF55`） |
| `tabBarActive` | `primary` |
| `tabBarInactive` | `onSurfaceVariant` |
| `success` / `warning` / `warningMuted` / `danger` | 固定字面量，不随种子色变 |

未被映射的角色（`secondary`、`tertiary`、`error` 系、`inverse*`、`scrim`、`shadow`）不进 `ThemeTokens`，但给 paper 主题用。paper 的 `surfaceDisabled`、`onSurfaceDisabled`、`backdrop` 三个键在算法里没有对应角色（paper 自己也是按固定公式算的），直接继承对应模式基底（`MD3LightTheme` / `MD3DarkTheme`）的同名默认值。种子色存 `#RRGGBB` 字符串；读出非法值时回退默认蓝色。
4. **Material 组件接通**：纯函数 `buildPaperTheme(tokens, mode)`。浅色以 `MD3LightTheme`、深色以 `MD3DarkTheme` 为基底（传入完整 theme 后 paper 不再自动跟随系统明暗，深色必须自己从深色基底构造）；`colors` 整对象给全（`MD3Colors` 共 32 个标量键，缺一个就是 `undefined`）：nm 有对应 token 的取 token，没有的（`secondary`、`secondaryContainer`、`tertiary`、`tertiaryContainer`、`error`、`errorContainer`、`onSecondary`、`onSecondaryContainer`、`onTertiary`、`onTertiaryContainer`、`onError`、`onErrorContainer`、`onBackground`、`inverseSurface`、`inverseOnSurface`、`inversePrimary`、`shadow`、`scrim`）取算法同名角色，`surfaceDisabled`、`onSurfaceDisabled`、`backdrop` 继承基底；`elevation` 六档按 paper 的 `getDynamicThemeElevations` 公式自己实现（paper 没有导出它）；`fonts`、`roundness`、`animation` 继承基底。`App.tsx` 的 Provider 顺序改为 `NovelMasterProvider > ThemeProvider > PaperThemeBridge > PaperProvider(theme) > …`，桥组件在 `ThemeProvider` 内构造并 `useMemo`。
5. **导航主题同源**：`useTheme()` 额外暴露 `seedColor`；`RootNavigator` 用它构造浅、深两套 paper theme，再调两次 paper 的 `adaptNavigationTheme`（一次 `{reactNavigationLight, materialLight}`，一次 `{reactNavigationDark, materialDark}`）。
6. **偏好**：`app-ui-keys.ts` 加 `themeFollowSystem`（默认 `'false'`）和 `themeSeedColor`（无默认，缺失即默认蓝色）。旧键 `theme` 语义不变，继续存手选的明暗。
7. **明暗仲裁只有一处**：`shell/providers/ThemeProvider.tsx`。它通过 `lib/repository/appearance-pref.repository.ts` 读写偏好，计算：`followSystem ? 系统明暗 : 手选明暗`。对外暴露下面第 7 条末尾列的五个方法。context 的值面固定为：`mode`、`tokens`、`loaded`、`seedColor`、`followSystem`，以及方法 `previewSeedColor`（只改内存，供取色页拖动预览）、`persistSeedColor`（写入并落盘）、`clearSeedColor`、`setFollowSystem`、`toggleMode`。
8. **顶栏明暗按钮在跟随系统打开时的行为**：按下 = 关闭跟随系统，并把手选明暗写成当前界面明暗的反面。这个分支收在 `ThemeProvider.toggleMode` 里，`AppHeader` 不用改。PRD 的「关闭时用顶栏按钮手选的明或暗」由此闭环。
9. **聊天配置页**：加一行 `ProfileMenuItem`「主题色」（右侧显示当前色值）跳到取色页，加一个 `ProfileSwitchItem`「跟随系统明暗」，两者都调第 7 条的 context 方法，不直接读写偏好。
10. **取色页**：新 stack 页面，用 `reanimated-color-picker`（纯 JS，peer 依赖已满足）。它的 `onChange`/`onComplete` 只接受 worklet，更新 React 状态要走 JS 回调：`onChangeJS` 节流（约 80 ms）调 `previewSeedColor` 预览；**`onCompleteJS`（每次手势结束）立即调 `persistSeedColor` 持久化**，不留「离开页面才存」的窗口；「恢复默认」清键并回到默认蓝色。

### 三、mobile：侧边栏

现状：`ProjectDrawer`（`apps/mobile/src/components/chrome/ProjectDrawer.tsx`）是 RN `Modal` + `fade`，props 驱动；项目增删改逻辑在 `useChatTabScope`（`apps/mobile/src/screens/tabs/chat-tab/useChatTabScope.ts:504-534, 679-716`），删除是前端循环逐个调 core。

改法：

1. 侧边栏作为浮层组件落在 `features/projects/components/`，仍由宿主 `ChatTabScreen` 渲染；开关状态继续走 `ChatTabNavContext` 的 `projectDrawerOpen`，返回键处理不变。
2. 容器：RN `Modal`（透明）+ reanimated 驱动的滑入/滑出。`index.js` 根部挂 `GestureHandlerRootView`，**`Modal` 内部再包一层 `GestureHandlerRootView`**（Android 上 Modal 内的手势必须这样），面板上挂手势，向左滑超过阈值即关闭。`@gorhom/bottom-sheet` 本次不动。
3. paper 5.15.5 **没有 BottomSheet 组件**。底部菜单用 `ui/sheet/` 自己封装：RN `Modal` 透明 + reanimated 从底部滑出，选项用 paper 的 `TouchableRipple`。其余用 paper 组件：头部 `IconButton`、行 `List.Item` + 自封装头像、行尾 `Menu`、批量态 `Checkbox`、确认框 `Portal` + `Dialog`、命名弹窗 `Dialog` + `TextInput`。这些组合封装成 `ui/` 下的通用件，侧边栏只用 `ui/` 的封装拼。
4. **项目图标**：`ProjectIcon` 组件，有自选 emoji 时按字符显示（字号与自动 emoji 一致），有自定义图片时显示 `Image`（圆角方形，40dp，加载失败回退自动 emoji），都没有时显示按项目 id 选出的自动 emoji。
5. **数据流**：`features/projects/service/projects.service.ts` 是页面唯一出口（`deleteMany`、`copy`、`create`、`rename` 等都定义在这里；`deleteMany` 包装 core 的 `delete(ids)`），页面通过 `hooks/use-project-drawer.ts` 调用。`useChatTabScope` 里与项目相关的四个回调（新建、重命名、删除、复制）改为调用该 service。分层的硬规则：**core 的业务服务（项目、会话）只能经 repository 调用**——`project.repository.ts` 以参数只收它封装的那几个 core 服务对象（`runtime.projects`、`runtime.sessions`），不持完整 runtime；manager 需要的运行时上下文（会话流管理的 `forgetSession`）与两个缓存模块（`SessionViewCache`、`ChatTranscriptScrollCache`，仍在 `src/services/`，属「运行时上下文可暂用旧位置」）由 service 以参数注入，manager 不自己取。
6. **删除流程**（`lib/manager/project-lifecycle.manager.ts`）：
   1. 调 `projects.deleteMany(ids)`（service 方法，内部由 manager 经 repository 调 core 的 `delete(ids)` 执行标记）；请求返回前给这些项目加「删除中」锁，重复触发直接忽略。返回 `PROJECT_BUSY` 时提示「删除失败，会话正在生成中」，界面不变。
   2. 标记成功后立刻从界面状态里移除；当前项目指针靠现有的 `MobileScope.load` 对账自动落到第一个项目。
   3. 清内存：用 `sessions.listByProject` + 新导出的 `sessions.listByParentSession` 列出该项目全部会话（含子 agent 会话；此时仓储 `findById` 不过滤，列得出来），逐个 `forgetSession`，再 `SessionViewCache.clearByProject`、`ChatTranscriptScrollCache.clearByProject`。
   4. 删除这些项目的图标文件并清掉 emoji 图标键。
   5. 触发后台清理（不等待）。
7. **复制**：行尾菜单加「复制项目」；service 里按项目 id 维护「复制中」集合，复制中显示进度、禁止重复触发；复制不改变当前项目。
8. **全选**：批量态头部接上「全选 / 全不选」，状态来自 `useBatchSelection`。

### 四、mobile：图标文件

目录规则（全部在 `fs.dirs.DocumentDir` 下，即 app 私有的 `files/`）：

```
files/images/
├── project-icon/<projectId>.jpg     本次：一个项目一个文件，固定名
├── model-input/<projectId>/<uuid>.jpg   将来：给模型读的图
└── model-output/<projectId>/<uuid>.jpg  将来：模型生成的图
```

顶层按用途分目录；图标用固定文件名，换图就是覆盖、移除就是删文件，不需要任何索引。

选图与裁剪用 `react-native-image-crop-picker`（0.52.0，支持 RN 新架构，Android 13+ 走系统相册选择器、不需要任何权限，自带裁剪界面与 FileProvider）：`mediaType: 'photo'`、`cropping: true`、`width: 240, height: 240`、`cropperCircleOverlay: false`、`compressImageQuality: 0.9`。**Android 上输出固定是 JPEG**，所以文件扩展名是 `.jpg`。它依赖 uCrop，需要 jitpack 仓库：本项目 `android/build.gradle` 只有 `buildscript.repositories`，要新增 `allprojects { repositories { maven { url 'https://www.jitpack.io' } } }`，加在 `buildscript` 里无效。

**emoji 图标**：精选清单住 `lib/icons/project-emoji.ts`（约 180 个、按类别分组，每项带英文名供搜索）；选择面板是 `ui/sheet/IconPickerSheet.tsx`（emoji 网格 + 搜索 + 「自定义图标…」两级弹窗的第一级）。所选 emoji 存 nm-mobile-ui KKV（键 `projectIconEmoji.<projectId>`，空串即未设置），读取时校验字符在精选清单内，不在按没有图标算；与图片二选一，设一个清另一个，删除项目与启动扫尾两者都清（编排住 `lib/manager/project-icon.manager.ts` 与 `startup-cleanup.manager.ts`）。

**图标孤儿扫尾**：桌面端或命令行删除项目不会经过手机，手机上的图标文件会残留。手机启动时的后台清理步骤里加一步：列出 `files/images/project-icon/`，对照 `projects.list()`，删除不在列表里的文件，同时清掉这些项目残留的 emoji 图标键。这一条是对 PRD「移动端删除流程接上图标删除」的延伸（PRD 字面只写了手机端删除），属于「不留孤儿数据」目标的必要补全。

PRD 未覆盖、本规格主动补的决策共两项，验收时按此口径：图标孤儿扫尾（上一段）；CLI 也触发后台清理（见变更点清单）。

## 最终项目结构

本次新增/迁移的部分（老目录未动到的文件照常存在）：

```
apps/mobile/src/
├── index.js                              加 GestureHandlerRootView 包裹
├── App.tsx                               Provider 顺序调整
├── shell/
│   └── providers/
│       ├── ThemeProvider.tsx             从 theme/ 迁入，扩种子色与跟随系统
│       └── PaperThemeBridge.tsx          把 nm token 交给 PaperProvider
├── ui/
│   ├── theme/
│   │   ├── tokens.ts                     从 theme/ 迁入，ThemeTokens 增键
│   │   ├── scheme.ts                     种子色 → ThemeTokens（纯函数，含上面的映射表）
│   │   ├── paper-theme.ts                ThemeTokens → paper MD3Theme（纯函数）
│   │   └── ThemeContext.tsx              useTheme
│   ├── button/                           paper Button 封装
│   ├── drawer/                           侧滑容器（Modal + 两层 GestureHandlerRootView + reanimated + 手势）
│   ├── sheet/                            底部菜单（Modal + reanimated 滑出 + TouchableRipple）
│   ├── dialog/                           确认框、文本输入框（Portal + Dialog）
│   ├── batch/                            批量头部、复选框（Checkbox）
│   └── avatar/                           圆角方形图片头像
├── lib/
│   ├── hooks/use-batch-selection.ts      从 hooks/ 迁入（原文件改为转出口）
│   ├── repository/                       跨功能的仓储：appearance-pref.repository.ts（外观偏好唯一读写口）、project.repository.ts、project-icon.repository.ts（封装 core 服务、本地文件、KKV）
│   ├── manager/                          repository 之上的复用流程：project-lifecycle.manager.ts、project-icon.manager.ts、startup-cleanup.manager.ts
│   └── app-images/
│       └── app-image-paths.ts            图片目录规则（纯函数）
├── features/
│   ├── projects/
│   │   ├── components/                   ProjectDrawer、ProjectRow、ProjectIcon、ProjectRowMenu
│   │   ├── hooks/use-project-drawer.ts
│   │   ├── service/projects.service.ts
│   │   └── types.ts
│   └── appearance/
│       ├── screens/ThemePickerScreen.tsx （直接用 useTheme 暴露的方法，无独立 service）
│       └── components/                   取色面板、恢复默认按钮
└── （老目录）theme/、hooks/useBatchSelection.ts 保留为转出口文件，其他不动

packages/core/
├── resources/sql/schema/chat.sql                         加列
├── resources/sql/mapper/chat-project.mapper.xml          过滤、markDeleted、listDeleted
├── resources/sql/mapper/session-run-state.mapper.xml     按项目查进行中的条数
├── src/infra/sql-template/generated/*                    重新生成
├── src/bootstrap/novel-master-bootstrap.ts               事务外 PRAGMA + SCHEMA_BOOT_VERSION 21 + 列对齐
├── src/domain/chat/repositories/project.port.ts + impl   markDeleted、listDeleted
├── src/domain/session-run-state/*                        countActiveByProject
├── src/service/chat/project.port.ts + impl/project.service.ts
├── src/service/chat/session.port.ts + impl/session.service.ts   导出 listByParentSession
├── src/errors/error-codes.ts、i18n/keys.ts、错误文案    PROJECT_BUSY
├── src/infra/db-backup/export-database-backup.ts、两端 checkpoint 实现
├── resources/i18n/ui/{zh-CN,en-US}/workspace.yaml、model.yaml
└── src/i18n/generated-catalog.ts                        重新生成

apps/desktop/src/main/runtime/connection.ts                启动时触发一次 purgeDeleted
apps/desktop/src/main/services/db-backup.service.ts       checkpoint 实现、导入前关连接
```

放置规则（同步写进 `nm-rn-style` skill §6）：

- 依赖只能向下：页面与 hooks → service → lib/manager → lib/repository → core / 本地文件 / KKV。
- service 之间不相互依赖；跨功能的复用逻辑下沉到 `lib/`。
- repository 之外没有任何代码直接调用 core 的业务服务或读写本地文件、KKV；manager 及以上通过 repository 拿数据，运行时上下文与缓存模块经参数注入例外。
- 功能之间不相互引用内部文件；共用的东西放 `ui/` 或 `lib/`。
- `shell/` 可以依赖 `lib/` 与 `features/`；`ui/theme` 的 context 是全局基础设施，各层都可使用。
- 重构过的功能不引用旧目录的界面层；文案、运行时上下文、缓存模块在 `lib/` 有对应物之前可暂用旧位置。

## 变更点清单

### core

| 文件 | 改动 |
|---|---|
| `resources/sql/schema/chat.sql` | `chat_project` 加 `deleted_at_ms INTEGER NULL` |
| `resources/sql/mapper/chat-project.mapper.xml` | `list`、`listAgentConfigs` 加 `WHERE deleted_at_ms IS NULL`；新增 `markDeleted`、`listDeleted`。**不改 `selectColumns`**（它同时喂 INSERT 的占位符，见文件内注释），新列只进新语句 |
| `resources/sql/mapper/session-run-state.mapper.xml` | 新增按 `project_id` 统计 `starting`/`running` 条数的语句 |
| `src/infra/sql-template/generated/` | `npm run gen:sql-mapper` 重新生成，不手改 |
| `src/bootstrap/novel-master-bootstrap.ts` | 进入事务前执行两条 PRAGMA；`SCHEMA_BOOT_VERSION` 20 → 21；`SCHEMA_COLUMN_ALIGNMENTS` 加新列 |
| `src/domain/chat/repositories/project.port.ts`、`impl/sqlite-project.repository.ts` | 加 `markDeleted(ids, ts)`、`listDeleted()`；`findById` 不动 |
| `src/domain/session-run-state/`（port、sqlite impl） | 加 `countActiveByProject(projectId)` |
| `src/service/chat/project.port.ts` | `delete` 签名改为 `delete(ids: string[])`；新增 `purgeDeleted(): Promise<Result<number>>` |
| `src/service/chat/session.port.ts`、`impl/session.service.ts` | 新增 `listByParentSession` |
| `src/service/chat/impl/project.service.ts` | `list/get` 过滤；`delete` 改为检查 + 标记；级联体抽成按会话分小事务的 `purge`，末尾复查运行状态并清 workplace；`purgeDeleted` 单飞、无条件跑 GC；`copy` 去重 |
| `src/errors/error-codes.ts`、`src/i18n/keys.ts`、错误文案 catalog | 新错误码 `PROJECT_BUSY`（含 messageKey 与中英文案，三处缺一即编译红）；桌面端和命令行删除遇到它时显示文案 |
| `src/infra/db-backup/export-database-backup.ts` | checkpoint 改为 `wal_checkpoint(TRUNCATE)` + `busy=0` 校验，读返回行走查询接口 |
| `apps/desktop/src/main/runtime/connection.ts`、`apps/mobile/src/db/connection.ts` | `DesktopDb.checkpoint`、`checkpointMobileDatabase` 从 FULL 改为 TRUNCATE 并返回结果 |
| `resources/i18n/ui/zh-CN/workspace.yaml`、`en-US/workspace.yaml` | 新增 `ui.project.copy`、`ui.project.copying`、`ui.project.delete_busy`、`ui.project.icon_set`、`ui.project.icon_change`、`ui.project.icon_remove`、`ui.nav.theme_picker`、`ui.theme.reset_default` |
| `resources/i18n/ui/zh-CN/model.yaml`、`en-US/model.yaml` | 新增 `ui.chat_config.theme_seed`、`ui.chat_config.follow_system` |
| `src/i18n/generated-catalog.ts` | `node scripts/gen-i18n-catalog.mjs` 重新生成（没有 npm 别名） |
| `test/chat/chat.services.test.ts`、`test/bootstrap/*` | 软删、批量、续清理、复制去重、workplace 清理、WAL 用例 |

三端调用点：`apps/desktop/src/main/ipc/handlers/projects.ts` 的 delete handler 与 `apps/cli/src/project/commands.ts` 的 delete 命令需适配新签名（传单元素数组）。

### desktop 与 cli

| 文件 | 改动 |
|---|---|
| `apps/desktop/src/main/runtime/connection.ts` | 连接就绪后 fire-and-forget 调一次 `purgeDeleted`，异常只记录 |
| `apps/desktop/src/main/services/db-backup.service.ts` | 导入前先关连接再拷回退副本；导入后清 `-wal`/`-shm` |
| `apps/cli/src/runtime.ts` | 打开库后 fire-and-forget 调一次 `purgeDeleted`（CLI 与桌面端共用同一个库文件，不挂的话纯命令行用户的数据永不回收） |

### mobile

| 文件 | 改动 |
|---|---|
| `package.json` | 加 `@material/material-color-utilities@^0.4.0`、`reanimated-color-picker@^5.3.0`、`react-native-image-crop-picker@^0.52.0` |
| `android/build.gradle` | 新增 `allprojects { repositories { maven { url 'https://www.jitpack.io' } } }` |
| `index.js` | 根部挂 `GestureHandlerRootView` |
| `src/App.tsx` | Provider 顺序：`ThemeProvider` 挪到 `PaperProvider` 外层，中间加 `PaperThemeBridge` |
| `src/theme/tokens.ts`、`src/theme/ThemeProvider.tsx` | 实现迁走，原文件改为转出口 |
| `src/hooks/useBatchSelection.ts` | 实现迁走，改为转出口 |
| `src/storage/app-ui-keys.ts` | 加 `themeFollowSystem`、`themeSeedColor` |
| `src/db/connection.ts` | checkpoint 实现 |
| `src/navigation/types.ts`、`RootNavigator.tsx`、`header-config.ts` | 注册 `ThemePicker`；导航主题改用 `adaptNavigationTheme` |
| `src/screens/stack/ChatConfigScreen.tsx` | 加「主题色」行与「跟随系统明暗」开关 |
| `src/runtime/novel-master-context.tsx` | bootstrap 里 runtime 就绪后调一次 `lib/manager/startup-cleanup.manager.ts`（一行调用） |
| `src/services/db-maintenance.service.ts` | VACUUM 前的防御性 checkpoint 与新语义并存，保留；相关注释按 WAL 口径更新 |
| `src/components/chrome/AppHeader.tsx` | 不改（跟随系统时按钮的分支在 `ThemeProvider.toggleMode`） |
| `src/screens/tabs/ChatTabScreen.tsx` | 渲染点改为 `features/projects` 的 `ProjectDrawer` |
| `src/screens/tabs/chat-tab/useChatTabScope.ts` | 新建、重命名、删除、复制四个回调改为调用 `ProjectsService` |
| `src/services/db-backup.service.ts` | 导入前先关连接再拷回退副本；导入后清 `-wal`/`-shm` |
| `jest.config.js` | 需要时加 `react-native-gesture-handler/jestSetup`；`reanimated-color-picker` 用局部 mock |
| `__tests__/chat-tab-screen.integration.test.tsx` | mock 改指向新导出 |
| `__tests__/use-chat-tab-scope-*.test.ts` | 随删除流程重写调整 |

## 详细实现步骤

- Step 1 — phase-foundation-theme — blocking: yes — qa: auto：core i18n 加全部新文案键（双语，含 `PROJECT_BUSY` 错误文案），重新生成 catalog，重建 core dist。
- Step 2 — phase-foundation-theme — blocking: yes — qa: auto：建 `ui/theme/`：迁入 `tokens.ts` 并给 `ThemeTokens` 增键，新增 `ThemeContext.tsx`、`scheme.ts`（实现上面的映射表）、`paper-theme.ts`；装 `@material/material-color-utilities`；旧 `theme/` 文件改为转出口。单测：主色色阶为 40（浅）/80（深），`onPrimary` 与 `primary` 对比度 ≥ 4.5；提示色四键不随种子色变；非法种子色回退默认；elevation 六档全部非空且无 paper 默认紫色；paper theme 的 32 个颜色键全部非空且无默认紫色。
- Step 3 — phase-foundation-theme — blocking: yes — qa: auto：`lib/repository/appearance-pref.repository.ts`；`shell/providers/ThemeProvider.tsx` 迁入并扩展（读三键仲裁，暴露五个方法）。`App.tsx` 调整 Provider 顺序并加 `PaperThemeBridge`。单测：全新安装浅色；开关打开时跟随系统、关闭时保持手选；开关打开时点顶栏按钮 = 关闭跟随并写入反向明暗；持久化失败不冒泡。
- Step 4 — phase-foundation-theme — blocking: yes — qa: auto：`RootNavigator` 两次 `adaptNavigationTheme` 生成导航主题。单测：导航主题的 primary/background 与 token 一致。
- Step 5 — phase-foundation-ui — blocking: yes — qa: auto：建 `ui/` 通用件（button、drawer、sheet、dialog、batch、avatar），全部基于 paper 组件、颜色只取 token。`index.js` 挂 `GestureHandlerRootView`。每件一个渲染单测（先跑冒烟确认 paper 与 gesture-handler 在 Jest 下能渲染，不行就补 jestSetup）。
- Step 6 — phase-foundation-ui — blocking: yes — qa: auto：建 `lib/hooks/use-batch-selection.ts`（旧文件转出口）、`lib/app-images/app-image-paths.ts`。单测：路径纯函数输出。
- Step 7 — phase-core-soft-delete — blocking: yes — qa: auto：core 加列、改 mapper、重新生成、bump 表版本与列对齐。单测：老库（无该列）跑 bootstrap 后有该列；`npm run gen:sql-mapper -- --check` 通过。
- Step 8 — phase-core-soft-delete — blocking: yes — qa: auto：仓储加 `markDeleted`、`listDeleted`、`countActiveByProject`；service 的 `list/get/listAgentConfigs` 过滤，`delete(ids)` 改为检查 + 标记；级联体抽成 `purge`（含按会话分小事务与末尾复查，复查即在此步完成）。单测：删除后 list/get 不含该项目；批量含不存在或已标记的 id 时整体回滚；有进行中任务时返回 `PROJECT_BUSY` 且数据不变；清理末尾发现新的进行中任务时跳过该项目。
- Step 8b — phase-core-soft-delete — blocking: no — qa: manual_dev：用之前拉取的真机库副本（不入库）手动跑一次标记耗时基准，目标 < 20 ms（电脑）。
- Step 9 — phase-core-soft-delete — blocking: yes — qa: auto：`purgeDeleted` 单飞实现，按会话小事务，返回个数，结束时无条件跑 GC。单测：标记 3 个后 purge 清掉 3 个且列表为空；级联范围逐一断言无残留（消息、检查点、文件缓存、会话 kkv、VFS 三个 scope、run_state、技能规则、workplace 项目 scope 与会话 scope、项目行）；用 `test/helpers/failure-injection.ts` 在第二个会话处注入中断，重跑后仍清干净；清了 0 个项目时 GC 仍被调用。
- Step 10 — phase-core-soft-delete — blocking: yes — qa: auto：`copy` 去重；`SessionService.listByParentSession` 转发。单测：连续复制两次得到「(copy)」与「(copy) 2」；复制后当前项目不变；`listByParentSession` 返回直接子会话。
- Step 11 — phase-core-soft-delete — blocking: yes — qa: auto：desktop delete handler 与 CLI delete 命令适配新签名并显示 `PROJECT_BUSY` 文案；desktop 与 CLI 打开库后各触发一次 `purgeDeleted`。desktop/CLI 现有测试跑通。
- Step 11a — phase-core-wal — blocking: yes — qa: auto：bootstrap 在进入事务前、提前返回之前执行两条 PRAGMA；两端 checkpoint 实现为 TRUNCATE + `busy=0`；导入前先关连接再拷回退副本；导入后删 `-wal`/`-shm`。单测（用新建的临时目录文件库夹具，因为内存库不支持 WAL）：bootstrap 后 `PRAGMA journal_mode` 返回 `wal`；版本已最新的库再次打开时 `busy_timeout` 仍被设置；导出完成后副本旁无残留 `-wal`；导入后无残留事务日志。
- Step 11b — phase-core-wal — blocking: no — qa: manual_dev：两个独立连接在驱动层验证「写入期间读取不被阻塞」。
- Step 12 — phase-theme-seed — blocking: yes — qa: auto：`ChatConfigScreen` 加「主题色」行与「跟随系统明暗」开关，调 context 方法。单测照 `chat-config-screen-switch.test.tsx` 扩展（该测试的 `useTheme` mock 只有 tokens 字段，需补 `followSystem`、`seedColor` 与新方法）。
- Step 13 — phase-theme-seed — blocking: yes — qa: auto：装 `reanimated-color-picker`，建 `features/appearance/screens/ThemePickerScreen.tsx`，注册导航三件套；拖动时 `onChangeJS` 节流调 `previewSeedColor`，`onCompleteJS` 调 `persistSeedColor`，「恢复默认」清键。单测：选色后 context 的 token 变化且偏好已写入；重新挂载后读回保持；恢复默认后 token 回到默认值。
- Step 14 — phase-sidebar — blocking: yes — qa: auto：建 `lib/repository/project.repository.ts`（封装 `runtime.projects`、`runtime.sessions`）、`features/projects/`：`service/projects.service.ts`、`hooks/use-project-drawer.ts`、`components/`（Drawer、Row、Icon、RowMenu）。行只显示图标、名称、「当前」标识、行尾菜单；头部纯图标按钮；批量态含全选。`ChatTabScreen` 渲染点切换，`useChatTabScope` 四个回调改调 service。单测：渲染断言（无「更新于」、无会话数）；菜单含重命名/复制/删除；全选后已选数等于项目数；新建后列表多一项。
- Step 15 — phase-sidebar — blocking: yes — qa: auto：复制流程（行尾菜单 → service → core `copy`），复制中状态锁与进度提示。单测：复制中再次触发被忽略；复制后当前项目不变。
- Step 16 — phase-project-icon — blocking: yes — qa: auto：装 `react-native-image-crop-picker`，`android/build.gradle` 加 `allprojects` jitpack；建 `lib/repository/project-icon.repository.ts`（exists/write/remove/list）、`lib/manager/project-icon.manager.ts`（选图 → 裁剪 → 落盘 → 删旧图）；`ProjectIcon` 有图显示图片、无图显示 emoji；行尾菜单加「设置图标」「移除图标」。单测（mock picker 与 blob-util）：设置后文件存在且路径以 `.jpg` 结尾；更换后旧图不残留；取消不产生文件；移除后文件被删。
- Step 17 — phase-delete-flow — blocking: yes — qa: auto：建 `lib/manager/project-lifecycle.manager.ts`：经 repository 调 core `delete(ids)` 做标记 → 成功则清内存缓存（全部会话含子会话）→ 删图标文件 → 触发后台清理；`PROJECT_BUSY` 时提示「删除失败，会话正在生成中」且界面状态不变。`useChatTabScope` 的删除回调改走 manager。单测：忙碌时界面状态不被移除且有提示；标记完成前重复触发被忽略；成功时标记完成后才清缓存；删除当前项目后当前项目落到列表第一个。
- Step 18 — phase-cleanup-recovery — blocking: yes — qa: auto：建 `lib/manager/startup-cleanup.manager.ts`（调 repository 触发 `purgeDeleted`、列图标目录对照项目列表删孤儿），`novel-master-context.tsx` 的 bootstrap 里 runtime 就绪后只留一行调用（不等待，异常只记录）。单测针对 manager（仓库现有套件都 mock 了 `novel-master-context`，没有走真实 bootstrap 的夹具，不去新建）：触发一次后台清理；孤儿图标被删、在用项目的图标保留。
- Step 19 — phase-verify — blocking: yes — qa: auto：mobile `npm run typecheck`、`npm run lint`（warning 数不增加）、`node tools/nm-style/bin/nm-style.mjs check --changed`；core `npm test`（Metro 未运行时）；mobile 相关 Jest 单文件跑绿；desktop 相关测试跑绿。
- Step 20 — phase-verify — blocking: no — qa: manual_user：真机验证：默认蓝色配色观感；种子色算法在 Hermes 上出包正常；相册选择器与裁剪界面可用；取色页拖动流畅；侧边栏滑动关闭；大项目删除即时消失且杀进程重启后清干净；备份导出再导入数据完整。
- Step 21 — phase-skill-doc — blocking: no — qa: auto：更新 `.agents/skills/nm-rn-style/SKILL.md` §6（目录树加 repository/manager，放置规则改为上面的六条，补数据规则），去掉草稿标记。

## 测试策略

- core 用现有「真 SQLite 内存库 + `unwrap(outcome)`」写法，在 `test/chat/chat.services.test.ts` 追加；WAL 相关用例用新建的临时目录文件库夹具（内存库上 `journal_mode=WAL` 是静默无效的）；性能与并发断言是手动基准，不入常规套件。
- mobile：纯函数（scheme、paper-theme、app-image-paths）直接单测；组件用 TestRenderer；picker、blob-util、reanimated-color-picker 用 `jest.mock` 局部覆盖；全量 Jest 用低并发跑。
- 三端可见性：core 层过滤一次覆盖，desktop/CLI 只需现有测试通过。
- 真机项不作为自动门禁。

### 测试用例

- T-T1 — blocking: yes — 默认种子色（蓝色）生成的 token 通过色阶与对比度检查（Step 2）
- T-T2 — blocking: yes — 种子色接近白色时主色仍为色阶 40/80，`onPrimary` 对比度 ≥ 4.5（Step 2）
- T-T3 — blocking: yes — 提示色四键不随种子色变化（Step 2）
- T-T4 — blocking: yes — paper theme 的 32 个颜色键与 elevation 六档全部来自 token/角色，无默认紫色残留；导航主题与 paper 主题一致（Step 2、4）
- T-T5 — blocking: yes — 明暗仲裁：开关关 → 手选值；开关开 → 跟随系统；全新安装 → 浅色；开关开时点顶栏按钮 → 关闭跟随并反转明暗（Step 3）
- T-T6 — blocking: yes — 取色即时生效、手势结束即持久化、重新挂载后读回保持、恢复默认清键（Step 3、13）
- T-C1 — blocking: yes — 删除后 `list/get` 不含该项目；批量含不存在或已标记 id 整体回滚；有进行中任务时返回 `PROJECT_BUSY`（Step 8）
- T-C2 — blocking: yes — `purgeDeleted` 清理后各表无残留，含 workplace 项目 scope 与会话 scope；清理中途打断后续跑仍清干净（Step 9）
- T-C3 — blocking: yes — 副本名去重；复制后当前项目不变（Step 10）
- T-C4 — blocking: yes — desktop/CLI 删除调用新签名后行为不变（Step 11）
- T-C5 — blocking: yes — 文件库开库后为 WAL；每次打开都设 `busy_timeout`；导出后副本无残留 `-wal`；导入后无残留事务日志（Step 11a）
- T-S1 — blocking: yes — 侧边栏渲染：行内容、头部图标按钮、菜单三项、全选（Step 14）
- T-S2 — blocking: yes — 复制中防重入（Step 15）
- T-I1 — blocking: yes — 图标设置/更换/取消/移除的文件行为（Step 16）
- T-D1 — blocking: yes — 删除流程：标记 → 清缓存 → 删图标；忙碌时提示且不改界面；重复触发被忽略；删当前项目后自动切到第一个（Step 17）
- T-D2 — blocking: yes — 启动清理 manager 触发一次后台清理与一次图标扫尾（Step 18）

## 兼容性或迁移说明

- 表结构：只加一个可空列，老库启动时由 bootstrap 的列对齐补上；`SCHEMA_BOOT_VERSION` 升到 21。回滚到旧版本后，已标记未清理的项目会重新出现在列表里（旧版本不认识该列），数据不会丢。
- `ProjectService.delete` 签名从 `delete(id)` 改为 `delete(ids)`：三端调用点同批修改，core 内没有其他调用方。
- token 只增键不改名，81 个消费方零改动；默认配色由蓝色变为蓝色，所有页面的默认观感随之变化。
- 偏好新增两个键，旧 `theme` 键语义不变；旧版本读到新键会忽略。
- 新增三个 npm 依赖与一个 maven 仓库；`@gorhom/bottom-sheet` 维持现状。
- **WAL 是全局数据库配置，影响桌面端和所有功能**：开启后数据库目录会多出 `-wal`、`-shm` 两个文件。旧版本 nm 读 WAL 模式的库没有问题，旧版本导出备份前也会做 checkpoint（但它不检查是否完成）；真正的缺口在旧版本的导入——它不删残留的 `-wal`/`-shm`，回退副本也是在关连接前拷的。所以 WAL 与导入修法必须同一个提交，发版后不要再用旧版本导入备份。
- `listAgentConfigs` 过滤掉已删项目后，`find-saved-model-references` 不再把它们算作「仍在引用」；这些项目反正要清，不影响保存的模型。
- 深色模式下未迁移页面里写死成白色的「主色文字」对比度本来就不达标（现状 `#0A84FF` 上白字），种子色不会让它更糟，留给各页面迁移时改用 `onPrimary`。

## 风险与回滚方案

- **生成中的会话与删除的竞态**：两道防线（删除事务内的忙碌检查、清理末尾的复查）。单连接下事务持锁期间没有并发写入，复查能挡住标记之后才写运行状态的任务；残余窗口是「清理的最终事务提交之后」才开始写的任务，可能留下孤儿消息。窗口极窄，先接受，真机复现再让生成受理处拒绝已标记项目。
- **清理期间的写入排队**：已按会话拆小事务；单个会话数据量很大时那一个事务仍可能偏长，真机上观察，必要时再按消息分批。
- **WAL 的平台差异**：Android 与桌面端驱动不同（op-sqlite / better-sqlite3 系），PRAGMA 在两端都要实测；文件库夹具只在 Node 侧覆盖，Android 侧靠 Step 20 真机验证。
- **jitpack 可达性**：CI 与本机 gradle 需要能访问 `jitpack.io`；不可达时裁剪库装不上，需要换方案（用现成的文件选择器 + 自己写裁剪界面）。
- **种子色算法在 Hermes 上未实测**：装包后第一步就在真机跑一次生成，出问题则只 vendor 需要的模块。
- **裁剪库在新架构上的表现未实测**：0.50 起官方声明支持，真机验证前不做批量迁移。
- **取色器与 reanimated 4 的组合未实测**：peer 范围满足，真机验证拖动流畅度。
- **`@material/material-color-utilities` 整包进 bundle**：它只有一个入口，无法按子路径引入；打进包的实际体积以出包后为准，过大再 vendor。
- **手势在 Jest 下无语义**：滑动阈值行为只靠真机验证。
- 回滚：全部改动在 `refactor/mobile` 分支，按 phase 提交；core 的加列与签名变更集中在 Step 7–11 一个提交，WAL 与备份修法是单独一个提交，都可单独 revert；mobile 新结构都是新增文件，旧文件的改动只有渲染点、四个回调、Provider 顺序与聊天配置页两行，revert 后旧侧边栏恢复可用。

## 附：真机验收后的配色修订（2026-11-30）

用户真机验收后否决了 Step 2 的两处做法，`ui/theme/scheme.ts` 已按下列口径改写，T-T1/T-T2 断言同步更新：

1. **主色不再取 Material 3 tonal spot 的固定色阶（原 40/80）**。实测：种子色 `#29FF00` 出来是 `#406835`，`#FF0000` 出来是 `#904B40`——饱和度被砍到 36、明度钉死，和用户选的颜色差着两个颜色。现在主色与主色容器保留种子色的色相与饱和度（饱和度上限 96），明度只在保证可读的范围内收拢（浅色 25–80，深色 65–90）；主色上的文字优先白字，对比度不足 4 时改用同色相深字（`onPrimary`）。
2. **背景、文字、边框改为中性灰白，不随种子色变**；paper 的 elevation 六档改为 surface 掺黑/白。原来 surface、onSurfaceVariant、outline、elevation 都带主题色调，整页泛黄泛绿。
3. 老页面里压在主色上的写死白字（`SegmentedControl`、`FormChipGroup`、`Buttons`、`ConfigListCard`、`MonthRangePickerSheet`、`ChatSessionListPanel` 的「当前/生成中」徽标）改为 `tokens.onPrimary`，否则浅主色下看不清。
