# 项目删除/复制整改方案

分支基于 novel-master-version2-update，在独立工作区做。方案通过后直接实现。以 deleteByIds 为例给出核心代码，create / copy 同形态。

本方案定稿之后核心包的工厂目录已被登记表取代（`@novel-master/core/registry`）。文中「工厂在装配处构造」一律读作「登记表的行体里构造」，行体写法见「2. 核心包项目链 · 装配」。

## 1. 事务入口：RepositoryManager（类）

全应用一个实例，启动装配时用连接构造，注入给管理器。连接只有它认识。依赖只在构造函数出现，任何方法都不把 repos 当参数传。

```ts
// packages/core/src/internal/infra/tdbc/ports/repository-manager.port.ts
type RepositoryConstructor = new (conn: TdbcConnection) => unknown;

/** 事务内取件口。只有 get，没有 execute，回调里想再开一层事务在类型上写不出来。 */
export interface TxRepositories {
    get<C extends RepositoryConstructor>(ctor: C): InstanceType<C>;
}

export interface RepositoryManagerPort extends TxRepositories {
    execute<T>(fn: (repos: TxRepositories) => Promise<T>): Promise<T>;
    /** 开事务 + 把成败收进结果。 */
    executeForResult<T>(fn: (repos: TxRepositories) => Promise<T>): Promise<Result<T, AppError>>;
}
```

```ts
// packages/core/src/internal/infra/tdbc/logic/repository-manager.ts
export class RepositoryManager implements RepositoryManagerPort {
    constructor(private readonly conn: TdbcConnection) {}

    private readonly outside: TxRepositories = this.scopedTo(this.conn);

    get<C extends RepositoryConstructor>(ctor: C): InstanceType<C> {
        return this.outside.get(ctor);
    }

    execute<T>(fn: (repos: TxRepositories) => Promise<T>): Promise<T> {
        return this.conn.transaction(tx => fn(this.scopedTo(tx)));
    }

    async executeForResult<T>(fn: (repos: TxRepositories) => Promise<T>): Promise<Result<T, AppError>> {
        try {
            return Result.ok(await this.execute(fn));
        } catch (cause) {
            return Result.err(toBoundaryError(cause));   // 现有 runForResult 里的收口逻辑原样搬来
        }
    }

    /** 两处调用：构造时给事务外连接造一套，execute 时给事务视图造一套。 */
    private scopedTo(owner: TdbcConnection): TxRepositories {
        const made = new Map<RepositoryConstructor, unknown>();
        return {
            get: ctor => {
                let repo = made.get(ctor);
                if (repo === undefined) {
                    repo = new ctor(owner);
                    made.set(ctor, repo);
                }
                return repo as never;
            },
        };
    }
}
```

约定：

- 事务外的 get 按类懒造并缓存，全应用共用；事务内的 get 每次进回调现造，只活到回调结束。
- 事务体直接写在回调里，不抽成接收取件口的私有方法。
- 本期只迁项目链。核心包其余约 27 个文件里的「事务内 new XxxRepository(tx)」不动，列为欠账，加只许减不许增的守卫账本。
- 构造参数不是连接的仓储不走这个入口，照旧。
- 回调里误用 `this.deps.repos.get`（外面的）类型上拦不住，靠守卫测试拦：迁移过的管理器文件里，事务回调内不许出现 `this.deps.repos.get`、`new XxxRepository(`、`.execute(`。

## 2. 核心包项目链

管理器是「类 + 构造注入」，与现有 `DefaultMessageManager` 同形态。

```ts
// packages/core/src/internal/domain/manager/chat/project-lifecycle.manager.ts
export interface ProjectLifecycleManagerDeps {
    repos: RepositoryManagerPort;
    eventBus: SimpleEventBus;
}

export class ProjectLifecycleManager {
    constructor(private readonly deps: ProjectLifecycleManagerDeps) {}

    async deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> {
        const unique = [...new Set(ids)];
        if (unique.length === 0) return Result.ok(undefined);

        let sessionIds: readonly string[] = [];
        const marked = await this.deps.repos.executeForResult(async tx => {
            const projects = tx.get(SqliteProjectRepository);
            const sessions = tx.get(SqliteSessionRepository);
            const runStates = tx.get(SqliteSessionRunStateRepository);

            if (await projects.countAlive(unique) !== unique.length) {
                throw new AppError("CHAT_NOT_FOUND", { detail: `project not found or already deleted: ${unique.join(",")}`, kind: "project", id: unique.join(",") });
            }
            for (const id of unique) {
                if (await runStates.countActiveByProject(id) > 0) {
                    throw new AppError("PROJECT_BUSY", { detail: `project busy: ${id}`, id });
                }
            }
            await projects.markDeleted(unique, Date.now());

            const evicted: string[] = [];
            for (const id of unique) {
                await runStates.deleteByProject(id);
                const queue = await sessions.listAllByProject(id);
                for (let i = 0; i < queue.length; i++) {
                    evicted.push(queue[i].id);
                    queue.push(...await sessions.listAllByParentSession(queue[i].id));
                }
            }
            sessionIds = evicted;
        });

        if (!marked.ok) return marked;
        this.deps.eventBus.publish(EVENT_PROJECT_DELETED, { projectIds: unique, sessionIds });
        return marked;
    }
}
```

```ts
// packages/core/src/api/service/chat/impl/project.service.ts
export class DefaultProjectService implements ProjectService {
    constructor(private readonly deps: { repos: RepositoryManagerPort; lifecycle: ProjectLifecycleManager }) {}

    list() { return this.deps.repos.get(SqliteProjectRepository).list(); }

    deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> {
        return this.deps.lifecycle.deleteByIds(ids);
    }

    copy(id: string): Promise<Result<ChatProject, AppError>> {
        return this.deps.lifecycle.copy(id);
    }
}
```

### 装配（按登记表）

| 名字 | 去处 | 说明 |
| --- | --- | --- |
| 登记表行 `repos` | `api/registry/core-rows.ts`，类型进 `CoreInternalRows` | 行体 `() => new RepositoryManager(get("conn"))`，应用取不到 |
| 项目行 | 同文件 | 行体里 `new ProjectLifecycleManager({ repos: get("repos"), eventBus: get("eventBus") })`，再交给 `DefaultProjectService` |

其余改动：

- 端口 `ProjectService`：`get` 改 `getById`，`delete` 改 `deleteByIds`。
- create / copy 的事务体按同形态搬进管理器，逻辑逐字保留；删掉删除后的 `Maintenance.schedule(conn, "purge-deleted")`。
- 复制防重进核心包：管理器内一个进程级「复制中」集合，同一项目在途时返回新错误码 `PROJECT_BUSY_COPYING`。

### 事件

沿用现有 `SimpleEventBus`（按事件名查表分发，低频事件不影响流式事件的发送成本）。三处改动：

```ts
// 新建 packages/core/src/api/model/events/project-events.ts
export const EVENT_PROJECT_DELETED = "project.deleted" as const;

export interface ProjectDeletedPayload {
    readonly projectIds: readonly string[];
    /** 被删项目下全部会话（含子会话），供订阅方清内存缓存。 */
    readonly sessionIds: readonly string[];
}
```

```ts
// api/model/events/event-payload-map.ts：事件名 → 负载类型的对照表
export interface EventPayloadMap {
    readonly [EVENT_PROJECT_DELETED]: ProjectDeletedPayload;
    // 老事件不动，以后迁一个登记一个
}

// SimpleEventBus 加一个重载，登记过的事件名与负载绑定，写错类型编译不过
subscribe<K extends keyof EventPayloadMap>(eventType: K, handler: (payload: EventPayloadMap[K]) => void): EventSubscription;
```

事件在事务提交成功后才发。

## 3. 清理时机：只标记，手动清理才真删

- 删两个自动触发点：项目删除后安排、会话删除后安排（`session.manager.ts` 一行，会话流程其余不动）。
- `purge-deleted` 从维护任务清单和启动全跑清单里拿掉；清理体保留为普通管理器 `PurgeDeleted.runAll(repos, onProgress)`，清理逻辑不改。
- 手动清理链改为：技能注册表孤儿行 → 清理已软删数据 → blob 回收 → 缓存回收 → 版本清理、检查点记录回收（原来延后跑，现在同一次同步跑完）→ WAL 并回 → VACUUM。
- 已知并接受：已软删数据随备份导出和云同步推送走，直到点了数据清理。

## 4. 「可回收体积」重算

可回收 = 空闲页字节 + 已软删数据估算字节。估算用 SQL 聚合，范围是已软删项目下的全部会话：消息正文与内容、软删范围独占的 vfs_content_blob.byte_len、文件缓存、会话键值。`StorageStats` 加 `softDeletedBytes` 并入 `reclaimableBytes`，两端界面不改。注释写明这是不含页开销的下界估算。

## 5. 手机端

```ts
export class ProjectsService implements ProjectsPort {
    constructor(private readonly deps: { projectRepo: ProjectPort }) {}
    list()            { return this.deps.projectRepo.list(); }
    getById(id)       { return this.deps.projectRepo.getById(id); }
    create(name)      { return this.deps.projectRepo.create(name); }
    rename(id, name)  { return this.deps.projectRepo.rename(id, name); }
    deleteByIds(ids)  { return this.deps.projectRepo.deleteByIds(ids); }
    copy(id)          { return this.deps.projectRepo.copy(id); }
}
// registry：chatProjects: get => new ProjectsService({ projectRepo: get('projectRepo') })
```

监听事件清缓存，写在 `SessionStreamUnitManager` 构造函数里（现有 9 个订阅之后），dispose 统一退订：

```ts
this.subscriptions.push(bus.subscribe(EVENT_PROJECT_DELETED, ({ projectIds, sessionIds }) => {
    for (const id of sessionIds) this.forgetSession(id);
    for (const id of projectIds) {
        SessionViewCache.clearByProject(id);
        ChatTranscriptScrollCache.clearByProject(id);
    }
}));
```

- 删除文件 `lib/manager/project-lifecycle.manager.ts`；`copyingProjectIds`、四分支裁决类型、`ProjectEvictContext` 删除。
- 手机端仓储端口：`get` 改 `getById`，`markDeleted` 改 `deleteByIds`，删掉只为清缓存服务的 `listSessions` / `listChildSessions`。
- `useChatTabScope`：删除失败且是 `PROJECT_BUSY` 提示忙，其余提示删除失败；复制遇到 `PROJECT_BUSY_COPYING` 静默；保留 `Services.get('chatProjects')` 字样。
- `use-project-drawer`：复制中状态只留本地 state，删掉两处 `copyingProjectIds()` 调用和合并视图。
- `session-stream-unit-manager.service.ts` 一处 `projects.get` 跟改名。

## 6. 桌面端

跟随改名：`handlers/projects.ts` 调 `rt.projects.deleteByIds([req.id])`。

## 7. 测试与守卫

- 核心包：`RepositoryManager` 测试（同事务提交/回滚、`executeForResult` 收口、回调里不可再 execute）；清理与手动链测试改为「删除后数据仍在 → 跑清理 → 没了，VACUUM 后体积下降」；事件测试（提交后才发、失败不发、负载含子会话）；测试夹具 deleteAndPurge 改为显式跑清理。
- 守卫：事务内临时新建仓储的欠账账本（只许减不许增）。
- 手机端 9 个测试文件跟着改替身和断言，期望值只按「9. 会发生的行为变化」声明的调整。
- 验证：清空重建核心包并确认产物无路径别名残留，三端全量测试顺序跑，类型检查、风格门禁相对主线零新增、抛错审计、立即函数、网页层构建、打包冒烟。全绿后合并进 novel-master-version2-update，不推送，等负责人过目。

## 8. 本期不做

- 会话的删除、复制流程改造（只动那一行自动触发点）。
- 核心包其余 27 个文件迁到 `RepositoryManager`。
- 手机端会话侧同款的复制锁。
- 「找回已删除」入口。
- 老事件登记进对照表。

## 9. 会发生的行为变化

- 删除后数据留到手动清理，重启不再自动清。
- 手机端重复删除同一项目，从静默变成提示「删除失败」（手机端的删除中锁随管理器删除）。
- 手机端项目读取 `getById` 改走手机端仓储。
