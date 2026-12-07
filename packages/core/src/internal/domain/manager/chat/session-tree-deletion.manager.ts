/**
 * 会话整树软删（session.service.delete 的事务体收口）。
 *
 * **已在事务内**的业务体：事务内守卫（存在性 + 整树无生成中）通过后整树标记；
 * 数据清理由 maintenance 的 purge-deleted 任务后台完成。事务回调内必须用回调
 * 传入的 tx 现造仓储——外层根连接在事务持有连接互斥锁期间不可用（tdbc 驱动
 * mutex 语义），那是死锁不是报错。
 *
 * @module domain/manager/chat/session-tree-deletion
 */

import { AppError } from "@/internal/errors/app-error.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { SessionRepository } from "@/internal/domain/repo/chat/port/session.port.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";

/** 会话与其全部子孙的 id（不过滤已标记行）：软删标记与 run_state 清理都按这棵树执行。 */
async function collectSubtreeIds(sessions: SessionRepository, roots: readonly string[]): Promise<string[]> {
    const all: string[] = [];
    const queue = [...roots];
    while (queue.length > 0) {
        const id = queue.shift()!;
        all.push(id);
        for (const child of await sessions.listAllByParentSession(id)) {
            queue.push(child.id);
        }
    }
    return all;
}

export const SessionTreeDeletion = {
    /**
     * 整批成功或整批失败：任一 id 不存在 / 已标记，或树内任一会话仍处于
     * starting/running，抛错整体回滚，一个会话都不标记。
     */
    async deleteTrees(tx: TdbcConnection, unique: readonly string[]): Promise<void> {
        const sessions = new SqliteSessionRepository(tx);
        const alive = await sessions.countAlive(unique);
        if (alive !== unique.length) {
            // nm-throw: keep — deleteTrees 的契约是「已在事务内」，会话不存在/已标记即抛错整体回滚；事务回调通道没有 Result 形态可改
            throw new AppError("CHAT_NOT_FOUND", { detail: `session not found or already deleted: ${unique.join(",")}`, kind: "session", id: unique.join(",") });
        }
        // 整树展开（不过滤已删行）后一次计数判忙碌；命中再逐树定位第一个生成中（starting/running）的会话 id。
        const treeIds = await collectSubtreeIds(sessions, unique);
        const runStates = new SqliteSessionRunStateRepository(tx);
        if (await runStates.countActiveBySessionIds(treeIds) > 0) {
            let busyId: string | undefined;
            for (const root of unique) {
                for (const id of await collectSubtreeIds(sessions, [root])) {
                    const state = await runStates.get(id);
                    if (state != null && (state.status === "starting" || state.status === "running")) {
                        busyId = id;
                        break;
                    }
                }
                if (busyId != null) break;
            }
            if (busyId == null) {
                // nm-throw: keep — 事务内失败必须抛错驱动回滚：计数>0 却定位不到生成中的会话，是读与计数之间行被并发改写的不变量破坏；静默放行会误删生成中的会话
                throw new AppError("INFRA_UNEXPECTED_ERROR", { detail: "countActiveBySessionIds > 0 but no starting/running session found" });
            }
            // nm-throw: keep — 仍有生成中会话即抛错整体回滚（SESSION_BUSY 是调用方要透给 UI 的业务态）；事务回调通道没有 Result 形态可改
            throw new AppError("SESSION_BUSY", { detail: `session still generating: ${busyId}`, id: busyId });
        }
        await sessions.markDeleted(treeIds, Date.now());
        // 留着 settled 行会在重启水合时生成幽灵 interrupted 单元（项目 delete 同款）。
        for (const id of treeIds) await runStates.deleteBySession(id);
    },
} as const;
