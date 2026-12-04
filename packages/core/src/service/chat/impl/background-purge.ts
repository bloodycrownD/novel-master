/**
 * 后台清理公共流程：项目 purge 与会话 purge 的「队列 / 逐项小事务 / 续清 /
 * 失败不中断 / 末尾双 GC」骨架只写一遍；项目与会话各自「清哪些数据」作为
 * processItem / SessionDataPurge.clear 注册进来，行为与收敛前逐字等价。
 *
 * @module service/chat/impl/background-purge
 */

import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import { ErrorGuards } from "@/errors/guards.js";
import { LogFactory } from "@/infra/log/logger.js";
import { SessionFsServiceFactory, DeferredBlobGc } from "@/service/session-fs/create-session-fs-service.js";
import { SessionKkvServiceFactory } from "@/service/session-kkv/create-session-kkv-service.js";
import { DeferredFileCacheGc } from "@/domain/session-kkv/logic/deferred-file-cache-gc.js";
import { VfsTreeCopy } from "@/domain/vfs/logic/vfs-tree-copy.js";
import { SqliteWorkplaceRepository } from "@/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import { ChatServiceFactory } from "../chat-service-factory.js";

const log = LogFactory.create("background-purge");

/**
 * 会话数据公共五步清（不含 run_state、不含 chat_session 行删除）。必须在事务内调。
 *
 * 行缺失时各项都是按 id 的空操作——项目 purge 连带清「已删未清会话」与异步复制
 * 重做（resumeCopies 步骤 2）都靠它幂等清残留。
 */
export const SessionDataPurge = {
    async clear(tx: TdbcConnection, projectId: string, sessionId: string): Promise<void> {
        const r = ChatServiceFactory.createRepoDeps(tx);
        await r.messages.deleteBySession(sessionId);
        await SessionFsServiceFactory.deleteData(tx, projectId, sessionId);
        await SessionKkvServiceFactory.create(tx).clearSession(sessionId);
        // entry_id 化后会话独立 scope：session:{pid}:{sid}，前缀为"/"
        // 【勿换成 sweepRevisionsUnderScope】：该 scope 的 live ref 已由上面的
        // deleteData 释放（RevisionRefCount.decrementLiveUnderScope），此行时 entry 仍在，
        // 再跑一次 decrement 会对同一批 live head 二次 -1，撞 vfs_revision 的
        // CHECK (ref_count >= 0) 抛 SQLITE_CONSTRAINT_CHECK → 整个事务回滚。
        await VfsTreeCopy.deletePrefix(r.vfs, `session:${projectId}:${sessionId}`, "/");
        // workplace 的会话 scope 键是 session:{sid}，与 VFS 的 session:{pid}:{sid} 不是同一个键。
        await new SqliteWorkplaceRepository(tx).deleteScope(`session:${sessionId}`);
    },
} as const;

/**
 * 后台清理公共流程：队列=listQueue() 按 handled 去重，逐项小事务包在 processItem
 * 里（事务边界由 processItem 自持——项目项内是「每会话一个小事务 + 末事务」），
 * 失败不中断整批（记首个错误继续下一项），每批清完重列队列续清（清理进行中
 * 新标记的项也在这一次清掉），清空后末尾依次调度 blob GC 与文件缓存 GC。
 */
export const BackgroundPurge = {
    async run<T extends { readonly id: string }>(p: { conn: TdbcConnection; label: string; listQueue: () => Promise<readonly T[]>; processItem: (item: T) => Promise<number> }): Promise<Result<number, AppError>> {
        let purged = 0;
        let firstError: AppError | undefined;
        // 本轮处理过的不再重看：末尾复查被跳过的项保留着标记，重看会死循环。
        const handled = new Set<string>();
        let batch = (await p.listQueue()).filter((item) => !handled.has(item.id));
        while (batch.length > 0) {
            for (const item of batch) {
                handled.add(item.id);
                try {
                    purged += await p.processItem(item);
                } catch (error) {
                    firstError ??= ErrorGuards.unwrapTxDomainError(error) ?? new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error });
                    log.warn(`${p.label}清理失败（下次启动重试）`, { error });
                }
            }
            // 清理进行中新标记的项要在这一次里清掉，不等下次启动。
            batch = (await p.listQueue()).filter((item) => !handled.has(item.id));
        }
        // 无条件跑：标记与清理之间被杀的项，其 blob 与缓存 blob 只剩这里能回收。
        await DeferredBlobGc.run(p.conn).catch((error: unknown) => log.warn(`${p.label}清理后的 blob GC 失败`, { error }));
        await DeferredFileCacheGc.run(p.conn).catch((error: unknown) => log.warn(`${p.label}清理后的文件缓存 GC 失败`, { error }));
        return firstError == null ? Result.ok(purged) : Result.err(firstError);
    },
} as const;
