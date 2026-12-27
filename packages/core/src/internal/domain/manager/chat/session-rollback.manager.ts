/**
 * 会话回滚编排：读消息 → 检查点回滚/截断 → 快照回退后清文件缓存 → 草稿重置。
 *
 * 消息与工作区的回滚本体在 messageCheckpointManager（事务内）；文件缓存清空与
 * 草稿重置发生在事务提交之后，文件缓存清不掉只告警不伪装成回滚失败（与压缩侧
 * best-effort 同口径），草稿重置失败沿 `Result.err` 返回。truncateFrom 只删对话
 * 不动文件，不清文件缓存；rollbackTo 在快照真的回退了文件（snapshotVersion 非
 * null）时清。回滚失败时草稿与文件缓存都不动。
 *
 * @module domain/manager/chat/session-rollback.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

const log = LogFactory.create("chat.session-rollback");

export class SessionRollbackManager extends BaseManager {
    protected readonly row = "sessionRollbackManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    private get messageCheckpointManager() { return this.container.get("messageCheckpointManager"); }
    private get fileCacheRepository() { return this.container.get("fileCacheRepository"); }
    private get composerDraftManager() { return this.container.get("composerDraftManager"); }

    /** 回滚到一条消息：工作区退回它的快照、删掉它和后面的全部消息，再按撤销发送规则重置草稿。 */
    async rollbackTo(messageId: string): Promise<Result<void, AppError>> {
        const anchor = await this.readMessage(messageId);
        if (!anchor.ok) {
            return Result.err(anchor.error);
        }
        const message = anchor.value;
        const rolled = await this.messageCheckpointManager.rollbackTo(messageId);
        if (!rolled.ok) {
            return Result.err(rolled.error);
        }
        // 快照为 null = 文件没被回退（消息在拍快照前发出），缓存仍然是对的，不清；
        // 空串 = 拍快照时工作区为空，文件被清空，缓存照清。
        if (message.snapshotVersion != null) {
            const cleared = await this.fileCacheRepository.clear(message.sessionId);
            if (!cleared.ok) {
                log.warn("回滚提交后清 file_cache 失败（缓存多读一次盘，不影响回滚结果）", { sessionId: message.sessionId, detail: cleared.error.message });
            }
        }
        return this.composerDraftManager.resetAfterRollback(message.sessionId, message);
    }

    /** 只删对话：删掉这条消息和它后面的全部消息（文件不动），再按撤销发送规则重置草稿。 */
    async truncateFrom(messageId: string): Promise<Result<void, AppError>> {
        const anchor = await this.readMessage(messageId);
        if (!anchor.ok) {
            return Result.err(anchor.error);
        }
        const message = anchor.value;
        const truncated = await this.messageCheckpointManager.truncateFrom(messageId);
        if (!truncated.ok) {
            return Result.err(truncated.error);
        }
        return this.composerDraftManager.resetAfterRollback(message.sessionId, message);
    }

    /** 锚点消息要在它被删之前读出来（附件解析成批注、快照判断都靠它）。 */
    private async readMessage(messageId: string) {
        const found = await this.messageRepository.queryById(messageId);
        return found.ensure((message) => message != null, new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { descriptor: { key: "error.session_fs.rollback_message_not_found", params: { message_id: messageId } } as const, messageId }));
    }
}
