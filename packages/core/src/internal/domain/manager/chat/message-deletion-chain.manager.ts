/**
 * 消息删除链（message.service 的 delete / truncateAfter 清空分支事务体收口），
 * 与 tail 截断（`TruncateTail`）同族：删除即清 backfill 游标 + 删检查点锚点，
 * 版本行回收交删锚点链提交后的清理安排（变更点 24）。
 *
 * **已在事务内**的业务体：失败靠抛错驱动整体回滚；事务回调内必须用回调传入的
 * tx 现造仓储——外层根连接在事务持有连接互斥锁期间不可用（tdbc 驱动 mutex
 * 语义），那是死锁不是报错。
 *
 * @module domain/manager/chat/message-deletion-chain
 */

import { AppError } from "@/internal/errors/app-error.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SESSION_KKV_DOMAIN_BACKFILL_CURSOR } from "@/internal/domain/model/session-kkv/session-kkv-domains.js";

export const MessageDeletionChain = {
    /**
     * 单条删除（**已在事务内**）：删行 + 清 backfill 游标 + 删锚点。
     *
     * 发生删除即清 backfill 游标：消息删除改变计数口径（count < 游标或圈段
     * 位移），残留会让下次 backfill 判定错位——清掉走保守全量自愈。
     * 变更点 24：单条删除链 = 删锚点 + 提交后安排清理——事务内不再做任何
     * revision 行删除，被删锚点释放的版本交清理任务。
     */
    async deleteInTransaction(tx: TdbcConnection, params: { readonly sessionId: string; readonly messageId: string }): Promise<void> {
        const messages = new SqliteMessageRepository(tx);
        const checkpoints = new SqliteMessageCheckpointRepository(tx);
        const { sessionId, messageId } = params;
        const deleted = await messages.delete(messageId);
        if (!deleted) {
            // nm-throw: keep — deleteInTransaction 的契约是「已在事务内」，消息不存在即抛错整体回滚；事务回调通道没有 Result 形态可改
            throw new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId });
        }
        await new SqliteSessionKkvRepository(tx).clearDomain(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR);
        await checkpoints.deleteCheckpointsForMessages(sessionId, [messageId]);
    },

    /**
     * 清空整 session 的消息与锚点（**已在事务内**；truncateAfter 的 anchor=null 分支）。
     *
     * 窄投影读口（1 列 id）替掉 21 列全量读，且**移进写事务**——旧形态
     * 读在事务外，读到 id 集合之后新 append 的消息会被 deleteBySession 删掉、
     * 但它的 checkpoint 不在 ids 里 ⇒ 孤儿 checkpoint。产出的 ids 就是要删的
     * 写集合，按「产出写集合的读必须留在事务内」处理。
     */
    async clearSessionInTransaction(tx: TdbcConnection, sessionId: string): Promise<void> {
        const messages = new SqliteMessageRepository(tx);
        const checkpoints = new SqliteMessageCheckpointRepository(tx);
        const ids = await messages.listIdsBySession(sessionId);
        if (ids.length > 0) {
            // 发生删除即清 backfill 游标（清空重聊场景 seq 全量复用，防线同 delete）。
            await new SqliteSessionKkvRepository(tx).clearDomain(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR);
            await checkpoints.deleteCheckpointsForMessages(sessionId, ids);
        }
        await messages.deleteBySession(sessionId);
    },
} as const;
