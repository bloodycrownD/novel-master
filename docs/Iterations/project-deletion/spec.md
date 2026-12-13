# 项目删除/复制整改方案

分支基于 novel-master-version2-update，在独立工作区做。方案通过后直接实现。

本版按 2026-12-13 之后的现行规矩重写：类不收构造参数、事务入口只留 `execute`、事务回调返回结果分支不抛错、只有被别处复用的事务体才抽成带 `@Transactional` 的方法。原第 1 节「事务入口」和「其余 27 个文件不动」已经在前几轮做完，本版删掉。文中每处现状都对过代码。

## 1. 目标

- 删项目只做标记，数据留到用户手动点「数据清理」才真删；重启不再自动清。
- 复制防重收进核心包，手机端的复制锁、删除流程、清缓存编排整个删掉。
- 手机端收到「项目已删除」事件后清内存缓存。
- 「可回收体积」把已软删的数据算进去。
- 改名：`get` → `getById`，`delete` / `markDeleted` / `deleteMany` → `deleteByIds`。

## 2. 名字表

| 名字 | 位置 | 说明 |
| --- | --- | --- |
| `ProjectManager.deleteByIds(ids): Promise<Result<void, AppError>>` | `internal/domain/manager/chat/project-manager.manager.ts` | 取代 `remove` |
| `ProjectManager.getById(id)` | 同上 | 取代 `get` |
| `ProjectService.getById` / `ProjectService.deleteByIds` | `api/service/chat/port/project.port.ts` | 端口改名，服务一行转调 |
| 错误码 `PROJECT_BUSY_COPYING`，编号 `106008` | `api/common/errors/error-codes.ts` | 106 段现有到 106007 |
| `EVENT_PROJECT_DELETED = "project.deleted"` | `api/model/events/event-types.ts` | 新事件 |
| `ProjectDeletedPayload { projectIds; sessionIds }` | 同上 | 负载 |
| `EventPayloadMap` | `api/model/events/event-payload-map.ts`（新建） | 事件名到负载类型，只登记新事件，老事件不动 |
| `SimpleEventBus.subscribe<K extends keyof EventPayloadMap>(eventType: K, handler)` | `api/common/events.ts` | 加一个带类型的重载，原重载保留 |
| `PurgeDeletedSoft.runAll(): Promise<number>` | `internal/domain/manager/maintenance/purge-deleted.manager.ts`，内部行 `purgeDeletedSoft` | 取代 `PurgeDeletedTask` |
| 内部行 `blobGc`、`versionCleanup`、`checkpointRecordGc` | `api/registry/core-rows.ts` | 三个维护任务登记成行，手动清理链直接调用 |
| `MaintenanceRunContext` 去掉 `conn` | `internal/infra/task-scheduler/maintenance-registry.ts` | 没有任务在用；`runAllAtStartup`、`runOne` 不再收连接 |
| `SqliteDbMaintenanceRepository.readSoftDeletedBytes()` | `internal/domain/repo/db-maintenance` | 见 §5 |
| `StorageStats.softDeletedBytes` | `internal/infra/db-maintenance/db-maintenance.port.ts` | 新字段 |
| 手机端 `ProjectPort.getById` / `ProjectPort.deleteByIds` | `apps/mobile/src/lib/repository/project/port/project.port.ts` | `get` / `markDeleted` 改名 |
| 手机端 `ProjectsService.getById` / `ProjectsService.deleteByIds` | `apps/mobile/src/lib/service/projects/port/projects.port.ts` | `get` / `deleteMany` 改名 |

## 3. 核心包项目链

`ProjectManager` 已存在（登记为内部行 `projectManager`，构造函数为空，依赖经取值属性 `repos` 取）。现有的三个事务内方法 `createInTransaction`、`deleteInTransaction`、`copyInTransaction` 在这个类之外没有任何调用方，所以不保留「事务内方法」这一层：事务体直接写在 `execute` 的回调里，`@Transactional` 标注和方法上的事务取件口参数一并去掉。

**删除。** 回调里校验、标记、清运行状态、收集会话 id；失败直接返回分支；提交成功后才发事件；不再安排后台清理任务。

```ts
private get eventBus() { return CoreInternal.get("eventBus"); }

async deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return Result.ok(undefined);
    const marked = await this.repos.execute(async (tx) => {
        const projects = tx.get(SqliteProjectRepository);
        const sessions = tx.get(SqliteSessionRepository);
        const runStates = tx.get(SqliteSessionRunStateRepository);

        if (await projects.countAlive(unique) !== unique.length) {
            return { kind: "failed", error: new AppError("CHAT_NOT_FOUND", { detail: `project not found or already deleted: ${unique.join(",")}`, kind: "project", id: unique.join(",") }) };
        }
        for (const id of unique) {
            if (await runStates.countActiveByProject(id) > 0) return { kind: "failed", error: new AppError("PROJECT_BUSY") };
        }
        await projects.markDeleted(unique, Date.now());

        const sessionIds: string[] = [];
        for (const id of unique) {
            // 留着 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
            await runStates.deleteByProject(id);
            // 一次查出该项目下全部会话（含子会话、含已软删行）。
            sessionIds.push(...(await sessions.listAllByProject(id)).map((session) => session.id));
        }
        return { kind: "completed", value: sessionIds };
    });
    if (marked.kind !== "completed") return Outcome.toResult(marked);
    this.eventBus.publish(EVENT_PROJECT_DELETED, { projectIds: unique, sessionIds: marked.value });
    return Result.ok(undefined);
}
```

**复制防重。** 管理器里一个「复制中」集合；同一项目在途时返回 `PROJECT_BUSY_COPYING`；事务结束（成败都算）后移出。原来的 `copyInTransaction` 事务体逐字内联进回调。

```ts
private readonly copyingIds = new Set<string>();

async copy(id: string): Promise<Result<ChatProject, AppError>> {
    if (this.copyingIds.has(id)) return Result.err(new AppError("PROJECT_BUSY_COPYING", { id }));
    this.copyingIds.add(id);
    try {
        // 原有的存在性校验与 agent config 读取逐字保留
        return Outcome.toResult(await this.repos.execute(async (tx) => {
            // 原 copyInTransaction 的函数体逐字搬到这里
        }));
    } finally {
        this.copyingIds.delete(id);
    }
}
```

**失败不抛错。** 搬进回调的代码里，原来的抛错都改成返回失败分支：域错误（`CHAT_NOT_FOUND`、`PROJECT_BUSY`）原样交还，仓储返回的其它失败包成 `INFRA_UNEXPECTED_ERROR`。写法照 `revision-aware.manager.ts` 里的 `notFoundOrInfra`。现有的 `nm-throw` 标记随抛错一起删。`ensureProjectDirs` 是建项目和复制共用的，保留为模块级函数，改成返回 `Result`，由两个调用点把失败写成分支。

**改名与清理。** `get` 改 `getById`，`remove` 改 `deleteByIds`；字段 `deletingIds` 没有消费方，删掉。

## 4. 清理时机

要删的自动触发点：

| 位置 | 现状 | 改成 |
| --- | --- | --- |
| `project-manager.manager.ts` 删除成功后 | 安排 `purge-deleted` | 随删除体重写一起删掉 |
| `chat/session.manager.ts:241` 会话删除成功后 | 安排 `purge-deleted` | 删这一行，会话流程其余不动 |
| `internal/bootstrap/novel-master-bootstrap.ts:341` 启动段 | 装配 `PurgeDeletedTask` 并随启动全跑 | 从装配清单里拿掉；启动全跑的调用不再传连接 |
| `MaintenanceTaskId` | 含 `"purge-deleted"` | 去掉 |
| `api/registry/core-rows.ts:486` 的注释 | 提到 `PurgeDeletedTask` | 只改注释 |
| `apps/mobile/src/lib/manager/startup-cleanup.manager.ts` | 只有注释提到 | 只改注释 |
| `apps/desktop/src/main/runtime/desktop-runtime-singleton.ts:193` | 只有注释提到 | 只改注释 |

**清理体。** `PurgeDeletedTask` 类删掉。清理逻辑不动，收成 `PurgeDeletedSoft.runAll(): Promise<number>`，返回删掉的项目数，登记为内部行 `purgeDeletedSoft`。里面两处靠抛错把失败冒给任务循环的写法改成返回失败分支，失败的项目保留软删标记等下次清理，行为不变。`purgeProject` 现在把取件口当参数传，改成类的私有方法后自然消失。`SessionDataPurge` 是会话复制的公共清理体，不动。

**手动清理链**（`db-maintenance.manager.ts` 的 `runDatabaseMaintenance`）改为：

技能注册表孤儿行 → 清理已软删数据 → 缓存回收 → blob 回收 → 版本清理、检查点记录回收 → WAL 并回 → VACUUM

其中「blob 回收、版本清理、检查点记录回收」是现有的三个维护任务。它们各自都从内部行 `repos` 取仓储，执行上下文里的连接参数没有任何任务在用，只是调度器一路往下传。所以做两件事就能直接同步调用：`MaintenanceRunContext` 去掉 `conn` 字段，`Maintenance.runAllAtStartup` 和 `runOne` 跟着不再收连接；三个任务类登记为内部行 `blobGc`、`versionCleanup`、`checkpointRecordGc`。手动清理链里逐个 `await` 它们的 `run`，跑完再往下走，这样删出来的页能在同一次 VACUUM 里还给文件系统。

`reclaimedBytes` 的两次采样挪到「清理已软删数据」之后、缓存回收之前，口径见 port 注释。

**启动那一次维护链要拆开。** 现在 `runStartupOnce` 直接调 `runDatabaseMaintenance`。照上面改之后，启动时就会把已软删的数据真删掉，违反「重启不再自动清」。所以拆成两段：

- `runStartupChain()`：技能注册表孤儿行 → 缓存回收 → WAL 并回 → VACUUM（也就是现在的链，原样）。
- `runDatabaseMaintenance()`：完整链（上面那条）。`runStartupOnce` 改成调 `runStartupChain`。

已知并接受：已软删数据随备份导出和云同步推送走，直到点了数据清理。

## 5. 「可回收体积」重算

可回收 = 空闲页字节 + 已软删数据估算字节。

`SqliteDbMaintenanceRepository` 加读方法 `readSoftDeletedBytes(): Promise<number>`，用 SQL 聚合，范围是已软删项目下的全部会话：消息正文与内容、软删范围独占的 `vfs_content_blob.byte_len`、文件缓存、会话键值。「软删范围独占」的 blob 判定照 `purge-deleted` 清理 blob 时的同一口径，不另起一套。

`readStorageStats` 的 `reclaimableBytes` 改成两项之和，并多返回一个 `softDeletedBytes`。两端界面不改。注释写明这是不含页开销的下界估算。

## 6. 手机端

| 文件 | 现状 | 改成 |
| --- | --- | --- |
| `lib/manager/project-lifecycle.manager.ts` | 删除中锁 + 清缓存编排（逐层展开子会话） | 整个删除 |
| `lib/model/projects/project-ops.ts` | `ProjectCopyOutcome`、转出的 `ProjectDeleteVerdict`、`ProjectEvictContext` | 整个删除 |
| `lib/service/service-set.port.ts:168` 与 `lib/service/registry.ts:161` | `projectLifecycleManager` 行 | 删除这一行 |
| `lib/service/projects/port/projects.port.ts` | `get`、`deleteMany` 返回裁决、`copy` 返回 `'copied' \| 'ignored'`、`copyingProjectIds` | `getById`、`deleteByIds` 返回 `Result<void, AppError>`、`copy` 返回 `Result<ChatProject, AppError>`，删 `copyingProjectIds` |
| `lib/service/projects/impl/projects.service.ts` | 取 `projectRepo`、`projects`、`projectLifecycleManager` 三行，自带 `evictCtx`、`copyLocks` | 六个方法全部一行转给 `projectRepo`，其余删除 |
| `lib/repository/project/port/project.port.ts` 与实现 | `get`、`markDeleted`、`listSessions`、`listChildSessions` | 前两个改名；后两个只有被删的管理器在用，删除 |
| `lib/service/registry.ts` 的 `projects` 行 | 只被项目服务用来读单个项目 | 改完后核消费方，没有就删 |
| `lib/service/chat/impl/session-stream-unit-manager.service.ts` | 构造段里 9 个订阅 | 之后加一个订阅（见下），dispose 统一退订 |
| `lib/hooks/chat/useChatTabScope.ts:564`、`:581` | 复制失败一律提示；删除按裁决分支 | 复制失败且是 `PROJECT_BUSY_COPYING` 时静默返回 false；删除失败且是 `PROJECT_BUSY` 提示忙，其余提示删除失败；`ignored` 分支删除 |
| `lib/hooks/projects/use-project-drawer.ts:71`、`:145` | 两处读 `copyingProjectIds()` 并入本地状态 | 删这两处，复制中状态只留本地 state |
| `lib/manager/startup-cleanup.manager.ts` | 只有注释提到 | 只改注释 |

```ts
this.subscriptions.push(bus.subscribe(EVENT_PROJECT_DELETED, ({ projectIds, sessionIds }) => {
    for (const id of sessionIds) this.forgetSession(id);
    for (const id of projectIds) {
        SessionViewCache.clearByProject(id);
        ChatTranscriptScrollCache.clearByProject(id);
    }
}));
```

## 7. 桌面端

`main/ipc/handlers/projects.ts:69` 的删除调用改成 `rt.projects.deleteByIds([req.id])`。桌面端没有读单个项目的调用，也没有复制锁和清缓存编排，其余不动。

## 8. 测试与守卫

- 核心包测试：删除后数据仍在 → 跑清理 → 没了，VACUUM 后体积下降；事件在提交后才发、失败不发、负载含子会话；复制中再复制返回 `PROJECT_BUSY_COPYING`，失败后锁解除；改名的现有用例跟着改名字；测试夹具里「删并清理」的辅助改成显式跑清理。
- 启动链测试：启动后已软删的数据仍在。
- 手机端：涉及项目删除、复制、侧边栏的测试改替身和断言，期望值只按第 10 节声明的调整。
- 守卫：现有的 `manager-transaction-form`、`manager-no-connection`、`constructor-form` 不动，它们会自动覆盖本次改动。
- 验证：核心包清空重建、其余包构建、各项门禁、三端类型检查、三端全量测试顺序跑，全绿后合并进 novel-master-version2-update，不推送。

## 9. 本期不做

- 会话的删除、复制流程改造（只动那一行自动触发点）。
- 手机端会话侧同款的复制锁。
- 「找回已删除」入口。
- 老事件登记进对照表。

## 10. 会发生的行为变化

- 删除后数据留到手动清理，重启不再自动清。
- 存储页的「可回收」数字在删过项目后会变大，点数据清理后才降下去。
- 手机端同一项目正在删除时再删一次，从静默忽略变成核心包返回「项目不存在或已删除」，界面提示删除失败。
- 手机端同一项目复制进行中再点复制，界面仍然是静默，只是拦截点从手机端服务换成了核心包。
- 手机端读单个项目，从直接取核心包的项目服务行，改成经手机端仓储。
- 手机端清缓存的时机，从「标记成功后自己再查一遍会话」，变成「收到核心包事件时」；事件是同步发的，时机一样。
