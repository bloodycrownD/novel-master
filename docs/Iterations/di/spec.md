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

**条目（`CoreEntries`，两端组装根 `install` 时给）**：`conn`、`eventBus`、`requestFnFor`（MCP 请求函数）、`yieldFn`、`sessionDeps`（原 `ChatServicesSessionDeps`）、`sessionFsOptions`（桌面不传、手机开发版传探针）、`skspDb`（密钥库底层的平台库）、`skspEnv`（可选，环境密钥库来源；安卓不传）。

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
| `agentTurn` | `AgentTurnService` | `AgentServiceFactory.createTurnService` |
| `projects` | `ProjectService` | `ChatServiceFactory.createBundle` 拆行 |
| `sessions` | `SessionRuntimeService` | 同上 |
| `messages` | `MessageRuntimeService` | 同上 |
| `usageStats` | `UsageStatsService` | 同上 |
| `messageTranscriptEffects` | `MessageTranscriptEffectsService` | `createMessageTranscriptEffects` |
| `userVfsTurn` | `UserVfsTurnService` | `createUserVfsTurnBundle` |
| `messageCheckpoint` | `MessageCheckpointService` | `MessageCheckpointFactory.create` |
| `messageRollback` | `MessageRollbackService` | `MessageCheckpointFactory.createRollback` |
| `sessionFs` | `SessionFsService` | `SessionFsServiceFactory.create` |
| `sessionRunState` | `SessionRunStateService` | `createSessionRunStateService` |
| `vfs` | `VfsService` | `VfsRuntimeFactory.createTreeService` |
| `vfsIo` | `() => VfsIoService` | `VfsRuntimeFactory.createIoService`（现状每次现造，行缓存的是「造的函数」） |
| `fileHistory` | `VfsFileHistoryBound` | `VfsRuntimeFactory.createFileHistory` |
| `skills` | `SkillService` | `SkillsServiceFactory.create` |
| `workplaceAt` | `(rootPath) => WorkplaceService` | `WorkplaceServiceFactory.create`（按根路径参数化，行缓存的是函数） |
| `promptUsage` | `PromptUsageService` | `createPromptUsage` |
| `promptOrchestration` | `{mounted: true}` | `mountPromptOrchestration`（行体执行挂载，缓存保证一代只挂一次） |
| `secretStore` | `SecretStore` | `SkspFactory.createCompositeSecretStore` / `createEnvSecretStore`（闭包对象补成类 `CompositeSecretStore`；行体按有无 `skspEnv` 条目选用） |

行体纪律（沿用手机端既有裁决）：纯装配、零外部副作用、不抛、不订阅、不定时。MCP 的预热（`await configService.prime()`）不是行体的事，仍由两端组装根在 `get('mcp')` 之后调，与现状一致。

**工厂里剩下的几样东西**，逐个处置。原则：函数体只是 `new 某个类()` 的壳一律拆掉、直接构造类，不换名字留着；闭包拼出来的对象补成类。

- `createRunner(deps)` 删除。它的函数体是 `new DefaultAgentRunner(deps)` 加两个缺省依赖，运行器本来就是类。两个生产调用点（都在 `api/service/agent/impl/run-agent-turn.service.ts`）和测试直接 `new DefaultAgentRunner(...)`；两个缺省依赖（`PromptTokenUsage`、`LastPromptUsage`）由调用方显式传入，不再在构造处兜底。
- `mapResolveError` 是 `run-agent-turn.service.ts` 里的普通函数，从 `@novel-master/core/service/agent` 转出（桌面端两处用它）。
- 仓储依赖包（`createRepoDeps` / `createTruncateTailDeps`）不是「造一个对象」，是「给一条连接、现造一套仓储」。工厂上的转发件删除，调用方引管理器层既有函数（`createCheckpointRepoDeps`、`createTruncateTailDeps`）；这正是下一轮 `RepositoryManager` 要接管的事。
- 密钥库：`createCompositeSecretStore` 返回闭包对象，改成类 `CompositeSecretStore`，登记为行 `secretStore`；`createEnvSecretStore` 壳里本就是类 `EnvSecretStore`，同一个行按条目选用。两端不再自己造密钥库，只装 `skspDb` / `skspEnv` 条目后 `get('secretStore')`。
- `SkspFactory` 剩下两个（`resolvePlatformDriverName` 纯函数、`registerPlatformDriver` 启动注册动作）不是对象，留在原处，从 `@novel-master/core/registry` 与 `CoreServices` 一起转出。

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

## 最终项目结构

```
packages/core/src/api/common/registry/
    lazy-registry.ts              引擎（类）
    registry.port.ts              RegistryAccessor / RegistryRow
packages/core/src/api/registry/
    core-services.ts              CoreServices 实例
    core-rows.ts                  行表
    core-set.port.ts              CoreEntries / CoreRows / CoreSet
    index.ts                      出口：CoreServices、类型、SkspFactory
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
| 核心包 | `test/helpers/novel-master.ts`、`novel-master-fixture.ts` | 改为 `CoreServices.install({conn, ...})` 后取行 |
| 核心包 | `test/architecture/*`、`test/package-exports/*` | 见 §6 守卫对照表 |
| 核心包测试 | 直调工厂的测试文件（约 100 个，502 处调用） | 机械替换，见 §5 步骤 4 |
| 桌面端 | `create-desktop-runtime.ts`、`desktop-runtime-singleton.ts`、`register-platform-drivers.ts`、`ipc/handlers/file-history.ts`、`services/agent-run.service.ts`、`services/chat-prompt-tokens.service.ts`、`shared/logic/format.ts` | 改道（含密钥库改取行）；`format.ts` 的零消费转出删除 |
| 桌面端测试 | 5 个直调工厂的文件、2 个测试助手 | 跟随 |
| 手机端 | `lib/service/registry.ts`、`service-set.port.ts`、`bootstrap/create-mobile-runtime.ts`、`bootstrap/app-entry.ts`、`lib/manager/runtime.port.ts` | 换引擎、改道 |
| 手机端测试 | 4 个直调文件的 5 处、1 处对 `@novel-master/core/factory` 的部分替身、守卫夹具字符串 | 跟随；79 个整模块替身 `registry` 的测试不受影响 |

## 详细实现步骤

- Step 1 — phase-engine — blocking: yes — qa: auto：新增 `LazyRegistry` 引擎与单测（条目优先、行缓存、`install` 清缓存、成环抛 `AssertionError`、未登记抛 `AssertionError`、`pick` 懒解析、`callRow` 防重入）。从 `api/common/index.ts` 转出，更新公共层导出快照。
- Step 2 — phase-engine — blocking: yes — qa: auto：手机端 `registry.ts` 换引擎，`rows` 一字不改（4 行调核心包工厂的暂留）。`registry-rows.test.ts`、`chat-sessions-static-guard.test.ts` 原样通过。
- Step 3 — phase-core-rows — blocking: yes — qa: auto：新增 `api/registry/*`。行体从工厂方法体逐字搬入，每个行体旁注明来源（`来自 ChatServiceFactory.createBundle`）。先保留 `api/factory`，两边并存到步骤 6。
- Step 4 — phase-core-tests — blocking: yes — qa: auto：核心包测试改道。`test/helpers/novel-master.ts` 改为安装一代条目后取行；新增测试助手 `freshCore(conn, 条目?)`（每次调用 `install` 一次，等于一代新实例），直调工厂的测试统一改成 `const x = freshCore(conn).get('skills')`。带参数的调用（`AgentServiceFactory.createRunner(deps)`、`WorkplaceServiceFactory.create({conn, rootPath})`）改成 `new DefaultAgentRunner(...)`、`get('workplaceAt')(rootPath)`。
- Step 5 — phase-apps — blocking: yes — qa: auto：桌面端、手机端组装根改道，契约字段不变。两端装配目录的 import 守卫放行子路径从 `@novel-master/core/factory` 换成 `@novel-master/core/registry`。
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
- T-R6 — blocking: yes — 核心包行表：逐行构造不抛（遍历 `rowNames`，在装好条目与种子的测试库上）。
- T-R7 — blocking: yes — 核心包行表：同一代内两次 `get` 同一行返回同一对象；`vfsIo`、`workplaceAt` 两次调用返回不同实例（保持现状语义）。
- T-R8 — blocking: yes — 导出面：`@novel-master/core/registry` 的导出集合与快照一致；`@novel-master/core/factory` 不再可解析；`@novel-master/core/service/*` 不转出 `CoreServices`。
- T-R9 — blocking: yes — 守卫：装配目录之外的桌面主进程代码、手机端 `lib` 与 `bootstrap` 不引 `@novel-master/core/registry`（替换原工厂那条规则，不放松）。
- T-R10 — blocking: yes — 回归：`chat.services.test.ts`、`skills.service.test.ts`、`workplace/*`、`provider-service.test.ts`、`agent-registry.service.test.ts` 断言逐条保留，只换构造方式。

### 守卫对照表

| 守卫 | 处置 |
|---|---|
| `api-factory-layout.test.ts` | 删除（目录不存在）；改为 `api/registry` 根下只许有 §4 列出的四个文件 |
| `factory-returns-interface.test.ts` | 删除。行体返回的是实例，类型由 `CoreSet` 约束；新增断言「`CoreSet` 各成员类型不命中存储类名单（9 个）」 |
| `service-layer-boundary.test.ts` 规则② `ASSEMBLY_FACES_ALLOWED` | 58 条工厂装配边全部删除；`api/registry` 引服务实现与端口的边按同口径重新登记；「管理器、仓储、零件禁引装配层」保留并扩展到 `api/registry` |
| `infra-entry-export-snapshot.test.ts` | 公共层导出快照加入引擎符号 |
| `exports-resolve-api.test.ts`、`package-exports-t0.test.ts` | 工厂桶 18 符号清单换成登记表出口清单；双向导出集合比对同步 |
| `runtime-contract.test.ts` 规则③ | 放行子路径换成 `@novel-master/core/registry`，夹具样本同步 |
| 手机端 `chat-sessions-static-guard.test.ts` | 「服务实现、仓储实现禁引核心包工厂」改为禁引 `@novel-master/core/registry`；`SERVICE_ROW_NAMES` 不变 |

## 风险与回滚方案

- **测试隔离**：直调工厂的测试原本每次拿新实例，改走登记表后同一代内会拿到缓存实例。靠 `freshCore(conn)` 助手（每次 `install` 一代）保证隔离；步骤 4 的验收是相关测试断言不改而全绿。
- **缓存语义变化**：见下表，逐条在合并说明里交代。判定为可接受的才保留单例，不可接受的用「行返回函数」保持现造。

| 对象 | 现状 | 改后 | 判定 |
|---|---|---|---|
| `skills` | 桌面两处懒提供者每次新造 | 一代一个 | 可接受（无跨实例状态） |
| `secretStore` | 两端启动时各造一次复合密钥库 | 一代一个（行造） | 不变 |
| 运行器 | 每次 run 现造，依赖按 run 组装 | 每次 run 现造（直接构造类） | 不变 |
| `agentStreamRegistry` | 桌面调一次 | 一代一个 | 不变 |
| `vfsIo` | 每次现造 | 行返回函数，仍每次现造 | 不变 |
| `workplace` | 每次按根路径现造 | 行返回函数，仍现造 | 不变 |
| `promptOrchestration` | 桌面挂一次，手机不挂 | 桌面取行挂一次；手机不取，不挂 | 不变 |

- **换代**：两端在云同步恢复、备份导入后重建。现状是重新调一遍工厂；改后是 `CoreServices.install` 清行缓存再取，语义等价。攥着旧实例的对象（桌面运行时槽、手机端四个构造期绑定行）与现状相同。
- **回滚**：整轮在一个分支上，合并前打回滚标签；出问题整体回退分支，无数据迁移、无持久化格式变化。

## 主代理自定的做法（负责人可推翻）

1. 子路径叫 `./registry`，与手机端 `registry.ts` 同名。
2. 函数体只是 `new 某个类()` 的壳（运行器、环境密钥库）拆掉，直接构造类；复合密钥库补成类并登记为行；仓储依赖包与两个启动函数不是对象，留在管理器层与登记表出口。
3. 提供商三个服务与 MCP 接缝按「一行返回包、再拆成取值行」处理，不为「一行一服务」硬拆共享状态。
4. 事件总线仍由两端创建并作为条目装入，不在核心包行表里造。
5. `RepositoryManager`（事务入口）不在本轮，属于项目删除整改。

## 不在本轮范围

核心包其余静态对象形态的管理器改成类并登记；`RepositoryManager`；`CloudSyncServiceFactory`（在 `api/service/cloud-sync`，不是本轮退役的目录，原样保留）；项目删除/复制整改（见后续方案）。
