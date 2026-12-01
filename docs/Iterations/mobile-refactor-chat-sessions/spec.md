---
date: 2026-11-30
---

# mobile 对话页会话管理重构 技术规格（SPEC）

需求来源：`docs/iterations/mobile-refactor-chat-sessions/prd.md`（前置 PRD：`docs/iterations/mobile-refactor-sidebar/prd.md`）。所有路径相对仓库根；`core` = `packages/core`，`mobile` = `apps/mobile`。行号以 `refactor/mobile` @ `30195b126` 为准，仅作定位线索。

## 设计目标

1. core 会话侧补齐「软删除 + 删除守卫 + 异步复制」，机制与项目软删除同构，三端共用。
2. mobile 会话管理按既有分层样板（页面 → service → manager → repository → core）重写，界面 Material 化，顶栏采用 HeroUI 首页形态。
3. 不动聊天主体（消息 WebView、输入区、对话主流程）；`ChatConversationPanel` 只在 Step 13 改文件浏览器的接线。

## 总体方案

### A. core：会话表四列 + 两条后台链

`chat_session` 新增四列（全部 `NULL` 允许，走列对齐，不走 migration）：

| 列 | 含义 |
|---|---|
| `deleted_at_ms` | 软删除标记，`NULL` = 在用（与 `chat_project` 同义） |
| `copy_status` | `NULL` = 普通会话；`'copying'` = 复制进行中；`'failed'` = 复制失败 |
| `copy_source_session_id` | 占位会话的来源会话 |
| `copy_source_seq` | 复制边界：只复制来源 `seq <= 该值` 的消息 |

**软删除链**（照搬 `DefaultProjectService.delete / purgeDeleted` 的形态）：

- `SessionService.delete(ids: string[])`：事务内 `countAlive` 全对上 → 枚举每个会话的子孙树 → 树内任一会话 `run_state` 处于 `starting/running` 则抛 `SESSION_BUSY`（带第一个忙碌的会话 id）→ `markDeleted` 整棵树。返回 `Result<void>`。
- `SessionService.purgeDeleted()`：模块级单飞槽；`listDeleted` 即队列；每个会话一个小事务，内容 = 现 `deleteSessionTree` 的单会话段 **加上** `workplace.deleteScope('session:{sid}')`（现状单删会话漏清 workplace，本次补齐）；末尾 `DeferredBlobGc` + `DeferredFileCacheGc`；循环尾重新 `listDeleted`，并像项目 purge 一样用「本轮已处理」集合防止单个失败会话被反复拉回。
- 过滤：`listByProject`、`listByParentSession`、`listAgentConfigs` 加 `deleted_at_ms IS NULL`；`findById` 不过滤（与项目先例一致），`SessionService.get` 用 `isDeleted` 判定后返回 `CHAT_NOT_FOUND`。
- purge 枚举与 fork 标题编号所用的「不过滤列表」走新语句 `listAllByProject`（含已删、含子会话）。

**活动时间**：现状 `chat_session.updated_at_ms` 只在改名和换绑定配置时更新，发消息不更新。本次让 `MessageService.append` 一并更新所属会话的 `updated_at_ms`（新 mapper 语句 `touchUpdatedAt`）。现状只有带用量记录的分支开事务，普通分支是裸插入；本次把普通分支也包进事务，两条语句原子。只更新消息所属的那一行，子会话的消息不冒泡到父会话。这一列同时是列表副标题时间（固定本地日期时间 `yyyy-MM-dd HH:mm`；2026-12-01 用户拍板变更，提交 e8b99f3f0）的显示源和下文回退规则的依据；不做历史数据回填，升级前就没再聊过的会话首次回退可能偏旧，下一次发消息即自愈。

**异步复制链**：

- `SessionService.copy(id): Promise<Result<ChatSession, AppError>>`：校验来源（在用、自身不是 `copying`，否则 `SESSION_COPYING`）→ 取来源当前 `MAX(seq)` 作为边界 → 小事务插入占位行（标题沿用现有命名规则，`copy_status='copying'`、记来源与边界，`agent_config_json` 照抄）→ 返回占位会话。**不再复制任何数据**，`LongTaskHooks` 从 copy 签名移除。
- `SessionService.resumeCopies(): Promise<Result<void, AppError>>`：单飞；`listByCopyStatus('copying')` 逐个处理。每个任务的步骤：
  1. 来源不在用（已删/不存在），或占位行本身已不存在（被项目 purge 连带硬删）→ 清掉占位残留数据；行还在则标记为删除。任务结束。
  2. **从头重做**：先清占位会话的残留（消息、checkpoint、run_state、`session:{pid}:{sid}` VFS 前缀、workplace `session:{sid}`、session KKV）——幂等的前提，重启续做不靠游标。清理一律按 session id 执行，行已不存在时是合法的空操作。
  3. 事务 1（会话级一次性）：`VfsTreeCopy.copyTree` + live-head revision + workplace `copyScope`（即 `ForkCopySeeder.seed` 里非消息的部分）。
  4. 事务 2..n：按 `seq` 分批（每批 200 条）`messages.batchInsert` + `seedCheckpoints` 按批播种，只取 `seq <= copy_source_seq`，每批 200 条，checkpoint 经 `seedCheckpoints` 按批播种（不逐条插入）；**复查放在每批的事务内**（先查来源在用、占位行存在且未标记删除，再写这批消息），不满足则回滚本批、走步骤 2 的清理后结束。`seedMessages` 只做消息插入与 checkpoint 播种，不得重跑 revision 追加或 blob 校验（那两样只在步骤 3 做一次，重跑会重复计数）。
  5. 末事务：`copy_status = NULL`。
  6. 任一步抛错：该占位 `copy_status = 'failed'`，继续下一个任务；整体错误 `log.warn` 后返回；返回值与 `purgeDeleted` 同款：有任务失败则 `Result.err(首个错误)`，否则 `ok`。`resumeCopies` 只处理 `copying`，不自动重试 `failed`。
- 整轮结束（含清理分支）调度 `DeferredBlobGc` 与 `DeferredFileCacheGc`，与 `purgeDeleted` 对齐。
- `ForkCopySeeder` 拆成 `prepareTarget(...)`（步骤 3）与 `seedMessages(...)`（步骤 4），`MessageService.fork` 改用两者拼回原语义（fork 仍是一次事务，新会话 `copy_status` 为 `NULL`）。
- **写入与来源拦截**：`MessageService.append` 的目标、`MessageService.fork` 与 `SessionService.copy` 的**来源**若 `copy_status='copying'` → `SESSION_COPYING`。生成入口因此在 core 层被挡住；`failed` 的占位可以删除、可以进入，但不能作为 fork / copy 的来源（含半批数据），同样返回 `SESSION_COPYING`。

**事件与触发点**：`resumeCopies` 与 `purgeDeleted` 的宿主触发点一一对应——mobile `StartupCleanupManager.run`、desktop `runtime/connection.ts`、cli `runtime.ts`（均在现有 `projects.purgeDeleted()` 旁加一行，fire-and-forget）。

### B. 返回值统一

- core 会话侧全部返回 `Result`：`copy` 由 `Outcome<ChatSession>` 改为 `Result<ChatSession>`；新增错误码 `SESSION_BUSY`、`SESSION_COPYING`（`error-codes.ts`，编号接 `PROJECT_BUSY=106005` 之后，落地时确认未占用；文案键 `error.chat.session_busy`、`error.chat.session_copying`，zh-CN / en-US 镜像）。
- mobile 会话侧 service 方法一律 `Result<T>`；忙碌、复制中靠错误码区分，hook 用 `switch`/`if` 按码分支。`ProjectDeleteVerdict`（项目侧）不在本次范围，保持原样。

### C. mobile 分层与界面

- 数据流：`features/chat/{screens,components,hooks}` → `features/chat/service` → `lib/manager` → `lib/repository` → core。运行管理器（`sessionStreamUnitManager`）的触点收进 `lib/manager/session-lifecycle.manager.ts`（清内存）与 `features/chat/service`（活跃集合与订阅），列表组件不再 `useRuntime()`。
- 界面：
  - 目录：对话页整个功能迁入 `features/chat/`（`screens/tabs/ChatTabScreen.tsx` + `chat-tab/` 全部 10 个文件），聊天主体的文件只搬家不改内容。项目侧边栏的四个组件 `ProjectDrawer`、`ProjectRow`、`ProjectRowMenu`、`ProjectIcon` 与 `use-project-drawer.ts` 只有一个宿主——对话页，它们的业务流程本来就在 `lib/manager`（项目生命周期、图标）与 `lib/repository`，所以本步从 `features/projects/` 原样迁到 `features/chat/components|hooks/`；迁完 `features/projects/` 只剩 `service/` 与 `types.ts`，`projects.service` 是对外的唯一出口；迁入对话页的文件里原来的 `../types`、`../service/projects.service` 相对导入改为 `@/features/projects/service/projects.service`（类型由它转出口，`ProjectIconChoice` 等本来就住在 lib 的类型直接引 lib），`use-project-drawer.ts:32–33` 硬编码老路径的 keep-public 注释同步改。`AppHeader` 连同它依赖的页面标题配置 `navigation/header-config.ts`（`PAGE_HEADER_CONFIG`）一起迁入 `shell/navigation/`——顶栏是应用外壳的一部分（skill §6 把「页面标题配置」归在 `shell/navigation/`），不算纯组件，所以不进 `ui/`；它对 `navigation/HeaderContext`、`navigation/ChatTabNavContext` 的依赖本轮不动（整个老 `navigation/` 目录将来整体迁入 `shell/navigation/`）；`mobile-scope.ts` 迁入 `lib/manager/mobile-scope.manager.ts`，`useMobileScope` 迁入 `lib/hooks/`。还在老目录的引用方只改 import 路径。文件浏览器：逻辑下沉 `lib/`，界面变纯组件进 `ui/`（见下「文件浏览器」条）。`components/ui/SegmentedControl`、`components/batch/ManageHeader`、`BatchCheckbox`、`components/ui/TextPromptModal`、`components/sheet/BottomSheetMenu` 仍被其它老页面使用，本次保留不动。
  - 顶栏 = 现 `AppHeader`（☰ / 居中项目名 / 明暗切换）**不变**，新增 `subrow` 插槽；对话页在 subrow 放一行「胶囊标签槽（会话 | 项目工作区，按内容宽）+ 右侧「新建会话」图标按钮（`chat-plus-outline`）」，对应 `examples/ui-style-demos/heroui.html` 首页形态（`h-subrow`，872–890）。进入会话后 subrow 隐藏。
  - 会话列表：`FlatList` + `SessionRow`（对照 heroui demo 的 `.h-row` 卡片：surface 底、圆角 14、13/14 内边距、轻阴影；左侧 40×40 圆角 12 的主色浅底图标块；标题 15/600 + 固定本地日期时间 `yyyy-MM-dd HH:mm`、字号 13（2026-12-01 用户拍板变更，提交 e8b99f3f0）；右侧徽标 + 行尾 `IconButton`，批量态该位换成 `BatchCheckbox`（占原「⋯」菜单位，见 Step 11））打开 `SessionRowMenu`（paper `Menu`，`menuCornerRadius` token）。徽标（生成中 / 已中断 / 当前 / 复制中 / 复制失败）用新 `ui/badge/Badge`。
  - 批量态：`ui/batch/BatchBar` + `ui/batch/BatchCheckbox`；重命名 `ui/dialog/TextInputDialog`；删除确认 `ui/dialog/ConfirmDialog`（替换两处 `Alert.alert`）。
  - 标签：新 `ui/tabs/Tabs.tsx`，样式对照 heroui demo 的 `.h-subrow .tabs`（整条是 surfaceVariant 底的全圆胶囊槽，高 40；选中项文字加重为主文字色，未选中为次级文字色；不画底边），替换 `components/ui/SegmentedControl` 在对话页的用法。
  - 文件浏览器（`VfsFileManager`，1174 行）有 4 个宿主：`ChatConversationPanel`、`ChatSessionListPanel`、老目录的 `GlobalTemplateScreen`、`SkillDetailScreen`。功能之间不能互相引组件，所以本次把它的逻辑下沉、界面提成纯组件：
    - `lib/repository/vfs.repository.ts`：包 core 的 `VfsService` / `WorkplaceService` / `VfsEntryOps` / `VfsMove`——list、纯 VFS 的 create / delete / rename、目录规则读改、规则按前缀删改（`deleteRulesUnderLogicalPrefix` / `renameRulesUnderLogicalPrefix`）、`scopeRootPath`、`RuleSnapshot.refresh`，以及 `sessions.pullSessionTemplate` / `pushSessionTemplate`（模板拉取 / 回推按钮背后的 core 调用）。参数只收这几个 core 服务对象。
    - `lib/repository/vfs-io.repository.ts`：现 `vfs-zip` / `vfs-single-file` / `vfs-character-card` 三个 service 原样迁入（picker + 缓存落盘 + core 调用；技能页面也在用，属跨功能仓储），签名不变，冲突时的 confirm 闭包契约不变。
    - `lib/manager/vfs-file.manager.ts`：复用流程——reload 数据流（list + 目录规则 + 智能排序 + 孤儿过滤 + 行映射）、删除 / 移动 / 改名 / 创建的编排（含保护路径校验、自交与祖先拦截、`migrateDirRename`、批次末 composer 状态刷新）、导入导出编排、规则变更后 snapshot 刷新；`workplace-operations` 九个导出的去向：`cycleFileInclusion` / `toggleDirRuleEnabled` / `setDirRuleEnabled` / `batchSetDirRulesEnabled` / `migrateDirRename` 进本文件；`scopeRootPath` 进 `vfs.repository`；`dirRuleToForm` / `defaultDirRuleForm` / `emptyDirRuleForm` 是表单映射，进 `ui/vfs-file-manager/dir-rule-form.ts`（纯函数）；`workplace-rule-delta-draft.service`（23 行）内联消掉。
    - `lib/manager/user-vfs-turn.manager.ts`：现 `user-vfs-turn-execute.service` 原样迁入；`vfs-operations.service` 拆掉——纯 VFS 部分进 `vfs.repository`，session 域包装进这个 manager。
    - `lib/vfs/`：`vfs-row-mapper`、`vfs-direct-children-order`、`vfs-move-path` 三个纯函数模块原样迁入（无 React 无状态；`FileReferencePicker` 同步改 import）。
    - `lib/hooks/useVfsFileManager.ts`：文件浏览器的控制器 hook——持有 currentPath / rows / loading / 批量选择 / 弹窗开关，调 manager 与 repository，处理 Alert、toast、confirm 闭包；宿主只调这一个 hook 再渲染纯组件。**重挂语义**：现状 `ChatConversationPanel.tsx:428–434` 用 `key={session-vfs-${sessionId}-…}` 整体重挂来重置 `currentPath`（注释明载 v1.5.30~33 因此连坏四个版本）；状态搬进 hook 后只给纯组件加 key 不再重置 hook 状态，所以 hook 不直接挂在长寿的宿主上，而是挂在一个小的「带 key 的内层组件」里（`ChatConversationPanel` 内的 `SessionVfsBrowser`、`WorkspacePanel`、两个老栈页各自的包装），key 的组成照抄现状。
    - `ui/vfs-file-manager/`：纯组件 `VfsFileManager`（顶栏 + 列表 + 菜单装配 + 徽标）、`VfsPromptModal`、`VfsMoveDirPicker`、`styles.ts`、`dir-rule-form.ts`、`TemplateSyncButton` / `TemplateSyncButton`（自 `components/vfs/` 迁入并提纯：去掉内部的 `useRuntime()` 与直调 core，动作经 props 回调，回调由 hook 经 manager → repository 提供）；批量选择状态机 `use-vfs-batch.ts` 放 `lib/hooks/`（与 `use-batch-selection` 同处，ui/ 不放 hook）。props 从「直传 core 服务对象」改为传 hook 给出的 `rows / state / actions`；不 import `services/`、`features/`、`shell/`、`navigation/`，行类型从 `lib/vfs/vfs-row-mapper` 引。它对老目录 `components/sheet/BottomSheetMenu`、`components/sheet/DirectoryRuleSheet`（后者依赖 `services/fill-policy-mobile`）的 import 本轮保留，登记为过渡债务，T-U0 的黑名单因此不含 `components/`。
    - `features/files/service/files.service.ts`：`features/files` 的唯一出口，包 manager + repository，返回 `Result`；供其它功能做程序化操作（`FileEditorScreen` 的 session 保存、技能页的 zip 导出与 pickBytes）。工作区分支的宿主：现状 `ChatSessionListPanel.tsx:175` 在「项目工作区」分支直接渲染 `VfsFileManager`（项目范围），`ChatTabProvider.tsx:229` 的 `workspaceVfsRef` 也指向它；Step 12 删掉 `ChatSessionListPanel` 后，由新 `features/chat/components/WorkspacePanel.tsx` 承接（项目范围、无 pull/push，内部就是带 key 的内层组件 + 纯组件），`workspaceVfsRef` 落到它上面。四个宿主（`ChatConversationPanel`、`WorkspacePanel`、`GlobalTemplateScreen`、`SkillDetailScreen`）都是「调 `useVfsFileManager` + 渲染 `ui/vfs-file-manager`」，功能之间零组件引用。
    - 样式：`badgeColors`（1007–1016）三色换 `Badge`（`'in'` → `tone='primary' variant='soft'`，`'follow'` → `tone='warning' variant='soft'`，`'muted'` → `tone='neutral' variant='soft'`），`ManageHeader` / `BatchCheckbox` 换 `ui/batch`，行内联样式收敛到 StyleSheet。功能与对外行为不变。
    - 编辑器族（`CodeEditorWebView`、`RichDocumentWebView`、`FileMarkdownPreview`、各 bridge、`file-annotate-gate` 等）属文件编辑功能，本轮不动，留在 `components/vfs/`。
- 列表刷新（`features/chat/hooks/useSessionList.ts`）：`useFocusEffect` 重拉；订阅运行管理器通知，活跃集合从非空变为空（有会话生成结束）时重拉；`session-renamed` 监听迁到此处。
- 回退规则：`MobileScope.load` 与 `setMobileProject` 落会话时取 `updatedAtMs` 最大的在用会话；`scopeBridge.setCurrentSession`（通知点按）写指针前校验会话在列表内，不在则走调和。
- 禁入：`openConversation` 遇 `copyStatus` 非空的会话不进入；`SessionRow` 对复制中/失败的行禁用点击，失败行提供「删除」。

## 最终项目结构

```
packages/core/
  resources/sql/schema/chat.sql                       # chat_session 四列
  resources/sql/mapper/chat-session.mapper.xml        # 四列 + touchUpdatedAt + 过滤 / markDeleted / listDeleted / isDeleted / countAlive /
                                                      # listAllByProject / listByCopyStatus / 复制态更新
  src/infra/sql-template/generated/*                  # gen:sql-mapper 产物
  src/bootstrap/schema-align/schema-column-alignments.ts
  src/bootstrap/novel-master-bootstrap.ts             # SCHEMA_BOOT_VERSION 21 → 22
  src/domain/chat/model/session.ts                    # ChatSession 加 deletedAtMs / copyStatus / copySourceSessionId / copySourceSeq
  src/domain/chat/repositories/session.port.ts (+ impl/sqlite-session.repository.ts)
  src/domain/chat/logic/fork-copy-seeder.ts           # 拆 prepareTarget / seedMessages
  src/service/chat/session.port.ts
  src/service/chat/impl/session.service.ts            # delete(批量+守卫+标记) / purgeDeleted / copy(占位) / resumeCopies
  src/service/chat/impl/message.service.ts            # append 触碰会话 updated_at_ms；append / fork 的复制中拦截；fork 改用拆分后的 seeder；fork 标题编号改走 listAllByProject
  src/errors/error-codes.ts                           # SESSION_BUSY / SESSION_COPYING
  resources/i18n/error.yaml                           # 两条错误文案（zh / en 同文件）
  src/i18n/keys.ts                                    # 登记两条 messageKey
  src/public/chat.ts                                  # 导出新类型与错误码
apps/desktop/src/main/runtime/connection.ts           # 触发 sessions.purgeDeleted / resumeCopies
apps/desktop/src/main/ipc/handlers/sessions.ts        # toDto 加字段；remove 传数组
apps/cli/src/runtime.ts, src/session/commands.ts      # 触发 + 适配 Result 与批量签名
apps/mobile/src/
  ui/tabs/Tabs.tsx                                    # 新
  ui/badge/Badge.tsx                                  # 新
  ui/theme/tokens.ts, scheme.ts                       # 补 radiusFull、error / warning 容器色对
  shell/navigation/AppHeader.tsx                             # 自 components/chrome 迁入，加 subrow 插槽
  lib/manager/mobile-scope.manager.ts                 # 自 runtime/mobile-scope.ts 迁入，回退规则
  lib/hooks/useMobileScope.ts                         # 自 hooks/ 迁入
  ui/vfs-file-manager/ VfsFileManager / VfsPromptModal / VfsMoveDirPicker / TemplateSyncButton / styles.ts / dir-rule-form.ts   # 自 components/vfs/ 迁入并改为纯组件
  features/chat/                                      # 对话页整个功能（原 screens/tabs/ChatTabScreen + chat-tab/）
    screens/ChatTabScreen.tsx
    components/ ChatConversationPanel / ChatTabNavigationProvider / ChatTabProvider / ChatSessionListPanel（原样迁入；Step 12 被新面板取代后删除）
    components/ ProjectDrawer / ProjectRow / ProjectRowMenu / ProjectIcon（自 features/projects 原样迁入）
    components/ SessionListPanel / SessionRow / SessionRowMenu / ChatSubrow / WorkspacePanel（新）
    hooks/ useChatTabController / useChatTabScope / useChatTabMessageActions / useChatTabMessages / useChatTabScrollCache（迁入；前两者要改；原 useChatTabStream，2026-12-01 第 2 轮 CR 改名）
    hooks/ use-project-drawer.ts（自 features/projects 原样迁入）
    hooks/ useSessionList / useSessionActions（新）
    service/sessions.service.ts
    types.ts
  features/projects/                                  # 只剩 service/ 与 types.ts（对外出口）
  features/files/service/files.service.ts             # 新：文件浏览器程序化操作的出口
  lib/chat-link-nav.ts                               # 自 screens/tabs/chat-tab/chat-link-nav.ts 迁入（对话页与子会话页共用）
  lib/repository/session.repository.ts                # 新
  lib/manager/session-lifecycle.manager.ts            # 新：deleteFlow / startCopy / 清内存
  lib/manager/startup-cleanup.manager.ts              # 扩：会话 purge + resumeCopies
  lib/repository/vfs.repository.ts, vfs-io.repository.ts   # 新 / 迁入
  lib/manager/vfs-file.manager.ts, user-vfs-turn.manager.ts
  lib/vfs/ vfs-row-mapper.ts / vfs-direct-children-order.ts / vfs-move-path.ts
  lib/hooks/useVfsFileManager.ts, use-vfs-batch.ts      # 新：文件浏览器控制器、批量选择状态机


  screens/tabs/（ChatTabScreen 与 chat-tab/）、components/chrome/AppHeader.tsx、components/vfs/ 下文件管理相关的 7 个文件（VfsFileManager、vfs-row-mapper、vfs-direct-children-order、vfs-move-path、vfs-file-manager/ 下 3 个）、navigation/header-config.ts、runtime/mobile-scope.ts、hooks/useMobileScope.ts，以及 services/ 下 7 个（vfs-operations、workplace-operations、user-vfs-turn-execute、workplace-rule-delta-draft、vfs-zip、vfs-single-file、vfs-character-card）   # 迁走或并入后删除
  runtime/mobile-scope.ts、hooks/useMobileScope.ts    # 迁走后删除
  screens/stack/SubagentSessionScreen / PromptEditorScreen / PromptTurnDetailScreen / FileEditorScreen / GlobalTemplateScreen / SkillDetailScreen / RealPromptScreen、
  navigation/RootNavigator、components/chat/FileReferencePicker、components/chrome/ToastHost、screens/tabs/ProfileTabScreen、runtime/novel-master-context.tsx、screens/stack/FileEditorScreen（改走 files.service）、components/skills/NewSkillModal、screens/stack/SkillsSettingsScreen（改走 files.service）   # 只改 import 路径
  runtime/novel-master-context.tsx                    # 启动扫尾扩展；scopeBridge 校验（应用装配，暂留）
```

## 变更点清单

| # | 文件 | 变更 |
|---|---|---|
| 1 | `core/resources/sql/schema/chat.sql` | `chat_session` 加四列 |
| 2 | `core/src/bootstrap/schema-align/schema-column-alignments.ts` | 四条列对齐 |
| 3 | `core/src/bootstrap/novel-master-bootstrap.ts` | `SCHEMA_BOOT_VERSION = 22`，版本注释 |
| 4 | `core/resources/sql/mapper/chat-session.mapper.xml` | `selectColumns`/`insert` 占位符同步；新增语句见结构树注释；`countActiveBySessionIds`（run-state mapper） |
| 5 | `core/src/domain/chat/model/session.ts` + 仓储 | 模型字段与方法 |
| 6 | `core/src/service/chat/impl/session.service.ts` | `delete(ids)`、`purgeDeleted`、`copy`、`resumeCopies`、`get` 过滤 |
| 7 | `core/src/domain/chat/logic/fork-copy-seeder.ts` | 拆分两段 |
| 8 | `core/src/service/chat/impl/message.service.ts` | append 触碰 `updated_at_ms`；复制中拦截（目标与来源）；fork 适配，标题编号改走 `listAllByProject` |
| 9 | `core/src/errors/error-codes.ts`、`resources/i18n/error.yaml`、`src/i18n/keys.ts` | 两个错误码与文案（三处同步） |
| 10 | `core/src/public/chat.ts` | 导出 |
| 11 | desktop `main/runtime/connection.ts`、`main/ipc/handlers/sessions.ts`、`shared/ipc-types.ts`（`SessionDeleteRequest` 改数组）、`renderer/ipc/invoke-registry.ts`、`renderer/layout/ChatRail.tsx` | 触发、DTO、批量签名（main 与渲染层一起改） |
| 12 | cli `runtime.ts` / `commands.ts` | 触发、`copy` 改为「调 `copy` 落占位，再 `await resumeCopies()`；返回 err 则打印错误并以非零码退出，否则打印新会话 id」、批量签名（仅修到与本次相关的编译错误，`bootstrapNovelMaster` 既有问题不处理） |
| 13 | mobile `ui/tabs/Tabs.tsx`、`ui/badge/Badge.tsx`、`ui/theme/*` | 新组件与 token |
| 14 | mobile `components/chrome/AppHeader.tsx` + `navigation/header-config.ts` → `shell/navigation/` | 迁入并加 `subrow` 插槽 |
| 15 | mobile `lib/repository/session.repository.ts`、`lib/manager/session-lifecycle.manager.ts`、`startup-cleanup.manager.ts` | 新/扩 |
| 16 | mobile `features/chat/**`（新文件 + 迁入的对话页目录 + 迁入的侧边栏组件与 hook）、`features/projects/`（只剩 service 与 types）、`features/files/service` | 新 / 迁入 |
| 17 | mobile `features/chat/components/ChatTabProvider.tsx`、`hooks/useChatTabController.ts`、`hooks/useChatTabScope.ts`、`screens/ChatTabScreen.tsx`（迁入后） | 迁出与接线 |
| 18 | mobile `runtime/mobile-scope.ts` → `lib/manager/mobile-scope.manager.ts`、`novel-master-context.tsx` | 迁入、回退规则、启动扫尾、scopeBridge 校验 |
| 19 | mobile 文件浏览器：`lib/repository/vfs*.repository.ts`、`lib/manager/vfs-file.manager.ts`、`user-vfs-turn.manager.ts`、`lib/vfs/*`、`lib/hooks/useVfsFileManager.ts`、`ui/vfs-file-manager/*`、`features/files/service/files.service.ts` | 逻辑下沉、界面提纯、样式 token 化；`services/` 下 7 个老 service 删除；老调用点改 import |
| 20 | core i18n `ui/zh-CN/transcript.yaml`、`workspace.yaml` + en-US | 新文案键（见 Step 7） |
| 21 | 测试：core `test/chat/chat.services.test.ts`、`test/bootstrap/session-soft-delete-schema.test.ts`；mobile `__tests__/*`（见测试策略） | 新/改 |

## 详细实现步骤

- Step 0 — phase-mobile-move — blocking: yes — qa: auto：目录迁移先行、不改内容（样式与逻辑在后续步骤改）。`git mv`：`screens/tabs/ChatTabScreen.tsx` → `features/chat/screens/`；`screens/tabs/chat-tab/` 里组件（`ChatConversationPanel.tsx`、`ChatTabNavigationProvider.tsx`）与 `chat-link-nav.ts` → `features/chat/components/`，其余 hook → `features/chat/hooks/`；`features/projects/components/*` 四个组件 → `features/chat/components/`、`features/projects/hooks/use-project-drawer.ts` → `features/chat/hooks/`（侧边栏是对话页的界面，流程已在 lib）；`components/vfs/` 里文件管理相关的 7 个文件（`VfsFileManager.tsx`、`vfs-row-mapper.ts`、`vfs-direct-children-order.ts`、`vfs-move-path.ts`、`vfs-file-manager/`）→ `features/files/` 暂放（Step 13 再拆到 `lib/` 与 `ui/`；`TemplateSyncButton` / `TemplateSyncButton` 不在本步，Step 13 提纯时迁）；`hooks/useVfsBackNavigation.ts` → `lib/hooks/`；`services/vfs-zip`、`vfs-single-file`、`vfs-character-card` → `lib/repository/vfs-io.repository.ts`（三个合成一个文件，内容不改）；`ChatSessionListPanel.tsx`、`ChatTabProvider.tsx` 一并原样迁入 `features/chat/components/`（`ChatTabProvider` 是渲染 Provider 的组件，不是 hook；`ChatSessionListPanel` 作过渡，Step 12 删除）；`chat-link-nav.ts` → `lib/chat-link-nav.ts`（对话页与老目录的 `SubagentSessionScreen` 共用，按规则提升）；`components/chrome/AppHeader.tsx` 与 `navigation/header-config.ts` → `shell/navigation/`；`runtime/mobile-scope.ts` → `lib/manager/mobile-scope.manager.ts`；`hooks/useMobileScope.ts` → `lib/hooks/`。更新全部 import 路径：`navigation/RootNavigator`、`navigation/StackScreenLayout`、`screens/stack/SubagentSessionScreen`、`PromptEditorScreen`、`PromptTurnDetailScreen`、`FileEditorScreen`、`RealPromptScreen`、`GlobalTemplateScreen`、`SkillDetailScreen`、`components/chat/FileReferencePicker`、`components/chrome/ToastHost`、`screens/tabs/ProfileTabScreen`、`runtime/novel-master-context.tsx`（引 `./mobile-scope`）、`components/skills/NewSkillModal`、`screens/stack/SkillsSettingsScreen`，以及 `__tests__` 内的引用（约 30 个测试文件真实 import 待迁路径、另约 20 个以 `jest.mock` / `require` 字符串引用，含硬编码源码路径的 `chat-tab-provider-static-guard.test.ts`，按此规模估工）。
  不开 `index.ts` 公开面（skill §6 不改）：功能之间只经对方 `service/`，共用组件提升到 `ui/`（纯）或 `lib/`。迁入 `features/chat/` 的文件对 `src/components/` 界面层（`BottomSheetMenu`、`SegmentedControl`、`NativeChatComposer` 等）的既有 import 本步不处理，属过渡债务：聊天主体重构到哪个组件，就把那个组件换掉或提升。`shell/navigation/` 下只放 `AppHeader.tsx` 与 `header-config.ts`，本轮不建根导航文件；`AppHeader` 对老 `navigation/HeaderContext`、`ChatTabNavContext`、`@/theme/ThemeProvider`（已是 re-export 壳）的依赖保留；保证 `src/ui/` 下不 import `features/`、`navigation/`、`services/`、`shell/`。`services/vfs-operations.service.ts` 等其余老 service 本步不动（Step 13 处理）。迁移后 `tsc` 0 错误、mobile 全量 Jest 与迁移前同绿；`git diff -M --stat` 只有路径与 import 行，唯一例外是 `vfs-io.repository.ts` 的三合一（逻辑不改，只并 import 区）。过渡债务登记：Steps 0–13 期间 `lib/hooks/useVfsBackNavigation.ts` 与 `features/chat/components/ChatTabProvider.tsx` 引 `features/files/` 内部文件（暂放位置），Step 13 拆完后自然消失。本步单独成一个提交。
- Step 1 — phase-core-schema — blocking: yes — qa: auto：`chat.sql` 加四列；`schema-column-alignments.ts` 加四条（`chat_project.deleted_at_ms` 同款写法）；`SCHEMA_BOOT_VERSION` 21 → 22；mapper `selectColumns`/`insert` 同步；`npm run gen:sql-mapper`（在 `packages/core` 下）；模型与仓储加字段。新增 `test/bootstrap/session-soft-delete-schema.test.ts`，仿 `project-soft-delete-schema.test.ts`：新库有列且 `user_version == 22`；老库（bootstrap 后 `DROP COLUMN` 四列 + `user_version = 21`）重跑补列。
- Step 2 — phase-core-soft-delete — blocking: yes — qa: auto：mapper 加 `listDeleted`、`isDeleted`、`countAlive`、`markDeleted`、`listAllByProject`、`listAllByParentSession`；`listByProject`/`listByParentSession`/`listAgentConfigs` 加过滤；run-state mapper 加 `countActiveBySessionIds`。`SessionService.delete(ids)` 改为守卫 + 标记整棵树；`get` 加 `isDeleted`；`listAllSessions`（项目 purge 用）改用不过滤语句。
- Step 3 — phase-core-soft-delete — blocking: yes — qa: auto：`SessionService.purgeDeleted()`（单飞、每会话小事务、补 workplace `deleteScope('session:{sid}')`、末尾两个 GC）；`DefaultSessionService.deleteSessionTree` 抽出可复用的「清单个会话全部数据（含行）」与「清单个会话数据（不含行）」两个私有函数，后者供复制重做使用。
- Step 4 — phase-core-async-copy — blocking: yes — qa: auto：`ForkCopySeeder` 拆 `prepareTarget` / `seedMessages`；`MessageService.fork` 适配并保持原测试全绿；`append` 的目标、fork 的来源为 `copying` 或 `failed` 时返回 `SESSION_COPYING`（copy 的来源校验在 Step 5）；两条追加分支都在事务内 `touchUpdatedAt`（普通分支改为开事务）；fork 标题编号改走 `listAllByProject`。
- Step 5 — phase-core-async-copy — blocking: yes — qa: auto：`copy(id)` 改为占位插入（去 `LongTaskHooks`）；新增 `resumeCopies()`（单飞、六步流程，见总体方案 A）；mapper 加 `listByCopyStatus`、`setCopyStatus`、`clearCopyState`；`error-codes.ts` 加 `SESSION_BUSY`（106006）、`SESSION_COPYING`（106007）+ `resources/i18n/error.yaml` zh/en 文案 + `i18n/keys.ts` 登记（三处同步）；`public/chat.ts` 导出。core 侧错误文案只含通用句（core 只有 id），带会话名的提示由 mobile 的 `ui.chat.session_busy` 承担。
- Step 6 — phase-core-hosts — blocking: yes — qa: auto：desktop `connection.ts`、cli `runtime.ts` 加 `void sessions.purgeDeleted()` 与 `void sessions.resumeCopies()`；desktop `shared/ipc-types.ts` 的 `SessionDeleteRequest` 改为 `{ ids: string[] }`，`main/ipc/handlers/sessions.ts` 的 remove 传数组、`toDto` 加四字段，`renderer/ipc/invoke-registry.ts` 与 `renderer/layout/ChatRail.tsx`（两处 `ipcSessionsDelete`）跟着改，行尾菜单的批量删除由循环逐条调用收敛为一次传 `ids`；cli `commands.ts` 的 delete 消费改批量签名；cli 的 copy 命令改为 `await sessions.resumeCopies()` 完成后再打印结果（命令进程会退出，不等后台任务就等于永远停在复制中）。验证：`tsc --noEmit -p apps/desktop/tsconfig.json` 0 错误；cli 仅要求本次改动文件无新增错误。
- Step 7 — phase-mobile-i18n — blocking: yes — qa: auto：`transcript.yaml` `chat:` 段加 `session_copying`（复制中，徽标短标签）、`session_copy_failed`（复制失败，徽标短标签）、`session_busy`（删除被拒的提示：有会话正在生成中，带 `{name}`）、`session_not_ready`（点进复制中/失败的会话时的提示），四键同步登记 `core/src/i18n/keys.ts`；`workspace.yaml` `project:` 段已有 `copying` 不动。en-US 镜像。`node packages/core/scripts/gen-i18n-catalog.mjs`，再在仓库根 `npm run build -w @novel-master/core`。
- Step 8 — phase-mobile-ui-kit — blocking: yes — qa: auto：`shell/navigation/AppHeader.tsx` 加 `subrow` 插槽（文件已由 Step 0 迁入）；新 `ui/tabs/Tabs.tsx`（泛型 `options/value/onChange/testIDPrefix`，内部 `useTheme`；不用 paper 的 `SegmentedButtons`，因为它是 Material 分段观感，做不出 heroui 的浮起胶囊）；新 `ui/badge/Badge.tsx`，是 paper `Badge` 的薄封装：`tone: 'primary' | 'neutral' | 'warning' | 'error'`、`variant: 'soft' | 'solid'`，soft 取各 tone 的容器色对（primary → `primaryContainer/onPrimaryContainer`，neutral → `surfaceVariant/onSurfaceVariant`，error → `errorContainer/onErrorContainer`），solid 取主色对；`ui/theme/tokens.ts` 与 `scheme.ts` 补圆角 token `radiusFull`、`errorContainer` / `onErrorContainer`、`warningContainer` / `onWarningContainer`（M3 方案没有 warning 角色，error 容器色又与现有 `danger` 不同源，所以这两对都按固定值写入 `scheme.ts`，写法同现有 `status` 常量；已有则不重复）。深色模式中性色改为 VS Code Dark+ 风格（仅 `ui/theme/scheme.ts`）（2026-12-01 用户拍板变更，提交 f1eee41ab）。会话五徽标的映射：生成中 = primary / soft，已中断 = warning / soft，当前 = neutral / soft（2026-12-01 用户拍板变更），复制中 = neutral / soft，复制失败 = error / soft。Tabs 选中态：背景 `surface`（浮起卡片色）、文字 `text`、圆角 `radiusFull`（999，本步新增的圆角 token）、水平内边距 14、高 32；未选中：透明背景、文字 `textSecondary`；整行高 40，底边 1px `border`；选中胶囊为灰底一次性滑动动画（180ms）（2026-12-01 用户拍板变更，提交 e8b99f3f0）。`subrow?: ReactNode` 渲染在标题行下方、不参与 `APP_HEADER_CONTENT_HEIGHT`，因此 toast 仍定位在标题行下方、可能压住标签行（有意为之）。对话页标题恒为项目名：原来在「项目工作区」标签下把标题改成「项目工作区」的分支（`AppHeader.tsx:53–54`）去掉，避免和标签行同名重复。
- Step 9 — phase-mobile-layer — blocking: yes — qa: auto：
  - `lib/repository/session.repository.ts`：`createSessionRepository(sessions)`，方法 `listByProject / get / create / rename / copy / markDeleted / purgeDeleted / resumeCopies`，只包 core。
  - `lib/manager/session-lifecycle.manager.ts`：`namespace SessionLifecycleManager`。`deleteFlow(repo, evict, ids, activeIds)`：`activeIds` 交集非空 → `Result.err(SESSION_BUSY 带会话 id)`；`repo.markDeleted` 成功后立即返回；后台链 `void (async () => { evict(id)…; await repo.purgeDeleted() })()`，失败 `log.warn`。`startCopy(repo, id)`：`repo.copy` 返回占位后 `void repo.resumeCopies()`。`evict(id, deps)` 集中清内存：`sessionStreamUnitManager.forgetSession`、`SessionViewCache.clear(SessionViewCache.key(projectId, id))`、`ChatComposerDraft.clear(id, sessions)`（evict deps 注入 core `sessions` 口）、`AgentFinishedNotification.stopKeepAliveService(id)`（幂等）。
  - `startup-cleanup.manager.ts`：在 purgeDeleted 与图标扫尾之后加 `sessions.purgeDeleted()` 与 `sessions.resumeCopies()`，失败 `log.warn` 继续。
  - `lib/manager/mobile-scope.manager.ts`：落会话处（53–57、67）改为取 `updatedAtMs` 最大者，`copyStatus` 非空的占位不作候选；空列表保持 undefined。
  - `runtime/novel-master-context.tsx`（应用装配，暂留老位置）`scopeBridge.setCurrentSession`：目标不在当前项目在用列表时改调 `refreshScope()` 而非直接写指针（`refreshScope` 失败静默、保持原 scope，用户仍落到对话页的原当前会话，这一退化可接受）。判定逻辑抽成 `mobile-scope.manager.ts` 的纯函数 `resolveTapTarget(targetId, aliveIds)`，context 只做接线，便于测试。
- Step 10 — phase-mobile-service — blocking: yes — qa: auto：`features/chat/types.ts`（`SessionCopyState = 'copying' | 'failed'`，由 `copyStatus` 派生）；`features/chat/service/sessions.service.ts`：`createSessionsService(deps)`，deps = core `SessionService` + `activeSessionIds()` + `interruptedSessionIds()` + `subscribe` + `stop(key)` + lifecycle 注入缝。方法全部返回 `Result`：`list / create / rename / remove(ids) / copy(id) / stop(sessionId)`；`activity()` 暴露 `activeIds / interruptedIds / subscribe`。模块级 `pendingCopyIds` Set 防重复点击。
- Step 11 — phase-mobile-panel — blocking: yes — qa: auto：
  - `features/chat/components/SessionRow.tsx`：props `session / isCurrent / batchActive / selected / badges / onPress / onLongPress / onMenu`；testID `session-row-{id}`、`session-row-menu-{id}`；`copyStatus` 非空时 `onPress` 不触发，失败态行尾显示「删除」。多选形态（2026-12-01 用户拍板变更，提交 09c5bc28b / 588d1260a / 48d167055）：勾选框在行尾原「⋯」菜单位；选中只换主色描边、不改卡片底色；常态与勾选态描边同为 2 保持高度不变；「⋯」菜单包装层限高 40。
  - `SessionRowMenu.tsx`：paper `Menu`，项 = 停止生成（运行中才有）/ 重命名 / 复制 / 删除。
  - `SessionListPanel.tsx`：批量态 `BatchBar`；列表 `FlatList` + `SessionRow`；空态文案沿用 `ui.project.empty_sessions`；不再 `useRuntime()`，运行态来自 `sessionsService.activity()`（经 `useSessionList`）。
  - `ChatSubrow.tsx`：`Tabs`（会话 | 项目工作区，testID `chat-tabs-sessions` / `chat-tabs-workspace`）+ `IconButton`「新建会话」图标按钮（`chat-plus-outline`）（testID `chat-new-session`，带 `accessibilityLabel`）；无项目时禁用。批量选择时 subrow 整行替换为「❌ 退出 + 已选 n 项 + 删除 + 全选开关」，新建按钮不渲染，标签切换随之收起（2026-12-01 用户拍板变更，提交 14720e87c）。进入会话后整个内容面切换，subrow 随之不渲染。
  - `useSessionList.ts`（列表状态的唯一持有者，`useChatTabScope` 经它取 `sessions` 与 `currentSession` 派生）：`useFocusEffect` 重拉；订阅 `activity().subscribe`，每次通知用 Set 比较活跃 id 集合，**成员有任何增减**才重拉（流式期间通知约 64ms 一次，不能每次都拉；成员变化只发生在 run 受理与收尾边界，天然低频；多会话并行时先结束的那个也能立即刷新）；监听 `session-renamed`。徽标与禁用态随同一订阅逐事件更新，不等重拉。
  - `SessionRow` 的「生成中」判据沿用现 `ChatSessionListPanel.tsx:241–255` 的规则与注释（活跃中只看 `isRunning`，不看 `isCurrent`），对应回归用例 GWT-7 在改写后的测试里保留。
  - `useSessionActions.ts`：重命名 / 复制 / 删除 / 批量删除 / 停止，弹窗状态用 `ConfirmDialog`、`TextInputDialog`；`SESSION_BUSY` 用文案 `ui.chat.session_busy`，点进复制中/失败的会话用 `ui.chat.session_not_ready` 提示（`session_copying` / `session_copy_failed` 只作徽标短标签）。删除的 id 含当前会话时，成功后把 `chatSubview` 复位为 `'sessions'`（保持现 `useChatTabScope.ts:646–648`、`695–699` 的行为）。
- Step 12 — phase-mobile-wiring — blocking: yes — qa: auto：`features/chat/hooks/useChatTabScope.ts` 迁出会话管理段（`sessions` 状态、create/rename/copy/delete、批量删除、`menuSessionId`、`sessionRenamePrompt`、`session-renamed` 监听），改为持有 `sessionsService`，列表状态由 `useSessionList` 提供；`features/chat/screens/ChatTabScreen.tsx` 接新面板、subrow、弹窗（不再 import `components/ui/TextPromptModal` 与 `Alert`）；`useToast` 从 `@/lib/toast/toast-context` 引，`openConversation` 拦截 `copyStatus` 非空；`useChatTabController.ts` 删除 `confirmBatchDeleteSessions` 的 `Alert`；删除过渡期的 `ChatSessionListPanel.tsx`。
- Step 13 — phase-mobile-file-browser — blocking: yes — qa: auto：文件浏览器逻辑下沉与界面提纯（用户 2026-12-01 决定本轮做）。新建 `lib/repository/vfs.repository.ts`（包 core 的 VFS / workplace 访问，参数只收这几个服务对象，不持 runtime）、`lib/manager/vfs-file.manager.ts`（reload 数据流、删除 / 移动 / 改名 / 创建编排、导入导出编排、`cycleFileInclusion` / `toggleDirRuleEnabled`）、`lib/manager/user-vfs-turn.manager.ts`（`user-vfs-turn-execute.service` 原样迁入）；`vfs-row-mapper` / `vfs-direct-children-order` / `vfs-move-path` → `lib/vfs/`；`lib/hooks/useVfsFileManager.ts` 持有全部界面状态与编排调用（Alert、toast、confirm 闭包在这里）；`ui/vfs-file-manager/` 纯组件只收 props；`features/files/service/files.service.ts` 作为程序化出口。`DirectoryRuleSheet` 的 `onSave` 直调 `workplace!.setDirRule`（1153）改走 hook → manager → repository。四个宿主（`ChatConversationPanel`、`WorkspacePanel`、`GlobalTemplateScreen`、`SkillDetailScreen`）改为「带 key 的内层组件里调 `useVfsFileManager(scope, …)` + `<VfsFileManager {...fm} />`」，key 组成照抄现状，props 形态变化同步；`TemplateSyncButton` / `TemplateSyncButton` 迁入 `ui/vfs-file-manager/` 并提纯（pull / push 经回调 → manager → repository）；`workplace-operations` 的九个导出按总体方案 C 的去向落位；`ChatTabProvider` / `useVfsBackNavigation` 的 `VfsFileManagerHandle` 类型改从 `lib/hooks/useVfsFileManager` 引；`FileEditorScreen` 的 `sessionSaveFile`、`NewSkillModal` 的 `pickBytes`、`SkillsSettingsScreen` 的 `exportZip` 改走 `files.service`。删除 `services/` 下 7 个老 service；`document-io`、`rn-file-io`、`*-document-pick` 留原处，repository 按「lib 有对应物之前可暂用老位置」引用。样式 token 化同步做（见总体方案 C）。测试：4 个 `__tests__/vfs-file-manager.*.test.tsx` 的 6 个 `jest.mock` 接缝改指向新模块；7 个带 `nm-style: keep-public — 测试锁名` 注释的专文件测试（`vfs-operations` / `vfs-zip` / `vfs-single-file` / `vfs-character-card` / `vfs-row-mapper` / `vfs-direct-children-order` / `vfs-move-path`）随模块迁移、锁名注释同步；新增 `__tests__/use-vfs-file-manager.test.tsx` 覆盖 reload / 批量删除 / 移动 / 改名 / 导入冲突 confirm 五条路径。牵连测试一并改：`fill-policy-mobile.test.ts`（真实 import `WorkplaceOperationsService`，改引 `ui/vfs-file-manager/dir-rule-form`）、`file-editor-screen.test.tsx`（mock `@/services/vfs-operations.service` 改指 `files.service`）、`vfs-character-card-menu.test.ts`（锁 `src/components/vfs/VfsFileManager.tsx` 源码片段，改指新路径）、`raw-console-baseline.test.ts`（基线表里 `src/services/vfs-operations.service.ts: 1` 一条随迁到新文件）。`tsc` 0 错误、Jest 全绿。
- Step 14 — phase-verify — blocking: yes — qa: auto：真实命令复核（不以工作流脚本为准）：`node node_modules/typescript/bin/tsc --noEmit -p packages/core/tsconfig.json`、`-p apps/desktop/tsconfig.json`、`-p apps/mobile/tsconfig.json` 0 错误；core 全量测试；在 `apps/mobile` 下 `npm run build:webview` 后 `npx jest --maxWorkers=2` 全绿；仓库根 `node tools/nm-style/bin/nm-style.mjs check --changed` PASS；在 `apps/mobile` 下跑 `npm run lint`（`--max-warnings 321`）通过，且 error / warning 数都不高于 Step 0 开工前实测的基线（开工时实测并写进提交说明）。
- Step 15 — phase-verify — blocking: no — qa: manual_user：真机验收 PRD「验收标准」全部条目，重点：近千条消息会话删除/复制的界面响应、复制期间另一会话生成不中断、复制中杀进程重启、顶栏并排不换行、深色与自定义种子色。
- Step 16 — phase-verify — blocking: no — qa: manual_dev：用真机库副本（`tmp/device-db`，不入库）复测删除（标记阶段）与复制（点击到占位出现）耗时，对照 PRD 成功指标。

## 测试策略

### 测试用例

core（`test/chat/chat.services.test.ts` 新 describe「session soft delete / async copy」，helper 用 `openNovelMasterTestContext` / `novelMasterTestFixture`）

- T-S1 — blocking: yes — Step 2：`delete([id])` 后 `listByProject` 不含该会话、`get(id)` 返回 `CHAT_NOT_FOUND`、行仍在且 `deleted_at_ms` 非空。
- T-S2 — blocking: yes — Step 2：会话有 `starting` 或 `running` 的 run_state 时 `delete` 返回 `SESSION_BUSY`，且未标记。
- T-S3 — blocking: yes — Step 2：`delete([a, busyB, c])` 整批失败，a/c 均未标记。
- T-S4 — blocking: yes — Step 2：删除带子会话的父会话，子孙行全部被标记；`listByParentSession` 不再返回。
- T-S5 — blocking: yes — Step 3：`purgeDeleted()` 后消息、checkpoint、VFS 前缀、workplace `session:{sid}`、session KKV、run_state、会话行全部无残留。
- T-S9 — blocking: yes — Step 3：某个已标记会话的清理持续抛错时，`purgeDeleted` 不重复处理它、不死循环，返回 err。
- T-S6 — blocking: yes — Step 3：purge 进行中再次标记新会话，同一次调用内被清掉；并发两次 `purgeDeleted` 只跑一轮（`SqlCounter` 断言语句数）。
- T-S7 — blocking: yes — Step 3：项目 purge 对「项目内已软删的会话」仍能清掉（`listAllSessions` 走不过滤语句）。
- T-S8 — blocking: yes — Step 1：schema 新库/老库补列用例（见 Step 1）。
- T-A1 — blocking: yes — Step 4：`append` 后所属会话 `updatedAtMs` 前进（普通分支与带用量分支各测一次；对子会话追加时父会话不变）；`fork` 出的会话标题编号不受「已标记未 purge」会话影响。

core 复制

- T-C1 — blocking: yes — Step 5：`copy(id)` 返回的会话 `copyStatus === 'copying'`，此时目标无消息；`listByProject` 含它。
- T-C2 — blocking: yes — Step 5：`resumeCopies()` 后占位 `copyStatus === null`，消息数 = 来源 `seq <= copy_source_seq` 的条数，checkpoint 数与消息数一致（来源夹具含 VFS 文件，如 `seedFullProject`；无文件时 checkpoint 恒为 0），VFS 前缀与 workplace scope 存在。
- T-C3 — blocking: yes — Step 5：`copy` 后向来源追加新消息再 `resumeCopies()`，新消息不进占位。
- T-C4 — blocking: yes — Step 5：`copy` 后删除来源并 purge，`resumeCopies()` 后占位被标记删除，无残留数据。
- T-C5 — blocking: yes — Step 5：模拟第 2 批抛错 → 占位 `copyStatus === 'failed'`；随后再次 `resumeCopies()`（直接重跑 failed 任务不自动进行，仅在显式重试时）——本用例只断言 failed 态可被 `delete` 正常标记并 purge。
- T-C9 — blocking: yes — Step 5：`copy` 后把来源所在项目标记删除并跑项目 purge（占位行被连带硬删），再 `resumeCopies()`：不抛错、不留下指向已不存在会话的消息 / VFS 行。
- T-C6 — blocking: yes — Step 5：在「步骤 3 完成后、消息批未完」的状态下重新调用 `resumeCopies()`（模拟重启），结果与 T-C2 一致且无重复消息。中间态的构造：不能靠向 `resumeCopies` 注异常（那会转成 failed），要直构 service，手工执行事务 1 与首批消息插入，再在干净连接上跑 `resumeCopies()`。
- T-C7 — blocking: yes — Step 5：`append` 到 `copying` 会话返回 `SESSION_COPYING`；以 `copying` 或 `failed` 占位为来源 `fork` / `copy` 返回 `SESSION_COPYING`；`fork` 创建的新会话 `copyStatus === null` 且内容与原 fork 测试一致（原 fork 用例全绿）。
- T-C8 — blocking: yes — Step 5：对 `copying` 的会话再次 `copy` 返回 `SESSION_COPYING`。

desktop / cli

- T-H1 — blocking: yes — Step 6：desktop `tsc` 0 错误；`apps/desktop/test` 全绿（含既有 `project-soft-delete.test.ts`）。
- T-H2 — blocking: no — Step 6：cli 本次改动文件无新增类型错误。

mobile

- T-M1 — blocking: yes — Step 9：`deleteFlow` 在 `activeIds` 命中时返回 `SESSION_BUSY` 且不调 `markDeleted`；成功时 `markDeleted` 返回后同步阶段即结束，`evict` 被调用且含 `forgetSession` 与 `SessionViewCache.clear`。
- T-M2 — blocking: yes — Step 9：`startup-cleanup.manager` 依次调用项目 purge、会话 purge、`resumeCopies`，任一失败不阻断后续。
- T-M3 — blocking: yes — Step 9：`MobileScope.load` 在指针失效时选中 `updatedAtMs` 最大的在用会话，且跳过 `copyStatus` 非空的占位；`setMobileProject` 同。
- T-M4 — blocking: yes — Step 9：`resolveTapTarget(targetId, aliveIds)`：目标在列表返回目标，不在返回 null；接线后 scopeBridge 对 null 走 `refreshScope` 且不写指针。
- T-M5 — blocking: yes — Step 10：`sessionsService.copy` 重复调用同一 id 第二次返回 `SESSION_COPYING`（经 core）或被 `pendingCopyIds` 拦截，不产生第二个占位。
- T-M6 — blocking: yes — Step 11：`SessionRow` 对 `copyStatus='copying'` 的行点击不触发 `onPress`；`'failed'` 的行显示「删除」。
- T-M7 — blocking: yes — Step 11：`useSessionList` 在活跃集合成员增减时各重拉一次；通知到达但成员不变时不重拉（连续 10 次同集合通知只拉 0 次）；聚焦时重拉；含 GWT-7 回归用例。
- T-M8 — blocking: yes — Step 12：`useChatTabScope` 不再引用 `runtime.sessions`（静态守卫：仿 `chat-tab-provider-static-guard.test.ts` 读源码断言）；`features/chat/components/SessionListPanel.tsx` 源码不含 `useRuntime`。
- T-M9 — blocking: yes — Step 12：`openConversation` 对 `copyStatus` 非空的会话不切换子视图。
- T-M10 — blocking: yes — Step 12：批量删除返回 `SESSION_BUSY` 时列表不变并提示带会话名；成功时选中项全部消失；删除的 id 含当前会话时 `chatSubview` 变为 `'sessions'`。
- T-M11 — blocking: yes — Step 12：既有 `use-chat-tab-scope-*.test.ts`、`chat-tab-screen.integration.test.tsx`、`app-header.test.tsx` 全部按新结构改写并全绿。
- T-U1 — blocking: yes — Step 8：`Tabs` 选中/未选中样式来自 token，快照或样式断言不含颜色字面量；`Badge` 四 tone × 两 variant 的颜色全部来自 token，源码不含颜色字面量；`ChatSubrow` 批量态整行替换为退出 / 已选数 / 删除 / 全选开关、新建按钮不渲染（2026-12-01 用户拍板变更，提交 14720e87c）。
- T-U0 — blocking: yes — Step 0：`src/screens/tabs/` 下不再有 `ChatTabScreen.tsx` 与 `chat-tab/`；`src/components/chrome/AppHeader.tsx`、`src/navigation/header-config.ts` 不存在；全仓 import 不含这些旧路径；`src/ui/` 下文件不 import `features/`、`navigation/`、`services/`、`shell/`；`src/shell/navigation/` 只有 `AppHeader.tsx` 与 `header-config.ts`；`features/chat/`、`features/files/` 下**本次新增**的文件（`SessionListPanel`、`SessionRow`、`SessionRowMenu`、`ChatSubrow`、`useSessionList`、`useSessionActions`、`sessions.service`、`types`）不 import `src/components/` 界面层；`src/features/` 下没有 `index.ts`，功能之间的 import 只有 `@/features/<name>/service/…`。Step 0 原样迁入的文件不计入。Step 13 后追加断言：`ui/vfs-file-manager/` 下文件不 import `services/`、`features/`、`shell/`、`navigation/`、`runtime/`、`useRuntime`；`src/services/` 下 7 个老 service 不存在；`src/lib/hooks/useVfsBackNavigation.ts` 与 `features/chat/**` 不再 import `features/files/` 内部文件。
- T-U2 — blocking: yes — Step 8：`AppHeader` 结构断言（不引入快照，现状没有基线）：传 `subrow` 时该节点渲染在标题行之后；不传时无该节点，标题行与左右按钮与现行为一致。`app-header.test.tsx` 里「项目工作区分段显示固定标题」的用例随 Step 8 的行为变更改写为「显示项目名」。
- T-U3 — blocking: yes — Step 13：`ui/vfs-file-manager/VfsFileManager.tsx` 与 `styles.ts` 源码不含 `'#` 颜色字面量、不含 `useRuntime`、`Alert`，`TemplateSyncButton` / `TemplateSyncButton` 不含 `useRuntime`、不 import `runtime`（静态断言）；`useVfsFileManager` 覆盖 reload、批量删除、移动、改名、导入冲突 confirm 五条路径；`vfs-file.manager` 的 reload 数据流有单测（排序 + 孤儿过滤 + 行映射）。

### 真机验收对照

PRD「删除」「复制」「删除守卫」「列表刷新与回退」「界面」各条由 Step 15 覆盖；成功指标中的耗时由 Step 16 对照。

## 兼容性或迁移说明

- schema：`SCHEMA_BOOT_VERSION` 21 → 22；四列由列对齐补齐，老库无需 migration；旧版本应用打开新库会多出四列但不读，无破坏。
- 备份 / 云同步是整库文件级，中间态随快照走：导入或拉取后由启动扫尾收敛——已标记的会话被 purge；`copying` 的占位若来源仍在用则续做（从头重做），否则清除。导出不额外拦截。mobile 的云同步拉取若发生在使用途中，收敛要等下次启动（占位不可进入、已删行被过滤，期间不产生不可用数据）。
- 备份导入若回退到旧版导出：旧版导出前已 `wal_checkpoint(TRUNCATE)`，`-wal/-shm` 残留问题已在上一阶段处理，本次无新增。
- desktop / cli：`delete` 签名改为数组、`copy` 改返回 `Result`，仅编译期适配；desktop 无 copy IPC。cli 的 `nm session copy` 会等后台复制完成再输出。desktop `scope.ts` 的「落到最早会话」逻辑不在本次范围。
- `copy_status` 不加 CHECK 约束（与 `chat_project.deleted_at_ms` 先例一致，取值由 TS 类型约束）。desktop 的物理文件树会把「复制中」的占位显示为一个空目录，无害。
- `usage_record` 不随会话删除（现状如此），软删后统计仍可按 `session_id` 查到；本次不改口径。
- `ChatTranscriptScrollCache` 无按会话清理的口，删除后滚动快照残留到按项目清理为止（现状相同，LRU 兜底）。

## 风险与回滚方案

| 风险 | 应对 |
|---|---|
| `ForkCopySeeder` 拆分破坏 fork 语义 | Step 4 先做且要求原 fork 用例全绿后再进 Step 5 |
| 复制期间来源的文件被改写 | VFS 在步骤 3 一次性复制，边界以那一刻为准；消息严格按 `copy_source_seq`；与 PRD「以点击那一刻为界」在文件维度有微小出入，验收按消息维度判定 |
| `updated_at_ms` 现状不随发消息更新（已核实） | Step 4 让 `append` 触碰该列；普通分支改为开事务，每条消息多一次 UPDATE，成本可忽略。不做历史回填 |
| 迁入 `features/` 的老文件仍 import `src/components/` 界面层（约 45 处） | 作为过渡债务登记；T-U0 只约束本次新增文件；聊天主体重构时逐个消除 |
| purge 与 resumeCopies 的复查窗口 | 复查放在每批事务内；占位行被连带硬删时按 id 清理（T-C9） |
| mobile 从 `core/dist` 读接口，core 改完未重建 dist 会导致真机行为与源码不一致 | Step 5、7 后都要 `npm run build -w @novel-master/core` |
| 文件浏览器下沉牵动 4 个宿主、4 个集成测试的 mock 接缝、7 个带锁名的专文件测试 | Step 0 只搬位置不改内容并单独提交；Step 13 独立成提交，mock 路径与锁名注释在同一步改完；纯函数模块与 IO service 先搬后拆，减少一步内的变化面 |
| 编辑器族（`CodeEditorWebView` 等）留在 `components/vfs/`，本轮不动 | 不在 Step 0 与 Step 13 的迁移范围内；`FileEditorScreen` 只改 `sessionSaveFile` 的调用路径 |
| hook 化后 `key` 重挂失效，`currentPath` 串会话（历史上连坏四个版本） | hook 挂在带 key 的内层组件里，key 组成照抄 `ChatConversationPanel.tsx:428–434`；`use-vfs-file-manager.test.tsx` 加一例「key 变化后 `currentPath` 回到根」 |
| purge 与复制任务同时操作同一会话 | 复制每批前复查来源在用与占位未标记；purge 只处理已标记行，二者交集只有「复制中的占位被删除」，由复查覆盖 |
| CLI 基线编译不过 | 只要求本次改动文件不新增错误，不处理 `bootstrapNovelMaster` |

回滚：core 四列可保留（NULL 无副作用），回滚代码即恢复硬删与同步复制；Step 0 的纯路径迁移单独成一个提交，可独立 `git revert`；其余新增目录可整体删除，`useChatTabScope` 迁出段以提交为界 `git revert`。整体以 `mobile-02-chat-sessions` tag 为交付点，回滚粒度 = tag 前 `refactor/mobile` 的 `mobile-01-sidebar-theme`。
