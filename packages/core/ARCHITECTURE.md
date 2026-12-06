# `@novel-master/core` — Layering & Module Template

> Iteration: [core-domain-three-layer-rework](../../docs/Iterations/core-domain-three-layer-rework/spec.md)（本文件按该规格的层与规则整体改写）

## Layering

```text
packages/core/src/
├── bootstrap/            # DDL + seed + schema migrations；按 bounded context 分子目录
├── infra/                # 机制：连接、驱动注册、协议传输、日志、SQL 模板引擎、原生加速槽。不认识任何业务概念
├── domain/               # 业务，自下而上四层
│   ├── model/<功能>/     # 类型、zod schema、常量、事件名、端口契约
│   ├── component/<主题>/ # 纯逻辑，零 IO。按「它是什么」分主题（abort / command / zip / common / chat …），不按业务功能
│   ├── repo/<功能>/      # 这个功能自己的底表查询 / 外部调用封装：*.port.ts + sqlite-*.repository.ts
│   └── manager/<功能>/   # 这个功能内部的业务规则与编排（调用 repo、组合 component、承载事务边界）
├── service/<功能>/       # 对外：编排多个 manager；可简单直用 repo；port 类型、工厂、薄门面、跨功能编排
├── public/               # 对外 barrel（导出符号面稳定，键不动）
├── errors/  common/  i18n/
└── index.ts
```

组件排在仓储之下：组件不碰 IO、只依赖 model；仓储会用到组件（如检查点仓储用 payload 编解码），所以仓储必须在组件之上。

### Dependency rules（R1–R6，守卫机器可验证）

| 规则 | Direction | 判定 | Notes |
|------|-----------|------|-------|
| R1 | 任何层 → 比它低的任何层 | **allowed** | 不分功能；`model` 功能之间类型互引也合法（R6：类型引用是中立的，不构成业务耦合） |
| R2 | 同层跨功能 / 跨主题 | **0** | `component` / `repo` / `manager` 内不同功能（主题）不互相引用。component 层例外：共用纯件主题（abort、command、zip、skills、rule-snapshot-codec、effective-skills）与 `common` 是公共主题，同层任意主题可引 |
| R3 | manager → 其他功能的 manager | 按需登记 | R2 的唯一例外；逐处登记在守卫的 `R3_CROSS_MANAGER_ALLOWED`（容易循环依赖，一般不建议） |
| R4 | domain（任何层）→ service | **0** | service 编排 domain，永不反向 |
| R4 | infra → domain / service | **0** | infra 只剩机制，对业务零引用 |
| R5 | service → domain 全部层 + infra | **allowed** | 应用编排 |
| — | domain → infra | **allowed** | 宏渲染、日期格式、序列化等 |

守卫落在 `test/architecture/domain-layer-direction.test.ts`：读源码解析 import、按层目录前缀判定，范围是 `domain/`、`infra/`、`service/` 三棵子树（`public/`、`bootstrap/`、`errors/`、`common/`、`i18n/` 是对外桶与横向支撑，不参与分层守卫）；现状违规进显式 `MIGRATION_DEBT` 集合，清一项删一项。

### 归层判据（出 spec 与实现都按这个判，不按文件现在在哪）

| 问题 | 是 → 归层 |
|------|-----------|
| 它只认识「怎么和外部通话 / 怎么连库 / 怎么记日志」这类机制吗？ | infra |
| 它只有类型 / schema / 常量吗？ | model |
| 它协调一个以上的仓储 / 服务、承载业务规则或事务边界吗？（哪怕 IO 全靠注入） | manager |
| 它封装某张表的读写或某次外部调用吗？ | repo |
| 否则（纯函数、编解码、格式化、求值） | component |

## Domain module template

```text
domain/
├── model/<功能>/          # <noun>.ts、*.schema.ts（schema 只住 model）、常量、事件名、端口契约
├── component/<主题>/      # <noun>.ts；零 IO 纯计算；IO 靠参数注入的接口也不算 IO
├── repo/<功能>/           # <entity>.port.ts + sqlite-<entity>.repository.ts + *.mapper.generated.ts
└── manager/<功能>/        # 角色名词对象 + 动词方法；方法可接受外部传入的事务连接
```

- 旧布局 `domain/<功能>/{model,logic,repositories,ports,content,builtin,…}` 已消失；`logic`、`repositories`、`impl`、`ports` 等旧层目录名是守卫（T-L1）的禁用词。
- `component/chat/presentation/` 是 component 主题下的子分组（attachment-chip 等 4 文件，对外通配入口 `./domain/chat/presentation/*` 所指），不在禁用清单内。
- 事务纪律：manager 方法接受外部传入的事务连接（沿用 `SessionWorkspaceInit.initialize(tx, …)` 与 TruncateTail 的 deps 注入两种范式）；**事务回调内必须用 tx 现造仓储，用根连接会撞互斥锁死锁**。service 在事务里直接现造仓储的做法按 D5 判：简单的保留，复杂的随业务一起进 manager。
- service 里直用 repo 的代码一旦复杂，就说明该下沉为 manager（D5）。

### Naming

| Kind | Rule | Example |
|------|------|---------|
| 类型 / schema / 常量 | `model/<功能>/<noun>.ts`、`<noun>.schema.ts` | `model/chat/message.ts`、`session-agent-config.schema.ts` |
| 纯逻辑 / 编解码 | `component/<主题>/<noun>.ts` | `component/vfs/vfs-grep.ts`、`component/command/fs-command.ts` |
| Repo port | `repo/<功能>/<entity>.port.ts` | `repo/chat/message.port.ts` |
| Repo impl | `repo/<功能>/sqlite-<entity>.repository.ts` | `repo/chat/sqlite-message.repository.ts` |
| 业务编排 | `manager/<功能>/<noun>.ts`：角色名词对象 + 动词方法 | `manager/chat` 的 `ProjectLifecycle.createInTransaction` |
| Errors | 统一 `AppError` + `ErrorCodes`（`errors/error-codes.ts` 注册表 + `errors/app-error.ts` 类，6 位域段码 DDDSSS，发布后不复用/不改号） | — |

### Documented exceptions

- **`infra/abort/`** — `AbortError` 的类型与构造工厂：取消是控制信号不是业务错误，infra（cloud-sync、llm-protocol）与 domain 共用。
- **`infra/config/`**（feature-flags）与 **`infra/task-scheduler/`**（maintenance-registry 调度机制）— 读 `process.env` 与调度是机制；内置维护任务的装配点在 `service/maintenance`。
- **`infra/tokenizer/` 留任四件**（encoding-registry、chunk-splitter、count-text-with-tokenizer、incremental-token-counter）与 **`infra/llm-protocol/` 传输段**（SSE / 看门狗 / 调试抓包 / 注册表辅助，约 12 件）— 纯机制，对 model 契约零引用；分词器的契约与实现在 `domain/{model,component,repo,manager}/tokenizer`，驱动注册经 `public/nmtp` 入口。
- **`infra/mcp/`** — 仅 HTTP/SSE 传输、官方客户端、请求头构造、帧解析；配置存取 / OAuth 在 `repo/mcp`，连接管理在 `manager/mcp`。
- **`infra/sql-template/generated/` 里 5 个生成物**（sksp、schema、schema_migrations、bootstrap_probe、vfs_unified_path_migration）— 机制 / 探针 / 迁移设施不归 repo；20 个业务表 mapper 已随 `repo/<功能>`。
- **`infra/db-backup/sqlite-backup-header.ts`**、`infra/db-maintenance/` 的 port — 机制件留 infra；三表快照 / 清洗在 `repo/provider`，备份与维护编排分别在 `manager/provider`、`manager/maintenance`。
- **`component/chat/presentation/`** — presentation 子分组保留在 `component/chat`（对外通配入口目标）。

## Service module template

```text
service/<功能>/
├── *.port.ts            # 契约（本体可下沉 manager，此处 re-export 保住公开路径）
├── create-*.ts          # 工厂 / 装配（依赖注入的接线点）
└── impl/*.service.ts    # 薄门面与跨功能编排；ChatAgentSession 这类适配器
```

- 单功能业务规则住该功能的 manager；service 只留编排、事务边界、错误收口与提交后失效挂点。
- service 对 manager 的薄门面是**跨层唯一入口**，允许保留——它不是单行转手 wrapper，是 R4 下外部进入 manager 的合法通道。
- Persistent session adapters（如 `ChatAgentSession` over `MessageService`）住 **service**，不进 domain。
- builtin tools（`manager/tool` 等）依赖 domain 端口 / manager 契约，从不引用 `service/*` 类型。

## Infra module templates

Infra 只剩**机制**，按形态分两类，不再收业务模块。

### Adapter 型（多实现、可替换）

```text
infra/<capability>/
├── ports/                  # 机制端口（TdbcDriver、TdbcConnection、SecretStore…）
├── impl/                   # <vendor>.*.ts
├── logic/                  # registry、传输辅助（无第二实现）
├── index.ts                # optional public barrel（sksp、tdbc）
└── errors.ts               # optional; infra-local errors only
```

**Current layout（infra 去业务后）：**

| Module | 说明 |
|--------|------|
| `tdbc/` | driver / connection 机制端口、open、registry、template-helper、normalize-bindings |
| `sksp/` | secret-store 机制端口、env / composite 实现、registry |
| `llm-protocol/` | 仅传输 / SSE / 看门狗 / 调试抓包 / 注册表辅助（约 12 件）；认识聊天消息的 adapter、content mapper、tool-definitions、`adapter.port` 已迁 `domain/repo/llm` 与 `domain/model/llm` |
| `tokenizer/` | 留任四件（encoding-registry、chunk-splitter、count-text-with-tokenizer、incremental-token-counter）；其余迁 `domain/{model,component,repo,manager}/tokenizer` |
| `sql-template/` | 引擎 + 探针 mapper + 5 个机制 / 迁移生成物 |
| `content-cache/`、`cloud-sync/`、`log/`、`mcp/`（传输段）、`abort/`、`config/`、`task-scheduler/`、`db-backup/`（header）、`db-maintenance/`（port） | 机制 / 中间件 |

认识业务的契约与实例归 domain（合 D2：机制归 infra）——例如泛型 `create-driver-registry.ts` 留 infra，TokenizerRegistry 实例化点在 `manager/tokenizer`。

**External NMTP drivers** (zero native deps in core): `@novel-master/tokenizer-driver-node` (CLI / Electron), `@novel-master/tokenizer-driver-rn` (Android RN + Kotlin `TokenizerModule`)。驱动包经 `@novel-master/core/nmtp` / `./tokenizer` 入口拿类型与注册（键不动）。

### Library 型（纯函数 / 解析器，无 port）

Keep flat or use `logic/` / `tags/` only when it helps navigation:

```text
infra/sql-template/        # parser, evaluator, tags/
infra/log/
```

Do **not** add empty `ports/` + `impl/` here.

## 发版策略（A-18）

本仓库是 monorepo，内部包和端产品承担的角色不一样，所以发版义务也要分开看。

`packages/*` 下的所有包，都属于内部包。它们的 `version` 字段统一锁在 `0.0.0`，不承担 semver 义务，也不会单独发布到任何 registry。内部包之间的相互引用走 npm workspaces 解析（依赖声明里直接写包名，由 workspace 把它指向本地源码），所以版本号本身没有实际意义，锁定 `0.0.0` 只是为了表明「这一层不发版」。

真正承担发版义务的是端产品：`apps/desktop`、`apps/mobile`。这两者保留各自的 semver 版本号，按各自的产品节奏迭代。换句话说，版本语义只在外部可见的产物上才有意义，内部包永远跟着 main 走，不需要维护变更日志或兼容性承诺。

完整的发版流程、版本号维护规则、以及内部包与端产品的边界，落在 [`docs/release.md`](../../docs/release.md) 里，这里只做原则性声明。

## 测试 runner 约定

仓库里大多数包用 Node 自带的 test runner 跑测试，命令统一是 `tsx --test`，core、各 driver 包、cli 都是这么做的。这样能少一层依赖，跑得也快。

`apps/mobile` 是这条约定的显式例外——它仍然走 Jest。原因是 React Native 项目的社区默认就是 Jest，配套的 mock 体系（`jest-preset`、`react-test-renderer`、原生模块 mock）都建立在 Jest 之上。如果强行把 mobile 迁到 `tsx --test`，会丢掉 RN 这套成熟的 mock 能力，得不偿失。所以 mobile 维持 Jest 不动，这里登记为例外，避免后续清理时被误判成「不一致」而强行统一。
