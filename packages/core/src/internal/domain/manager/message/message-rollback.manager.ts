/**
 * Message rollback manager.
 *
 * 回滚状态机：plan 解析、乐观锁重试、事务内 VFS reconcile、tail 截断。
 *
 * @module domain/manager/message/message-rollback.manager
 */

import type { RollbackMode } from "@/api/model/message/rollback-mode.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ErrorMessage } from "@/api/common/i18n/error-message.js";
import { assert } from "@/api/common/util/assert.js";
import { Path } from "@/api/common/util/path.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { ChatMessageClassifier } from "@/internal/domain/component/message/chat-message.classifier.js";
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

/**
 * 回滚链分段打点探针。
 *
 * core 是跨端包没有 `__DEV__` 全局，门控由注入方负责；未注入时恒 no-op。
 */
export type RollbackProbe = (
    label: string,
    detail?: Record<string, number | string>
) => void;

/** 回滚计划：模式、tail、删候选、目标树与双重乐观锁快照。 */
type RollbackPlan = {
    mode: RollbackMode;
    truncateAfterSeq: number;
    /** afterSeq 之后的消息 id 序列，事务内重读逐 id 比对。 */
    tailMessageIds: string[];
    /** 锚点自身记录树是否存在；空目标树护栏与删集合都依赖它。 */
    hasDirectTargetTree: boolean;
    tailDerivedDeletePaths: ReadonlySet<string>;
    targetTree: Map<string, string>;
    projectId: string;
    sessionId: string;
    /** 锚点会话 workplace 子树内版本行数快照（增删都会变），事务内重读比对。 */
    revisionCountSnapshot: number;
};

/** 乐观锁最大重试次数。 */
const ROLLBACK_OPTIMISTIC_RETRY_LIMIT = 3;

/** 事务内 VFS reconcile 的统计结果（探针与返回值共用）。 */
type VfsReconcileStats = {
    restored: number;
    deleted: number;
};

/** 锚点会话 workplace 子树的范围参数。 */
function workplaceRange(projectId: string, sessionId: string): readonly [string, string] {
    const root = SessionFilesManager.workplaceRoot(projectId, sessionId);
    return [root, Path.subtreeRangeEnd(root)];
}

/** 单路径恢复结果。 */
type RestorePathOutcome = "restored" | "deleted";

/** Forward-restores the workspace to an anchor checkpoint tree and truncates tail state. */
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
    private get truncateTailManager() { return this.container.get("truncateTailManager"); }
    private get sessionFsOptions() { return this.container.get("sessionFsOptions"); }

    /** 回滚到锚点消息，事务内完成状态机。 */
 // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async rollbackToMessage(sessionId: string, projectId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        this.probeIfEnabled("rollback.begin", { sessionId });
        const applied = await this.applyRollback(sessionId, projectId, anchorMessageId, options);
        if (!applied.ok) {
            return Result.err(applied.error);
        }
        this.probeIfEnabled("rollback.done", { sessionId });
        return Result.ok(undefined);
    }

    private probeIfEnabled(label: string, detail: Record<string, number | string>): void {
        this.sessionFsOptions?.probe?.(label, detail);
    }

    // nm-style: keep-local — 回滚重试循环与事务边界（plan 解析、乐观锁重试、reconcile、截断）是独立事务/IO 管线。
    private async applyRollback(sessionId: string, projectId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        for (let attempt = 1; ; attempt++) {
            const planResult = await this.resolveRollbackPlan(sessionId, projectId, anchorMessageId);
            if (!planResult.ok) {
                return Result.err(planResult.error);
            }
            const plan = planResult.value;

            if (!options?.skipVfsReconcile) {
                if (plan.targetTree.size === 0) {
                    const liveHeads = await this.sessionFilesManager.listHeads(projectId, sessionId);
                    if (!liveHeads.ok) {
                        return Result.err(liveHeads.error);
                    }
                    if (liveHeads.value.length > 0) {
                        let descriptor: { key: "error.session_fs.rollback_undo_send_empty_target.rewind" | "error.session_fs.rollback_undo_send_empty_target.undo_send" };
                        if (plan.mode === "rewind") {
                            descriptor = { key: "error.session_fs.rollback_undo_send_empty_target.rewind" };
                        } else {
                            descriptor = { key: "error.session_fs.rollback_undo_send_empty_target.undo_send" };
                        }
                        return Result.err(new AppError("SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET", { descriptor, sessionId, messageId: anchorMessageId }));
                    }
                }
                const pairs = [...plan.targetTree].filter(([, version]) => version.length > 0 && version !== "0").map(([path, version]) => ({ path, version }));
                const metas = await this.vfsRevisionRepository.queryByParams({ pairs });
                if (!metas.ok) {
                    return Result.err(metas.error);
                }
                const existing = new Set(metas.value.map((row) => `${row.path}:${row.version}`));
                const missing = pairs.filter((pair) => !existing.has(`${pair.path}:${pair.version}`)).map((pair) => pair.path);
                if (missing.length > 0) {
                    return Result.err(new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { sessionId, messageId: anchorMessageId, logicalPath: missing.join(", ") }));
                }
            }

            const txOutcome = await this.transactional(async (self) => {
                self.probeIfEnabled("rollback.tx.begin", { attempt });
                const [workplaceRoot, workplaceRangeEnd] = workplaceRange(projectId, sessionId);
                const currentCountResult = await self.vfsRevisionRepository.countByRange({ rootPath: workplaceRoot, rangeEnd: workplaceRangeEnd });
                if (!currentCountResult.ok) {
                    return Result.err(currentCountResult.error);
                }
                const currentRevisionCount = currentCountResult.value;
                self.probeIfEnabled("rollback.tx.max-version-check", {
                    snapshot: plan.revisionCountSnapshot,
                    current: currentRevisionCount,
                });
                // nm-style: keep-branch — 乐观锁冲突在事务开头短路返回，冲突由外层重试循环识别。
                if (currentRevisionCount !== plan.revisionCountSnapshot) {
                    return Result.err(new AppError("SESSION_FS_ROLLBACK_CONFLICT", { descriptor: { key: "error.session_fs.rollback_conflict", params: { expected_message_count: plan.revisionCountSnapshot, actual_message_count: currentRevisionCount } }, expectedMessageCount: plan.revisionCountSnapshot, actualMessageCount: currentRevisionCount, sessionId, messageId: anchorMessageId }));
                }

                if (!options?.skipVfsReconcile) {
                    try {
                        const reconcileStats = await self.reconcileVfsPaths(plan);
                        self.probeIfEnabled("rollback.tx.reconcile-done", { restored: reconcileStats.restored, deleted: reconcileStats.deleted, skipped: 0 });
                    } catch (cause) {
                        const detail = ErrorMessage.userOf(cause) ?? (isSessionFsError(cause) || isVfsError(cause) || cause instanceof Error ? cause.message : String(cause));
                        return Result.err(new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { descriptor: { key: "error.session_fs.vfs_restore_failed", params: { detail } }, sessionId, messageId: anchorMessageId }));
                    }
                }

                const actualTailRead = await self.messageManager.queryByParams({ sessionId, fromSeq: plan.truncateAfterSeq + 1 });
                if (!actualTailRead.ok) {
                    return Result.err(actualTailRead.error);
                }
                const actualTailIds = actualTailRead.value.map((message) => message.id);
                const sameTail = actualTailIds.length === plan.tailMessageIds.length && actualTailIds.every((id, index) => id === plan.tailMessageIds[index]);
                if (sameTail) {
                    const truncation = await self.truncateTailManager.truncate({ sessionId: plan.sessionId, afterSeq: plan.truncateAfterSeq });
                    if (!truncation.ok) {
                        return Result.err(truncation.error);
                    }
                    self.probeIfEnabled("rollback.tx.truncate-done", {
                        afterSeq: plan.truncateAfterSeq,
                        tailMessages: plan.tailMessageIds.length,
                    });
                    return Result.ok(undefined);
                }
                return Result.err(new AppError("SESSION_FS_ROLLBACK_TAIL_DRIFT", { descriptor: { key: "error.session_fs.rollback_tail_drift", params: { expected_message_count: plan.tailMessageIds.length, actual_message_count: actualTailIds.length } }, expectedMessageCount: plan.tailMessageIds.length, actualMessageCount: actualTailIds.length, sessionId, messageId: anchorMessageId }));
            });
            if (!txOutcome.ok) {
                if (txOutcome.error.key !== "SESSION_FS_ROLLBACK_CONFLICT" || attempt >= ROLLBACK_OPTIMISTIC_RETRY_LIMIT) {
                    return Result.err(txOutcome.error);
                }
                continue;
            }
            this.probeIfEnabled("rollback.tx.commit", { attempt });
            break;
        }
        return Result.ok(undefined);
    }

    // nm-style: keep-local — 独立只读 IO 阶段（多次 await 读）装配不可变 RollbackPlan，与重试/事务编排分离。
    private async resolveRollbackPlan(sessionId: string, projectId: string, anchorMessageId: string): Promise<Result<RollbackPlan, AppError>> {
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

        const messagesRead = await this.messageManager.queryByParams({ sessionId, fromSeq: clicked.seq });
        // nm-style: keep-branch — 失败分支原样交还。
        if (!messagesRead.ok) {
            return Result.err(messagesRead.error);
        }
        const messagesFromClicked = messagesRead.value;
        if (this.sessionFsOptions?.probe != null) {
            const contentBytes = messagesFromClicked.reduce((sum, message) => sum + JSON.stringify({ blocks: message.content }).length, 0);
            this.probeIfEnabled("rollback.plan.messages", { rows: messagesFromClicked.length, contentBytes, fromSeq: clicked.seq });
        }
        const anchor = RollbackAnchor.resolve(messagesFromClicked, anchorMessageId) ?? clicked;
        const mode: RollbackMode = ChatMessageClassifier.isUndoSendEligible(anchor) ? "undo_send" : "rewind";
        const truncateAfterSeq = mode === "undo_send" ? anchor.seq - 1 : anchor.seq;
        const tail = messagesFromClicked.filter((message) => message.seq > truncateAfterSeq);
        const tailMessageIds = tail.map((message) => message.id);

        let targetTree: Map<string, string> = new Map();
        let hasDirectTargetTree: boolean;
        if (mode === "undo_send") {
            const priorMessageId = await this.messageRepository.queryCheckpointMessageIdAtOrBefore(sessionId, anchor.seq - 1);
            if (!priorMessageId.ok) {
                return Result.err(priorMessageId.error);
            }
            if (priorMessageId.value != null) {
                const priorRecord = await this.loadAbsoluteRecordTree(projectId, sessionId, priorMessageId.value);
                if (!priorRecord.ok) {
                    return Result.err(priorRecord.error);
                }
                if (priorRecord.value != null) {
                    targetTree = priorRecord.value;
                }
            }
            if (targetTree.size === 0) {
                const anchorRecord = await this.loadAbsoluteRecordTree(projectId, sessionId, anchor.id);
                if (!anchorRecord.ok) {
                    return Result.err(anchorRecord.error);
                }
                if (anchorRecord.value != null) {
                    targetTree = anchorRecord.value;
                }
            }
            hasDirectTargetTree = true;
        } else {
            const directTargetRecord = await this.loadAbsoluteRecordTree(projectId, sessionId, anchor.id);
            if (!directTargetRecord.ok) {
                return Result.err(directTargetRecord.error);
            }
            hasDirectTargetTree = directTargetRecord.value != null;
            if (directTargetRecord.value != null) {
                targetTree = directTargetRecord.value;
            } else {
                const priorMessageId = await this.messageRepository.queryCheckpointMessageIdAtOrBefore(sessionId, anchor.seq);
                if (!priorMessageId.ok) {
                    return Result.err(priorMessageId.error);
                }
                if (priorMessageId.value != null) {
                    const priorRecord = await this.loadAbsoluteRecordTree(projectId, sessionId, priorMessageId.value);
                    if (!priorRecord.ok) {
                        return Result.err(priorRecord.error);
                    }
                    if (priorRecord.value != null) {
                        targetTree = priorRecord.value;
                    }
                }
            }
        }

        const tailDerivedDeletePaths = new Set<string>();
        const hashes = [...new Set(tail.map((message) => message.checkpointRecordHash).filter((hash): hash is string => hash != null))];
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

        const [workplaceRoot, workplaceRangeEnd] = workplaceRange(projectId, sessionId);
        const revisionCount = await this.vfsRevisionRepository.countByRange({ rootPath: workplaceRoot, rangeEnd: workplaceRangeEnd });
        if (!revisionCount.ok) {
            return Result.err(revisionCount.error);
        }
        return Result.ok({
            mode,
            truncateAfterSeq,
            tailMessageIds,
            hasDirectTargetTree,
            tailDerivedDeletePaths,
            targetTree,
            projectId,
            sessionId,
            revisionCountSnapshot: revisionCount.value,
        });
    }

    // nm-style: keep-local — 事务内独立 IO 管线（live 快照 + 先删后恢复的顺序不变量），内联进重试循环会把状态机拆散。
    private async reconcileVfsPaths(plan: RollbackPlan): Promise<VfsReconcileStats> {
        const { targetTree, tailDerivedDeletePaths, projectId, sessionId, hasDirectTargetTree } = plan;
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
        let restored = 0;
        let deleted = 0;
        for (const item of entriesToRestore) {
            const outcome = TdbcTransaction.unwrapOrRollback(await this.restoreToRevision(item.path, item.version));
            if (outcome === "restored") {
                restored += 1;
            } else {
                deleted += 1;
            }
        }
        if (removedPaths.size > 0) {
            const reset = await this.vfsVersionManager.reset([], [...removedPaths]);
            TdbcTransaction.unwrapOrRollback(reset);
            deleted += removedPaths.size;
        }
        return { restored, deleted };
    }

    // nm-style: keep-local — 事务内单路径恢复管线（版本行校验、父目录链补齐、vfs 服务原子语义），内联进 reconcile 会混进删集合计算。
    private async restoreToRevision(logicalPath: string, version: string): Promise<Result<RestorePathOutcome, AppError>> {
        const target = await this.vfsRevisionRepository.queryByParams({ path: logicalPath, version });
        if (!target.ok) {
            return Result.err(target.error);
        }
        const targetRow = target.value[0] ?? null;
        if (targetRow != null) {
            if (targetRow.status === "deleted") {
                const reset = await this.vfsVersionManager.reset([], [logicalPath]);
                if (!reset.ok) {
                    return Result.err(reset.error);
                }
                return Result.ok("deleted");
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
            const reset = await this.vfsVersionManager.reset([{ path: logicalPath, version }], []);
            if (!reset.ok) {
                return Result.err(reset.error);
            }
            return Result.ok("restored");
        }
        return Result.err(new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { descriptor: { key: "error.session_fs.restore_revision_missing", params: { logical_path: logicalPath, revision_version: version } }, logicalPath, revisionVersion: version }));
    }

    private async loadAbsoluteRecordTree(projectId: string, sessionId: string, messageId: string): Promise<Result<Map<string, string> | null, AppError>> {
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
