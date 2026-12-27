/**
 * Message rollback manager.
 *
 * 回滚到一条消息：事务内把会话工作区恢复到这条消息的快照，再删掉这条消息和它后面的全部消息，
 * 并清理输入框状态缓存。
 *
 * @module domain/manager/message/message-rollback
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SESSION_KKV_COMPOSER_STATUS_DOMAINS } from "@/api/model/session-kkv/session-kkv-domains.js";
import { assert } from "@/api/common/util/assert.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SessionFilesManager } from "./session-files.manager.js";

/** 回滚到一条消息的事务管理器。 */
export class MessageRollbackManager extends BaseManager {
    protected readonly row = "messageRollbackManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get checkpointRecordRepository() { return this.container.get("checkpointRecordRepository"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    private get messageManager() { return this.container.get("messageManager"); }

    /**
     * 回滚到一条消息：工作区恢复到这条消息出现前的样子（它的快照），再删掉这条消息和它后面的全部消息。
     */
    // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async rollbackTo(messageId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.messageRepository.queryById(messageId);
            const foundMessage = found.ensure((message) => message != null, new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { descriptor: { key: "error.session_fs.rollback_message_not_found", params: { message_id: messageId } } as const, messageId }));
            if (!foundMessage.ok) {
                return Result.err(foundMessage.error);
            }
            const message = foundMessage.value;
            const { sessionId } = message;
            const foundSession = await self.container.get("sessionRepository").queryById(sessionId);
            if (!foundSession.ok) {
                return Result.err(foundSession.error);
            }
            // 消息在而会话不在是库被改坏了，走不变量断言。
            assert(foundSession.value != null, `chat_session 缺失消息所属的会话: ${sessionId}`);
            const projectId = foundSession.value.projectId;
            const recordHash = message.checkpointRecordHash;
            // 回到这条消息的快照：删掉快照之后产生的版本，文件跟着退回去。消息没有快照、或记录已不在，就不动文件。
            if (recordHash != null) {
                const foundRecord = await self.checkpointRecordRepository.queryById(recordHash);
                if (!foundRecord.ok) {
                    return Result.err(foundRecord.error);
                }
                const record = foundRecord.value;
                if (record != null) {
                    const rewound = await self.vfsVersionManager.rewindTo(SessionFilesManager.workplaceRoot(projectId, sessionId), record.snapshotVersion);
                    if (!rewound.ok) {
                        return Result.err(new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { sessionId, messageId, cause: rewound.error }));
                    }
                }
            }
            const deleted = await self.messageManager.deleteFrom(sessionId, message.seq);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            // 真删到了行就清掉会话的输入框状态缓存（它是按当前消息算的）。
            if (deleted.value > 0) {
                for (const domain of SESSION_KKV_COMPOSER_STATUS_DOMAINS) {
                    const cleared = await self.container.get("sessionKkvRepository").clearDomain(sessionId, domain);
                    if (!cleared.ok) {
                        return Result.err(cleared.error);
                    }
                }
            }
            return Result.ok(undefined);
        });
    }

    /**
     * 只删对话：删掉这条消息和它后面的全部消息，工作区文件不动。
     */
    // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async truncateFrom(messageId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.messageRepository.queryById(messageId);
            const foundMessage = found.ensure((message) => message != null, new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { descriptor: { key: "error.session_fs.rollback_message_not_found", params: { message_id: messageId } } as const, messageId }));
            if (!foundMessage.ok) {
                return Result.err(foundMessage.error);
            }
            const { sessionId, seq } = foundMessage.value;
            const deleted = await self.messageManager.deleteFrom(sessionId, seq);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            // 真删到了行就清掉会话的输入框状态缓存（它是按当前消息算的）。
            if (deleted.value > 0) {
                for (const domain of SESSION_KKV_COMPOSER_STATUS_DOMAINS) {
                    const cleared = await self.container.get("sessionKkvRepository").clearDomain(sessionId, domain);
                    if (!cleared.ok) {
                        return Result.err(cleared.error);
                    }
                }
            }
            return Result.ok(undefined);
        });
    }
}
