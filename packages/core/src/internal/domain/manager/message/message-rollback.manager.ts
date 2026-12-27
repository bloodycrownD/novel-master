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
import { ErrorMessage } from "@/api/common/i18n/error-message.js";
import { SESSION_KKV_COMPOSER_STATUS_DOMAINS } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import { assert } from "@/api/common/util/assert.js";
import { Path } from "@/api/common/util/path.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { CheckpointPayload } from "@/internal/domain/component/message/checkpoint-payload-codec.js";
import { SessionFilesManager } from "./session-files.manager.js";

/** 回滚到一条消息的事务管理器。 */
export class MessageRollbackManager extends BaseManager {
    protected readonly row = "messageRollbackManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get checkpointRecordRepository() { return this.container.get("checkpointRecordRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsManager() { return this.container.get("vfsManager"); }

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
            // 目标文件树（绝对路径 → 版本号）：消息上有快照就按它填，没有就是空的。
            const workplaceRoot = SessionFilesManager.workplaceRoot(projectId, sessionId);
            const targetTree = new Map<string, string>();
            if (recordHash != null) {
                const foundRecord = await self.checkpointRecordRepository.queryById(recordHash);
                if (!foundRecord.ok) {
                    return Result.err(foundRecord.error);
                }
                const record = foundRecord.value;
                if (record != null) {
                    for (const entry of CheckpointPayload.decode(record.payload)) {
                        // 快照里是相对路径，拼到工作区根下；它来自写入时对真实路径的切片、不含 ..，拼失败说明记录损坏，走不变量断言。
                        const absolutePath = Path.join(workplaceRoot, entry.path);
                        assert(absolutePath.ok, `[invariant] checkpoint payload path escapes workplace root: ${entry.path}`);
                        targetTree.set(absolutePath.value, entry.version);
                    }
                }
            }
            const restored = await self.reconcileVfsPaths(projectId, sessionId, targetTree);
            if (!restored.ok) {
                const detail = ErrorMessage.userOf(restored.error) ?? restored.error.message;
                return Result.err(new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { descriptor: { key: "error.session_fs.vfs_restore_failed", params: { detail } }, sessionId, messageId }));
            }
            return self.deleteFrom(message);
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
            return self.deleteFrom(foundMessage.value);
        });
    }

    /** 删掉这条消息和它后面的；真删到了行就清掉所属会话的输入框状态缓存（它是按当前消息算的）。 */
    private async deleteFrom(message: NovelMasterChatMessage): Promise<Result<void, AppError>> {
        const deleted = await this.messageRepository.deleteByParams({ sessionId: message.sessionId, fromSeq: message.seq });
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        if (deleted.value > 0) {
            for (const domain of SESSION_KKV_COMPOSER_STATUS_DOMAINS) {
                const cleared = await this.container.get("sessionKkvRepository").clearDomain(message.sessionId, domain);
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            }
        }
        return Result.ok(undefined);
    }
    // nm-style: keep-local — 整段文件恢复收成一个结果，调用点才能把任何一步的失败统一换成 RESTORE_FAILED（界面靠它判断能否降级为只删对话）。
    /**
     * 把会话工作区改成快照里的样子：快照里的文件恢复到记下的版本，快照之外多出来的文件和目录删掉。
     * 快照只记文件，目录留不留看它是不是某个要恢复的文件的上级。
     */
    private async reconcileVfsPaths(projectId: string, sessionId: string, targetTree: ReadonlyMap<string, string>): Promise<Result<void, AppError>> {
        const workplaceRoot = SessionFilesManager.workplaceRoot(projectId, sessionId);
        const foundLive = await this.vfsEntryRepository.queryByPrefix(workplaceRoot);
        if (!foundLive.ok) {
            return Result.err(foundLive.error);
        }
        const liveEntries = foundLive.value;
        // 快照里版本号为空的条目表示当时这个文件没有内容，按删除处理。
        const entriesToRestore = [...targetTree].filter(([, version]) => version.length > 0 && version !== "0");
        const removedPaths = new Set([...targetTree].filter(([, version]) => version.length === 0 || version === "0").map(([path]) => path));
        for (const entry of liveEntries) {
            if (entry.entryKind === "file" && !targetTree.has(entry.path)) {
                removedPaths.add(entry.path);
            }
        }
        const neededDirs = new Set<string>([workplaceRoot]);
        for (const [path] of entriesToRestore) {
            const ancestors = Path.ancestorDirectories(path);
            if (!ancestors.ok) {
                return Result.err(ancestors.error);
            }
            for (const dir of ancestors.value) {
                if (Path.hasPrefix(dir, workplaceRoot)) {
                    neededDirs.add(dir);
                }
            }
        }
        for (const entry of liveEntries) {
            if (entry.entryKind === "directory" && entry.path !== workplaceRoot && !neededDirs.has(entry.path)) {
                removedPaths.add(entry.path);
            }
        }
        for (const [path, version] of entriesToRestore) {
            const foundRevision = await this.vfsRevisionRepository.queryByParams({ path, version });
            if (!foundRevision.ok) {
                return Result.err(foundRevision.error);
            }
            const revision = foundRevision.value[0];
            if (revision == null) {
                return Result.err(new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { descriptor: { key: "error.session_fs.restore_revision_missing", params: { logical_path: path, revision_version: version } }, logicalPath: path, revisionVersion: version }));
            }
            // 快照指向的是一条「已删除」的版本：这个文件当时不存在。
            if (revision.status === "deleted") {
                removedPaths.add(path);
                continue;
            }
            const ancestors = Path.ancestorDirectories(path);
            if (!ancestors.ok) {
                return Result.err(ancestors.error);
            }
            for (const dir of ancestors.value.filter((dir) => dir !== "/")) {
                const made = await this.vfsManager.mkdir(dir);
                if (!made.ok && made.error.key !== "VFS_ALREADY_EXISTS") {
                    return Result.err(made.error);
                }
            }
            const restored = await this.vfsVersionManager.reset([{ path, version }], []);
            if (!restored.ok) {
                return Result.err(restored.error);
            }
        }
        if (removedPaths.size > 0) {
            const removed = await this.vfsVersionManager.reset([], [...removedPaths]);
            if (!removed.ok) {
                return Result.err(removed.error);
            }
        }
        return Result.ok(undefined);
    }
}
