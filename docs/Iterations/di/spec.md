---
date: 2026-12-11
---

# 核心包登记表（取代工厂类）技术规格（SPEC）

需求来源：负责人口述（记录见 `docs/apm/memory/20261211-di-registry-and-project-delete.md`）。基线分支 `novel-master-version2-update`。

## 设计目标

1. 核心包不再有「工厂类/工厂函数」这一层。取而代之的是一张登记表：一行一个对象，`get` 时才造，造过缓存，构造期成环有明确报错。
2. 登记表引擎只有一份，放在核心包公共层；手机端现有的登记表改用同一个引擎。核心包与手机端各一张行表、各一张「名字 → 类型」的表，行表不合并。
3. 两端的运行时契约字段名不变，界面层调用点零改动。
4. 类不知道容器的存在：类的构造函数照旧收依赖，登记行负责把依赖喂进去。测试可以不经登记表直接 `new`。
5. 行为不变。凡是「缓存语义」会变的地方逐条列在 §7，不许悄悄变。

## 总体方案

### 引擎：`LazyRegistry`

从 `apps/mobile/src/lib/service/registry.ts` 抽出的通用部分，现状约 60 行，不含任何手机端业务。落点 `packages/core/src/api/common/registry/`（准入条件：不知道任何具体业务），出口 `@novel-master/core/common`。

```ts
/** 取件器：可调用（现取），pick 返回带 getter 的懒载体。 */
export type RegistryAccessor<TSet> = {
    <K extends keyof TSet>(name: K): TSet[K];
    pick<K extends readonly (keyof TSet)[]>(...names: K): Pick<TSet, K[number]>;
};

export type RegistryRow<TSet, K extends keyof TSet> = (get: RegistryAccessor<TSet>) => TSet[K];

export class LazyRegistry<TSet extends object> {
    constructor(private readonly rows: {[K in keyof TSet]?: RegistryRow<TSet, K>}) {}
    /** 组装根调用：条目整体替换 + 清行缓存。 */
    install(entries: Partial<TSet>): void;
    /** 组装根补登一个已造好的实例。 */
    register<K extends keyof TSet>(name: K, value: TSet[K]): void;
    get<K extends keyof TSet>(name: K): TSet[K];
    /** 测试专用。 */
    rowNames(): string[];
    callRow<K extends keyof TSet>(name: K, get: RegistryAccessor<TSet>): TSet[K];
}
```

语义与手机端现状逐条相同：条目先于行缓存；行缓存只在 `install` 时清；构造防重入，成环抛 `AssertionError`（不变量破坏，不占产品码）；未登记的名字抛 `AssertionError`；`pick` 用 `Object.defineProperty` 给 getter。

### 核心包行表：`CoreServices`

落点 `packages/core/src/api/registry/`，出口 `@novel-master/core/registry`（取代 `./factory`，`package.json` exports 同步改键）。

```ts
export const CoreServices = new LazyRegistry<CoreSet>(coreRows);
export type {CoreSet};
```

`CoreSet = CoreEntries ∪ CoreRows`，定义在 `api/registry/core-set.port.ts`。

**条目（`CoreEntries`，两端组装根 `install` 时给）**：`conn`、`eventBus`、`requestFnFor`（MCP 请求函数）、`yieldFn`、`skspDb`（密钥库底层的平台库）、`skspEnv`（可选，环境密钥库来源：桌面按 `NM_SKSP_DISABLE_ENV` 开关装，安卓恒不装）、`sessionFsOptions`（两端原样传：桌面不装；手机生产就装 `{yieldFn}`，开发版再加 `probe`）、`agentTurnExtras`（可选：桌面装 `{secretStore, streamRegistry}`，手机不装）。

没有 `sessionDeps` 条目。现状的会话依赖切片由 `state` 与 `agentRegistry` 两个实例拼成，而这两个实例改后只能从行表取；放进条目就成了「要先 `get` 才能 `install`」。所以 `chatBundle` 行体在行内用 `get('state')`、`get('agentRegistry')` 拼切片。

**行（`CoreRows`）**，全部由现有工厂方法体原样搬来，一行一个对象：

| 行名 | 类型 | 来源于 |
|---|---|---|
| `kkv` | `KkvService` | `createKkvService` |
| `sessionKkv` | 内部会话键值服务 | `createSessionKkvService`（原内部函数，仅被行体消费） |
| `preferences` | `PersistentPreferences` | `createPersistentPreferences` |
| `state` | `PersistentStateService` | `PersistentStateFactory.create` |
| `smartSortRule` | `SmartSortRuleService` | `SmartSortRuleServiceFactory.create` |
| `searchConfig` | `SearchConfigService` | `SearchConfigFactory.createStore` |
| `providerBundle` | `{providers, providerModels, modelRequests, retryPolicy}` | `ProviderServiceFactory.create` + `createRetryPolicy`（三服务共享管理器，合为一行再拆） |
| `providers` / `providerModels` / `modelRequests` | 各自端口 | `get('providerBundle').x` |
| `mcp` | `McpRuntimeSeams` | `createMcpRuntime` |
| `compactionConditions` | `CompactionConditionsService` | `CompactionFactory.createConditionsStore` |
| `compactionRun` | `CompactionRunService` | `CompactionFactory.createRunService` |
| `agentRegistry` | `AgentRegistryService` | `AgentServiceFactory.createRegistry` |
| `agentStreamRegistry` | `AgentStreamRegistryPort` | `AgentServiceFactory.createStreamRegistry` |
| `chatBundle` | `{projects, sessions, messages, usageStats}` | `ChatServiceFactory.createBundle`（一代一套仓储与管理器；四个服务是取值行） |
| `agentTurn` | `AgentTurnService` | `AgentServiceFactory.createTurnService`（键的来源见下方「行体改写清单」第 4 条） |
| `projects` | `ProjectService` | `get('chatBundle').projects` |
| `sessions` | `SessionRuntimeService` | `get('chatBundle').sessions` |
| `messages` | `MessageRuntimeService` | `get('chatBundle').messages` |
| `usageStats` | `UsageStatsService` | `get('chatBundle').usageStats` |
| `messageTranscriptEffects` | `MessageTranscriptEffectsService` | `createMessageTranscriptEffects` |
| `userVfsTurn` | `UserVfsTurnService` | `createUserVfsTurnBundle` |
| `messageCheckpoint` | `MessageCheckpointService` | `MessageCheckpointFactory.create` |
| `messageRollback` | `MessageRollbackService` | `MessageCheckpointFactory.createRollback` |
| `sessionFs` | `SessionFsService` | `SessionFsServiceFactory.create` |
| `sessionRunState` | `SessionRunStateService` | `createSessionRunStateService` |
| `vfs` | `() => VfsService` | `VfsRuntimeFactory.createTreeService`（现状每次现造，行缓存的是「造的函数」——改写注记「免得有人把 vfs 行做成缓存实例」的落点，与 `vfsIo` 同口径） |
| `vfsIo` | `() => VfsIoService` | `VfsRuntimeFactory.createIoService`（现状每次现造，行缓存的是「造的函数」；可选形参 `sessionKkv` 删除，两端现状都不传，体内固定内联 `createSessionKkvService(conn)`。工厂头注释「mobile 传 runtime 已构好的实例」是过时文案，不要被带偏） |
| `fileHistory` | `VfsFileHistoryBound` | `VfsRuntimeFactory.createFileHistory` |
| `skills` | `SkillService` | `SkillsServiceFactory.create` |
| `workplaceAt` | `(rootPath) => WorkplaceService` | `WorkplaceServiceFactory.create`（按根路径参数化，行缓存的是函数） |
| `promptUsage` | `PromptUsageService` | `createPromptUsage` |
| `promptOrchestration` | `{mounted: true}` | `mountPromptOrchestration`（行体执行挂载，缓存保证一代只挂一次） |
| `secretStore` | `SecretStore` | `SkspFactory.createCompositeSecretStore` / `createEnvSecretStore`（闭包对象补成类 `CompositeSecretStore`；行体按有无 `skspEnv` 条目选用） |

**行体改写清单**。除下面四条之外，行体逐字照搬工厂方法体：

1. 工厂形参里的条目（`conn`、`eventBus`、`requestFnFor`、`yieldFn`、`sessionFsOptions`、`skspDb`、`skspEnv`）一律改成从登记表取（`get('conn')` 等）。
2. 工厂互调一律改成行间取，不保留体内现造：`createKkvService` → `get('kkv')`（含 `providerBundle` 体内的 3 处）、`createSessionKkvService` → `get('sessionKkv')`、`SmartSortRuleServiceFactory.create` → `get('smartSortRule')`、`createRegistry` → `get('agentRegistry')`、`createStreamRegistry` → `get('agentStreamRegistry')`、`createTreeService` → `get('vfs')`、`SkillsManager` / `WorkplaceManager` / `treeVfsAt` 的装配按原互引清单改行间取。
3. `promptOrchestration` 行体的宿主切片（`mount-prompt-orchestration.ts:69-125`）原本吃 `deps.*`，工厂删除后形参消失，六项全改行间取：`deps.state` → `get('state')`、`deps.agentRegistry` → `get('agentRegistry')`、`deps.sessions` → `get('sessions')`、`deps.messages` → `get('messages')`、`deps.preferences` → `get('preferences')`、`deps.providerModels` → `get('providerModels')`，首行 `const { conn } = deps` → `get('conn')`。`agentRun` / `mountSessionDeps` 里的包装闭包形态保持原样，只换真源。
4. `agentTurn` 行体：`createTurnService` 的依赖按 `AgentTurnDeps`（`agent-turn.port.ts:175-224`）逐键组装，映射同手机端 `AGENT_TURN_SLICE_ENTRIES`（`registry.ts:133-146`）。三处要点：`compactionConditionEvaluator` ← `get('compactionConditions')`（键名与行名不同）；`mcp` ← `get('mcp')`（完整接缝，结构上满足 `{connectionManager}` 窄切片）；`vfs` ← `get('vfs')`（函数行，恰好等于桌面现状的 `sessionVfs`）；`skills` 是懒提供者 `() => get('skills')`。`secretStore` 与 `streamRegistry` 两个可选成员只在装了 `agentTurnExtras` 条目时注入：桌面装、手机不装，所以手机端搜索工具不可用、不启用流式累积，与现状一致。
5. `compactionConditions`、`compactionRun` 两行的 `tokenCounters` 形参删除，行体直引核心包内部单例 `TokenizerFamilyRegistry`（`internal/domain/manager/tokenizer/family-registry.manager.ts:80`）。它本来就是核心内部的模块级单例，两端今天传的是同一个，不做条目。

行体纪律（沿用手机端既有裁决）：纯装配、零外部副作用、不抛、不订阅、不定时。MCP 的预热（`await configService.prime()`）不是行体的事，仍由两端组装根在 `get('mcp')` 之后调，与现状一致。

**工厂里剩下的几样东西**，逐个处置。原则：函数体只是 `new 某个类()` 的壳一律拆掉、直接构造类，不换名字留着；闭包拼出来的对象补成类。

- `createRunner(deps)` 删除。它的函数体是 `new DefaultAgentRunner(deps)` 加两个缺省依赖，运行器本来就是类。两个生产调用点（都在 `api/service/agent/impl/run-agent-turn.service.ts`）和测试直接 `new DefaultAgentRunner(...)`；两个缺省依赖（`PromptTokenUsage`、`LastPromptUsage`）由调用方显式传入，不再在构造处兜底。
- `mapResolveError` 是 `run-agent-turn.service.ts` 里的普通函数，从 `@novel-master/core/service/agent` 转出（桌面端两处用它）。
- 仓储依赖包（`createRepoDeps` / `createTruncateTailDeps`）不是「造一个对象」，是「给一条连接、现造一套仓储」。工厂上的转发件删除，调用方引管理器层既有函数（`createCheckpointRepoDeps`、`createTruncateTailDeps`）；这正是下一轮 `RepositoryManager` 要接管的事。
- 密钥库：`createCompositeSecretStore` 返回闭包对象，改成类 `CompositeSecretStore`，登记为行 `secretStore`；`createEnvSecretStore` 壳里本就是类 `EnvSecretStore`，同一个行按条目选用。两端不再自己造密钥库，只装 `skspDb` / `skspEnv` 条目后 `get('secretStore')`。
- `SkspFactory` 剩下两个（`resolvePlatformDriverName` 纯函数、`registerPlatformDriver` 启动注册动作）不是对象，不进行表。它们原来的定义文件 `api/factory/sksp/sksp-factory.ts` 随目录删除，两个函数搬进 `api/registry/sksp-startup.ts`，从 `@novel-master/core/registry` 与 `CoreServices` 一起转出。
- 被删文件里的类型各有去处，定义搬进公开类型层 `api/model/<域>/`，消费方改引新处：`ProviderServiceBundle` → `api/model/provider`；`McpRuntimeDeps`、`McpRuntimeSeams` → `api/model/mcp`（消费方：手机端 `runtime.port.ts:19`、`lib/service/mcp/port/mcp.port.ts:11`、`mcp-oauth-service.test.ts:15`）；`SessionFsServiceOptions` → `api/model/session`；`VfsFileHistoryBound` → `api/model/vfs`。`ChatServicesSessionDeps` 没有去处，直接删除（见上文「没有 sessionDeps 条目」）。

### 手机端：`Services` 换引擎，三个成员名不变

`apps/mobile/src/lib/service/registry.ts` 的条目表、行缓存、防重入、取件器四段删掉，换成：

```ts
const registry = new LazyRegistry<ServiceSet>(rows);
export const Services = {
    install(runtime) { registry.install(renameCollisions(runtime)); },
    register: (name, value) => registry.register(name, value),
    get: name => registry.get(name),
} as const;
```

行表 `rows`、`RENAMED`、`lazySlice`、`__rowEntries` / `__callRow` 留在手机端（后两者委托给引擎的测试钩子）。`ServiceAccessor` / `RowFactory` 类型改为从核心包转出。手机端行表里直接调核心包工厂的 4 行改道：`agentTurn` 行改成取条目（核心包行表自己造），`uiPref`、`promptUsageRepo`、`fileHistoryRepo` 三行改 `CoreServices.get(...)`。

### 两端组装根

`create-desktop-runtime.ts`、`desktop-runtime-singleton.ts`、`create-mobile-runtime.ts`、`app-entry.ts` 改成：先 `CoreServices.install({...条目})`，再从 `CoreServices.get(行名)` 取值填进各自的运行时契约。契约字段名与类型不变；`modelRequests` 的类型从 `ReturnType<typeof ProviderServiceFactory.create>['modelRequests']` 改成核心包导出的 `ModelRequestService`。

逐处要点：

- `skills` 契约字段是函数形态 `skills(): SkillService`（两端同款），而 `skills` 是实例行，所以字段填 `() => CoreServices.get('skills')`，调用点零改动。
- 桌面：`mountLinkRouting` 之后必须写一行 `CoreServices.get('promptOrchestration')`。这一行不是契约字段，也没有任何行体消费它；行缓存下不取就永不执行挂载，漏了要到运行期才在提示词预览与 token 计量处抛 `AssertionError`，编译和单测都不红。
- 桌面：`desktop-runtime-singleton.ts:169` 启动段 `DesktopDb` 里用占位 `sessionDeps` 直调 `createBundle` 跑 `resumeCopies` 的路径，改成 `CoreServices.install({...})` 后 `get('sessions').resumeCopies()`；随后的正式装配再 `install` 一代，与现状前后造两套等价。占位 `startupOnlySessionDeps` 与 `ChatServicesSessionDeps` 引用一并删除。
- 手机：`app-entry.ts:117` 的 `runStateService: createSessionRunStateService({conn})` 改 `CoreServices.get('sessionRunState')`（一代一份，等于现状）。
- 文案：`create-desktop-runtime.ts:126-127` 的注释「进程内单例，conn 关闭前全程复用」与实态相反（实态是箭头函数每次现造），改道时一并改成实况，免得有人把 `vfs` 行做成缓存实例。

## 最终项目结构

```
packages/core/src/api/common/registry/
    lazy-registry.ts              引擎（类）
    registry.port.ts              RegistryAccessor / RegistryRow
packages/core/src/api/registry/
    core-services.ts              CoreServices 实例
    core-rows.ts                  行表
    core-set.port.ts              CoreEntries / CoreRows / CoreSet
    sksp-startup.ts               resolvePlatformDriverName / registerPlatformDriver
    index.ts                      出口：CoreServices、类型、两个密钥库启动函数
packages/core/src/api/factory/    整目录删除
apps/mobile/src/lib/service/registry.ts   只留行表与三个成员
```

## 变更点清单

| 范围 | 文件 | 改动 |
|---|---|---|
| 核心包 | `api/common/registry/*` | 新增引擎 |
| 核心包 | `api/registry/*` | 新增行表；行体从 19 个工厂文件原样搬入 |
| 核心包 | `api/factory/**`（20 文件） | 删除 |
| 核心包 | `package.json` | exports：`./factory` → `./registry` |
| 核心包 | `api/service/agent` 出口、`api/service/agent/impl/run-agent-turn.service.ts`、`internal/domain/manager/sksp/sksp-factory.manager.ts` | 出口加 `mapResolveError` 转出；两处 `createRunner` 改直接构造类；复合密钥库补成类 |
| 核心包 | `api/service/agent/impl/run-agent-turn.service.ts`（3 处）、`internal/bootstrap/create-persistent-preferences-manager.ts`（1 处） | 工厂调用改 `CoreServices.get` 或直接构造 |
| 核心包 | `test/helpers/novel-master.ts`、`novel-master-fixture.ts`、`checkpoint-db.ts`（`:94-96` 三处工厂调用） | 改为 `CoreServices.install({conn, ...})` 后取行 |
| 核心包 | `api/model/provider`、`api/model/mcp`、`api/model/session`、`api/model/vfs` | 接收从被删工厂文件搬来的五个类型 |
| 核心包 | `scripts/dup-signatures-baseline.json` | `named` 与 `shaped` 两个键共 6 条 `api/factory` 路径随行体归位改到 `api/registry` |
| 核心包 | `test/architecture/*`、`test/package-exports/*` | 见 §6 守卫对照表 |
| 核心包测试 | 直调工厂的测试文件：经 `@novel-master/core/factory` 的约 100 个，另有约 44 个以相对路径 `../../src/api/factory/…` 直引工厂源文件（含 6 处动态 `import()`） | 机械替换，见 §5 步骤 4；清单按符号名与相对路径两种口径生成 |
| 桌面端 | `create-desktop-runtime.ts`、`desktop-runtime-singleton.ts`、`register-platform-drivers.ts`、`ipc/handlers/file-history.ts`、`services/agent-run.service.ts`、`services/chat-prompt-tokens.service.ts`、`shared/logic/format.ts` | 改道（含密钥库改取行）；`format.ts` 的零消费转出删除 |
| 桌面端测试 | 5 个直调工厂的文件（`apps/desktop/test` 下没有引工厂的测试助手） | 跟随 |
| 手机端 | `lib/service/registry.ts`、`service-set.port.ts`、`bootstrap/create-mobile-runtime.ts`、`bootstrap/app-entry.ts`、`lib/manager/runtime.port.ts` | 换引擎、改道 |
| 手机端测试 | 4 个直调文件的 5 处、1 处对 `@novel-master/core/factory` 的部分替身、守卫夹具字符串 | 跟随；79 个整模块替身 `registry` 的测试不受影响 |

## 详细实现步骤

- Step 1 — phase-engine — blocking: yes — qa: auto：新增 `LazyRegistry` 引擎与单测（条目优先、行缓存、`install` 清缓存、成环抛 `AssertionError`、未登记抛 `AssertionError`、`pick` 懒解析、`callRow` 防重入）。从 `api/common/index.ts` 转出，更新公共层导出快照。
- Step 2 — phase-engine — blocking: yes — qa: auto：手机端 `registry.ts` 换引擎，`rows` 一字不改（4 行调核心包工厂的暂留）。`registry-rows.test.ts`、`chat-sessions-static-guard.test.ts` 原样通过。
- Step 3 — phase-core-rows — blocking: yes — qa: auto：新增 `api/registry/*`。行体从工厂方法体逐字搬入，每个行体旁注明来源（`来自 ChatServiceFactory.createBundle`）。先保留 `api/factory`，两边并存到步骤 6。
- Step 4 — phase-core-tests — blocking: yes — qa: auto：核心包测试改道。`test/helpers/novel-master.ts` 与 `checkpoint-db.ts` 改为安装一代条目后取行；新增测试助手 `freshCore(conn)`（每次调用 `install` 一次，等于一代新实例，返回 `CoreServices`）。基础条目集七个键全部显式写：`conn` 真值；`eventBus`、`requestFnFor` 给不做事的假件；`yieldFn`、`sessionFsOptions`、`skspDb`、`skspEnv`、`agentTurnExtras` 显式 `undefined`（核心测试没有行消费后四个）。同一个测试里原来调多次工厂、每次要新实例的，每个调用点各调一次 `freshCore(conn)`。

  替换写法按调用形态逐条给全：

  | 原形态 | 处数 | 改成 |
  |---|---|---|
  | `SkillsServiceFactory.create({conn})` 一类的单参直调 | 74（11 文件） | `freshCore(conn).get('skills')` |
  | `AgentServiceFactory.createRegistry(...)` | 58 | `freshCore(conn).get('agentRegistry')` |
  | `AgentServiceFactory.createRunner(deps)` | 81（13 文件） | `new DefaultAgentRunner({...deps, promptTokenUsage: PromptTokenUsage, lastPromptUsage: LastPromptUsage})` |
  | `WorkplaceServiceFactory.create({conn, rootPath})` | — | `freshCore(conn).get('workplaceAt')(rootPath)` |
  | `AgentServiceFactory.createTurnService(deps)` | 9 文件 | 直接引 impl 落点的 `createTurnService`，签名不变、依赖照旧手装，不经 `freshCore` |
  | `AgentServiceFactory.createStreamRegistry()` 无参 | 10（两文件，没有数据库连接） | 直接引管理器层的 `createAgentStreamRegistry()` |
  | `ChatServiceFactory.createBundle({conn, sessionDeps: 窄桩})` | 6 | 窄桩用 `register('state', 桩)`、`register('agentRegistry', 桩)` 补登，桩要 `as unknown as` 到完整端口类型，再 `get('sessions')` 等 |
  | `ChatServiceFactory.createRepoDeps({conn: tx})`、`createTruncateTailDeps({tx})` | 1 + 3 | 直接引管理器层 `createCheckpointRepoDeps(tx)`、`createTruncateTailDeps(tx)` |
  | `SkspFactory.createCompositeSecretStore({db, env})` | 4 | `new CompositeSecretStore({db, env: new EnvSecretStore()})`；`composite.test.ts:65` 还嵌着 1 处 `createEnvSecretStore()` 一并改 |
  | `ProviderServiceFactory.create(...)` | 44（5 文件，全部显式传 `secretStore`） | `freshCore(conn).get('providers')` 等 |
  | 相对路径 `../../src/api/factory/…` 的 import | 约 48 | 按上表改成新落点的 import |

  只换构造方式，断言、期望值、用例名一个都不改。
- Step 5 — phase-apps — blocking: yes — qa: auto：桌面端、手机端组装根改道。契约原有字段不变；桌面契约另加两个成员（`fileHistory(): VfsFileHistoryBound`、`promptUsage: PromptUsageService`），见下文「执行中裁决」第 3 条。两端装配目录的 import 守卫放行子路径从 `@novel-master/core/factory` 换成 `@novel-master/core/registry`。
- Step 6 — phase-remove-factory — blocking: yes — qa: auto：删除 `api/factory` 整目录与 `./factory` 出口；手机端行表剩余 4 行改道；更新守卫与快照（§6）。全仓 grep `Factory\b` 命中核心包工厂符号的应为零（端内本地工厂不算）。
- Step 7 — phase-gates — blocking: yes — qa: auto：清空重建核心包并确认产物无路径别名残留；三端全量测试顺序跑；类型检查、风格门禁相对主线零新增、抛错审计、立即函数、网页层构建、打包冒烟。
- Step 8 — phase-device — blocking: no — qa: manual_user：真机与桌面冒烟（合并后负责人执行）：启动、新建会话发消息、技能页、MCP 连接、云同步拉取重建、文件历史。

## 测试策略

### 测试用例

- T-R1 — blocking: yes — 引擎：条目优先于行缓存；`install` 后再取行得到新实例。
- T-R2 — blocking: yes — 引擎：行 A 构造期现取行 B、B 现取 A，抛 `AssertionError` 且消息含行名。
- T-R3 — blocking: yes — 引擎：未登记的名字抛 `AssertionError`。
- T-R4 — blocking: yes — 引擎：`pick` 返回的对象在读取属性那一刻才触发行构造（用计数行验证）。
- T-R5 — blocking: yes — 核心包行表：`rowNames()` 与 `CoreRows` 的键集合完全一致，不多不少。
- T-R6 — blocking: yes — 核心包行表：逐行构造不抛（遍历 `rowNames`，在装好条目与种子的测试库上）。装两代各验一遍，两代都按 §两端组装根的生产形态把全部条目键装齐：桌面代多装 `agentTurnExtras`，手机代多装 `sessionFsOptions`；缺键即「未登记」红。
- T-R7 — blocking: yes — 核心包行表：同一代内两次 `get` 同一行返回同一对象；`vfsIo`、`workplaceAt` 两次调用返回不同实例（保持现状语义）。
- T-R8 — blocking: yes — 导出面：`@novel-master/core/registry` 的导出集合与快照一致；`@novel-master/core/factory` 不再可解析；`@novel-master/core/service/*` 不转出 `CoreServices`。
- T-R9 — blocking: yes — 守卫：不引 `@novel-master/core/registry` 的面是「装配目录之外」。放行清单只有六个文件：桌面 `create-desktop-runtime.ts`、`desktop-runtime-singleton.ts`、`register-platform-drivers.ts`；手机 `create-mobile-runtime.ts`、`app-entry.ts`、`lib/service/registry.ts`。清单之外的桌面主进程代码、手机端其余 `lib`（含 `lib/service` 下除 `registry.ts` 外的全部）与界面层一律禁引。这是对原工厂规则的替换，不放松：原规则放行的文件就是这几个。
- T-R10 — blocking: yes — 回归：`chat.services.test.ts`、`skills.service.test.ts`、`workplace/*`、`provider-service.test.ts`、`agent-registry.service.test.ts` 断言逐条保留，只换构造方式。

### 守卫对照表

| 守卫 | 处置 |
|---|---|
| `api-factory-layout.test.ts` | 删除（目录不存在）；改为 `api/registry` 根下只许有 §最终项目结构 列出的五个文件 |
| `factory-returns-interface.test.ts` | 文件保留（文件名已过时，待改名），检查对象换成 `core-set.port.ts`：`CoreEntries` / `CoreRows` 各成员的类型标注不命中存储类名单（9 个）。`sessionKkv` 行已挪到内部行名单 `CoreInternalRows`，应用拿到的 `CoreServices` 取件口不认这个名字（`test/registry/core-rows.test.ts` T-R11 用 `@ts-expect-error` 钉住）；该行的类型标注是仓储端口 `SessionKkvPort`（原名 `SessionKkvService`，名字叫错了） |
| `service-layer-boundary.test.ts` 规则② `ASSEMBLY_FACES_ALLOWED` | 现有 60 条账（59 条工厂 → 服务、1 条 `internal/bootstrap` → 工厂）全部删除；`api/registry` 引服务实现与端口的边按同口径重新登记（扫描树 `api/factory` 换 `api/registry`，组织内互引 skip 与账本放行两处硬编码分支同批换）。`internal/bootstrap/create-persistent-preferences-manager.ts` 改直接构造，它那条边随直构消失，不登记新账。「管理器、仓储、零件禁引装配层」保留并扩展到 `api/registry` |
| `domain-layer-direction.test.ts` | 不涉及：只在断言消息文案与注释里出现「api/factory」字样，无路径引用，行表落 `api/registry` 不会红 |
| `infra-entry-export-snapshot.test.ts` | 公共层导出快照加入引擎符号 |
| `exports-resolve-api.test.ts`、`package-exports-t0.test.ts` | 工厂桶 18 符号清单换成登记表出口清单；双向导出集合比对同步 |
| `runtime-contract.test.ts` 规则③ | 放行子路径换成 `@novel-master/core/registry`，夹具样本同步 |
| 手机端 `chat-sessions-static-guard.test.ts` | 「服务实现、仓储实现禁引核心包工厂」改为禁引 `@novel-master/core/registry`；`SERVICE_ROW_NAMES` 不变 |

## 风险与回滚方案

- **测试隔离**：直调工厂的测试原本每次拿新实例，改走登记表后同一代内会拿到缓存实例。靠 `freshCore(conn)` 助手（每次 `install` 一代）保证隔离；步骤 4 的验收是相关测试断言不改而全绿。
- **缓存语义变化**：见下表，逐条在合并说明里交代。判定为可接受的才保留单例，不可接受的用「行返回函数」保持现造。

| 对象 | 现状 | 改后 | 判定 |
|---|---|---|---|
| `skills` | 两端每次调用新造（桌面两处懒提供者、手机端契约） | 一代一个 | 可接受（无跨实例状态） |
| `fileHistory` | 桌面文件历史处理器每次请求现造 | 一代一个 | 可接受（绑定面无状态，两个方法直调静态函数） |
| `secretStore` | 两端启动时各造一次复合密钥库 | 一代一个（行造） | 不变 |
| 运行器 | 每次 run 现造，依赖按 run 组装 | 每次 run 现造（直接构造类） | 不变 |
| `agentStreamRegistry` | 桌面调一次 | 一代一个 | 不变 |
| `kkv`、`sessionKkv`、`smartSortRule` | 在各个工厂体内各造一份，一代多份 | 一代一个（行间取） | 可接受：同一条连接上的无状态服务 |
| `chatBundle` 及其四个服务 | 一代一套 | 一代一套（包行） | 不变 |
| `agentTurn` | 桌面注入 `secretStore` + `streamRegistry`，手机都不注入 | 由 `agentTurnExtras` 条目决定，两端各自不变 | 不变 |
| `vfsIo` | 每次现造 | 行返回函数，仍每次现造 | 不变 |
| `vfs` | 每次现造 | 行返回函数，仍每次现造（行体返回 `() => new RevisionAwareVfsService(...)`，缓存的是「造的函数」） | 不变。复核曾报「变成了实例行」，核对行体后不成立 |
| `workplace` | 每次按根路径现造 | 行返回函数，仍现造 | 不变 |
| `promptOrchestration` | 桌面挂一次，手机不挂 | 桌面取行挂一次；手机不取，不挂 | 不变 |

- **换代**：两端在云同步恢复、备份导入后重建。现状是重新调一遍工厂；改后是 `CoreServices.install` 清行缓存再取，语义等价。攥着旧实例的对象（桌面运行时槽、手机端四个构造期绑定行）与现状相同。例外一处：桌面的 `promptUsage` 现状是模块顶层一份、换代不重建（`chat-prompt-tokens.service.ts:33`），改后由桌面组装根在装配时取行、经运行时契约成员 `promptUsage` 交给该服务，换代即新实例；它无状态，判可接受。该服务不引 `@novel-master/core/registry`（T-R9 放行清单不变）。
- **回滚**：整轮在一个分支上，合并前打回滚标签；出问题整体回退分支，无数据迁移、无持久化格式变化。

## 主代理自定的做法（负责人可推翻）

1. 子路径叫 `./registry`，与手机端 `registry.ts` 同名。
2. 函数体只是 `new 某个类()` 的壳（运行器、环境密钥库）拆掉，直接构造类；复合密钥库补成类并登记为行；仓储依赖包与两个启动函数不是对象，留在管理器层与登记表出口。
3. 共享管理器的服务按「一行返回包、再拆成取值行」处理，不为「一行一服务」硬拆共享状态：`providerBundle`、`mcp`、`chatBundle`。
6. 没有 `sessionDeps` 条目，会话依赖切片在 `chatBundle` 行内拼；`agentTurn` 的两个可选依赖由可选条目 `agentTurnExtras` 决定，以此保住两端现状差异。
4. 事件总线仍由两端创建并作为条目装入，不在核心包行表里造。
5. `RepositoryManager`（事务入口）不在本轮，属于项目删除整改。

## 不在本轮范围

核心包其余静态对象形态的管理器改成类并登记；`RepositoryManager`；`CloudSyncServiceFactory`（在 `api/service/cloud-sync`，不是本轮退役的目录，原样保留）；项目删除/复制整改（见后续方案）。

## 修订记录

- 第三轮审查后（主代理亲修）：补 `chatBundle` 包行与「行体改写清单」五条（条目取法、互调行间取、`promptOrchestration` 六项宿主切片、`agentTurn` 逐键映射、`tokenCounters` 直引单例）；删 `sessionDeps` 条目，新增可选条目 `agentTurnExtras`；`skills` 契约字段写成函数形态；桌面补 `get('promptOrchestration')` 与启动段 `resumeCopies` 改道；手机 `runStateService` 改道；五个被删类型落到 `api/model`；`SkspFactory` 两个函数落到 `api/registry/sksp-startup.ts`；T-R6 写明两代全键、T-R9 写明放行文件；守卫对照表修正账目数并补 `domain-layer-direction` 不涉及；步骤 4 按调用形态给全替换写法表（含相对路径直引、`createTurnService`、无参 `createStreamRegistry`、窄桩补登、`checkpoint-db.ts`）；§7 补四行与换代例外。


## 执行中裁决（实际做法，已随开发落地；合并提交 `64ccf861c`）

1. 复合密钥库补类提前到第一波，由写行表的线顺手完成（方案排在删工厂目录那一步，行表第一波就要用它）。
2. 存储名单断言不改名单、不加例外行；`sessionKkv` 的出入见「守卫对照表」。
3. 桌面运行时契约新增 `fileHistory()` 与 `promptUsage` 两个成员，由组装根填行，处理器与服务只经契约取。
4. `createEnvSecretStore` 从 `api/registry/sksp-startup.ts` 落地并经 `@novel-master/core/registry` 出口转出（与另外两个密钥库启动函数同处），`EnvSecretStoreLike` 类型定义搬到 `api/model/sksp`，内部反向引用。
5. `agentTurn` 行体的 `searchConfig` 只在装了 `agentTurnExtras` 的那一代（桌面）从行间取喂入，手机不装则不传，两端行为与改造前一致。
6. 可选条目没装读作 `undefined`，不抛：`LazyRegistry` 构造时收一份可选名单（核心包是 `CORE_OPTIONAL_KEYS`，四个名字），名字在名单里且没装就返回 `undefined`，其余名字没装才抛断言错误。行表里原先「接住断言错误再当成没装」的 `optionalEntry` 删除，抛错基线里对应那一条随之撤掉。
7. 行名单分对外与内部两份：`CoreRows` 是应用能取的行，`CoreInternalRows` 是只给行表里其他行用的行（目前只有 `sessionKkv`）。运行时仍是一张行表、一个缓存，区别只在应用拿到的取件口（`CoreServices` 的类型）不认内部行的名字。

## 复核后的遗留（合并后整改）

- 守卫里指向 `api/factory` 的死分支、过时的用例标题与失败文案；`factory-returns-interface.test.ts` 文件名。
- `packages/core/docs/public-api.md` 仍写着按工厂取实例。
- 风格豁免账里有一条的理据引用已删的工厂调用点，需复核是否还要豁免。
