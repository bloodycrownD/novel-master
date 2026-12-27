/**
 * Message checkpoint manager.
 *
 * @module domain/manager/message/message-checkpoint.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { assert } from "@/api/common/util/assert.js";
import { SESSION_KKV_COMPOSER_STATUS_DOMAINS } from "@/api/model/session-kkv/session-kkv-domains.js";
import { Path } from "@/api/common/util/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * 记快照与回滚到快照。
 */
export class MessageCheckpointManager extends BaseManager {
    protected readonly row = "messageCheckpointManager";

    private get messageManager() { return this.container.get("messageManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get messageRepository() { return this.container.get("messageRepository"); }

    /** 给会话工作区的文件记版本，并把这一刻的样子记成快照挂到消息上。 */
    // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async capture(sessionId: string, projectId: string, messageId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const root = VfsRoots.sessionWorkplace(projectId, sessionId);
            const heads = await self.vfsEntryRepository.queryByPrefix(root, "file");
            if (!heads.ok) {
                return Result.err(heads.error);
            }
            // 智能体写文件不记版本，这里补录；内容没变的文件复用已有版本号。
            const recorded = await self.vfsVersionManager.record(heads.value.map((head) => head.path), "agent", "valid");
            if (!recorded.ok) {
                return Result.err(recorded.error);
            }
            // 截断点取根下全部版本的最大值（含删除版本）：比它新的都是这份快照之后才产生的。
            const maxVersion = await self.vfsRevisionRepository.queryMaxVersionInRange({ rootPath: root, rangeEnd: Path.subtreeRangeEnd(root) });
            if (!maxVersion.ok) {
                return Result.err(maxVersion.error);
            }
            const updated = await self.messageManager.updateByParams(sessionId, messageId, { snapshotVersion: maxVersion.value ?? "" });
            if (!updated.ok) {
                return Result.err(updated.error);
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
            const snapshotVersion = message.snapshotVersion;
            // 回到这条消息的快照：删掉快照之后产生的版本，文件跟着退回去；没有快照（null/undefined）就不动文件，空串表示拍快照时没有版本。
            if (snapshotVersion != null) {
                const rewound = await self.vfsVersionManager.rewindTo(VfsRoots.sessionWorkplace(projectId, sessionId), snapshotVersion);
                if (!rewound.ok) {
                    return Result.err(new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { sessionId, messageId, cause: rewound.error }));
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
}
