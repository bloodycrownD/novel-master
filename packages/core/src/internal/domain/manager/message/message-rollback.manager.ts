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
import { isSessionFsError, isVfsError } from "@/internal/domain/component/common/error-domain-guards.js";
import { CheckpointPayload } from "@/internal/domain/component/message/checkpoint-payload-codec.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { SessionFilesManager } from "./session-files.manager.js";

/** 回滚到一条消息的事务管理器。 */
export class MessageRollbackManager extends BaseManager {
    protected readonly row = "messageRollbackManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    private get checkpointRecordRepository() { return this.container.get("checkpointRecordRepository"); }
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    private get vfsManager() { return this.container.get("vfsManager"); }
    private get sessionFilesManager() { return this.container.get("sessionFilesManager"); }

    /**
     * 回滚到一条消息：工作区恢复到这条消息出现前的样子（它的快照），再删掉这条消息和它后面的全部消息。
     */
    // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async rollbackTo(sessionId: string, messageId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const loaded = await self.loadAnchor(sessionId, messageId);
            if (!loaded.ok) {
                return Result.err(loaded.error);
            }
            const { projectId, anchor } = loaded.value;
            const recordHash = anchor.checkpointRecordHash;
            const snapshot = recordHash == null ? Result.ok(new Map<string, string>()) : await self.snapshotTreeOf(projectId, sessionId, recordHash);
            if (!snapshot.ok) {
                return Result.err(snapshot.error);
            }
            const targetTree = snapshot.value;
            // 快照是空的却要清空一个有文件的工作区，多半是快照丢了，拒绝执行。
            if (targetTree.size === 0) {
                const liveHeads = await self.sessionFilesManager.listHeads(projectId, sessionId);
                if (!liveHeads.ok) {
                    return Result.err(liveHeads.error);
                }
                if (liveHeads.value.length > 0) {
                    return Result.err(new AppError("SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET", { descriptor: { key: "error.session_fs.rollback_undo_send_empty_target" }, sessionId, messageId }));
                }
            }
            try {
                await self.reconcileVfsPaths({ projectId, sessionId, targetTree });
            } catch (cause) {
                const detail = ErrorMessage.userOf(cause) ?? (isSessionFsError(cause) || isVfsError(cause) || cause instanceof Error ? cause.message : String(cause));
                return Result.err(new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { descriptor: { key: "error.session_fs.vfs_restore_failed", params: { detail } }, sessionId, messageId }));
            }
            return self.deleteFrom(sessionId, anchor);
        });
    }

    /**
     * 只删对话：删掉这条消息和它后面的全部消息，工作区文件不动。
     */
    // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async truncateFrom(sessionId: string, messageId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const loaded = await self.loadAnchor(sessionId, messageId);
            if (!loaded.ok) {
                return Result.err(loaded.error);
            }
            return self.deleteFrom(sessionId, loaded.value.anchor);
        });
    }

    /** 读锚点消息（存在、属于该会话）和它所在的会话。 */
    private async loadAnchor(sessionId: string, messageId: string): Promise<Result<{ readonly anchor: NovelMasterChatMessage; readonly projectId: string }, AppError>> {
        const found = await this.messageRepository.queryById(messageId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const anchor = found.value;
        if (anchor == null) {
            const descriptor = { key: "error.session_fs.rollback_message_not_found", params: { message_id: messageId } } as const;
            return Result.err(new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { descriptor, messageId }));
        }
        if (anchor.sessionId !== sessionId) {
            const descriptor = { key: "error.session_fs.rollback_message_session_mismatch", params: { message_id: messageId } } as const;
            return Result.err(new AppError("SESSION_FS_ROLLBACK_MESSAGE_SESSION_MISMATCH", { descriptor, messageId, sessionId }));
        }
        const foundSession = await this.container.get("sessionRepository").queryById(sessionId);
        if (!foundSession.ok) {
            return Result.err(foundSession.error);
        }
        if (foundSession.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        return Result.ok({ anchor, projectId: foundSession.value.projectId });
    }

    /** 删掉锚点及其后的消息；真删到了行就清掉这个会话的输入框状态缓存（它是按当前消息算的）。 */
    private async deleteFrom(sessionId: string, anchor: NovelMasterChatMessage): Promise<Result<void, AppError>> {
        const deleted = await this.messageRepository.deleteByParams({ sessionId, fromSeq: anchor.seq });
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        if (deleted.value > 0) {
            for (const domain of SESSION_KKV_COMPOSER_STATUS_DOMAINS) {
                const cleared = await this.container.get("sessionKkvRepository").clearDomain(sessionId, domain);
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            }
        }
        return Result.ok(undefined);
    }

    // nm-style: keep-local — 事务内独立 IO 管线（live 快照 + 先删后恢复的顺序不变量）。
    private async reconcileVfsPaths(params: { readonly projectId: string; readonly sessionId: string; readonly targetTree: ReadonlyMap<string, string> }): Promise<void> {
        const { projectId, sessionId, targetTree } = params;
        const workplaceRoot = SessionFilesManager.workplaceRoot(projectId, sessionId);
        const liveEntries = TdbcTransaction.unwrapOrRollback(await this.vfsEntryRepository.queryByPrefix(workplaceRoot));
        const liveFiles = liveEntries.filter((entry) => entry.entryKind === "file");
        const entriesToRestore = [...targetTree].filter(([, version]) => version.length > 0 && version !== "0").map(([path, version]) => ({ path, version }));
        const removedPaths = new Set([...targetTree].filter(([, version]) => version.length === 0 || version === "0").map(([path]) => path));
        for (const entry of liveFiles) {
            if (!targetTree.has(entry.path)) {
                removedPaths.add(entry.path);
            }
        }
        const neededDirs = new Set<string>([workplaceRoot]);
        for (const item of entriesToRestore) {
            for (const dir of TdbcTransaction.unwrapOrRollback(Path.ancestorDirectories(item.path))) {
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
        for (const item of entriesToRestore) {
            TdbcTransaction.unwrapOrRollback(await this.restoreToRevision(item.path, item.version));
        }
        if (removedPaths.size > 0) {
            TdbcTransaction.unwrapOrRollback(await this.vfsVersionManager.reset([], [...removedPaths]));
        }
    }

    // nm-style: keep-local — 事务内单路径恢复管线（版本行校验、父目录链补齐、vfs 服务原子语义）。
    private async restoreToRevision(logicalPath: string, version: string): Promise<Result<void, AppError>> {
        const target = await this.vfsRevisionRepository.queryByParams({ path: logicalPath, version });
        if (!target.ok) {
            return Result.err(target.error);
        }
        const targetRow = target.value[0] ?? null;
        if (targetRow == null) {
            return Result.err(new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { descriptor: { key: "error.session_fs.restore_revision_missing", params: { logical_path: logicalPath, revision_version: version } }, logicalPath, revisionVersion: version }));
        }
        if (targetRow.status === "deleted") {
            return this.vfsVersionManager.reset([], [logicalPath]);
        }
        const ancestors = Path.ancestorDirectories(logicalPath);
        if (!ancestors.ok) {
            return Result.err(ancestors.error);
        }
        for (const dir of ancestors.value.filter((dir) => dir !== "/")) {
            const made = await this.vfsManager.mkdir(dir);
            if (!made.ok && made.error.key !== "VFS_ALREADY_EXISTS") {
                return Result.err(made.error);
            }
        }
        return this.vfsVersionManager.reset([{ path: logicalPath, version }], []);
    }

    /** 一份快照的文件树（绝对路径 → 版本号）。 */
    private async snapshotTreeOf(projectId: string, sessionId: string, recordHash: string): Promise<Result<Map<string, string>, AppError>> {
        const records = await this.checkpointRecordRepository.queryRecordsByParams({ recordHashes: [recordHash] });
        if (!records.ok) {
            return Result.err(records.error);
        }
        // 记录行与消息行指针同事务写入，有指针无记录说明库外改动，走不变量断言。
        assert(records.value.length === 1, `checkpoint_record 缺失消息行指针引用的行: ${recordHash}`);
        const tree = new Map<string, string>();
        for (const entry of CheckpointPayload.decode(records.value[0]!.payload)) {
            tree.set(SessionFilesManager.workplacePath(projectId, sessionId, entry.path), entry.version);
        }
        return Result.ok(tree);
    }
}
