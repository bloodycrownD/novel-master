# @novel-master/core 公开 API 说明

本文描述 `@novel-master/core` 的 **export 边界**：主入口、`public/*` 子入口与辅助子路径的职责划分。契约由 `test/package-exports/` 下的 allowlist 快照与架构守卫测试固化；任意有意变更公开符号须同步更新快照并在 PR 中说明。

> **快照范围**：仅覆盖 runtime `import *` 可见的 named export；`export type` 等纯类型符号不在快照内（见 SPEC）。

---

## 1. 双层模型

| 层级 | 入口 | 用途 |
|------|------|------|
| 主入口 | `@novel-master/core` | 应用/bootstrap、TDBC、Tool、PersistentState、serde 等横切能力 |
| Public 收口 | `@novel-master/core/{agent,chat,...}` | 按领域划分的 **12** 个子模块（见 `src/public/*`） |
| 辅助子路径 | `./registry`、`./common`（含 i18n catalog 两深键）、`./service/*`、`./model/*`、`./driver/*` | 装配登记表、公共工具、按域服务/模型出口与驱动直连等 |

主入口 **不** re-export 各 public 子入口的工厂函数（见 `test/package-exports-t0.test.ts` denylist）。

---

## 2. 主入口职责（摘要）

- **数据库 / bootstrap**：`bootstrapNovelMaster`、`NOVEL_MASTER_SCHEMA_STATEMENTS`
- **TDBC**：`open`、`registerDriver`、`TdbcError` 等（驱动实现请用 `./driver/tdbc` 或主入口均可）
- **Tool 运行时**：`ToolRegistry`、`ToolRunner`、`registerBuiltinTools`、`createVfsTools` 等
- **持久化**：`createPersistentState`、`createPersistentPreferences`
- **云同步 / 备份**：`CloudSyncCoordinator`、`dumpProviderTableSnapshot` 等
- **KKV 错误类型**：`KkvError`（`createKkvService` 不在主入口，实例经 `./registry` 取）
- **Sql 模板**：`SqlTemplateParser`、`executeTemplate` 等

主入口 **不得** 导出：`createKkvService`、各 `create*Service` 工厂、以及 `SimpleEventBus`、`readTokenCounterModeFromPreferences`（内部实现细节）。

---

## 3. Public 子入口（12 个）

| 子路径 | 领域边界 |
|--------|----------|
| `./agent` | Agent 定义、注册表、Runner 相关工厂与类型 |
| `./chat` | 消息、会话、LLM 对话侧服务 |
| `./compaction` | Compaction 条件与 depth slice 工具 |
| `./events` | Events 配置存储 |
| `./feature-flags` | 用户 VFS 统一 tool turn 等功能开关 |
| `./message-checkpoint` | 消息 checkpoint 捕获与回滚工厂、类型 |
| `./prompt` | Prompt 组装、校验与 LLM 导出（agent 编辑器表单变换已迁 apps 端本地副本，不在 core） |
| `./provider` | Provider CRUD / 模型配置服务 |
| `./regex` | Regex 配置服务 |
| `./session-fs` | Session 文件系统回滚门面与相关错误 |
| `./vfs` | scoped VFS 服务与工具 |
| `./workplace` | Workplace 与 front matter 解析（`parseMarkdownFrontMatter`） |

架构守卫：`public/*` 源文件 **禁止** 对 `config-forms` 的 import（`KNOWN_LEAKS` 为空），且 `src/config-forms` 目录不得存在（2026-10 表单层迁出 core 后的防复活断言，见 `test/package-exports/public-no-config-forms.test.ts`）。

---

## 4. 辅助路径

| 路径 | 说明 |
|------|------|
| `./registry` | 装配登记表与启动入口 |
| `./common` | 公共工具、错误通道与横向纯件（含 `./common/i18n/catalog/{chat,settings}` 两深键） |
| `./service/*` | 按域服务出口 |
| `./model/*` | 按域数据契约（含 `./model/chat/presentation/*` 三桶） |
| `./driver/*` | TDBC / SecretCipher / ObjectStorage / Transport 驱动注册与底层 API（含 `./driver/driver-kit/*`） |

---

## 5. Canonical 路径表

| 能力 | Canonical | 已移除 |
|------|-----------|--------|
| depth slice 工具 | `@novel-master/core/compaction` | — |
| feature-flags（user VFS unified tool turn） | `@novel-master/core/feature-flags` | `@novel-master/core/provider` |
| agent 编辑器块操作 | 已迁出 core：apps/mobile/src/config-forms 与 apps/desktop/shared/config-forms 各持本地副本 | `@novel-master/core/config-forms/agent`、`@novel-master/core/prompt` |
| front matter 解析 | `@novel-master/core/workplace` | `@novel-master/core/front-matter`（已删除 export） |
| message checkpoint | `@novel-master/core/message-checkpoint` | `@novel-master/core/session-fs` |

重复 export **必须** 指向同一实现（见 `duplicate-export-consistency.test.ts`）。

---

## 6. 变更流程

1. 修改 `src/index.ts` 或 `src/public/*` 的 export 面
2. 运行 `npm run test:fast -- test/package-exports/**/*.test.ts`，按提示更新 `test/package-exports/snapshots/*.json`
3. 更新 changelog / PR 描述，并 grep monorepo 消费方

内部 `domain/**` 文件移动 **若未改变** public re-export 链，快照不应变化。
