/**
 * Message rollback manager.
 *
 * 回滚到锚点消息：事务内解析目标快照、恢复会话工作区、截断尾消息并清理输入框状态缓存。
 *
 * @module domain/manager/message/message-rollback.manager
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
import { RollbackAnchor } from "@/internal/domain/component/message/rollback-anchor-resolver.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { SessionFilesManager } from "./session-files.manager.js";

/** 回滚可选参数。 */
export type RollbackOptions = {
    /** 跳过 VFS reconcile，仅截断 tail 消息与 checkpoint。 */
    readonly skipVfsReconcile?: boolean;
};

/** 空目标快照护栏的文案键。 */
type EmptyTargetKey =
    | "error.session_fs.rollback_undo_send_empty_target.rewind"
    | "error.session_fs.rollback_undo_send_empty_target.undo_send";

/** 锚点上下文：会话所属项目、实际锚点与从点击位置起的消息。 */
type RollbackAnchorContext = {
    readonly projectId: string;
    readonly anchor: NovelMasterChatMessage;
    readonly messagesFromClicked: NovelMasterChatMessage[];
};

/** 事务内执行回滚所需的输入。 */
type RollbackExecution = {
    readonly sessionId: string;
    readonly projectId: string;
    readonly anchorMessageId: string;
    readonly truncateAfterSeq: number;
    readonly messagesFromClicked: readonly NovelMasterChatMessage[];
    readonly targetTree: Map<string, string>;
    readonly hasDirectTargetTree: boolean;
    readonly emptyTargetKey: EmptyTargetKey;
    readonly options?: RollbackOptions;
};

/** 工作区 reconcile 的输入。 */
type VfsReconcileParams = {
    readonly projectId: string;
    readonly sessionId: string;
    readonly targetTree: ReadonlyMap<string, string>;
    readonly hasDirectTargetTree: boolean;
    readonly tailDerivedDeletePaths: ReadonlySet<string>;
};

/** 回滚到锚点消息的事务管理器。 */
export class MessageRollbackManager extends BaseManager {
    protected readonly row = "messageRollbackManager";

    private get messageRepository() { return this.container.get("messageRepository"); }
    private get messageManager() { return this.container.get("messageManager"); }
    private get checkpointRecordRepository() { return this.container.get("checkpointRecordRepository"); }
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    private get vfsManager() { return this.container.get("vfsManager"); }
    private get sessionFilesManager() { return this.container.get("sessionFilesManager"); }

    /**
     * 回滚到助手消息锚点：保留锚点，删除其后消息；工作区恢复到锚点快照，
     * 锚点没有快照时退到它之前最近一条带快照的消息。
     */
    // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async rollbackAssistant(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const loaded = await self.loadAnchorContext(sessionId, anchorMessageId);
            if (!loaded.ok) {
                return Result.err(loaded.error);
            }
            const { projectId, anchor, messagesFromClicked } = loaded.value;
            const own = await self.loadSnapshotTree(projectId, sessionId, anchor.id);
            if (!own.ok) {
                return Result.err(own.error);
            }
            const target = own.value != null ? own : await self.loadSnapshotTreeAtOrBefore(projectId, sessionId, anchor.seq);
            if (!target.ok) {
                return Result.err(target.error);
            }
            return self.applyRollback({
                sessionId,
                projectId,
                anchorMessageId,
                truncateAfterSeq: anchor.seq,
                messagesFromClicked,
                targetTree: target.value ?? new Map<string, string>(),
                hasDirectTargetTree: own.value != null,
                emptyTargetKey: "error.session_fs.rollback_undo_send_empty_target.rewind",
                options,
            });
        });
    }

    /**
     * 回滚到用户消息锚点：删除锚点及其回复；工作区恢复到锚点之前最近一条带快照的消息，
     * 找不到时才用锚点自己的快照。
     */
    // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async rollbackUser(sessionId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const loaded = await self.loadAnchorContext(sessionId, anchorMessageId);
            if (!loaded.ok) {
                return Result.err(loaded.error);
            }
            const { projectId, anchor, messagesFromClicked } = loaded.value;
            const prior = await self.loadSnapshotTreeAtOrBefore(projectId, sessionId, anchor.seq - 1);
            if (!prior.ok) {
                return Result.err(prior.error);
            }
            const target = prior.value != null && prior.value.size > 0 ? prior : await self.loadSnapshotTree(projectId, sessionId, anchor.id);
            if (!target.ok) {
                return Result.err(target.error);
            }
            return self.applyRollback({
                sessionId,
                projectId,
                anchorMessageId,
                truncateAfterSeq: anchor.seq - 1,
                messagesFromClicked,
                targetTree: target.value ?? new Map<string, string>(),
                hasDirectTargetTree: true,
                emptyTargetKey: "error.session_fs.rollback_undo_send_empty_target.undo_send",
                options,
            });
        });
    }

    private async loadAnchorContext(sessionId: string, anchorMessageId: string): Promise<Result<RollbackAnchorContext, AppError>> {
        const clickedResult = await this.messageRepository.queryById(anchorMessageId);
        if (!clickedResult.ok) {
            return Result.err(clickedResult.error);
        }
        const clicked = clickedResult.value;
        if (clicked == null) {
            const descriptor = { key: "error.session_fs.rollback_message_not_found", params: { message_id: anchorMessageId } } as const;
            return Result.err(new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { descriptor, messageId: anchorMessageId }));
        }
        if (clicked.sessionId !== sessionId) {
            const descriptor = { key: "error.session_fs.rollback_message_session_mismatch", params: { message_id: anchorMessageId } } as const;
            return Result.err(new AppError("SESSION_FS_ROLLBACK_MESSAGE_SESSION_MISMATCH", { descriptor, messageId: anchorMessageId, sessionId }));
        }
        const sessionResult = await this.container.get("sessionRepository").queryById(sessionId);
        if (!sessionResult.ok) {
            return Result.err(sessionResult.error);
        }
        if (sessionResult.value == null) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        const messagesRead = await this.messageManager.queryByParams({ sessionId, fromSeq: clicked.seq });
        if (!messagesRead.ok) {
            return Result.err(messagesRead.error);
        }
        const messagesFromClicked = messagesRead.value;
        return Result.ok({
            projectId: sessionResult.value.projectId,
            anchor: RollbackAnchor.resolve(messagesFromClicked, anchorMessageId) ?? clicked,
            messagesFromClicked,
        });
    }

    private async applyRollback(execution: RollbackExecution): Promise<Result<void, AppError>> {
        const { sessionId, projectId, anchorMessageId, truncateAfterSeq, messagesFromClicked, targetTree, hasDirectTargetTree, emptyTargetKey, options } = execution;
        if (!options?.skipVfsReconcile) {
            if (targetTree.size === 0) {
                const liveHeads = await this.sessionFilesManager.listHeads(projectId, sessionId);
                if (!liveHeads.ok) {
                    return Result.err(liveHeads.error);
                }
                if (liveHeads.value.length > 0) {
                    return Result.err(new AppError("SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET", { descriptor: { key: emptyTargetKey }, sessionId, messageId: anchorMessageId }));
                }
            }
            const tailMessages = messagesFromClicked.filter((message) => message.seq > truncateAfterSeq);
            const hashes = [...new Set(tailMessages.map((message) => message.checkpointRecordHash).filter((hash): hash is string => hash != null))];
            const tailDerivedDeletePaths = new Set<string>();
            if (hashes.length > 0) {
                const records = await this.checkpointRecordRepository.queryRecordsByParams({ recordHashes: hashes });
                if (!records.ok) {
                    return Result.err(records.error);
                }
                for (const row of records.value) {
                    for (const entry of CheckpointPayload.decode(row.payload)) {
                        const logicalPath = SessionFilesManager.workplacePath(projectId, sessionId, entry.path);
                        if (!targetTree.has(logicalPath)) {
                            tailDerivedDeletePaths.add(logicalPath);
                        }
                    }
                }
            }
            try {
                await this.reconcileVfsPaths({ projectId, sessionId, targetTree, hasDirectTargetTree, tailDerivedDeletePaths });
            } catch (cause) {
                const detail = ErrorMessage.userOf(cause) ?? (isSessionFsError(cause) || isVfsError(cause) || cause instanceof Error ? cause.message : String(cause));
                return Result.err(new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { descriptor: { key: "error.session_fs.vfs_restore_failed", params: { detail } }, sessionId, messageId: anchorMessageId }));
            }
        }
        const deleted = await this.messageRepository.deleteByParams({ sessionId, afterSeq: truncateAfterSeq });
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
    private async reconcileVfsPaths(params: VfsReconcileParams): Promise<void> {
        const { projectId, sessionId, targetTree, hasDirectTargetTree, tailDerivedDeletePaths } = params;
        const workplaceRoot = SessionFilesManager.workplaceRoot(projectId, sessionId);
        const liveEntries = TdbcTransaction.unwrapOrRollback(await this.vfsEntryRepository.queryByPrefix(workplaceRoot));
        const liveFiles = liveEntries.filter((entry) => entry.entryKind === "file");
        const entriesToRestore = [...targetTree].filter(([, version]) => version.length > 0 && version !== "0").map(([path, version]) => ({ path, version }));
        const removedPaths = new Set([...targetTree].filter(([, version]) => version.length === 0 || version === "0").map(([path]) => path));
        if (hasDirectTargetTree) {
            for (const entry of liveFiles) {
                if (!targetTree.has(entry.path)) {
                    removedPaths.add(entry.path);
                }
            }
            for (const logicalPath of tailDerivedDeletePaths) {
                if (!targetTree.has(logicalPath)) {
                    removedPaths.add(logicalPath);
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

    /** 不超过 fromSeq 的最近一条带快照的消息的文件树；之前没有带快照的消息返回 null。 */
    private async loadSnapshotTreeAtOrBefore(projectId: string, sessionId: string, fromSeq: number): Promise<Result<Map<string, string> | null, AppError>> {
        const messageId = await this.messageRepository.queryCheckpointMessageIdAtOrBefore(sessionId, fromSeq);
        if (!messageId.ok) {
            return Result.err(messageId.error);
        }
        if (messageId.value == null) {
            return Result.ok(null);
        }
        return this.loadSnapshotTree(projectId, sessionId, messageId.value);
    }

    /** 一条消息的快照文件树（绝对路径 → 版本号）；这条消息没有快照返回 null。 */
    private async loadSnapshotTree(projectId: string, sessionId: string, messageId: string): Promise<Result<Map<string, string> | null, AppError>> {
        const messages = await this.messageRepository.queryByParams({ sessionId, ids: [messageId] });
        if (!messages.ok) {
            return Result.err(messages.error);
        }
        const recordHash = messages.value[0]?.checkpointRecordHash;
        if (recordHash != null) {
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
        return Result.ok(null);
    }
}
