---
date: 2026-12-23
topic: chat_message 块模型 v2 存量迁移（chat-message-content-blocks-v2）
tags: [message, chat_message, migration, content-blocks-v2, schema-migration]
---

## user

Step 10：新增迁移 `chat-message-content-blocks-v2` 并登记（只写迁移和它的测试，不动块模型类型、读写代码、两端与解析器）。

## assistant

- 新增 `packages/core/src/internal/bootstrap/schema-migrations/chat-message-content-blocks-v2.ts`，登记到 `SCHEMA_MIGRATIONS` 末尾。
- 迁移 SQL 加进 `chat-message.mapper.xml`：`listContentBlocksRowsPage`（按 `(session_id, seq, id)` 键集分页）与 `updateContentJsonById`，重新生成 `chat_message.mapper.generated.ts`（DML 进 mapper，过仓储不直写 SQL 守卫）。
- 改写规则：分批 500 行读取、同会话前面行的 `tool_use` 攒 `id → name`；`tool_result` 补 `result`（`ok` 布尔或 `Error:` 前缀判成败，失败正文去前缀并 trim）与 `tool`（查不到空串），丢 `summary`/`meta`；`thinking`/`tool_use` 的 `thinkingSignature` 改名 `signature`；`redacted_thinking` 去 `thinkingSignature`；丢 `image` 块与全空白 `text` 块；未知块原样；assistant 行 `provider` 为 openai/anthropic/gemini 时给四类块补 `protocol`；坏 JSON/非对象/`blocks` 非数组原样跳过；序列化前后相同不写库（幂等）。
- 测试 `packages/core/test/bootstrap/chat-message-content-blocks-migration.test.ts`：真实 BetterSqlite3 内存库 + bootstrap `runPending`，覆盖 T-MG1/T-MG2/T-MG3、坏 JSON、超过 500 行分页接续。
- 提交：`b33a658fa`（迁移+登记+mapper）、`592f98eb7`（测试）。验证：core typecheck/build、4 条新用例、inline-sql 守卫、`nm-style check --changed`、`branch --gate`、`check:tmp-rule` 均 PASS。既有 bootstrap 迁移测试失败为分支存量问题（缺模块 / mcp sse 解析器已删等），与本迁移无关。

## assistant（2026-12-24 更正）

- 上面提到的 `updateContentJsonById` 后来删掉了，迁移改用现有的 `updateByParams`。
- 小检发现迁移先于列对齐执行，`listContentBlocksRowsPage` 取全列会引用还不存在的 `extra_json`，老库升级启动失败；已退回只取 `id, session_id, seq, role, provider, content_json`，并补了真实的老库升级回归。
- 旧的取消结果迁移时多带 `key: "TOOL_CANCELLED"`，读回后仍认得出是取消。
- 后续经过见同目录 `20261223-message-repo-streaming.md`。
