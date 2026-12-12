# 对象装配改造：方案

一页纸加几张表，只用来划分任务。开工前对账一轮（三个只读子代理）查出的缺口已在本文修入。

## 目标

只动构造方式，不动业务逻辑：

1. **一个对象一行，行体只会 `new`**：`core-rows.ts` 保留，每行是 `名字: () => new 类()`，不带参数。
2. **依赖在类内部、用的时候才取**：类没有依赖构造参数，每个依赖是一个取值属性，指向登记表里的另一行或条目。
3. **登记表是唯一出口**：服务、管理器都进登记表。模块级 `export const xxx = new ...` 的实例、`createXxx` 工厂函数、换名转发全部取消。

范围是三层的对象：服务、管理器、仓储。仓储仍按连接现造（事务内用事务连接 `new`，行为不变），本轮不改仓储类；驱动注册表（`TdbcRegistry`、`SkspRegistry`）与 infra 缓存（`decodedContentCache`）不属于这三层，不动。

## 核心代码

```ts
// internal/domain/manager/chat/project-manager.manager.ts（原 ProjectLifecycle 静态对象）
export class ProjectManager {
    private readonly deletingIds = new Set<string>();

    private get conn() { return CoreInternal.get("conn"); }
    private get eventBus() { return CoreInternal.get("eventBus"); }

    // 方法体照旧：this.conn.transaction(tx => { new SqliteProjectRepository(tx) ... })
}
```

```ts
// api/registry/core-rows.ts —— 每行只剩「new 哪个类」
projects: () => new DefaultProjectService(),
prompt:   () => new DefaultPromptService(),
kkv:      () => new KkvServiceImpl(),   // 行名不变
```

```ts
// api/registry/core-internal.ts —— 内部取件口。持有者形态，不引 core-rows，类与行表不成环
import type { CoreSet } from "./core-set.port.js";

let registry: { get<K extends keyof CoreSet>(name: K): CoreSet[K] } | undefined;

/** 由 core-services.ts 在造出登记表实例后调用一次。 */
export function bindCoreInternal(target: typeof registry): void { registry = target; }

export const CoreInternal = {
    get<K extends keyof CoreSet>(name: K): CoreSet[K] {
        // 没绑就取件是装配错误：AssertionError
        return registry!.get(name);
    },
};
```

约定（已拍板，不许翻案）：

- **类里不存和某一代绑定的东西**：连接、仓储实例、别的服务实例都不存成字段，每次经取值属性拿。类自己的内存状态可以存。
- **取值属性只许取件**（负责人中途追加）：`private get x() { … }` 的方法体必须正好是 `return CoreInternal.get("行名");`（手机端 `Services.get("行名")`），里面不许 `new`、不许调函数、不许拼参数。被别的文件用到的管理器类逐个登记为内部行，行名 = 类名的小驼峰（`MessageManager` → `messageManager`，`DefaultPersistentState` → `persistentState`），行体 `() => new 该类()`。带数据参数、每次调用现造的对象不算依赖，照旧在方法里 `new`。
- **管理器方法签名里的依赖参数**（`conn`、`deps`、某个服务）一律改成取值属性；真正的数据参数留着。
- **常驻行**：今天以模块级单例存在的对象，成为登记表里的「常驻行」——`install` 换代时不清它们的缓存，行为与今天的进程级单例一致（批注草稿、活动计数、取消登记等跨换代保留，即既有的 R7）。引擎 `LazyRegistry` 构造函数加第三个参数「常驻行名单」，类型约束只能填行名。
- **行名**：现有行名一个不改（两端按字面量引用）。新行的行名见名字表。不做「类名小驼峰」。
- **行随类走**：某个类的行，由改这个类的人改。
- **应用只能用 `CoreServices`**；`CoreInternal` 不进 `api/registry/index.ts` 出口，只给核心包内部的类经深路径引用。
- **换代**只走 `install`，它清条目并清非常驻行的缓存，类的下一次取值拿到的就是新的。

## 名字表

### 取件口

| 名字 | 去处 | 谁能用 |
| --- | --- | --- |
| `CoreServices.get` | `api/registry/core-services.ts`（已有；创建后调用 `bindCoreInternal` 把自己交给内部口） | 桌面端全部代码、手机端非界面代码 |
| `CoreInternal.get` | `api/registry/core-internal.ts`（新）；键 = `keyof CoreSet`，含条目与内部行 | 核心包内部的管理器、仓储、基础设施 |
| `Services.get` / `Services.register` | 手机端 `lib/service/registry.ts`（已有；`register` 的名字参数放宽为全部行名） | 手机端界面、hook、逻辑、服务 |

### 核心包行（改完后的完整名单）

| 处置 | 行名 |
| --- | --- |
| 不变 | `kkv` `preferences` `state` `smartSortRule` `searchConfig` `providers` `providerModels` `modelRequests` `mcp` `compactionConditions` `compactionRun` `agentRegistry` `agentStreamRegistry` `agentTurn` `projects` `sessions` `messages` `usageStats` `messageTranscriptEffects` `userVfsTurn` `messageCheckpoint` `messageRollback` `sessionFs` `sessionRunState` `vfs` `vfsIo` `fileHistory` `skills` `workplaceAt` `promptUsage` `promptOrchestration` `secretStore` |
| 由转取行变成真行 | `providers` `providerModels` `modelRequests` `projects` `sessions` `messages` `usageStats`（行体直接 `new` 对应服务类） |
| 删除 | `providerBundle` `chatBundle`（消费方改取上面的短名；`providerBundle.retryPolicy` 另成一行 `retryPolicy`） |
| 新增（公开） | `retryPolicy` `prompt` `maintenance` `agentActivity` `annotateDraft` `chatParts` `chatAttachmentScan` `chatPresentation` `vfsParts` `workplaceOps` `searchParts` `smartSortParts` `promptAssemble` `agentRules` |
| 内部行升公开（复核整改，主代理裁决） | `runLifecycle`（原模块级单例 DefaultAgentRunLifecycleService；核心包内部零消费、唯一消费方是 desktop renderer，原列内部行是分类错误，行名与常驻属性不变） |
| 内部行（已有 `sessionKkv`，新增） | `agentActivityTracker` `chatAnnotateDraftStore` `promptTokenUsage` `tokenizerFamilyRegistry` `compactionRunDefault` |

- 新增公开行：行名 = 现有端口名去掉 `Service` 后小驼峰（`ChatPartsService` → `chatParts`，`PromptService` → `prompt`）。行体 `new` 现有实现类（`DefaultChatPartsService`、`DefaultPromptService` 等），实现类去掉模块级单例导出。
- `agentActivityService` 这个换名转发删除；新服务类 `AgentActivityService`（逐方法转调内部行 `agentActivityTracker`），行名 `agentActivity`。
- `mcp` 行补成类 `McpRuntime`：对外的接缝形状 `McpRuntimeSeams` 不变，晚绑定与请求函数缓存收进这个类。
- `fileHistory` 行补成类 `FileHistoryView`，成员与现状相同。
- `promptOrchestration` 行补成类 `PromptOrchestration`：构造时完成挂载（挂到 `prompt` 行与内部行 `promptTokenUsage` 上），仍是每代一行、取到即挂。
- `agentStreamRegistry` 行：行名不变，类名 `AgentStreamRegistryImpl`（不能叫 `AgentStreamRegistry`，撞存储名单守卫）。
- `sessionKkv` 行：类 `SqliteSessionKkv`，删函数 `createSessionKkvService`。
- `agentTurn` 行：行体直接 `new AgentTurnServiceImpl()`，删函数 `createTurnService`；构造里现造的那几个对象改成取值属性或私有方法。
- `vfs`、`vfsIo`、`workplaceAt` 三行本来就缓存「造实例的函数」，保持不变。
- 常驻行名单：`prompt` `maintenance` `agentActivity` `annotateDraft` `chatParts` `chatAttachmentScan` `chatPresentation` `vfsParts` `workplaceOps` `searchParts` `smartSortParts` `promptAssemble` `agentRules` `runLifecycle`（公开行，复核整改升出）与内部行 `agentActivityTracker` `chatAnnotateDraftStore` `promptTokenUsage` `tokenizerFamilyRegistry` `compactionRunDefault`。名单常量 `CORE_STICKY_KEYS` 放 `core-rows.ts`。

### 带业务的零件（`ChatParts`、`VfsParts`、`WorkplaceOpsService`、`ChatAttachmentScanService`、`ChatPresentationService`、`SearchParts`、`SmartSortParts`、`PromptAssemble`、`agentRulesService`）

它们今天是无状态的服务，但两端直接 import 单例在用。处置（common 的准入条件不变，它们不进 common）：

- 逻辑本体逐字搬到核心包 Component：`internal/domain/component/<域>/<名字>.component.ts`，无状态类或静态方法。
- 服务端口文件不动（两端按它引类型）；服务实现类变成逐方法转调 Component 的薄类，进行（行名见上表）。
- 两端不再 import 实例：手机端仓储、服务层经 `CoreServices.get(行名)` 取；手机端界面、hook、`lib/logic` 要用的成员，由手机端对应服务行加同名同签名成员，经手机端仓储转调。
- 只有内部用的 `AttachmentXmlCodec`、`LastPromptUsage`：搬到 Component，服务端口与实现文件删除。

### 手机端

- 行表 62 行：行体调 `createXxx` 的 7 行与 `UiPrefRepository.create` 改成 `new` 补出来的类（类名 = 去掉 `create` 前缀：`YamlDocumentManager`、`SessionRepository`、`VfsRepository`、`VfsIoRepository`、`AppearancePrefRepository`、`UserVfsTurnRepository`、`UiPrefRepository`）；直接挂模块单例的行（`agentActivity`、`RnFileIo`、`DocumentIo` 等）所指的单例补成类。
- `lib/service/**/impl`、`lib/manager`、`lib/repository/**/impl` 里的类，依赖构造参数与方法签名里的依赖参数改成取值属性 `Services.get(行名)` 或经本域仓储。
- 桌面端 `src/main` 代码可直接 `CoreServices.get`；手机端界面层只走手机端服务。
- **同层依赖（负责人中途追加，本轮做）**：
  - 名字带 `Repo` 的行必须是真的仓储类，不许把核心包的行原样直通出来（如 `annotateDraftRepo` 补 `AnnotateDraftRepository`，行名不变）。
  - 服务实现里取了一个名字不带 `Repo`、`Manager` 的核心包直通行（如 `agentTurn`）的，补仓储行，行名加 `Repo`。
  - 服务实现里不许取另一个服务行。被取的服务只是转给自己的仓储的，调用方改取那个仓储行；被取的服务自身有逻辑或状态的，逻辑逐字搬进 `lib/manager/<名字>.manager.ts` 的 `<名字>Manager`，登记一行 `<名字>Manager`，原服务行保留并改成转调。
  - 行名以 `Manager` 结尾的行、条目行（`conn`、`eventBus`、`notifications`、`cloudSyncSeams`）不是服务，服务可以取。

## 归属表

一个文件从头到尾只有一个人碰。行表 `core-rows.ts`、名字类型表 `core-set.port.ts` 是共享文件：每个人只改自己类的那些行和类型，改前重读。

| 线 | 范围 |
| --- | --- |
| 底座（前置步） | `core-internal.ts` 新建、`core-services.ts` 绑定、引擎加常驻行名单参数、`CoreSet` 里补 `retryPolicy` 等已确定的新行类型、手机端 `Services.register` 放宽、核心测试夹具加 `CoreInternal` 的代际重置 |
| 核心包服务 · 聊天 | `api/service/chat`（项目、会话、消息、用量、转写效果、用户文件轮次、批注草稿、四个带业务零件、`AttachmentXmlCodec`）及它们的行 |
| 核心包服务 · 智能体与提供方 | `api/service/agent` `provider` `prompt` `search` `smart-sort-rule` `mcp` 及它们的行 |
| 核心包服务 · 文件与其余 | `api/service/vfs` `workplace` `skills` `session-fs` `tokenizer` `kkv` `persistent-*` `compaction-*` `maintenance` `cloud-sync` `session-run-state` `message-checkpoint` 及它们的行 |
| 核心包管理器 · 聊天一 | `internal/domain/manager/chat` |
| 核心包管理器 · 聊天二 | `internal/domain/manager/message-checkpoint` |
| 核心包管理器 · 文件 | `internal/domain/manager/vfs` `workplace` |
| 核心包管理器 · 工具与 MCP | `internal/domain/manager/tool` `mcp` `depth` |
| 核心包管理器 · 智能体与提供方 | `internal/domain/manager/agent` `provider` `prompt` `tokenizer` |
| 核心包管理器 · 运维 | `internal/domain/manager/maintenance` `compaction-conditions` `cloud-sync` `smart-sort-rule` `persistent-preferences` `session-run-state` `skills` `template` `sksp` |
| 手机端装配 | `lib/service/registry.ts`、`create-mobile-runtime.ts`、`app-entry.ts`、`lib/manager/runtime.port.ts` |
| 手机端服务三片 | `lib/service/<域>/impl`：①聊天相关（chat、agents、projects、usage-stats、chat-config、appearance）②文件相关（files、vfs、skills、search、smart-sort-rule、mcp、scope）③其余（providers、storage、updates、cloud-sync） |
| 手机端仓储与管理器 | `lib/repository`（全部）、`lib/manager`（除装配线的两个文件）、`lib/infra` |
| 手机端界面与逻辑改道 | `src/components` `src/screens` `src/ui` `lib/hooks` `lib/logic` `lib/errors` `lib/utils` 里直接引核心包实例的文件 |
| 桌面端装配 | `create-desktop-runtime.ts`、`desktop-runtime-singleton.ts` |
| 桌面端改道两片 | `src/main` 其余直接引核心包实例的文件，按 `ipc/handlers` 与 `services`+`log` 分两片 |
| 取值属性只许取件四片（与守卫、测试改道同时） | ①聊天域与消息检查点域的管理器 ②其余域的管理器 ③核心包服务层 ④手机端三层 |
| 事务入口迁移六片 | `RepositoryManager`（新建）；`internal/domain/manager` 下聊天域两片、消息检查点域、运维各域、文件域 |
| 手机端同层依赖整改三片 | ①聊天相关（chat、agents、projects、usage-stats、chat-config、appearance 及其仓储与管理器）②文件相关（files、vfs、skills、search、smart-sort-rule、mcp、scope 及其仓储）③其余（providers、storage、updates、cloud-sync 及 session、ui-pref、maintenance、file-io、document-io 仓储） |
| 守卫 | 核心包与手机端的架构测试、新增对象构造守卫 |
| 测试改道 | 核心包测试四片、手机端测试两片、桌面端测试一片（只改测试与夹具） |

波次：底座 → 上面除守卫、测试、同层整改外的全部线同时开跑 → 手机端同层依赖整改三片与核心包事务入口迁移六片同时开跑 → 守卫与测试改道同时开跑 → 统一收口。

## 红线

- 业务逻辑不变：方法体只改「依赖从哪来」。
- 核心包管理器里不许直接拿连接（负责人中途追加，本轮做）：不出现 `CoreInternal.get("conn")`、`.transaction(`、`new 某仓储(连接或 tx)`。开事务一律经内部行 `repos`（类 `RepositoryManager`，放 `internal/infra/tdbc/logic/`，端口放 `ports/`，写法取自项目删除方案第 1 节、构造方式改成取值属性）：`this.repos.execute(async tx => { tx.get(某仓储类) })`、`this.repos.executeForResult(...)`；事务外取仓储用 `this.repos.get(某仓储类)`。事务回调里只许用回调给的 `tx`，用 `this.repos.get` 会死锁。事务外直接用连接写 SQL 的，SQL 逐字挪成仓储方法。仓储类自己内部开事务、启动装配件、infra 不在此列。
- 不许模块级导出实例、不许工厂函数造对象、不许换名转发。
- 行体只能是 `() => new 类()` 或「返回造实例的函数」。
- 常驻行名单之外的行都是每代重建；名单只在名字表列出的范围内填。
- 两端不直接 import 核心包的实例，带业务的零件不进 common。

## 测试

测试是逻辑测试，不关注怎么构造，不要求保持原写法：原来 `new X(假件)` 的，改成登记假件后取 `X`。底线不变：不删测试、断言的期望值不变。隔离约定：`register` 只盖同名、不清别的行的缓存，所以一个用例要换掉别的行已经用过的依赖时，用夹具新建一代（`freshCore`）再取。

## 守卫

- 核心包服务层边界守卫规则②：内部代码引用 `api/registry/core-internal.ts` 放行，只放这一个文件；`core-services`、`index`、`api/service` 对内部来源照旧判红。夹具补一条「管理器引 `core-internal` 放行、引 `index` 仍红」。
- 新增「对象构造守卫」（核心包一份、手机端一份），扫 `api/service`、`api/common`、`internal/domain/manager`、`lib/service`、`lib/manager`、`lib/repository` 的生产代码：模块级 `export const X(: 类型)? = new`、值引用的换名转发 `export { a as b }`、`export function createXxx` 三种写法命中即红。
- 手机端界面层不许引 `@novel-master/core/registry`，也不许从核心包服务出口引值（只许 `import type`）。
- 手机端服务实现里的 `Services.get` 只许取名字以 `Repo`、`Manager` 结尾的行，或条目行（按 `MobileEntryRows` 类型判）。
- 新增「取值属性只许取件」守卫：核心包 `api/service`、`internal/domain/manager` 与手机端 `lib` 的 service、manager、repository 三层里，取值属性方法体不是一行取件的即红。
- 新增「管理器不碰连接」守卫：`internal/domain/manager` 的生产代码里出现 `.transaction(`、`new 某仓储(`、`CoreInternal.get("conn")` 即红。
- 存储名单守卫、内部行取不到等现有守卫随结构同步，不加豁免。

## 收口检查清单

- 核心包清空重建，产物无路径别名残留；三端类型检查通过。
- 三端全量测试顺序跑全过。
- 全部架构守卫通过，含新增的对象构造守卫与界面层禁引。
- 抛错审计、风格检查相对合并前零新增。
- 桌面、手机冒烟：启动、新建项目、发一条消息、撤销发送、云同步、备份导入各一遍。
