/**
 * 消息删除链（message.service 的 delete 事务体收口），
 * 与 tail 截断（`TruncateTail`）同族：删除即清 backfill 游标 + 删检查点锚点，
 * 版本行回收交删锚点链提交后的清理安排。
 *
 * **已在事务内**的业务体：失败靠抛错驱动整体回滚；事务回调内必须用回调传入的
 * tx 取件（tx.get）——外层 this.repos.get 在事务持有连接互斥锁期间不可用
 *（tdbc 驱动 mutex 语义），那是死锁不是报错。
 *
 * @module domain/manager/chat/message-deletion-chain
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SESSION_KKV_DOMAIN_BACKFILL_CURSOR } from "@/api/model/session-kkv/session-kkv-domains.js";

export class MessageDeletionChain {
    /**
     * 单条删除（**已在事务内**）：删行 + 清 backfill 游标 + 删锚点。
     *
     * 发生删除即清 backfill 游标：消息删除改变计数口径（count < 游标或圈段
     * 位移），残留会让下次 backfill 判定错位——清掉走保守全量自愈。
     * 单条删除链 = 删锚点 + 提交后安排清理——事务内不再做任何
     * revision 行删除，被删锚点释放的版本交清理任务。
     */
    @Transactional
    async deleteInTransaction(tx: TxRepositories, params: { readonly sessionId: string; readonly messageId: string }): Promise<void> {
        const messages = tx.get(SqliteMessageRepository);
        const checkpoints = tx.get(SqliteMessageCheckpointRepository);
        const { sessionId, messageId } = params;
        const deleted = await messages.delete(messageId);
        if (!deleted) {
            // nm-throw: keep — deleteInTransaction 的契约是「已在事务内」，消息不存在即抛错整体回滚；事务回调通道没有 Result 形态可改
            throw new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId });
        }
        await tx.get(SqliteSessionKkvRepository).clearDomain(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR);
        await checkpoints.deleteCheckpointsForMessages(sessionId, [messageId]);
    }
}
