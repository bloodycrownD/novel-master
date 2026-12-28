---
date: 2026-12-28 23:30
title: 回滚失败的降级确认被误删后恢复
keywords: rollback, truncateFrom, isVfsDegradable, 降级, 只删对话, dfb385ae4
abstract: 负责人重申 truncateFrom 是回滚失败的兜底、不给独立入口；排查发现 dfb385ae4 把降级确认流程删过头，界面入口断了。已恢复：谓词挂 SessionFsService 端口，手机端失败分流弹窗后走 truncateFrom。
---

user:
【truncateFrom 要不要给界面入口、回滚备选实现做不做】？truncateFrom 不是说过好几遍是兜底吗？rollback 的失败的时候会有弹窗，然后用户是否选择直接删除消息。

assistant:
这两条是待办里记岔了，已删。排查发现兜底在界面上是断的：dfb385ae4（12-27 22:27「降级确认流程退役，isVfsDegradable 删除」）把失败后的降级确认弹窗和手机端对 truncateFrom 的调用一起拆了，回滚失败只剩一条错误提示。核心包的 truncateFrom 与 RollbackErrorGuards.isVfsDegradable 本体都还在，只是没人调。

user:
提交删过头了。

assistant:
已恢复并推送（c1f48072b）。口径：truncateFrom 没有独立入口，只在回滚因工作区恢复失败（SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED，含 cause 链）时，由弹窗让用户选「仅删除后续对话」。

恢复方式没有照原样搬回那个只有一个方法的转手服务（MessageRollbackService），而是：
- 核心包 `SessionFsService` 端口加 `isVfsDegradable(error)`，实现直接转调 `RollbackErrorGuards`；服务里取管理器的取值属性类型收窄成 `Pick<SessionFsService, "rollbackTo" | "truncateFrom">`。
- `RollbackConfirmKind` 恢复 `degraded` 种类（chat.yaml 四条文案、两份 keys、模型与组件的 rollback-confirm、chat-parts 端口）；手机端 chat 服务的 repository / service / port 三处 descriptor 的 kind 联合同步放宽。
- ui 文案恢复三条：`rollback_truncated`、`rollback_degraded_title`（弹窗确认按钮）、`workspace_restore_fail_title`；catalog 用 `scripts/gen-i18n-catalog.mjs` 重新生成。
- 手机端钩子 `runRollback` 加 `RollbackOptions {truncateOnly}`，失败分流里先问 `isVfsDegradable`，是则弹窗，确认后以 truncateOnly 重入走 truncateFrom 并提示「对话已截断，工作区未恢复」。
- 手机端服务组装守卫 `GET_WHITELIST_SESSION_MEMBERS` 放行 `truncateFrom` 与 `isVfsDegradable`。
- 测试：核心包 `test/message/rollback-degraded.test.ts` 重写为两条（恢复失败可降级 + 兜底只删对话；谓词沿 cause 链与环）；手机端回滚测试加三条（确认、取消、不可降级只提示）。

过程中的事实：
- 「删掉最早的版本行」现在不会再让回滚失败了（缺版本会走最新内容修复），所以测试改成把版本管理器换成恢复必失败的替身。
- 手机端测试吃的是核心包 dist：改了核心源码不 `npm run build`，手机端跑的还是旧行为（表现为 `ROLLBACK_CONFIRM_KEYS[kind][mode]` 取到 undefined）。
- `nm-style check --changed` 对 `runRollback` 报 INLINE_CANDIDATE：它现在是递归的（弹窗确认后自己再调一次），不能内联，是脚本盲区。
- 全局 `nm-style` 垫片坏了（指向不存在的路径），要用 `npx nm-style`。
- 手机端 `tsconfig.json` 把 `__tests__` 也算进去，存量类型错误很多；项目自带的 `npm run typecheck`（tsconfig.build.json）才是准的。

验证：核心包全量 3389 条、性能 2 条通过；手机端全量 3509 条通过（修守卫白名单后）；两端 `npm run typecheck` 通过。
