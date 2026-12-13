# 驱动系统与依赖取用整改：方案

一页纸加几张表。只写目标结构、名字、归属、红线、验收；逐调用点怎么改由执行者自己 grep。
四块可以分批做：A 驱动系统、B MCP 配置拆层、C 存储维护走模板层、D 仓储当参数传。C 最小，B 次之，A 与 D 最重。
A 只写三件事：谁是驱动、谁是服务、谁依赖谁，再加最终目录树。波次与任务书等定位过目后再拆。

## 0. 已拍板（不许翻案）

- 驱动只是「各平台不一样的能力」。`api/driver` 只放端口和登记入口，不放任何具体实现（负责人 2026-12-13）。
- 核心包依赖驱动端口，驱动不依赖核心包。实现由应用端或驱动小包自己写，启动时登记给核心包用；对外的接口里从头到尾不出现具体实现。
- 大模型协议不是驱动，是核心包里的一个服务：一个服务端口，每家一个实现类，底下走「网络传输」这个驱动端口。
- 驱动登记表就是一个导出常量，不进服务登记表。
- 类的构造函数不收任何参数；依赖经取值属性取；调用时才知道的值是方法参数。
- 事务入口只有 `execute`；事务取件口只出现在带 `@Transactional` 的方法参数上。（D.1 第 3 条的具体写法待定，见 F.5。）
- 有状态或有依赖的现成对象改成类、由登记表托管；无依赖的纯函数才是零件。分词器的五个缓存照此一步到位（负责人 2026-12-13）。
- 凡「某层不许做某事」必须同时落一条守卫，守卫按「引用了什么」写并配牙口。
- 行为不变；不许删测试、弱化断言、加豁免；基线表与豁免账不许改。
- 查、增、改、删四种 SQL 只能进映射文件。

## A. 驱动系统

### A.1 谁是驱动、谁是服务、谁依赖谁

**驱动（五个）**。核心包只定义端口和登记入口；实现在核心包外面，启动时登记进来。

| 驱动 | 各平台差在哪 | 端口 | 登记入口 | 实现由谁写 |
|---|---|---|---|---|
| `tdbc` | SQLite 连接怎么开、怎么执行 | `TdbcDriver`、`TdbcConnection`、`Row`、`SqlValue`、`ExecuteResult`、`BatchResult`、`OpenOptions`、`TdbcError` | `TdbcRegistry`（不变） | `tdbc-driver-better-sqlite3`、`tdbc-driver-op-sqlite` |
| `sksp` | 密钥存哪、怎么加密 | `SecretStore`、`SkspCryptoStrategy`、`SkspError` | `SkspRegistry`（不变） | `sksp-android`、`sksp-linux`、`sksp-mac`、`sksp-windows` |
| `nmtp`（分词计算） | Node 用词表算，手机用原生算 | `TokenizerFamily`、`TokenCounter`、`TokenCountReading`、`TokenCounterFactory`、`TokenCounterFactoryDeps`、`TokenChunkCachePort`、`TokenizerFamilyRegistry`、`TokenCountCancelledError` | `TokenizerRegistry`（新） | `tokenizer-driver-node`、`tokenizer-driver-rn` |
| `transport`（网络传输，新拆出来） | 怎么发一次请求、怎么按片收回 | `HttpTransport`：流式的 `postSse` 与非流式的 `fetch` | `TransportRegistry`（新） | 桌面端 fetch 版、手机端 XHR 版、`llm-sse-native` |
| `cloud-sync`（对象存储） | 对象放在哪家存储 | `ObjectStoragePort`、`ObjectStorageHeadResult` | `ObjectStorageRegistry`（新） | `cloud-sync-driver-s3` |

**服务（核心包里，平台无关）**。一个端口、几个实现类，住在核心包内部，不对外暴露实现。

| 服务 | 端口 | 实现类 | 底下用哪个驱动 |
|---|---|---|---|
| 大模型协议 | `LlmProtocolService`（`chat`、`listModels`） | `OpenAiProtocolService`、`AnthropicProtocolService`、`GeminiProtocolService`，各家的请求体映射与流解析跟自己的类走 | `transport` |
| 用量计数 | 现有 `manager/tokenizer` 的读口，不动 | 现有管理器 | `nmtp`；家族没登记时回落核心包的字符折算估算（估算是服务自己的兜底，不算驱动） |
| 云同步 | 现有云同步服务，不动 | 现有管理器 | `cloud-sync` |

**依赖方向**：

- 核心包的源码只从 `api/driver` 取端口和登记表（端口文件是叶子，内部引用它不会成环），从不认识任何驱动的实现类。
- 驱动实现只引用 `@novel-master/core/driver/<种类>`、`@novel-master/core/common` 和密钥库小包要用的 `@novel-master/core/driver/driver-kit/<种类>`，从不引用核心包的 `internal`。
- 端口、错误类、登记表直接写在 `api/driver/<种类>.ts` 里，不从内部转出。这些文件只许引用 `api/common` 与 `api/model`。
- 网络传输没登记时：非流式请求照旧用运行环境自带的全局 `fetch`，流式请求断言报错「网络传输驱动没有登记」，核心包不自带任何一条流式实现。两端现在都是在启动装配里登记的，位置不动。
- 应用端启动时先登记驱动，再用核心包的服务。数据库与密钥库照旧在开连接之前登记；网络传输桌面端同步先登记，手机端照旧延后到 `setTimeout(0)`，没登记时服务用运行环境自带的全局 `fetch` 兜底（现在的行为）。

### A.2 最终目录树

```
packages/core/src/
  api/driver/
    tdbc.ts          端口 + TdbcRegistry
    sksp.ts          端口 + SkspRegistry
    nmtp.ts          端口 + TokenizerRegistry
    transport.ts     端口 + TransportRegistry
    cloud-sync.ts    端口 + ObjectStorageRegistry
    driver-kit/                    驱动小包共用的实现底座，不是对外接口，核心包自己不用（2026-12-13 负责人定：住 api/driver 下的子包）
      sksp.ts          BaseSqliteSecretStore
      sksp-node.ts     SkspNodeFactory、SkspRowBinary（只给 Node 平台包，不进手机包）
  api/service/llm-protocol/                   大模型协议服务，照仓库里服务的既有摆法
    index.ts         只转出端口类型
    port/llm-protocol.port.ts
    impl/openai/     OpenAiProtocolService + 请求体映射 + 流解析
    impl/anthropic/  AnthropicProtocolService + 同上
    impl/gemini/     GeminiProtocolService + 同上
apps/desktop/src/main/driver/transport/      桌面端的网络传输实现（fetch）
apps/mobile/src/lib/driver/transport/        手机端的网络传输实现（原生优先、回落 XHR）
```

`sksp-node` 这个出口取消，内容并进 `driver/driver-kit/sksp-node`。

### A.3 现在出口里不是端口的东西，逐个去处

| 现在 | 去处 |
|---|---|
| `repo/llm` 的 19 个文件 | 进 `api/service/llm-protocol/`，端口在 `port/`，三个实现类和各自的映射、流解析在 `impl/<家>/`；`repo/llm/registry.ts` 的 `Registry` 换成服务端口加三个实现类，登记成内部行 |
| `model/llm/llm-protocol-types.ts` | 七个数据类型（`LlmProtocolKind`、`LlmStreamEvent`、`LlmChatResult`、`LlmListModelsResult`、`LlmToolDefinition`、`LlmTokenUsage`、`DegradedToolCall`）有六个 `api/model` 文件在引，而模型层不许引服务层，所以进新的模型出口 `api/model/llm/index.ts` |
| `repo/llm/port/adapter.port.ts` | 服务端口 `LlmProtocolService`（就是原来的 `LlmProtocolAdapter`）与请求形状 `LlmChatRequest`，进 `api/service/llm-protocol/port/llm-protocol.port.ts` |
| `infra/llm-protocol/logic` 里除传输本体以外的文件 | 平台无关的纯函数进 `api/common/net/`（文件名不变）；`anthropic-api-version` 与 `anthropic-tool-names` 两家专用的，跟 Anthropic 的实现类走 |
| `LlmSseTransport.post` 的三条分支 | 拆成两份实现：fetch 一份进桌面端，原生优先回落 XHR 一份进手机端；两边共用的分行、拼接、整流小工具是平台无关的纯函数，进 `api/common`。`Connection: close` 的条件、32 毫秒整流、原生缺席时回落，逐条照搬 |
| `api/index.ts` 的 `LlmProtocolBootstrap.configureLlmFetch` | 删除；两端改成 `TransportRegistry.register(自己的实现)` |
| `FamilyRegistryContainer`（`nmtp` 出口里的管理器类） | 删除，由 `TokenizerRegistry` 取代；登记行 `tokenizerFamilyRegistry` 退役。`driverName`、`mount`、`forFamily`、`approximation` 逐字搬成常量的成员 |
| `AsyncMutex`、`TdbcBindings`、`EncodingRegistry`、`TokenizerFamilyResolver` | 驱动小包写驱动要用的通用工具，进 `api/common`，不再从驱动出口出 |
| `CHARACTERS_PER_TOKEN_RATIO` | `api/common/tokenizer` 已经有一份，驱动出口里的删掉 |
| `EncodingHandle`、`CloudSyncConfigInput` | 全仓零消费与模型类型，从驱动出口删掉；后者照旧从 `api/model/cloud-sync` 走 |
| `cloudSyncStorage` 登记行 | 退役；两端改成 `ObjectStorageRegistry.register`，驱动的形状就是现在那条行的 `createStorage` 与 `probeStorage` 两个成员 |
| `BaseSqliteSecretStore`、`SkspNodeFactory`、`SkspRowBinary` | 出驱动出口，进 `api/driver/driver-kit/` |
| `AesGcm`（`internal/domain/manager/sksp/aes-gcm.manager.ts`） | 进 `api/driver/driver-kit/`（`sksp-crypto.ts`），只经 `sksp-node` 子路径暴露；2026-12-14 收口时归位 driver-kit |
| `TdbcOpen` | 见 A.5 第 3 条 |

### A.4 守卫

- `api/driver/` 下每个文件只许出现接口、类型、错误类和登记表常量。出现实现类、`new`、引用 `manager/` 或 `repo/` 的实现目录，判红。牙口：现在这个出口里的 `BaseSqliteSecretStore` 与 `FamilyRegistryContainer` 的写法必须被抓到。
- 核心包的 `internal/` 里不许出现具体平台的调用：`XMLHttpRequest`、`react-native`、`node:crypto`，只许在驱动小包、应用端的 `driver/` 目录和 `api/driver/driver-kit/` 里。牙口：`llm-sse-transport` 里现在的 `XMLHttpRequest` 分支必须被抓到。
- 核心包源码不引用 `api/driver`（已有，保留）。
- 跟着改的现有检查（必须仍然检查原来那件事）：导出面快照、子路径清单、层方向守卫里写死的路径串、手机端 Metro 冒烟清单里的产物路径。

### A.6 名字表

并行各线互相要对上的名字，只有这一种写法。

| 名字 | 在哪 | 形状 |
|---|---|---|
| `TransportRegistry` | `api/driver/transport.ts` | 导出常量：`register(transport)`、`get()`，返回 `HttpTransport`，没登记返回 undefined |
| `HttpTransport` | 同上 | `{ readonly name: string; fetch: 全局 fetch 的类型; postSse(params: SsePostParams): Promise<void> }`；`SsePostParams` 与传输错误类也定义在这个文件里 |
| `TokenizerRegistry` | `api/driver/nmtp.ts` | 导出常量，成员照现在 `FamilyRegistryContainer`：`driverName`、`mount(deps)`、`forFamily(family, deps)`、`approximation`、`getTokenizerOverride?`、`cancelSessionCounts?`、`clearForTests()`；`mount` 的入参类型 `MountTokenizerFamilyRegistryDeps` 一并导出 |
| `ObjectStorageRegistry` | `api/driver/cloud-sync.ts` | 导出常量：`register(driver)`、`resolve(name?)`、`clear()`；驱动的形状是 `{ name; createStorage: CloudSyncStorageFactory; probeStorage: CloudSyncStorageProbe }`，后两个类型也定义在这个文件里 |
| `createDriverRegistry` | `api/common/driver-registry.ts` | 现在的 `internal/infra/create-driver-registry.ts` 原样搬过来 |
| `LlmProtocolService` | `api/service/llm-protocol/port/llm-protocol.port.ts` | 就是现在的 `LlmProtocolAdapter`：`kind`、`listModels(req)`、`chat(req)`；`LlmChatRequest` 同文件 |
| `OpenAiProtocolService`、`AnthropicProtocolService`、`GeminiProtocolService` | `api/service/llm-protocol/impl/<家>/<家>-protocol.service.ts` | 各自实现 `LlmProtocolService`；构造函数不收参数，网络传输经取值属性从 `TransportRegistry` 取 |
| `DefaultLlmProtocolService` | `api/service/llm-protocol/impl/llm-protocol.service.ts` | 登记行 `llmProtocolService`；成员 `forKind(kind): LlmProtocolService`，按种类返回下面三行之一 |
| 行 `openAiProtocolService`、`anthropicProtocolService`、`geminiProtocolService` | 行表 | 各自只写 `() => new 对应的类()` |
| `driver-kit` | `packages/core/src/api/driver/driver-kit/`，子路径 `@novel-master/core/driver/driver-kit/sksp`、`…/driver/driver-kit/sksp-node` | 驱动小包共用的实现底座 |

这一轮不动分词器的五个缓存（第 0 节那条留给对象装配那一轮），也不动 B、C、D 三块。

### A.5 我顺带定的，你可以推翻

1. `nmtp` 这个出口名不改。改名要连带 35 个文件和 Metro 冒烟清单，跟这次定位没关系。
2. 新增 `driver-kit`。`BaseSqliteSecretStore` 被四个密钥库小包共用，`SkspNodeFactory` 被 Linux 与 macOS 两个小包共用，而且它依赖 `node:crypto`，不能放进任何一个会被手机包解析到的地方。它不是对外接口；2026-12-13 负责人把它放进 `api/driver/` 下作子包（`api/driver/driver-kit/`）。
3. `TdbcOpen` 是核心包通过驱动端口开连接的函数，两端的应用代码在调它（桌面的备份服务、手机端的连接模块），它不是驱动也不是服务。我打算让它从 `api/common` 出，不再混在驱动出口里。
4. 大模型协议服务照云同步、用量计数那两个服务的摆法：`api/service/llm-protocol/` 下只有 `port/` 和 `impl/`，`index.ts` 只转出端口类型。三个实现类登记成内部行，应用端拿到的只有端口。

## B. MCP 配置拆层

### B.1 目标结构

仓储只管读写，业务判断全进管理器，服务只做镜像刷新与逐方法转调。

| 层 | 文件 | 名字与签名 |
|---|---|---|
| 仓储端口 | `internal/domain/repo/mcp/port/mcp-config.port.ts` | `interface McpConfigRepository`：`listConfigs(): Promise<Result<readonly McpServerConfig[], AppError>>`、`saveConfigs(configs): Promise<Result<void, AppError>>`、`listDisabledTools(): Promise<Result<McpDisabledTools, AppError>>`、`saveDisabledTools(table): Promise<Result<void, AppError>>`。`McpSecretRefs` 与 `McpDisabledTools` 留在这个文件 |
| 仓储实现 | `internal/domain/repo/mcp/impl/kkv-mcp-config.repository.ts` | `class KkvMcpConfigRepository implements McpConfigRepository`，取值属性取 `kkv` 行（照 `DefaultPersistentState` 先例）；读出来照旧做容错归一 |
| 管理器 | `internal/domain/manager/mcp/mcp-config-manager.manager.ts` | `class McpConfigManager`，登记内部行 `mcpConfigManager`。成员见下表 |
| 服务 | `internal/domain/manager/mcp/mcp-config.manager.ts` | `DefaultMcpConfigService` 不变位置；删掉私有方法 `configStore()`，改经取值属性取 `mcpConfigManager` |

`McpConfigManager` 的成员（方法体从现在的存储与两个编排对象里逐字搬）：

| 成员 | 来源 |
|---|---|
| `list()`、`listDisabledTools()` | 一行转调仓储 |
| `save(config)`、`create(config)`、`rename(oldId, config): Promise<Result<McpRenameOutcome, AppError>>`、`remove(serverId)`、`setToolDisabled(serverId, toolName, disabled)` | 现在 `McpConfigStoreFactory.create` 返回对象里的同名方法 |
| `normalize(input): McpServerConfig` | 现在 `McpServerWriter.normalize` |
| `upsert(input): Promise<Result<McpUpsertOutcome, AppError>>` | 现在 `McpServerWriter.upsert` |
| 私有的换 ID 带收尾 | 现在 `McpServerRename.withAfterStep` |

删除三个文件：`repo/mcp/impl/mcp-config-store.repository.ts`、`manager/mcp/save-mcp-server.manager.ts`、`manager/mcp/rename-mcp-server.manager.ts`。
`McpRenameOutcome` 搬到 `api/model/mcp/mcp-server-upsert.ts`，和 `McpUpsertOutcome` 放一起。

失败通道保持原样：读失败沿 `Result.err` 返回，写失败照旧抛出由调用边界收口。

### B.2 测试与守卫

- `packages/core/test/mcp/store-config.test.ts` 现在直测工厂，改成测 `McpConfigManager`，夹具用 `CoreServices.register("kkv", 假件)`。
- `rename-mcp-server.test.ts`、桌面端的 `mcp-handlers-mock-runtime.ts` 跟着改构造方式；断言期望值不变。
- 存储名单里的 `McpConfigStore` 这个名字随类型删除而去掉；守卫仍然检查「存储类型不许出厂」这件事。

## C. 存储维护走模板层

`internal/domain/repo/db-maintenance/impl/sqlite-db-maintenance.repository.ts`：加一个解析器字段，四条聚合查询改成 `TdbcTemplate.query(this.conn, this.parser, DbMaintenanceSql.键, {})`。
三条只读 PRAGMA、并回日志、整理数据库三句保持直接执行，它们不能绑定参数，整理数据库还明确不能在事务里。
映射文件与生成物不动。

守卫：在「仓储不直写 SQL」那条里加一面——仓储实现目录里，连接的 `query`、`execute`、`run` 的第一个实参不是字符串字面量却没经过 `TdbcTemplate`，判红。牙口：`this.conn.query(某某Sql.键)` 必须被抓到。

## D. 仓储当参数传

### D.1 规矩（只有一种读法）

1. 管理器与零件的函数、方法、参数对象、回调属性，参数类型不许是仓储，也不许是连接。仓储只能在类里取：事务外 `this.repos.get(仓储类)`，事务里 `tx.get(仓储类)`。
2. 事务取件口只出现在带 `@Transactional` 的方法参数上，调用方只把回调给的取件口传给这类方法。
3. 同一段逻辑事务内外都要用的时候写三个方法：公开的 `<名>(…)` 用 `this.repos`，`@Transactional <名>InTransaction(tx, …)` 用 `tx`，两者都委托给 `@Transactional private <名>Via(tx, …)`，方法体里 `tx.get(仓储类)`。只在事务里被调用的，只留 `InTransaction` 一种。
4. 管理器不许把仓储、或者包着仓储的闭包传给零件。零件只能是无依赖的纯函数，带存储访问的编排住管理器。
5. 被别的文件调用的管理器是类并登记成内部行。承载存储访问的模块级函数、对象字面量、静态方法不允许。

### D.2 改成什么

| 现在 | 改成 |
|---|---|
| `ParentDirs`（对象字面量；13 处调用，12 处在事务里、1 处在事务外） | `class ParentDirs`，行 `parentDirs`；`ensure`、`ensureDir` 与各自的 `InTransaction` 形态 |
| `VfsTreeCopy`（对象字面量；全在事务里） | `class VfsTreeCopy`，行 `vfsTreeCopy`；`copyTreeInTransaction(tx, p)`、`replaceSubtreeInTransaction(tx, p)`、`deletePrefixInTransaction(tx, …)`，参数对象去掉仓储成员 |
| `LiveHeadRevisionSeeder`、`WriteWithRevision`、`ImportDirRuleEnsurer`（对象字面量；全在事务里） | 各自成类并登记：行 `liveHeadRevisionSeeder`、`writeWithRevision`、`importDirRuleEnsurer`；只留 `InTransaction` 形态 |
| `SessionFiles`（两个静态方法；事务内外都有调用） | `class SessionFiles`，行 `sessionFiles`；`listHeads`、`encodeRecord` 与各自的 `InTransaction` 形态 |
| `BackfillBaselineOps`、`BackfillMissingRevision`、`MissingRevisions`、`TruncateTail`、`RestorePathOps`、`ReviveDeletedEntryOps`、`DirectoryChain`（参数对象里带仓储） | 方法签名去掉仓储成员，只留取件口与数据；事务外要用的两个（短路判定、扫描缺口）按第 3 条补公开形态 |
| 模块级函数、私有方法、闭包：`ensureProjectDirs`、`ensureEmptyDirectoryRow`、`collectSubtreeIds`、`sourceAliveVia`、`placeholderCopyingVia`、`skillDirExists`、`assertSkillDirExists`、`renumber` | 折回各自所属的类；只有一个调用方的内联，事务内外都用的按第 3 条 |
| `VfsMove.mkdirIgnoreExistingDirectory`（零件目录里收取件口） | 搬进管理器；零件目录不许出现事务取件口 |
| `ChatEntity.rename` | 删除；`ProjectManager.rename` 与 `SessionManager.rename` 各自直写，仓储自己取 |
| 测试钩子 `createWorkplaceRepo?: (repos: TxRepositories) => WorkplaceRepository`（两处类型声明） | 改成提供仓储类：`workplaceRepoClass?: new (conn: TdbcConnection) => WorkplaceRepository`，生产代码写 `tx.get(钩子的类 ?? SqliteWorkplaceRepository)` |

### D.3 守卫

新增「管理器与零件不收仓储参数」，扫 `internal/domain/manager` 与 `internal/domain/component`：
参数、参数对象成员、回调属性的类型是名字以 `Repository` 结尾或来自 `repo/` 目录的类型，或者出现 `TdbcConnection`，判红；`TxRepositories` 没配 `@Transactional` 判红（现有那条只查类方法，这次把模块级函数、静态方法、闭包、类型声明都补上）。
牙口：七种写法（模块级函数、私有方法、静态方法、对象字面量成员、参数对象成员、回调属性、闭包）各一个必须被抓到，正确写法必须放行。全树零命中断言在收口时打开。

### D.4 归属

| 线 | 能改的范围 |
|---|---|
| 文件助手成类 | D.2 表里五个 VFS 助手本身、`repo/mcp` 不碰 |
| 文件助手调用方（文件域） | `manager/vfs/` 下 `vfs-batch-io`、`vfs-zip-io`、`character-card-import`、`revision-aware`、`write-with-revision`、`vfs.manager`、`file-history`，以及启动迁移里 `skill-renamer`、`agent-materializer` |
| 文件助手调用方（聊天、技能、模板） | `project-manager`、`fork-copy-seeder`、`message-fork`、`session-copy-machine`、`session.manager`、`skills.manager`、`initialize-session-workspace`、`push-session-workspace`、`ChatEntity` 与两个改名方法 |
| 检查点域 | `manager/message-checkpoint/` 全目录、`manager/maintenance/` 的 `checkpoint-backfill`、`backfill-runner`、`smart-sort-rule.manager`、`component/vfs/vfs-move.ts` |
| 守卫 | D.3 的守卫文件与牙口 |
| 行表 | 新增六个内部行由「文件助手成类」线统一登记并申报 |
| 测试改道 | 引用以上旧名字的测试 |

## E. 收口检查清单

| 检查 | 怎么算过 |
|---|---|
| 核心包清空重建、其余各包构建、手机端网页层构建 | 退出码 0 |
| 映射文件一致性 | 退出码 0 |
| 全部架构守卫 | 全过，新守卫的零命中断言已打开 |
| 公开面归属、抛错审计、立即函数、编码、行尾 | 退出码 0 |
| 桌面端两套类型检查、手机端类型检查 | 退出码 0 |
| 核心包、桌面端、手机端全量测试 | 一端跑完再跑下一端，全过 |
| 风格检查 | 相对起点提交零新增 |
| 导出面快照 | 逐个对过，删掉的导出都有去处 |
| 手机端 Metro | 冒烟清单里的路径全部存在，能起来 |
| 真机与桌面应用 | 手动验证复制、删除、回滚、改名、MCP 增删改、数据清理各一遍 |

## F. 待负责人确认

1. A 里两条登记行退役（`tokenizerFamilyRegistry`、`cloudSyncStorage`），是由「驱动登记表是导出常量」推出来的。
2. 已定（2026-12-13）：`nmtp` 出口不改名。
3. 已定（2026-12-13）：分词器的五个带状态缓存一步到位，改成类并登记成常驻内部行，写法见 A.2。
4. MCP 的两个编排对象（保存、换 ID）并进 `McpConfigManager`。
5. D.1 第 3 条的「三个方法」写法。暂缓：负责人提出改成 `Transactional.start` 与 `Transactional.end` 之间照常读写、不传取件口的形态，可行性与代价见当轮对话，定了再动 D。
6. 两处我建议保留、需要你认可：`CoordinatedWrite`（按序执行、失败逆序回滚的通用协调器，步骤是闭包）和 `AgentDefinitionValidator` 的可选探测回调 `assertSavedModel`。它们不含具体业务编排，我判断属于通用机制。
7. D 的规模：核心包约 25 个生产文件、60 多处调用，建议排在 A、B、C 之后单独一轮。
