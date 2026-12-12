# 对象装配改造：方案

一页纸加几张表，只用来划分任务。

## 目标

三件事，只动构造方式，不动业务逻辑：

1. **一个对象一行，行体只会 `new`**：`core-rows.ts` 保留，但每一行退化成 `名字: () => new 类()`，不带任何参数。
2. **依赖在类内部、用的时候才取**：类没有构造参数（或只留真正的数据参数），每个依赖是一个取值属性，指向登记表里的另一行。
3. **登记表是唯一出口**：所有服务、管理器都进登记表。模块级 `export const xxx = new ...` 的实例、`createXxx` 工厂函数、换名转发全部取消；两端只能经登记表或运行时契约拿对象。

管理器的名字按业务定：项目删除整改里的管理器叫 `ProjectManager`（行名 `projectManager`）。

## 核心代码

```ts
// internal/domain/manager/chat/project-manager.manager.ts
export class ProjectManager {
    private readonly copying = new Set<string>();

    private get repos() { return CoreInternal.get("repos"); }
    private get eventBus() { return CoreInternal.get("eventBus"); }

    async deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> { /* 照项目删除方案 */ }
}
```

```ts
// api/registry/core-rows.ts —— 只剩「名字 → new 哪个类」
projectManager: () => new ProjectManager(),
projectService: () => new DefaultProjectService(),
prompt:        () => new PromptServiceImpl(),
kkv:           () => new KkvServiceImpl(),
```

```ts
// api/registry/core-internal.ts —— 内部取件口，很小，不被行表文件引用，避免类与行表互相引入
export const CoreInternal = { get<K extends keyof CoreSet>(name: K): CoreSet[K] { /* 取当前这一代的实例 */ } };
```

应用拿到的 `CoreServices` 不变：名字范围仍不含内部行。

约定：

- **类里不许存和某一代绑定的东西。** 连接、仓储实例都不存成字段，每次经取值属性拿。类自己的内存状态（如 `copying`）可以存。
- **仓储不是行。** 仓储按连接现造：事务里经 `RepositoryManager` 取，事务外由使用它的类经取值属性取连接后 `new`。
- **换代不用管**：换连接后登记表清缓存，类的下一次取值拿到的就是新的。
- **真数据参数可以留**（例如按路径现造的 `workplaceAt(rootPath)`），行缓存的是函数，行为不变。

## 名字表

### 取件口

| 名字 | 去处 | 谁能用 |
| --- | --- | --- |
| `CoreServices.get` | `api/registry/core-services.ts`（已有） | 桌面端、手机端、核心包服务层 |
| `CoreInternal.get` | `api/registry/core-internal.ts`（新） | 核心包内部的管理器、仓储、基础设施 |
| `Services.get` | 手机端 `lib/service/registry.ts`（已有） | 手机端全部 |

### 行（登记单位）

行名 = 类名的小驼峰，一个类一行。现状到目标的对照：

| 现状 | 数量（核心包 / 手机端） | 目标 |
| --- | --- | --- |
| 行体 `new` 一个类、带参数 | 4 / 40 | 行体去掉参数 |
| 行体调 `createXxx` 函数 | 3 / 7 | 函数补成类，行体改 `new` |
| 一行 `new` 多个再拼成包 | 19 / 0 | 拆成一个类一行；原来的包行删除，取它字段的别名行删除 |
| 行体是挂载动作或对象字面量 | 2 / 6 | 补成类；直接返回模块单例的行指向该单例变成的新行 |
| 行体是转取别行 | 7 / 9 | 核心包的删除（直接取被转的那一行）；手机端指向核心行的保留，因为那是手机端仓储包核心包服务 |
| 没登记、模块级 `export const xxx = new ...` | 25 / 7 | 各自成为一行，模块级导出删除 |
| 换名转发 | 1 / 1 | 删除；消费方改取正规的那一行 |

两端直接从 `@novel-master/core/service/<域>`、`/common` 拿实例的 56 个生产文件，改成经运行时契约字段或 `CoreServices.get`；需要的成员补进两端契约。

### 模块级单例服务怎么归类（common 的准入条件不变：不知道任何具体业务）

| 类别 | 对象 | 去向 |
| --- | --- | --- |
| 只有核心包内部用 | `AttachmentXmlCodec`、`LastPromptUsage` | 核心包 Component，取消服务名与服务出口 |
| 自身有状态或依赖 | `PromptService`、`MaintenanceService`、`agentRulesService`、`annotateDraftService` | 核心包服务，进登记表 |
| 无状态、带业务、两端在用 | `ChatParts`、`VfsParts`、`WorkplaceOpsService`、`ChatAttachmentScanService`、`ChatPresentationService`、`SearchParts`、`SmartSortParts`、`PromptAssemble`、`agentActivityService` | **不进 common**。本体是核心包 Component；两端要用的成员由核心包服务暴露，两端经服务取 |

第三行是手机端的分层问题：这些带业务的零件现在被手机端的仓储、服务、`lib/logic` 和两个界面组件直接调用（`detectQuery`、`evaluateSendIntent`、`isUndoSendEligible`、`migrateRulesForRename`、`cycleFileInclusion` 等）。按「界面 → 手机端服务 → 手机端仓储 → 核心包服务」，手机端只能调核心包服务。整改两步：核心包服务补齐这些成员的转调面（已有的不重复）；手机端调用点改走手机端仓储包装的核心包服务。纯展示格式化（如把路径显示成卡片标题）留在界面，不算业务。

`agentActivityService` 是管理器实例换名导出，改成正规服务 `AgentActivityService`（一行转调活动计数），两端经运行时契约取。

### 8 个要补成类的函数

| 函数 | 去向 |
| --- | --- |
| `createSessionKkvService` | 核心包 `SqliteSessionKkv` 类，实现会话键值端口 |
| `createAgentStreamRegistry` | 核心包 `AgentStreamRegistry` 类 |
| `createTurnService` | 核心包已有 `AgentTurnServiceImpl`，行体直接 `new`，删函数 |
| `createYamlDocumentManager` | 手机端 `YamlDocumentManager` 类 |
| `createSessionRepository`、`createVfsRepository`、`createVfsIoRepository`、`createAppearancePrefRepository`、`createUserVfsTurnRepository` | 手机端各补一个仓储类 |
| `UiPrefRepository.create` | 手机端 `UiPrefRepository` 改成类，删对象上的工厂方法 |

## 归属表

| 线 | 内容 |
| --- | --- |
| A 取件口 | `CoreInternal` 新文件；行表类型声明同步 |
| B 核心包行表 | `core-rows.ts` 逐行退化；包行拆分；别名行删除 |
| C 核心包类 | 服务类 28 个带构造参数的、管理器类约 50 个带依赖的，构造参数改成取值属性 |
| D 核心包收编 | 25 个模块级单例 + 8 个函数里的核心包部分，补类、进行、删旧导出 |
| D2 业务零件归位 | 9 个带业务的零件搬到 Component；核心包服务补它们的转调成员；手机端仓储包装这些核心包服务，替换手机端 11 个文件里的直接调用 |
| E 守卫 | 允许核心包内部代码只引用 `CoreInternal` 取件口；新增「服务层与内部层不许模块级导出实例」「不许 `createXxx` 造对象」两条 |
| F 手机端 | 行表 62 行退化；`lib/manager`、`lib/repository`、`lib/service` 下带依赖的类改取值属性；收编 7 个单例 + 7 个函数 |
| G 桌面端 | 直导实例的 21 个文件改道；契约成员补齐 |
| H 手机端界面与 hook | 直导实例的 35 个文件改道 |

C 与 D 会改到同一批文件，按目录分片，一个文件一个主人。共享文件只有两端契约文件、两份行表、名字类型表，各自申报。

## 红线

- 业务逻辑不变：方法体一行不动，只改「依赖从哪来」。
- 事务里不许用取值属性拿外层仓储（会死锁），事务内只经 `RepositoryManager`。这一条本轮对项目链生效，其余 27 个文件按项目删除方案列为欠账。
- 不许模块级 `export const 某对象 = new ...`，不许换名转发，不许工厂函数造对象。
- 行体只能是 `() => new 类()` 或返回函数的 `() => (参数) => new 类(数据)`。
- 带业务的零件不进 common，两端不直接调零件，只经服务。
- 仓储的事务内取法：回调带回事务内的取件口，`repos.executeForResult(async tx => { tx.get(某仓储) ... })`；事务外用类里的 `repos.get(某仓储)`。两者同一种「get 加懒加载」写法，只是句柄不同。

## 测试

测试是逻辑测试，不关注怎么构造。构造方式的改动不要求逐处保持原写法：原来 `new X(假件)` 的，改成往登记表登记假件后取 `X`；公共夹具（`freshCore` 等）改一处覆盖大多数。底线不变：不删测试、断言的期望值不变。

## 收口检查清单

- 核心包清空重建，产物无路径别名残留；三端类型检查通过。
- 三端全量测试顺序跑全过。
- 守卫：新增两条生效；服务层边界、存储名单、内部行取不到随结构同步，不加豁免。
- 抛错审计、风格检查相对合并前零新增。
- `git grep "export const \w+ = new "` 在 `api/service`、`lib/service`、`lib/manager` 下为 0。
- 桌面、手机冒烟：启动、新建项目、发一条消息、云同步、备份导入各一遍。
