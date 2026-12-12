# 项目删除/复制整改：方案

一页纸加几张表，只用来划分任务。行文里的名字以本方案「名字表」为准，和代码对不上时在开工前对账里提出。

## 目标

把项目删除/复制这条链按分层规则收干净，四件事：

1. **事务入口**：收成 `RepositoryManager`。事务回调里拿到的是「只在本次事务内有效的取件口」，仓储不再作为参数传递，也不在管理器方法体里临时 `new`。
2. **删除流程住核心包**：`ProjectManager` 负责删除与复制，包括忙检查、标记删除、清运行状态、提交后通知。手机端只做展示与清缓存。
3. **删除后只标记，硬删除挪到手动「数据清理」**：后台任务 `purge-deleted` 取消，删除只写删除标记；硬删除作为数据清理的一步，在整理数据库文件之前执行。
4. **复制状态归核心包**：复制的「进行中」由核心包挡重复触发；手机端的复制锁与 `copyingProjectIds()` 删除。

事务的写法本轮只改项目删除/复制链和数据清理链用到的管理器；其他域里「事务内临时新建仓储」的写法（消息、检查点、版本回收等二十多个文件）不在本轮，是否另开一轮由负责人定。

## 名字表

### 核心包：事务入口

| 名字 | 去处 | 说明 |
| --- | --- | --- |
| `RepositoryManager`（类） | `internal/domain/repo/repository-manager.ts`（新） | 构造收 `{ conn }`。两个方法：`execute<T>(fn: (get) => Promise<T>): Promise<T>`、`executeForResult<T>(fn: (get) => Promise<T>): Promise<Result<T, AppError>>`。回调参数 `get(name)` 取「绑定本次事务连接」的仓储；回调里再开事务不开新的，沿用外层。错误封装仍走 `ErrorGuards` |
| 登记表行 `repos` | `api/registry/core-rows.ts`、类型进 `CoreInternalRows` | 应用取不到，只给行表里的其他行用。一代一个实例 |
| 事务内可取的仓储 | `RepositoryManager` 内 | 本轮只登记项目链与清理链用得到的：projects、sessions、messages、vfsEntry、vfsRevision、workplace、kkv、sessionKkv、runState、skillRegister、checkpoint。名字与现有 `Sqlite*Repository` 一一对应 |

现有 `TdbcTransaction` 的三个成员（`runInTransactionOrConn`、`runForResult`、`unwrapOrRollback`）：`runForResult` 的两处生产调用（项目删除、会话删除）改走 `RepositoryManager` 后，它没有消费者，删除；另两个成员有其他域在用，本轮不动。

### 核心包：项目删除与复制

| 名字 | 去处 | 说明 |
| --- | --- | --- |
| `ProjectManager`（类） | `internal/domain/manager/chat/project-manager.manager.ts`（新，取代 `project-lifecycle.manager.ts`） | 构造收 `{ repos, eventBus }`。成员见下 |
| `ProjectManager.deleteByIds(ids)` | 同上 | `executeForResult` 里依次：数量核对 → 忙检查 → 标记删除 → 清该项目的运行状态 → 收集全部会话编号（含子会话、含已标记删除的会话）。提交成功后发事件。返回 `Result<void, AppError>` |
| `ProjectManager.copy(id)` | 同上 | 进行中的集合由本类持有；同一项目重复触发返回「复制进行中」。事务体照搬现有 `copyInTransaction` |
| `ProjectService` 端口 | `api/service/chat/port/project.port.ts` | `get` 改名 `getById`；`delete` 改名 `deleteByIds`；`copy` 不变；其余不变 |
| `EVENT_PROJECT_DELETED`、`EVENT_PROJECT_COPY_FINISHED` | `api/model/events/project-events.ts`（新） | 负荷：`{ projectId: string; sessionIds: readonly string[] }`。编号在核心包收集好，手机端不用再自己查 |
| 错误码 | `api/common/errors` | 忙：沿用 `PROJECT_BUSY`。复制进行中：新增 `PROJECT_COPY_IN_PROGRESS`（开工前对账：若已有同义错误码则复用） |

忙检查、标记删除、清运行状态三步的判据与现在一致：有运行中的任务就不许删。

### 核心包：硬删除挪到数据清理

| 名字 | 去处 | 说明 |
| --- | --- | --- |
| `PurgeDeleted.run(conn, onProgress)` | `internal/domain/manager/maintenance/purge-deleted.manager.ts` | 现有任务体的逻辑原样搬成函数：逐项目、逐会话小事务，忙检查，最后删项目行 |
| `DbMaintenance.runDatabaseMaintenance()` | `maintenance/db-maintenance.manager.ts` | 顺序改为：技能注册表孤儿行 → 缓存孤儿块 → **清理已删除的项目** → 日志合并 → 整理数据库文件 |
| 维护任务 `purge-deleted` | `maintenance-registry.ts`、启动注册处 | 取消注册。删除项目后不再安排后台任务 |

会话复制收尾用的 `SessionDataPurge.clear` 不动，硬删除函数继续复用它。

### 手机端

| 名字 | 说明 |
| --- | --- |
| 删除 `lib/manager/project-lifecycle.manager.ts` | 进程锁、逐层收集会话、清缓存编排全部去掉 |
| `ProjectsService` 端口（行名 `chatProjects`） | `get` 改 `getById`；`deleteMany` 改 `deleteByIds`，返回 `Result<void, AppError>`，不再返回 `ProjectDeleteVerdict`；删除 `copyingProjectIds()`；删除模块级 `copyLocks` |
| 启动时订阅 | `app-entry.ts` 订阅 `EVENT_PROJECT_DELETED`：按负荷里的会话编号逐个 `forgetSession`、清视图缓存与滚动缓存。订阅注册一次，不随界面卸载 |
| 界面 | `useChatTabScope.ts`：忙的分支改成识别 `PROJECT_BUSY`；「已忽略」分支（原来来自进程锁）删除。`use-project-drawer.ts`：复制中的状态改成本地状态，复制结束时靠 `EVENT_PROJECT_COPY_FINISHED` 归位 |

### 桌面端

`rt.projects.delete([id])` 改 `deleteByIds`，处理器一行转调不变；忙的提示文案不变。桌面端没有项目复制入口，不动。

## 归属表

| 线 | 文件 | 依赖 |
| --- | --- | --- |
| A 事务入口 | `RepositoryManager` 新文件与测试；登记表行 `repos`；内部行名单 | 无 |
| B 项目管理器 | `project-manager.manager.ts` 新文件；`project-lifecycle.manager.ts` 删除；项目端口与实现改名；项目事件常量与错误码 | A（行名与回调形态先定） |
| C 硬删除搬家 | `purge-deleted.manager.ts`、`db-maintenance.manager.ts`、`maintenance-registry.ts`、启动注册处 | A |
| D 手机端 | 服务端口与实现、登记表 `chatProjects` 行、启动订阅、两个 hook | B 的名字表 |
| E 桌面端 | 处理器一行 | B 的名字表 |
| F 守卫与旧测试 | 见「收口检查清单」 | A–E |

共享文件只有 `core-rows.ts`（A 加一行）和手机端 `registry.ts`（D 改一行），各自申报。

## 红线

- 仓储不作为参数传递。拿到仓储只有两条路：构造时注入，或事务回调里的 `get`。回调里不许用注入进来的仓储（那是不走事务连接的外层仓储，会死锁）。
- 管理器不依赖服务；服务之间不互相调用。事件总线是管理器构造时注入的依赖，不算服务互调。
- 行为不变的部分逐字保留：忙检查判据、标记删除的写法、复制事务体、硬删除各步的顺序与范围、桌面端提示文案。
- 有意改变的行为只有三处，都要有测试钉住：删除后数据留在库里直到手动清理；同一项目重复触发复制由核心包拦（原来由手机端进程锁拦）；手机端不再能查「哪些项目正在复制」。
- 不删测试、不削弱断言。旧测试检查的是「这件事还在不在」，写法跟着改；检查「启动后自动后台清理」的用例改成检查「清理只在手动入口发生」。

## 开工前对账记录

1. 复制进行中的错误码：现有的 `PROJECT_BUSY`（106005）和它后面的会话复制守卫码都不是这个意思，`PROJECT_COPY_IN_PROGRESS` 需要新增。
2. 硬删除按编号删，已核对：`purgeProject` 里技能注册表、文件、工作区规则的删除条件全部带项目编号（`project:<编号>`、`VfsRoots.projectRoot(<编号>)`）。新项目重名不会被误删。
3. 待核对：手机端订阅事件拿到的会话编号，和现在 `evictProjectCaches` 逐层收集出来的集合是否一致（含子会话、含已标记删除的会话）。

## 收口检查清单

- 核心包清空重建，产物里路径别名为 0；三端类型检查通过。
- 三端全量测试顺序跑全过。
- 守卫：服务层边界账目、存储名单、内部行取不到，随结构调整同步，不许加豁免。
- 抛错审计、风格检查相对合并前零新增。
- 旧的 `TdbcTransaction.runForResult` 确认无消费者后已删除。
- 桌面端数据清理、手机端存储配置页的清理按钮各手动跑一次，确认删除过的项目被清掉。
