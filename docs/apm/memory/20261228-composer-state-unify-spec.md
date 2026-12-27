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
