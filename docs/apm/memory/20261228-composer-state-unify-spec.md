---
date: 2026-12-28 01:00
title: 输入框状态统一（composer-state-unify）技术规格落盘
keywords: composer state unify, ComposerDraft, composer_draft_json, session kkv, 批注持久化, 迁移
abstract: 按 prd.md 写出 composer-state-unify 的 spec.md，确定用 session kkv（composer/draft）统一保存草稿与批注，设计 ComposerDraftService、回滚/文件缓存归属、composer-draft-unify-v1 迁移及手机端异步改造步骤，并列出待负责人确认项与测试矩阵。
---

user:
请按 prd.md 写 `docs/Iterations/composer-state-unify/spec.md`：先探索现有草稿/批注/session kkv/回滚/迁移实现，列出待负责人确认项、总体方案、最终结构、文件级变更清单、实现步骤、测试用例与映射、风险与回滚方案。

assistant:
已写入 spec.md。核心结论：新增 `ComposerDraft`（含 annotates）由 session kkv `composer/draft` 整份 JSON 持久化；核心新增 `ComposerDraftRepository`、`ComposerDraftManager` 与 `ComposerDraftService`，`ComposerDraftManager` 内用按会话队列串行读改写但不缓存值；`RollbackWithDraftManager` 替换为 `SessionRollbackManager`，`MessageCheckpointManager` 不再清 kkv，`file_cache` 由 `FileCache.clearSession` 自己清；`user_vfs_pending` 与 `SESSION_KKV_COMPOSER_STATUS_DOMAINS` 删除；`composer-draft-unify-v1` 迁移搬草稿补 `annotates` 并 DROP 列，`SCHEMA_BOOT_VERSION` 43→44；手机端删 `ChatComposerDraft` 内存 Map，接口异步化并通过 `composerDraftService` 读写/订阅。另列了 7 条待负责人确认项（project-composer-status 收口、grep 口径、subscribe 通知范围、truncateFrom 不清 file_cache、手动重置是否清批注、首屏空态、降级兼容）。


## user：

（负责人离开前）下次可以多派遣几个子代理干活，提高并发度。记得把所有 TODO 干完，我去休息了。之后追加：直接移除 desktop，v2 暂不维护；从当前 version2 分出一份存档叫 archive-version-2-beta，以后想再支持 desktop 从这里取；CI 要更新。session kkv 的每个域都该有仓储，公开的域名常量清理掉。

## assistant：

负责人离开期间按波次自主推进，远端推进到 `2f53cbfb2`。

并发做法：同一波次按目录划边界并行派子代理（核心实现 / 测试欠账 / 文档清理），有依赖的分波（手机端等核心接口定型后再派）；波次之间由主代理核对、按路径分组提交。硬约束是同一波不改同一批文件。踩到的坑：核心包测试跑的是构建产物 `dist`，同波两个子代理共用它，一方的重建会让另一方出现瞬时失败，要隔一会儿重跑再判断。

落地内容：
- 桌面端移除（`7e1e3f9bb`）：删 `apps/desktop` 与只有它在用的 `sksp-linux/mac/windows`，保留 `tdbc-driver-better-sqlite3`（安卓密钥库包与核心包测试在用）。存档分支 `archive-version-2-beta` 指向 `1247e7e4f`。
- 快照瘦身收尾（`ca647ed16`）：删 `SessionFilesManager`；置位收成 `MessageManager.setMessageFloor`，两次隐藏更新同一事务、提交后清缓存失败只记日志（旧的协调写补偿在往下挪置位时会把后缀全部隐藏）；版本保留计算器不再从仓储端口导入类型。
- 输入框状态统一（核心 `0c72a5fb6`，手机端 `2f53cbfb2`）：`ComposerDraftService`、`FileCacheRepository`、`StreamMetricsRepository`、`SessionRollbackManager`；迁移 `composer-draft-unify-v1`（boot 44）；`session-kkv-domains.ts` 删除。没有内存副本，查询实时读 SQLite，`subscribe` 只发不带数据的变更信号，且只存文本不发。
- 测试欠账：核心包失败 302 → 8（夹具按真实运行时给默认智能体配模型并幂等播种是最大的一处）；手机端 3506 条全过，三套类型检查 0 错误。
- `docs/apm/RULE.md`：新增 session kkv 域归属规则；去掉整块机械重复（331 → 230 行）。

没替负责人做的（见 `docs/TODO.md` 第一、二组）：
- **子会话没有绑定智能体**：`createSubSession` 不绑 `agent_id`，子代理往子会话写回复时报 `AGENT_NOT_CONFIGURED`，task 工具零产出。是智能体重构后 `MessageManager.append` 要求解析模型才暴露的。两个修法（创建时继承父绑定 / `runChildAgent` 起跑时绑子代理自己的定义与模型），推荐后者，等负责人定。
- 实机验证三项（输入框老库升级、快照瘦身老库升级、置位下移）没有设备，没做。
- `docs/apm/RULE.md` 里 五十多条实测踩坑原来挂在「界面说明文字约定」标题下，标题改成了「实测踩坑与纪律（真机、构建、测试）」，标题名待负责人认可。
- 仓库根未跟踪的散文件 `worktree` 去留未定。
