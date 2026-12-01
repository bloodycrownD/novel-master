# CR Fix Spec: mobile-02 会话管理重构（apps/mobile 改动面）

## 元信息
- repo / base_sha / head_sha：D:\worktree\refactor-mobile / `mobile-01-sidebar-theme`（tag） / `b0dcbeb91`
- prd_path / spec_path：docs/iterations/mobile-refactor-chat-sessions/prd.md、spec.md
- review_round / dag_version：1 / 1
- 状态：第 1 轮 15 条已提交（1f9f2fe71）；第 2 轮遗留 18 条已提交（7a13d2f06）；第 3 轮复审 P0=0，CR 结束

审查范围：tag `mobile-01-sidebar-theme` 到 HEAD 之间 `apps/mobile/src` 下改动过的 87 个文件（47 个 .tsx 按 nm-rn-style，40 个 .ts 按 nm-code-style）。四个只读评审节点：review-scope-a、review-scope-b、review-scope-c、review-global。

## Must-fix（按 P0 → P1 → P2）

### scope-a/B-1 [P0] 项目工作区与会话工作区共用同一个 `workspaceVfsRef`，返回键逐级退目录失效
- 维度：B
- 文件：apps/mobile/src/features/chat/screens/ChatTabScreen.tsx:139-157、294；components/WorkspacePanel.tsx:21
- 问题：`WorkspaceVfsBrowser`（项目工作区）与 `SessionVfsBrowser`（会话内）都把句柄写进 `ctx.workspaceVfsRef`。进过一次会话再退回列表后，`ChatConversationPanel` 卸载把 ref 置 null，而项目浏览器的 effect 依赖没变不会重写，ref 永远是 null；此时在项目工作区进子目录按返回键不会逐级上翻，直接切走。旧代码是两个独立 ref，本次合并引入回归。
- 改法：`ChatTabScreenContent` 内新增 `const projectVfsRef = useRef<VfsFileManagerHandle | null>(null)`，`WorkspacePanel` 的 `handleRef` 改传它；`emitProjectsWorkspaceBackState` 读 `projectVfsRef.current`。`ctx.workspaceVfsRef` 只给 `ChatConversationPanel` 用。`WorkspacePanel` / `WorkspaceVfsBrowser` 的注释改成「项目工作区的句柄 ref」。
- 验收：chat-tab-screen 集成测试补「进过会话退回列表后，项目工作区的返回状态仍能注册」；真机走一遍。
- 来源：review-scope-a / round 1

### scope-a/C-1 [P1] ProjectDrawer 的 renderItem 是内联箭头，extraData 失效
- 维度：C
- 文件：apps/mobile/src/features/chat/components/ProjectDrawer.tsx:29-36、88-111
- 改法：`renderItem` 收进 `useCallback`，依赖列全（currentProjectId、iconChoices、copyingIds、batch.active、batch.isSelected、batch.toggle、menuProjectId、setMenuProjectId、drawer.selectMenuAction、onSelect）；删除 `listData` 与 `extraData`。
- 验收：project-drawer 测试全绿；组件内无内联 renderItem。
- 来源：review-scope-a / round 1

### scope-b/B-1 [P1] IconButton 的 `filled` 分支零消费者，且在组件层手拼 alpha
- 维度：C
- 文件：apps/mobile/src/ui/button/IconButton.tsx:16、35-37
- 改法：删除 `filled` prop 及其分支（ChatSubrow 新建按钮若靠它着色，改由调用点传 `style`/`iconColor`，浅底色用 `ui/theme` 导出的 `withAlpha(tokens.primary, 0.18)`，组件里不再出现 `+ '2E'`）。
- 验收：grep `filled` 在 src 下无残留；ui 测试全绿。
- 来源：review-scope-b / round 1

### scope-b/B-2 [P1] TemplatePullButton / TemplatePushButton 整文件镜像，且生产只剩 iconOnly 一种形态
- 维度：C
- 文件：apps/mobile/src/ui/vfs-file-manager/TemplatePullButton.tsx、TemplatePushButton.tsx、VfsFileManager.tsx:93-94
- 改法：合并成一个 `TemplateSyncButton({icon, label, busy, onPress})`；删 `compact` prop、文本分支与未用样式键；VfsFileManager 调用点与测试同步。
- 验收：目录下只剩一个模板按钮实现；vfs-file-manager 测试全绿。
- 来源：review-scope-b / round 1

### scope-c/B-1 [P1] 角色卡导入丢弃 Result，失败也报成功
- 维度：B
- 文件：apps/mobile/src/lib/repository/vfs-io.repository.ts:307-310；lib/hooks/useVfsFileManager.ts:377-380
- 改法：`vfs-io.repository` 的 import 返回 `Promise<Result<void, AppError>>`（取消选择返回 `Result.ok(undefined)`，否则直接 `return svc.importFromBytes(...)`）；`useVfsFileManager.runImport` 的角色卡分支与 zip 分支同构判 `!ok` 后弹 `import_failed` 并 return。
- 验收：vfs-character-card.service 测试补「importFromBytes 返回 err 时 import 透传 err、不 throw」；集成测试里导入失败弹 import_failed。
- 来源：review-scope-c / round 1

### scope-c/C-1 [P1] `mapVfsFilePath` 是只有测试引用的 @deprecated 转手包装
- 维度：C
- 文件：apps/mobile/src/lib/vfs/vfs-row-mapper.ts:172-175；__tests__/vfs-row-mapper.test.ts:139
- 改法：删除该函数；测试用例改为直接断言 `VfsRowMapper.mapVfsListEntry({path, kind: 'file'})`。
- 来源：review-scope-c / round 1

### scope-c/C-2 [P1] useVfsFileManager 的 menuRow 是嵌套三元
- 维度：C
- 文件：apps/mobile/src/lib/hooks/useVfsFileManager.ts:320
- 改法：改成顺序 if（先 `rows.find`，为空且 `metaForMenu != null` 再 `mapWorktreeRow`）。
- 来源：review-scope-c / round 1

### global/B-1 [P2] `saveDirRule` 用 `workplace!` 非空断言
- 维度：C
- 文件：apps/mobile/src/lib/hooks/useVfsFileManager.ts:688
- 改法：函数开头 `if (workplace == null) return;`，去掉 `!`。
- 来源：review-global / round 1

### scope-c/C-3 [P2] 动作成功但重拉列表失败时误报「创建/改名/复制失败」
- 维度：C
- 文件：apps/mobile/src/features/chat/hooks/useSessionActions.ts:52-55、77-80、99-103
- 改法：三处重拉失败分支改弹 `ui.common.op_failed`，与 `confirmDelete` 同口径。
- 来源：review-scope-c / round 1

### scope-a/C-2 [P2] SessionRow / ProjectRow 用 `accessibilityRole` 而非 `role`
- 维度：C
- 文件：apps/mobile/src/features/chat/components/SessionRow.tsx:64、ProjectRow.tsx:54
- 改法：改 `role="button"`（测试查询同步）。
- 来源：review-scope-a / round 1

### scope-b/B-3 [P2] VfsFileManager 的 renderItem 是内联箭头
- 维度：C
- 文件：apps/mobile/src/ui/vfs-file-manager/VfsFileManager.tsx:130
- 改法：提到组件 return 之前成 `const renderItem`。
- 来源：review-scope-b / round 1

### scope-b/B-4 [P2] VfsFileManager 行尾菜单按钮无朗读标签、「移动」无 role
- 维度：C
- 文件：apps/mobile/src/ui/vfs-file-manager/VfsFileManager.tsx:111、173
- 改法：菜单按钮加 `accessibilityLabel`（复用 core `ui.vfs.more_actions_aria`）；「移动」Pressable 加 `role="button"`。
- 来源：review-scope-b / round 1

### scope-b/B-5 [P2] AppHeader 明暗切换按钮无朗读标签
- 维度：C
- 文件：apps/mobile/src/shell/navigation/AppHeader.tsx:104-106
- 改法：加 `accessibilityLabel={coreT({key: 'ui.nav.toggle_theme'})}`。
- 来源：review-scope-b / round 1

### scope-b/B-6 [P2] Tabs 滑块动画在动宽度
- 维度：C
- 文件：apps/mobile/src/ui/tabs/Tabs.tsx:42-43、59
- 改法：保留现状，在动画处写一行理由注释（180ms 一次性胶囊，scaleX 会压扁圆角，JS 驱动的宽度动画代价可接受）。
- 来源：review-scope-b / round 1

### scope-a/F-1、F-2 [P2] ChatSubrow 及其测试的注释与实现不符
- 维度：F
- 文件：apps/mobile/src/features/chat/components/ChatSubrow.tsx:4、19-20；__tests__/chat-subrow.test.tsx:3
- 改法：注释改为「批量态收起新建按钮，右侧换成 删除 + 全选开关」「无项目时新建禁用，标签仍可切」。
- 来源：review-scope-a、review-b / round 1

## 第 2 轮（HEAD 1f9f2fe71）复审结果：P0 = 0，按用户指令「无 P0 即停」，以下未修

三个只读节点（a2 / c2 / g2）确认第 1 轮 15 条全部修对，分层方向零违规，tsc 0 错误。

### 待修 P1
- **c2/B-1** `lib/hooks/useVfsFileManager.ts:695-702` `saveDirRule` 丢弃 `VfsRepository.setDirRule` 的 Result，规则写失败时弹窗照常关闭、无提示。改法：判 `!saved.ok` 弹 `ui.common.set_failed` 并 return。
- **c2/B-2** `lib/manager/vfs-file.manager.ts:284-289` `cycleFileInclusion` 丢弃 `setFileRule` 的 Result。改法：签名改 `Promise<Result<InclusionMode, AppError>>`，调用方 `!ok` 弹 `ui.common.op_failed`。
- **c2/C-1** `lib/hooks/use-vfs-batch.ts` 与 `use-batch-selection.ts` 两套多选状态机重复。改法：useVfsBatch 组合 useBatchSelection。
- **a2/C-1** `features/chat/components/SessionRow.tsx:58` 仍手拼 `tokens.primary + '2E'`。改法：`ui/theme/scheme.ts` 导出 `withAlpha`，调用点改 `withAlpha(tokens.primary, 0.18)`。

### 待修 P2（择机）
- c2/B-3 四处 `Result.attemptAsync(() => repo.xxx())` 把 Result 又包一层，内层业务失败进不了 warn 分支（startup-cleanup:33-40、session-lifecycle:43-46/59-63、project-lifecycle:90-94）。改法：去掉 attemptAsync 直收内层 Result。
- c2/B-4 `onMovePickerConfirm` 裸调 `runBatchMove` 无 catch，`refreshComposerStatus` reject 时批量态卡死。改法：补 `.catch` 弹 op_failed。
- c2/B-5 `vfs-file.manager.ts:233` 删除时规则清理失败未判也无注释。改法：补「不阻断删除」口径注释。
- c2/C-2 `hooks/useChatTabStream.ts` 文件名与内容（只有滚动缓存）不符。改法：改名 `useChatTabScrollCache.ts`。
- c2/C-3 `useChatTabScope.ts:545-581`、`useChatTabMessageActions.ts:176-180` 四处「动作成功、重拉失败」误报具体动作 failed。改法：改弹 `ui.common.op_failed`。
- c2/C-4 `vfs-file.manager.ts` 的 `migrateDirRename` / `setDirRuleEnabled` / `refreshRuleSnapshot` 三个单点转手。改法：内联或改直调 VfsRepository。
- c2/C-5 `useVfsFileManager.ts:223-257` 两份相同的快照刷新段。改法：`reloadAfterRuleChange` 改调 `refreshSnapshotQuiet()`。
- c2/C-6 `sessions.service.ts:50`、`projects.service.ts:51`、`project-lifecycle.manager.ts:28` 模块顶层可变 Set 锁。改法：收进工厂闭包，或补注释声明进程级锁是有意契约（需拍板）。
- c2/C-7 `features/chat/types.ts:5` `SessionCopyState` 零引用。改法：删。
- c2/C-8 `use-project-drawer.ts:153-186` 设图标三处失败分支静默。改法：补失败 toast。
- c2/F-1 `vfs-io.repository.ts:90/206/226/283/297`、`useVfsFileManager.ts:348/580` 把 `nm-style: keep-public` 挂在非导出位置。改法：删标记，理由并入正常注释。
- a2/C-2 `ui/sheet/IconPickerSheet.tsx:155` renderItem 内联箭头。
- a2/C-3 `ChatConversationPanel.tsx:457/469` `sessionVfsScope!` 非空断言，守卫缺 `projectId != null`。
- a2/C-4 `SessionRow.tsx:74`、`ProjectRow.tsx:57` 内联样式带 `borderWidth: 2` / `'transparent'` 字面量。改法：`borderWidth` 进 styles.card。
- g2/C-1 `use-project-drawer.ts:207` 每次渲染新建 Set、返回对象每次新建，ProjectDrawer 的 renderItem useCallback 实际不命中。改法：合并 Set 与返回对象加 useMemo。

### 新增待拍板
- `__tests__/template-push-button.test.tsx` 文件名仍指向已删除组件，是否改名。
- `features/files/service/files.service.ts` 三个成员全是转手，消费者是老目录屏：维持出口层还是内联。
- `lib/repository/vfs-io.repository.ts` 文件名是 repository、导出却是 Service 且含编排逻辑，命名方向。
- VFS 批量态无全选入口（两轮都提出），是否有意。

## Spec deviations（均为用户拍板的后续迭代，spec 文本滞后，由主代理回写 spec）
- 时间格式：相对时间 → `yyyy-MM-dd HH:mm`（e8b99f3f0）
- 「当前」徽标：primary/solid → neutral/soft
- 批量态：新建按钮禁用 → 整行换成 退出 + 已选数 + 删除 + 全选，新建按钮不渲染（14720e87c）
- 范围内附带：Tabs 滑动开关动画（e8b99f3f0）、深色中性色改 VS Code Dark+ 风格（f1eee41ab）
- 状态：fixed（按现状回写 spec）

## Open questions / 待拍板
- `session.repository.ts:9` 的 `get` 零消费但 spec Step 9 列了：建议保留到有消费再评估。
- `lib/hooks/useVfsFileManager.ts:21` 引 `@/components/chrome/ToastHost`：lib → 老目录界面层，属过渡债务，待 ToastHost 迁入 lib/chrome 后改路径。
- VFS 批量态没有全选入口（BatchBar 未传 onSelectAll）：需确认是否有意。
- 全仓 `role` 与 `accessibilityRole` 混用：仓库级决定，本轮只改本次新写的两行。

## 合并后 QA（manual_user）
- 真机：进过会话退回列表 → 项目工作区进子目录 → 返回键逐级上翻。
- 真机：角色卡导入一个坏文件，应提示失败而不是成功。

## Fix-Spec Closure
| 项 | 状态 |
| fix-spec-ready | yes（待执行） |
| fix_spec_path | docs/iterations/mobile-refactor-chat-sessions/cr-fix-spec.md |
| dag_version / review_round | 1 / 1 |
| review-global 每轮参与 | yes |
| 末轮 review-final | 不适用（用户指令：至多三轮，无 P0 即停） |
| P0 / P1 / P2（已写入） | 1 / 5 / 8 |
| 未写入的开放 must-fix | 0 |
| spec_deviations | fixed（回写 spec） |
| C-orch | N/A |
