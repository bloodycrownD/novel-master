/**
 * 消息删除链（message.service 的 delete 事务体收口），
 * 与 tail 截断（`TruncateTail`）同族：删除即删检查点锚点，
 * 版本行回收交删锚点链提交后的清理安排。
 *
 * 继承 BaseManager、登记事务范围行：方法签名不带事务参数，依赖经 this.container 取——
 * 事务内实例拿到的仓储绑在事务连接上。
 *
 * @module domain/manager/chat/message-deletion-chain
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SqliteMessageRepository } from "@/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";

export class MessageDeletionChain extends BaseManager {
    protected readonly row = "messageDeletionChain";

    /**
     * 单条删除：删行 + 删锚点。
     *
     * 事务内实例直接执行方法体，事务外实例开事务后执行；失败返回 Result 整体回滚。
     */
    // nm-style: keep-public — 消息删除链由 message.manager 在事务回调内经登记行调用，保留在管理器层。
    async delete(params: { readonly sessionId: string; readonly messageId: string }): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const repositories = self.container.get("repositoryManager");
            const messages = repositories.get(SqliteMessageRepository);
            const checkpoints = repositories.get(SqliteMessageCheckpointRepository);
            const { sessionId, messageId } = params;
            const deleted = await messages.delete(messageId);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            if (deleted.value) {
                const checkpointsDeleted = await checkpoints.deleteCheckpointsForMessages(sessionId, [messageId]);
                if (!checkpointsDeleted.ok) {
                    return Result.err(checkpointsDeleted.error);
                }
                return Result.ok(undefined);
            }
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, messageId }));
        });
    }
}
