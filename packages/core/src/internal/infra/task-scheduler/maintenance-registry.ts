/**
 * 维护任务注册表与调度器（§3.5 后台维护任务收敛）。
 *
 * 每个任务是幂等实现：「还有什么要做」随时能从数据库现状查出来——不建任务表、
 * 不做进度持久化、不做重试策略（PRD 已决「收敛 ≠ 通用任务系统」）；中断后再跑
 * 一遍即可。任务清单见 `./index.ts` 的组装（本文件不 import 任务实现，任务实现
 * 可反向引用 {@link Maintenance.schedule}，避免循环初始化）。
 *
 * 调度机制照 `DeferredRevisionOrphanGc.schedule` 先例：模块级 in-flight 去重
 * （安排多次 = 跑一次，验收 prd.md:250）+ `setImmediate` 脱离调用栈——事务回调内
 * 可安全调用、实际执行发生在事务提交之后；并发安全由驱动层 AsyncMutex 串行化保证
 * （op-sqlite / better-sqlite3 的 execute / transaction 全部经 `AsyncMutex.run`
 * 排队，fire-and-forget 的任务语句不会与后续事务并发踩踏）。
 *
 * @module infra/task-scheduler/maintenance-registry
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { LogFactory } from "@/api/common/log/logger.js";

const log = LogFactory.create("maintenance");

/** 首批六个任务的 id（§3.5 任务清单）。 */
export type MaintenanceTaskId = "version-cleanup" | "blob-gc" | "file-cache-gc" | "checkpoint-record-gc" | "checkpoint-backfill" | "purge-deleted";

/** 逐批进度上报（purge-deleted 逐批上报「批完成数 + purged 计数」；其余任务可不实现）。 */
export type MaintenanceProgress = { readonly batch: number; readonly purged: number };

/** 任务 run 的运行上下文：conn / 单批预算（行数或会话数）/ 可选进度回调。 */
export type MaintenanceRunContext = {
    readonly conn: TdbcConnection;
    /** 单批预算：分批纪律（≤100 行小事务 / 单次处理的会话数）由各任务按语义消费。 */
    readonly batchBudget: number;
    readonly onProgress?: (progress: MaintenanceProgress) => Promise<void> | void;
};

/** 维护任务契约：幂等，可随时重入。 */
export interface MaintenanceTask {
    readonly id: MaintenanceTaskId;
    run(ctx: MaintenanceRunContext): Promise<{ done: boolean }>;
}

/** 单批小事务的默认预算（§3.5 分批纪律：每批 ≤100 行小事务、批间让步）。 */
const DEFAULT_BATCH_BUDGET = 100;

/** 任务注册表（模块级）：内置任务由 bootstrap 启动段装配注册，register 覆盖同 id。 */
const tasks = new Map<MaintenanceTaskId, MaintenanceTask>();

/** 模块级 in-flight 守卫：同名任务进行中不重入（收敛式语义，漏一轮下一轮补上）。 */
const inFlight = new Set<MaintenanceTaskId>();

export const Maintenance = {
    /** 注册（或覆盖）一个任务实现；同 id 覆盖语义供测试注入替身。 */
    register(task: MaintenanceTask): void {
        tasks.set(task.id, task);
    },

    // nm-style: keep-public — bootstrap 启动段装配据此跳过已注册任务（本模块私有 tasks Map 的只读快照，唯一生产消费方在模块外，内联即泄露 Map），测试 5 处契约断言。
    /** 已注册任务 id 快照（只读）：装配段据此跳过已注册任务，重复启动不重复注册。 */
    registeredIds(): readonly MaintenanceTaskId[] {
        return [...tasks.keys()];
    },

    /**
   * 事务提交后 fire-and-forget 安排任务（写入层/锚点删除链的提交后安排点）。
   *
   * 不 await、不抛错（失败吞掉并打日志）；同名任务进行中重复调度直接丢弃。
   * 守卫同步置位，实际执行经宏任务脱离调用方——当前微任务队列（含事务提交与
   * 调用方 await 的后续链）全部排空后才跑。
   */
    schedule(...ids: readonly MaintenanceTaskId[]): void {
        // 连接在调用时刻取（与旧 conn 形参的捕获时机一致，换代后拿到的是当代连接；infra 读登记表条目先例：tdbc/logic/repository-manager.ts）。
        const conn = CoreInternal.get("conn");
        for (const id of ids) {
            if (inFlight.has(id)) {
                continue;
            }
            inFlight.add(id);
            setImmediate(() => {
                void Maintenance.runOne(conn, id)
                    .then(() => {
                        inFlight.delete(id);
                    })
                    .catch((error: unknown) => {
                        inFlight.delete(id);
                        log.warn(`维护任务 ${id} 执行失败（幂等，下次安排/启动重跑）`, { error });
                    });
            });
        }
    },

    /**
   * 直接执行单个任务一轮（手动维护链 / 任务体内的派生安排用）。
   *
   * @returns 任务不存在时为 `null`；否则返回该轮的 done 位（false = 预算内没跑完，
   *   交由下次安排或启动全跑承接——任务幂等，不追第二轮）。
   */
    // nm-style: keep-public — schedule 的执行步 + 测试驱动单任务轮的唯一入口（26 处测试消费），与 runAllAtStartup 成对的调度语义族成员。
    async runOne(conn: TdbcConnection, id: MaintenanceTaskId, options?: { readonly onProgress?: (progress: MaintenanceProgress) => Promise<void> | void }): Promise<{ done: boolean } | null> {
        const task = tasks.get(id);
        if (task == null) {
            return null;
        }
        return await task.run({ conn, batchBudget: DEFAULT_BATCH_BUDGET, onProgress: options?.onProgress });
    },

    /**
   * 启动全跑一遍（bootstrap 事务外段调用）：全部注册任务各执行一次，承接上次
   * 运行途中被中断的工作。单任务失败只记日志不阻断启动（照 BuiltinSkills.seed
   * 先例——种入属可选内容，下次启动幂等重试）。
   */
    // nm-style: keep-public — 与 schedule/runOne 成对的调度语义族成员（启动全跑入口），bootstrap 编排层单点调用是注册表结构使然，不是可内联的薄包装。
    async runAllAtStartup(conn: TdbcConnection): Promise<void> {
        for (const task of tasks.values()) {
            try {
                const result = await task.run({ conn, batchBudget: DEFAULT_BATCH_BUDGET });
                if (!result.done) {
                    log.info(`维护任务 ${task.id} 本轮预算内未跑完（幂等，下次启动续做）`);
                }
            } catch (error) {
                log.warn(`维护任务 ${task.id} 启动执行失败（不阻断启动，下次启动重试）`, { error });
            }
        }
    },
} as const;
