# mobile「对话」页会话管理接口清单（2026-11-30，基线 refactor/mobile @ 30195b126）

路径相对 `apps/mobile/src/`。项目侧（侧边栏、项目增删改复制、图标）已在第一阶段重构完，本文重点是会话侧。

## 页面结构

- `screens/tabs/ChatTabScreen.tsx`：`ChatTabProvider` → `ChatTabScreenInner`（AppHeader、聊天主体、`ChatSessionListPanel`、重命名弹窗、`ProjectDrawer`）。
- `chat-tab/ChatSessionListPanel.tsx`（454 行）：会话/项目工作区分段、批量管理条、「新建会话」、会话卡片（标题、相对时间、生成中/已中断/当前徽标、⋮ 菜单）。
- `chat-tab/useChatTabScope.ts`（913 行）：项目/会话列表状态、全部 CRUD 回调。
- `chat-tab/useChatTabController.ts`：批量删除确认等低频回调。
- `runtime/mobile-scope.ts`：当前项目/当前会话指针的读、写、悬空调和。
- 项目侧数据出口：`features/projects/service/projects.service.ts` → `lib/repository/project.repository.ts` → `lib/manager/project-lifecycle.manager.ts`。

## 接口表（会话侧）

| 接口 | 调用位置 | 参数 | 返回 | 说明 |
|---|---|---|---|---|
| `runtime.sessions.listByProject(pid)` | useChatTabScope.ts:466、569 | projectId | `Result<ChatSession[]>` | 全量、不分页；按创建时间升序，只含顶层会话 |
| `runtime.sessions.create(pid, title?)` | useChatTabScope.ts:575 | 项目 id、标题 | `Result<ChatSession>` | core 事务内复制项目模板 VFS，并写入工作区当前智能体/模型 |
| `runtime.sessions.rename(id, title)` | useChatTabScope.ts:588 | 会话 id、标题 | `Result<ChatSession>` | 空标题报 `CHAT_INVALID_ARGUMENT` |
| `runtime.sessions.copy(id)` | useChatTabScope.ts:614 | 会话 id | `Outcome`（成功/取消/替换/失败四态） | 连消息和 VFS 一起复制；不走 Result |
| `runtime.sessions.delete(id)` | useChatTabScope.ts:634、682 | 会话 id | `Result<void>` | 事务内连带删子会话、消息、文件、运行状态；**没有批量接口**，批量删除是逐条循环 |
| `runtime.sessions.listByParentSession(pid)` | project.repository.ts:28 | 父会话 id | `Result<ChatSession[]>` | 仅删项目时清内存用 |
| `runtime.sessions.getSessionAgentConfig(id)` | services/chat-agent-meta.ts:96 | 会话 id | `Result<SessionAgentConfig>` | 顶栏智能体/模型标签 |
| `runtime.state.getCurrentSessionId / setCurrentSessionId / resetCurrentSessionId` | mobile-scope.ts | — | `Result` | 当前会话指针（core KKV `nm-workspace-state`） |
| `runtime.state.getCurrentProjectId / setCurrentProjectId / resetCurrentProjectId` | mobile-scope.ts | — | `Result` | 当前项目指针，切项目时连带改会话指针 |
| `runtime.state.getCurrentModelId()` | useChatTabScope.ts:394 | — | `Result<string \| undefined>` | 新建会话时落模型 |
| `manager.activeSessionIds()` | ChatSessionListPanel.tsx:116 | — | `string[]` | 「生成中」徽标；进程内 `SessionStreamUnitManager` |
| `manager.interruptedSessionIds()` | ChatSessionListPanel.tsx:128 | — | `Set<string>` | 「已中断」徽标 |
| `manager.subscribe(fn)` | ChatSessionListPanel.tsx:122、135 | — | 退订函数 | 运行态变化驱动列表刷新；不是 core 事件 |
| `manager.stop(ABORT_KEY.agent(sid))` | ChatSessionListPanel.tsx:142 | abort key | `boolean` | 停止生成 |
| `manager.forgetSession(sid)` | useChatTabScope.ts:641、689 | 会话 id | void | 删除后清内存里的单元、投影、消息面 |
| `SessionViewCache.clear(pid, sid)` | useChatTabScope.ts:645 等 | — | — | 删除后清消息缓存（第三处需要手工同步的地方） |
| `ChatAgentMeta.load / AgentProjectResolver.resolve` | useChatTabScope.ts:389 | 项目、会话 id | `Result` | 顶栏智能体名与模型标签 |

没有的能力（以代码为准）：置顶、归档、未读、排序或分组、批量删除接口、移动会话到别的项目。

## 指针与回退规则

- 切会话、切项目都经 `MobileScope.setMobileSession / setMobileProject` 写 core 指针。
- `MobileScope.load` 做悬空调和：指针指向的会话/项目不存在就重置，然后回退到该项目的**第一个会话（创建时间最早的那个）**。
- 删除当前会话后只退回列表，指针由下一次 `refreshScope()` 的调和处理。

## 列表新鲜度

`useChatTabScope.sessions` 是本地状态，只有四种时机重拉：挂载；`DeviceEventEmitter` 的 `session-renamed`（只有会话详情页改名会发）；本地操作成功后手动重拉；删除/新建后的 `refreshScope()`。Tab 回到前台不重拉，生成结束不重拉，没有订阅 core 事件。

## 新建会话

前置：必须已选中项目。标题由 mobile 生成「新会话N」（`utils/session-default-title.ts`，取最小未用编号，是 mobile 独有逻辑）。创建后只刷新列表，**不自动切换进去**；因为列表按创建时间升序，新会话排在最末尾。

## 发现与风险

1. **删除生成中的会话没有守卫**。core 的 `sessions.delete` 不查运行状态，菜单里「停止生成」和「删除」并存。删除后只清了内存里的单元，没有中止那次运行；运行收尾时会不会往已删会话里写孤儿消息行，未确认。对比：删除项目有 `PROJECT_BUSY` 守卫。
2. **列表顺序是创建时间升序**，新会话在末尾，指针回退也落到最老的会话。如果产品预期「最近在上」，这里是偏差点。
3. **会话侧没有 service 层**。`useChatTabScope` 直接调 `runtime.projects/sessions/state`，`ChatSessionListPanel` 直接拿 manager；项目侧已经按「页面 → service → manager → repository」走了，同一屏两种风格。
4. **删除后要手工同步三处**：列表重拉、`manager.forgetSession`、`SessionViewCache.clear`，漏一处就是脏数据。
5. **重复查询**：删除/新建后 `refreshScope()` 和 `reloadLists()` 各把项目和会话列表查一遍。
6. **返回通道三种**：`Result`（多数）、`Outcome`（复制）、`ProjectDeleteVerdict`（删项目），每个调用点各写一套分支。
7. `ChatSessionListPanel` 用两个独立订阅分别同步「生成中」和「已中断」，同一条通知跑两遍。
8. 批量删除中途失败即停，已删的不回滚；收尾的 `refreshScope()` 失败时没有提示，和单删不对称。
9. 项目图标读取是逐项目读 KKV（N+1），第一阶段引入，数据量小可接受。

## i18n

`ui/zh-CN/transcript.yaml`（`ui.chat.*`、`ui.common.*`、`ui.session.*`、`ui.transcript.*`）、`ui/zh-CN/workspace.yaml`（`ui.nav.*`、`ui.project.*`）、`label.yaml`（`label.stream_metrics.running`）。

## 对话轮次

- 2026-11-30 探索：子代理梳理了对话页会话管理的全部运行时接口（见上）。
- 2026-11-30 实测：真机库副本（重新拉取，存 `tmp/device-db`，67MB / 238 会话 / 4108 消息）上，删除近千条消息的会话约 237ms、复制约 0.4–0.7s（电脑速度，手机更慢）。此前的「每会话 8ms」是把大会话摊平后的推算，作废。
- 2026-11-30 用户拍板：不分页；排序保持创建时间升序；删除走软删除（先标记、后台清理）；删除生成中的会话要拦；复制异步化（占位会话先出现并禁用，复制完放开，重启可恢复或清理）且本次一起做；列表自动刷新；当前会话悬空时落到最近有活动的会话；返回值风格统一；界面范围是整个会话管理页（列表面板 + 顶栏 + 「项目工作区」标签页），顶栏用 HeroUI 风格让标签与按钮并排；新建后不自动进入。
- 2026-11-30 PRD 落盘：`docs/iterations/mobile-refactor-chat-sessions/prd.md`（dependency 指向 `iterations/mobile-refactor-sidebar/prd.md`），待用户确认。
- 2026-11-30 PRD 用户确认后进入 spec：三路只读探索（core 会话删除/复制与项目软删除机制；mobile 对话页界面层；mobile 会话数据流与运行态）。关键现状：`sessions.delete` 同步大事务且不清 workplace `session:{sid}`；`copy` 是事务外全量读 + 单事务写、返回 Outcome；项目软删除 = 列对齐加列 + `listDeleted` 即队列 + 每会话小事务 + 单飞槽 + 三端启动触发（desktop connection.ts / cli runtime.ts / mobile StartupCleanupManager）；mobile 回退落 `sessions.value[0]`（列表升序即最早）；UI 可订阅的生成结束信号只有无载荷的 `manager.subscribe`；desktop 无 copy IPC。
- 2026-11-30 spec 落盘：`docs/Iterations/mobile-refactor-chat-sessions/spec.md`，待用户确认。方案：`chat_session` 加 `deleted_at_ms / copy_status / copy_source_session_id / copy_source_seq` 四列（SCHEMA_BOOT_VERSION 21→22）；delete 改批量 + SESSION_BUSY 守卫 + 标记整棵树；purgeDeleted 每会话小事务并补 workplace 清理；copy 改占位行 + `resumeCopies()` 后台分批（重启从头重做，幂等）；会话侧返回值统一 Result；mobile 新增 lib/repository/session.repository、lib/manager/session-lifecycle.manager、features/sessions/**；顶栏 = AppHeader + subrow（Tabs + 新建按钮并排，HeroUI 首页形态）。
- 2026-11-30 用户纠正：涉及的文件都要迁到新目录（不是只新建）。spec 增 Step 0 纯路径迁移并单独提交：对话页整个功能（ChatTabScreen + chat-tab/ 全部）→ features/chat/；components/vfs/ 整目录 → features/files/；AppHeader（后经用户 2026-11-30 确认改为 → shell/navigation/，连同 header-config.ts）；mobile-scope → lib/manager/mobile-scope.manager.ts。功能目录名由 sessions 改为 chat。
- 2026-11-30 spec 第 1 轮评审（1 全局 + core / 分层 / 界面 三模块）：未就绪，3 条 P0（ChatSessionListPanel 在 Step 0 无去处、回退规则依据 updated_at_ms 经核实不随发消息更新、Badge tone 装不下 VFS 三色）+ P1 若干，已全部直改进 spec；关键决策：core append 触碰会话 updated_at_ms；功能经 index.ts 公开自包含组件（ProjectDrawer、VfsFileManager）供其它功能组装；列表重拉改为活跃集合成员增减时；CLI copy 等 resumeCopies 完成再输出。待第 2 轮。
- 2026-11-30 第 2–3 轮：第 2 轮全局 Go、模块无 P0，剩 4 条 P1（append 普通分支需开事务、面板删除时点统一 Step 12、补 error/warning 容器色 token、app-header 旧用例随行为改写）已改；第 3 轮终态弱 Go，唯一 P1（Tabs 引用了不存在的 token 名）与 P2 已改。skill §6 新增「功能根 index.ts 可公开自包含业务组件」例外。文档位于 D:/worktree/refactor-mobile/docs\iterations\mobile-refactor-chat-sessions\，未提交，待用户确认 execute-ready。
