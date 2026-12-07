# 核心层服务层降级：事实底账与裁定

状态：裁定已定，等「api 与 internal 重组」合并后开工。本文是降级工作流的依据。

## 依据的规矩（负责人定）

- 任何东西可以引用更低层，不分功能；同层之间不许互引；唯一例外是管理器可以有限地引用别的管理器。
- 服务是对外的业务服务，应用经由它使用核心层。应用不用的东西没有理由留在服务层。
- 带状态的可执行入口（服务、工厂、仓储、注册表）界面不能引；类型、纯函数、常量不算接口。

## 事实底账（主分支 HEAD 2303da093 时的盘点）

服务形态的接口 31 个、方法 225 个。按调用方分：

| 类别 | 方法数 | 含义 |
|---|---|---|
| 应用直接调 | 153 | 名副其实的对外服务 |
| 只被其它服务调 | 26 | 同层互引违规所在 |
| 只被管理器或装配链调 | 14 | 下层引上层违规所在 |
| 前两类都有、应用不调 | 5 | |
| 没有任何生产调用点 | 27 | 死方法或只在实现内部自用 |

整体没有应用调用的接口 8 个：`AgentStreamRegistry`、`AgentRunner`、`MessageCheckpointService`、`MessageRollbackService`、`ModelRequestService`、`ModelRetryPolicyService`、`TemplatePullService`、`AgentSession`。

违规调用：

- 服务调服务：约 19 组、30 个调用点，集中在智能体运行链（`run-agent-turn`、`agent-runner`、`run-compaction`）和文件系统的组合装饰。
- 管理器调服务：12 个管理器上引 `MessageService`、`VfsService`、`WorkplaceService`、`SessionKkvService`、`SkillService` 的窄切片。
- 仓储调服务形状的端口：2 处（`overflow-sink`、`session-api-prompt-token-store`）。

形态对比的结论：那几个「只被内部用」的服务和典型管理器相比，差别只剩类的包装、端口接口和错误通道约定，依赖方向和职责粒度没有差别。降级后每个只被一条链引用，不成环。

## 裁定

### 一、没人的调的 27 个方法

从对外接口上删除。其中被实现内部自己调的（如 `WorkplaceService` 的 `materializeLiveView`、`renderDisplay`），降为实现文件里的内部函数，不再出现在接口上。

### 二、整体降级为管理器

`TemplatePullService`、`MessageCheckpointService`、`MessageRollbackService`、`ModelRequestService`、`ModelRetryPolicyService`、`AgentRunner`、`AgentStreamRegistry`、`AgentSession`，共 8 个。搬到 `internal/domain/manager/<功能>/`，去掉端口接口，保留现有逻辑。

### 三、本来就是仓储的，归位成仓储端口

`SessionKkvService`、`PersistentState`、`CompactionConditionsStore`：实现本来就是 SQLite 仓储类，接口却以服务的形态存在。接口搬到 `internal/domain/repo/<功能>/port`。应用要用的那几个方法，由对应功能的服务门面转出。

### 四、在途状态登记处归基础设施

`AgentAbortRegistry` 是进程内的运行状态机制，不是业务规则，但有应用调用点。搬到 `internal/infra/abort`，经 `api/driver` 或 `api/common` 对外。基础设施在最低层，服务和应用都可以合法引用。

### 五、应用和内部都要用的能力：实现下沉到管理器，服务只做门面

`MessageService`、`SessionService`、`SkillService`、`VfsService`、`WorkplaceService`、`PersistentPreferences`、`SearchConfigStore` 属于这一类。处理原则：

- 被管理器或其它服务调用的那些能力，实现搬进一个管理器（同一个功能内）。
- 管理器和其它服务改引这个管理器（管理器互引按既有规矩：方向须单一、不放宽）。
- 服务保留应用在调的方法，方法体只剩调用管理器。服务不再调服务。

这一条量最大，排在第二阶段。第一阶段（一至四）做完后重跑调用方盘点，再确定第二阶段每个服务要下沉哪些方法。

### 六、装配链

`bootstrap` 是组装起点，它调用服务和工厂来装配，不算同层互引。但装配链里直接写业务调用的几处（如 `novel-master-bootstrap.ts` 取偏好、`seed-builtin-skills` 调技能服务）要在第二阶段核对，能走管理器的走管理器。

### 七、不该降的

`ProjectService`、`SmartSortRuleService`、`UsageStatsService`、`ProviderService`、`ProviderModelService`、`VfsIoService`、`KkvService`、`MessageTranscriptEffectsService`、`SessionFsService`、`UserVfsTurnService`、`SessionRunStateService` 有真实的应用调用面，保留为服务。`SessionFsService` 只有一行转发给回滚，回滚降级后它直接调管理器。

## 守卫

降级完成后加架构守卫，每条带反例：

1. `api/service` 下不同域之间不许互相引用。
2. `internal/domain/manager`、`repo`、`component`、`model`、`infra` 不许引用 `api/service` 与 `api/factory`。
3. 仓储不许引用管理器或服务。
4. 服务的实现方法体只许编排管理器和仓储，不许出现对另一个服务的调用。

## 执行安排

| 阶段 | 内容 | 前置 |
|---|---|---|
| 一 | 裁定一至四：删死方法、8 个整体降级、3 个归位仓储、登记处进基础设施 | api 与 internal 重组已合并 |
| 二 | 裁定五、六：7 个服务的实现下沉到管理器，服务变门面 | 阶段一完成并重跑盘点 |

每个阶段：核心包构建、全量测试、生成一致性、风格门禁，加桌面端两个类型检查和手机端类型检查；独立复核「有没有服务调服务」「行为是否不变」。
