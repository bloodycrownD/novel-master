/**
 * Message rollback manager.
 *
 * 回滚状态机：plan 解析、乐观锁重试、事务内 VFS reconcile、tail 截断，以及提交后的
 * prompt 占用与工具调用数缓存失效。
 *
 * @module domain/manager/message-checkpoint/message-rollback.manager
 */

import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { RollbackMode } from "@/api/model/chat/rollback-mode.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ErrorMessage } from "@/api/common/i18n/error-message.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { assert } from "@/api/common/util/assert.js";
import { Path } from "@/api/common/util/path.js";
import { SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/api/model/session-kkv/session-kkv-domains.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { ChatMessageClassifier } from "@/internal/domain/component/chat/message/chat-message.classifier.js";
import { isSessionFsError, isVfsError } from "@/internal/domain/component/common/error-domain-guards.js";
import { CheckpointPayload } from "@/internal/domain/component/message-checkpoint/checkpoint-payload-codec.js";
import { RollbackAnchor } from "@/internal/domain/component/message-checkpoint/rollback-anchor-resolver.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { SessionFilesManager } from "./session-files.manager.js";

const log = LogFactory.create("message-checkpoint.rollback");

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

/** 回滚计划：模式、anchor、tail、删候选、目标树与双重乐观锁快照。 */
type RollbackPlan = {
    mode: RollbackMode;
    anchor: ChatMessageData;
    truncateAfterSeq: number;
    /** afterSeq 之后的消息 id 序列，事务内重读逐 id 比对。 */
    tailMessageIds: string[];
    /** 锚点自身记录树是否存在；空目标树护栏与删集合都依赖它。 */
    hasDirectTargetTree: boolean;
    tailDerivedDeletePaths: ReadonlySet<string>;
    targetTree: Map<string, number>;
    projectId: string;
    sessionId: string;
    /** 锚点会话 workplace 子树 MAX(version) 快照，事务内重读比对。 */
    maxVersionSnapshot: number;
};

/** 乐观锁最大重试次数。 */
const ROLLBACK_OPTIMISTIC_RETRY_LIMIT = 3;

/** 事务内 VFS reconcile 的统计结果（探针与返回值共用）。 */
type VfsReconcileStats = {
    skippedSameVersion: number;
    skippedSameContentHash: number;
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
    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsManager() { return this.container.get("vfsManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get sessionFilesManager() { return this.container.get("sessionFilesManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get truncateTailManager() { return this.container.get("truncateTailManager"); }
    private get sessionKkv() { return this.container.get("sessionKkv"); }
    private get sessionFsOptions() { return this.container.get("sessionFsOptions"); }

    /** 回滚到锚点消息，事务内完成状态机，提交后失效 prompt 占用与工具调用数缓存。 */
 // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async rollbackToMessage(sessionId: string, projectId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        this.probeIfEnabled("rollback.begin", { sessionId });
        const applied = await this.applyRollback(sessionId, projectId, anchorMessageId, options);
        if (!applied.ok) {
            return Result.err(applied.error);
        }
        await SessionApiPromptTokenEntry.invalidate(this.sessionKkv, sessionId);
        try {
            const saved = await this.sessionKkv.set(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY, "");
            if (!saved.ok) {
                log.warn(`工具调用数缓存失效失败（下次读数将现算）：${saved.error instanceof Error ? saved.error.message : String(saved.error)}`);
            }
        } catch (error) {
            log.warn(`工具调用数缓存失效失败（下次读数将现算）：${error instanceof Error ? error.message : String(error)}`);
        }
        this.probeIfEnabled("rollback.done", { sessionId });
        return Result.ok(undefined);
    }

    private probeIfEnabled(label: string, detail: Record<string, number | string>): void {
        const probe = this.sessionFsOptions?.probe;
        if (probe != null) {
            probe(label, detail);
        }
    }

    // nm-style: keep-local — 回滚重试循环与事务边界（plan 解析、乐观锁重试、reconcile、截断）是独立事务/IO 管线。
    private async applyRollback(sessionId: string, projectId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        for (let attempt = 1; ; attempt++) {
            const planResult = await this.resolveRollbackPlan(sessionId, projectId, anchorMessageId);
            if (!planResult.ok) {
                return Result.err(planResult.error);
            }
            const plan = planResult.value;

            if (!options?.skipVfsReconcile && plan.targetTree.size === 0) {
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

            if (!options?.skipVfsReconcile) {
                const pathsToDetect = [...plan.targetTree].filter(([, version]) => version > 0).map(([path]) => path);
                const pairs: Array<{ path: string; version: number }> = [];
                for (const logicalPath of pathsToDetect) {
                    const targetVersion = plan.targetTree.get(logicalPath);
                    if (targetVersion != null) {
                        pairs.push({ path: logicalPath, version: targetVersion });
                    }
                }
                let missing: string[] = [];
                if (pairs.length > 0) {
                    const metas = await this.vfsRevisionRepository.queryByParams({ pairs });
                    if (!metas.ok) {
                        return Result.err(metas.error);
                    }
                    const existing = new Set(metas.value.map((row) => `${row.path}:${row.version}`));
                    missing = pairs.filter((pair) => !existing.has(`${pair.path}:${pair.version}`)).map((pair) => pair.path);
                }
                if (missing.length > 0) {
                    return Result.err(new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { sessionId, messageId: anchorMessageId, logicalPath: missing.join(", ") }));
                }
            }

            const txOutcome = await this.transactional(async (self) => {
                self.probeIfEnabled("rollback.tx.begin", { attempt });
                const [workplaceRoot, workplaceRangeEnd] = workplaceRange(projectId, sessionId);
                const currentMaxResult = await self.vfsRevisionRepository.queryMaxVersion({ rootPath: workplaceRoot, rangeEnd: workplaceRangeEnd });
                if (!currentMaxResult.ok) {
                    return Result.err(currentMaxResult.error);
                }
                const currentMaxVersion = currentMaxResult.value;
                self.probeIfEnabled("rollback.tx.max-version-check", {
                    snapshot: plan.maxVersionSnapshot,
                    current: currentMaxVersion,
                });
                // nm-style: keep-branch — 乐观锁冲突在事务开头短路返回，冲突由外层重试循环识别。
                if (currentMaxVersion !== plan.maxVersionSnapshot) {
                    return Result.err(new AppError("SESSION_FS_ROLLBACK_CONFLICT", { descriptor: { key: "error.session_fs.rollback_conflict", params: { expected_message_count: plan.maxVersionSnapshot, actual_message_count: currentMaxVersion } }, expectedMessageCount: plan.maxVersionSnapshot, actualMessageCount: currentMaxVersion, sessionId, messageId: anchorMessageId }));
                }

                if (!options?.skipVfsReconcile) {
                    try {
                        const reconcileStats = await self.reconcileVfsPaths(plan);
                        self.probeIfEnabled("rollback.tx.reconcile-done", {
                            restored: reconcileStats.restored,
                            deleted: reconcileStats.deleted,
                            skipped: reconcileStats.skippedSameVersion + reconcileStats.skippedSameContentHash,
                        });
                    } catch (cause) {
                        const detail = ErrorMessage.userOf(cause) ?? (isSessionFsError(cause) || isVfsError(cause) || cause instanceof Error ? cause.message : String(cause));
                        return Result.err(new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { descriptor: { key: "error.session_fs.vfs_restore_failed", params: { detail } }, sessionId, messageId: anchorMessageId }));
                    }
                }

                const actualTailResult = await self.messageRepository.listIdsAfterSeq(sessionId, plan.truncateAfterSeq);
                if (!actualTailResult.ok) {
                    return Result.err(actualTailResult.error);
                }
                const actualTailIds = actualTailResult.value;
                let sameTail = actualTailIds.length === plan.tailMessageIds.length;
                for (let i = 0; sameTail && i < actualTailIds.length; i++) {
                    sameTail = actualTailIds[i] === plan.tailMessageIds[i];
                }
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
                const isConflict = txOutcome.error.key === "SESSION_FS_ROLLBACK_CONFLICT";
                if (!isConflict || attempt >= ROLLBACK_OPTIMISTIC_RETRY_LIMIT) {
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
        const probe = this.sessionFsOptions?.probe;
        const clickedResult = await this.messageRepository.findById(anchorMessageId);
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

        const messagesRead = await this.messageRepository.listBySessionFromSeq(sessionId, clicked.seq);
        // nm-style: keep-branch — 失败分支原样交还，后一分支是未注入 hooks 时不可达的中断断言。
        if (messagesRead.kind === "failed") {
            return Result.err(messagesRead.error);
        }
        assert(messagesRead.kind === "completed", "resolveRollbackPlan 未注入 hooks，listBySessionFromSeq 不应产生中断");
        const messagesFromClicked = messagesRead.value;
        if (probe != null) {
            let contentBytes = 0;
            for (const message of messagesFromClicked) {
                contentBytes += JSON.stringify(message.content).length;
            }
            this.probeIfEnabled("rollback.plan.messages", {
                rows: messagesFromClicked.length,
                contentBytes,
                fromSeq: clicked.seq,
            });
        }
        const anchor = RollbackAnchor.resolve(messagesFromClicked, anchorMessageId) ?? clicked;
        const undoSendEligible = ChatMessageClassifier.from(anchor).isUndoSendEligible();
        const mode: RollbackMode = undoSendEligible ? "undo_send" : "rewind";
        const truncateAfterSeq = mode === "undo_send" ? anchor.seq - 1 : anchor.seq;
        let tail: ChatMessageData[];
        if (mode === "undo_send") {
            tail = messagesFromClicked.filter((message) => message.seq >= anchor.seq);
        } else {
            tail = messagesFromClicked.filter((message) => message.seq > anchor.seq);
        }
        const tailMessageIds = tail.map((message) => message.id);

        let targetTree: Map<string, number>;
        let hasDirectTargetTree: boolean;
        if (mode === "undo_send") {
            const priorMessageId = await this.messageCheckpointRepository.findCheckpointMessageIdAtOrBefore(sessionId, anchor.seq - 1);
            if (!priorMessageId.ok) {
                return Result.err(priorMessageId.error);
            }
            let priorRecord: Map<string, number> | null = null;
            if (priorMessageId.value != null) {
                const loadedPrior = await this.loadRecordTree(sessionId, priorMessageId.value);
                if (!loadedPrior.ok) {
                    return Result.err(loadedPrior.error);
                }
                priorRecord = loadedPrior.value;
            }
            targetTree = priorRecord == null ? new Map() : this.absoluteTree(projectId, sessionId, priorRecord);
            if (targetTree.size === 0) {
                const anchorRecord = await this.loadRecordTree(sessionId, anchor.id);
                if (!anchorRecord.ok) {
                    return Result.err(anchorRecord.error);
                }
                if (anchorRecord.value != null) {
                    targetTree = this.absoluteTree(projectId, sessionId, anchorRecord.value);
                }
            }
            hasDirectTargetTree = true;
        } else {
            const directTargetRecord = await this.loadRecordTree(sessionId, anchor.id);
            if (!directTargetRecord.ok) {
                return Result.err(directTargetRecord.error);
            }
            hasDirectTargetTree = directTargetRecord.value != null;
            if (directTargetRecord.value != null) {
                targetTree = this.absoluteTree(projectId, sessionId, directTargetRecord.value);
            } else {
                const priorMessageId = await this.messageCheckpointRepository.findCheckpointMessageIdAtOrBefore(sessionId, anchor.seq);
                if (!priorMessageId.ok) {
                    return Result.err(priorMessageId.error);
                }
                if (priorMessageId.value == null) {
                    targetTree = new Map();
                } else {
                    const priorRecord = await this.loadRecordTree(sessionId, priorMessageId.value);
                    if (!priorRecord.ok) {
                        return Result.err(priorRecord.error);
                    }
                    targetTree = priorRecord.value == null ? new Map() : this.absoluteTree(projectId, sessionId, priorRecord.value);
                }
            }
        }

        const tailDerivedDeletePaths = new Set<string>();
        if (tailMessageIds.length > 0) {
            const anchors = await this.messageCheckpointRepository.queryByParams({ sessionId, messageIds: tailMessageIds });
            if (!anchors.ok) {
                return Result.err(anchors.error);
            }
            const hashes = [...new Set(anchors.value.map((row) => row.recordHash))];
            if (hashes.length > 0) {
                const records = await this.messageCheckpointRepository.queryRecordsByParams({ recordHashes: hashes });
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
        }

        const [workplaceRoot, workplaceRangeEnd] = workplaceRange(projectId, sessionId);
        const maxVersion = await this.vfsRevisionRepository.queryMaxVersion({ rootPath: workplaceRoot, rangeEnd: workplaceRangeEnd });
        if (!maxVersion.ok) {
            return Result.err(maxVersion.error);
        }
        return Result.ok({
            mode,
            truncateAfterSeq,
            anchor,
            tailMessageIds,
            hasDirectTargetTree,
            tailDerivedDeletePaths,
            targetTree,
            projectId,
            sessionId,
            maxVersionSnapshot: maxVersion.value,
        });
    }

    // nm-style: keep-local — 事务内独立 IO 管线（live 快照 + 先删后恢复的顺序不变量），内联进重试循环会把状态机拆散。
    private async reconcileVfsPaths(plan: RollbackPlan): Promise<VfsReconcileStats> {
        const { targetTree, tailDerivedDeletePaths, projectId, sessionId, hasDirectTargetTree } = plan;
        const workplaceRoot = SessionFilesManager.workplaceRoot(projectId, sessionId);
        const liveEntries = TdbcTransaction.unwrapOrRollback(await this.vfsEntryRepository.queryByPrefix(workplaceRoot));
        const liveFiles = liveEntries.filter((entry) => entry.entryKind === "file");
        const entriesToRestore: Array<{ readonly path: string; readonly version: number }> = [];
        const removedPaths = new Set<string>();
        for (const [logicalPath, version] of targetTree) {
            if (version > 0) {
                entriesToRestore.push({ path: logicalPath, version });
            } else {
                removedPaths.add(logicalPath);
            }
        }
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
                let current = Path.dirname(item.path);
                while (current.ok && current.value !== "/" && Path.hasPrefix(current.value, workplaceRoot)) {
                    neededDirs.add(current.value);
                    if (current.value === workplaceRoot) {
                        break;
                    }
                    current = Path.dirname(current.value);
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
            const restoreResult = await this.restoreToRevision(item.path, item.version);
            const outcome = TdbcTransaction.unwrapOrRollback(restoreResult);
            if (outcome === "restored") {
                restored += 1;
            } else if (outcome === "deleted") {
                deleted += 1;
            }
        }
        if (removedPaths.size > 0) {
            const reset = await this.vfsVersionManager.reset([], [...removedPaths]);
            TdbcTransaction.unwrapOrRollback(reset);
            deleted += removedPaths.size;
        }
        return { skippedSameVersion: 0, skippedSameContentHash: 0, restored, deleted };
    }

    // nm-style: keep-local — 事务内单路径恢复管线（版本行校验、父目录链补齐、vfs 服务原子语义），内联进 reconcile 会混进删集合计算。
    private async restoreToRevision(logicalPath: string, version: number): Promise<Result<RestorePathOutcome, AppError>> {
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
            const normalized = Path.normalize(logicalPath);
            if (!normalized.ok) {
                return Result.err(normalized.error);
            }
            const dirs: string[] = [];
            let current = Path.dirname(normalized.value);
            while (current.ok && current.value !== "/") {
                dirs.unshift(current.value);
                current = Path.dirname(current.value);
            }
            if (!current.ok) {
                return Result.err(current.error);
            }
            for (const dir of dirs) {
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

    private async loadRecordTree(sessionId: string, messageId: string): Promise<Result<Map<string, number> | null, AppError>> {
        const anchors = await this.messageCheckpointRepository.queryByParams({ sessionId, messageIds: [messageId] });
        if (!anchors.ok) {
            return Result.err(anchors.error);
        }
        if (anchors.value.length > 0) {
            const recordHash = anchors.value[0]!.recordHash;
            const records = await this.messageCheckpointRepository.queryRecordsByParams({ recordHashes: [recordHash] });
            if (!records.ok) {
                return Result.err(records.error);
            }
            // 记录行与锚点行同事务写入，有锚点无记录说明库外改动，走不变量断言。
            assert(records.value.length === 1, `checkpoint_record 缺失锚点引用的行: ${recordHash}`);
            const tree = new Map<string, number>();
            for (const entry of CheckpointPayload.decode(records.value[0]!.payload)) {
                tree.set(entry.path, entry.version);
            }
            return Result.ok(tree);
        }
        return Result.ok(null);
    }

    private absoluteTree(projectId: string, sessionId: string, recordTree: ReadonlyMap<string, number>): Map<string, number> {
        const tree = new Map<string, number>();
        for (const [relativePath, version] of recordTree) {
            tree.set(SessionFilesManager.workplacePath(projectId, sessionId, relativePath), version);
        }
        return tree;
    }
}
