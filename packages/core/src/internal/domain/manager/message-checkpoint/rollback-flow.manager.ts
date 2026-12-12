/**
 * 消息回滚状态机（message-rollback.service 的重试循环 + 事务体收口）。
 *
 * 统一路径 + 紧凑记录形态：plan 段不再做 live 全树扫描（目标树
 * 来自锚点记录）；文件面乐观锁 = 锚点会话 workplace 子树内 `MAX(version)` 快照
 * （单行查询，走 `idx_vfs_revision_path`），消息面观测量 = afterSeq 后消息 id 序列
 * 逐 id 比对；live 扫描 / 删集合收窄 workplace 子树、事务内单次扫描；恢复按路径；
 * 回滚删除 targetTree 之外的 live 文件发墓碑版本行（source='rollback'）；
 * head_version=0 的记录条目按「当时无文件」处理。
 *
 * 提交后的失效挂点（prompt 占用 / 工具调用数缓存）与清理安排在 service——
 * 它们是事务外的跨资源副作用，本对象只承载事务内的状态机。
 *
 * @module domain/manager/message-checkpoint/rollback-flow
 */

import type { ChatMessageData } from "@/api/model/chat/message.js";
import { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
import type { RollbackMode } from "@/api/model/chat/rollback-mode.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { RollbackAnchor } from "@/internal/domain/component/message-checkpoint/resolve-rollback-anchor.js";
import type { RestorePathError, RestorePathOutcome, RestorePathPrefetch } from "@/internal/domain/manager/message-checkpoint/restore-path-model.manager.js";
import { assert } from "@/api/common/assert.js";
import { Path } from "@/api/common/path.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { isSessionFsError, isVfsError } from "@/internal/domain/component/common/error-domain-guards.js";
import { ErrorMessage } from "@/api/common/i18n/error-message.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";

/** 回滚可选参数。 */
export type RollbackOptions = {
    /** 跳过 VFS reconcile，仅截断 tail 消息与 checkpoint。 */
    readonly skipVfsReconcile?: boolean;
    /** 对缺失 revision 的 path 用 live head 回补后再 reconcile。 */
    readonly revisionHeadBackfill?: boolean;
};

/**
 * 回滚链分段打点探针。
 *
 * core 是跨端包没有 `__DEV__` 全局，门控由注入方负责（mobile 在 runtime
 * 装配时仅 __DEV__ 注入，desktop/cli 不注入 → 恒 no-op）。detail 只在探针
 * 存在时求值（调用方以 `if (probe != null)` 包裹），未注入时零开销。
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
    /**
     * CD-01 第 4 步：afterSeq 之后的消息 id 序列。事务内重读逐 id 比对——
     * 只比行数挡不住「间隙删一条又新增一条（行数不变、id 漂移）」，逐 id 才能
     * 把这类间隙判为冲突放弃、避免把用户新发的消息静默截断。
     */
    tailMessageIds: string[];
    /**
     * CD-01 第 3 步：plan 段只产出 tail 指针反解出的删候选；真正的删集合在
     * 事务内用 live 快照重算。`hasDirectTargetTree` 是那条门（rewind 分支在
     * targetTree 为空时拿不到任何删除）。
     */
    hasDirectTargetTree: boolean;
    tailDerivedDeletePaths: ReadonlySet<string>;
    targetTree: Map<string, number>;
    projectId: string;
    sessionId: string;
    /**
     * 文件面乐观锁快照 = plan 解析时锚点会话 workplace 子树内的
     * `MAX(version)`（单行查询）。事务开始时重读比对——子树内任何写入 / 删除 /
     * rename 都会推高该子树 MAX（同文短路不产生新版本故不误报）；**不取全库
     * MAX**——其他会话的写入与本会话回滚无冲突，全局号会把并发会话的正常写入
     * 误报成冲突、让回滚在多会话并行时反复放弃重试。
     */
    maxVersionSnapshot: number;
};

/**
 * 乐观锁最大重试次数。
 *
 * @remarks plan 解析（多次 await 读）与事务开始之间存在 TOCTOU 间隙：agent 可能在此期间写入新文件。
 * 每次事务开始时重读子树 MAX(version) 与快照对比；不一致即重试整个 plan+事务。
 * 3 次上限是为了避免在高频写入会话上死循环——冲突仍持续时向上报 ROLLBACK_CONFLICT。
 */
const ROLLBACK_OPTIMISTIC_RETRY_LIMIT = 3;

/** 事务内 VFS reconcile 的统计结果（探针与返回值共用）。 */
type VfsReconcileStats = {
    skippedSameVersion: number;
    skippedSameContentHash: number;
    restored: number;
    deleted: number;
};

/** 锚点会话 workplace 子树的范围参数（回滚乐观锁的观测范围，live 扫描 / 删集合同此口径——会话 meta/ 不参与任何回滚集合）。 */
function workplaceRange(projectId: string, sessionId: string): readonly [string, string] {
    const root = SessionFiles.workplaceRoot(projectId, sessionId);
    return [root, Path.subtreeRangeEnd(root)];
}

/**
 * 回滚族操作对象（规格 §8.2 B10：运行时元组收成类，对象字面量补成类——对象装配
 * 拍板②）：事务入口与回滚装配项（探针 / 片间让步）用的时候才经 CoreInternal 取，
 * 类不存连接、仓储与装配字段；plan 段只读仓储经 repos 行按类取。
 */
export class RollbackFlow {
    /** 事务入口（plan 段只读通道与段 2 事务入口，内部行 repos）。 */
    private get repos() { return CoreInternal.get("repos"); }

    /** session-fs 回滚链装配项（登记表 sessionFsOptions 条目；未装 = 现状行为）。 */
    private get sessionFsOptions() { return CoreInternal.get("sessionFsOptions"); }

    /** 回滚前缺失 revision 检测（内部行 missingRevisions）。 */
    private get missingRevisions() { return CoreInternal.get("missingRevisions"); }

    /** 回滚 target 树解析（内部行 rollbackTargetTree）。 */
    private get rollbackTargetTree() { return CoreInternal.get("rollbackTargetTree"); }

    /** 共享 tail 截断事务体（内部行 truncateTail）。 */
    private get truncateTail() { return CoreInternal.get("truncateTail"); }

    /** checkpoint 缺失 revision 回补（内部行 backfillMissingRevision）。 */
    private get backfillMissingRevision() { return CoreInternal.get("backfillMissingRevision"); }

    /** 事务内 VFS（内部行 rollbackVfs，函数行现造零参实例；RevisionAwareVfsService / VfsManager 是 manager/vfs 类，message-checkpoint 域不直接 import——方向守卫 R3）。 */
    private get rollbackVfs() { return CoreInternal.get("rollbackVfs"); }

    /**
     * 回滚链分段打点探针（从 sessionFsOptions 条目派生；未注入（默认）时所有探针点零开销）。
     */
    private probe(): RollbackProbe | undefined {
        return this.sessionFsOptions?.probe;
    }

    /** 探针 helper：未注入时直接返回（detail 已在调用点求值——量小的标量，大对象计算由调用方自行包在本 helper 之外）。 */
    private probeIfEnabled(label: string, detail: Record<string, number | string>): void {
        const probe = this.probe();
        if (probe != null) probe(label, detail);
    }

    /**
     * plan 解析是独立只读阶段：多次 await 读装配出事务乐观锁依据的不可变 RollbackPlan
     * 快照（anchor/tail/MAX(version)），与重试/事务编排分离。
     *
     * nm-style: keep-local — 独立只读 IO 阶段（多次 await 读），内联进重试循环会把状态机拆散。
     */
    private async resolveRollbackPlan(sessionId: string, projectId: string, anchorMessageId: string): Promise<Result<RollbackPlan, AppError>> {
        // plan 段只读通道经 repos 行按类取（messageRepo 带 sessionFsOptions 的片间让步，与
        // 原装配行注入的形状一致；构造的其余参数跟在类后面传——事务入口统一口径）。
        const messageRepo: MessageRepository = this.repos.get(SqliteMessageRepository, this.sessionFsOptions?.yieldFn);
        const checkpointRepo = this.repos.get(SqliteMessageCheckpointRepository);
        const revisionRepo = this.repos.get(SqliteVfsRevisionRepository);
        const probe = this.probe();
        const clicked = await messageRepo.findById(anchorMessageId);
        if (clicked == null) {
            const descriptor = { key: "error.session_fs.rollback_message_not_found", params: { message_id: anchorMessageId } } as const;
            return Result.err(new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { descriptor, messageId: anchorMessageId }));
        }
        if (clicked.sessionId !== sessionId) {
            const descriptor = { key: "error.session_fs.rollback_message_session_mismatch", params: { message_id: anchorMessageId } } as const;
            return Result.err(new AppError("SESSION_FS_ROLLBACK_MESSAGE_SESSION_MISMATCH", { descriptor, messageId: anchorMessageId, sessionId }));
        }

        // plan 拉取收窄：锚点解析只做 tool_result
        // 前向配对（seq 更大方向）、tail 过滤只取锚点之后，锚点之前的消息对 plan
        // 无用——拉取下界 = 触发消息（clicked）的 seq（含），大会话不再把锚点
        // 之前的几百行 content_json 拉回来白 parse 一遍。
        const messagesRead = await messageRepo.listBySessionFromSeq(sessionId, clicked.seq);
        if (messagesRead.kind === "failed") return Result.err(messagesRead.error);
        // plan 装配阶段未注入 hooks：中断分支不可达，命中即不变量破坏（断言而非取消语义）。
        assert(messagesRead.kind === "completed", "resolveRollbackPlan 未注入 hooks，listBySessionFromSeq 不应产生中断");
        const messagesFromClicked = messagesRead.value;
        if (probe != null) {
            // 字节量（源消息 content JSON 尺寸）只在探针注入时统计——量测本身
            // 是 O(总字节) 的 stringify，生产路径不付这笔账。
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

        const undoSendEligible = ChatMessage.from(anchor).isUndoSendEligible();
        const mode: RollbackMode = undoSendEligible ? "undo_send" : "rewind";
        const truncateAfterSeq = mode === "undo_send" ? anchor.seq - 1 : anchor.seq;

        const tail = mode === "undo_send" ? messagesFromClicked.filter((m) => m.seq >= anchor.seq) : messagesFromClicked.filter((m) => m.seq > anchor.seq);
        const tailMessageIds = tail.map((m) => m.id);

        let targetTree: Map<string, number>;
        let hasDirectTargetTree: boolean;

        if (mode === "undo_send") {
            // Undo Send prior-only 路径：加载 maxSeq 及之前最近 checkpoint 的记录树
            //（不读 anchor 自身；无 prior 时返回空树 = 会话基线）。
            const priorMessageId = await checkpointRepo.findCheckpointMessageIdAtOrBefore(sessionId, anchor.seq - 1);
            const priorRecord = priorMessageId == null ? null : await checkpointRepo.loadRecordTree(sessionId, priorMessageId);
            targetTree = priorRecord == null ? new Map() : this.rollbackTargetTree.absoluteTree(projectId, sessionId, priorRecord);
            // prior 为空时回退到 anchor 自身的 checkpoint。
            // 角色卡 / ZIP 导入会在事务末尾给空 checkpoint 的 message 补 baseline 快照，
            // 这样「导入后聊一轮再回滚首条 user」时，虽然 prior（seq<anchor.seq）为空，
            // 但 anchor 自身有 baseline checkpoint 可用，回滚到导入后的状态而非空树。
            if (targetTree.size === 0) {
                const anchorRecord = await checkpointRepo.loadRecordTree(sessionId, anchor.id);
                if (anchorRecord != null) {
                    targetTree = this.rollbackTargetTree.absoluteTree(projectId, sessionId, anchorRecord);
                }
            }
            // undo_send 始终按 prior 基线 diff 当前工作区。空 targetTree 历史上意味着
            // 「删光会话文件」，但 S-13 护栏已在 toMessage 拦住空 targetTree 的
            // reconcile 调用，避免误删；这里保持 hasDirectTargetTree 语义不变。
            hasDirectTargetTree = true;
        } else {
            const directTargetRecord = await checkpointRepo.loadRecordTree(sessionId, anchor.id);
            const resolution = await this.rollbackTargetTree.resolve(projectId, sessionId, anchor.id, anchor.seq);
            targetTree = resolution.tree;
            hasDirectTargetTree = directTargetRecord != null;
        }

        // CD-01 第 3 步：plan 段只产出 **tail 记录反解出的删候选**，真正的删集合
        // 在事务内用 live 快照重算（见 reconcileVfsPaths 内的删集合半段）。
        const tailDerivedDeletePaths = new Set<string>();
        if (tailMessageIds.length > 0) {
            // tail 各消息记录里的相对路径按锚点会话前缀拼回绝对路径，判是否落在
            // targetTree 外（需删除）。
            const tailPaths = await checkpointRepo.listRecordPathsForMessages(sessionId, tailMessageIds);
            for (const relativePath of tailPaths) {
                const logicalPath = SessionFiles.workplacePath(projectId, sessionId, relativePath);
                if (!targetTree.has(logicalPath)) {
                    tailDerivedDeletePaths.add(logicalPath);
                }
            }
        }

        // 文件面乐观锁快照——锚点会话 workplace 子树内 MAX(version)。
        // 单行查询（idx_vfs_revision_path），plan 段不再做 live 全树扫描。
        const [workplaceRoot, workplaceRangeEnd] = workplaceRange(projectId, sessionId);
        const maxVersionSnapshot = await revisionRepo.maxVersionUnderPrefix(workplaceRoot, workplaceRangeEnd);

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
            maxVersionSnapshot,
        });
    }

    /**
     * 事务内 VFS restore / delete 是独立 IO 管线：live 快照与删除集合在事务内单次扫描
     * 重算，「先删 targetTree 外路径、再按路径恢复 / 复活」是顺序不变量。**调用方必须在
     * 事务回调内**：VFS 服务的删除/恢复靠抛错驱动整体回滚。
     *
     * nm-style: keep-local — 事务内独立 IO 管线（单次 live 扫描 + 先删后恢复的顺序不变量），内联进重试循环会把状态机拆散。
     */
    @Transactional
    private async reconcileVfsPaths(tx: TxRepositories, plan: RollbackPlan, useRevisionHeadBackfill: boolean): Promise<VfsReconcileStats> {
        const { targetTree, tailDerivedDeletePaths, projectId, sessionId, hasDirectTargetTree } = plan;
        // 统一路径模型：单树服务 + 绝对路径。
        // source='rollback'：回滚删除 targetTree 外 live 文件（含 S-4 的「当时无文件」
        // 墓碑删除）发 source='rollback' 的墓碑版本行——删除也是版本（§3.2），在文件
        // 历史可见；「回滚恢复不产生版本」特指把指针拨回的那一半。
        // 事务内 VFS 走 revision-aware 包装（实现 VfsService 端口的写路径权威），实例经
        // 内部行 rollbackVfs 取（构造零参、无状态）；VFS 变更走事务内形态（事务外形态
        // 会在回调内再用事务外取法取仓储，死锁），墓碑删除逐调用传 source "rollback"。
        const vfs = this.rollbackVfs();
        // 事务回调内必须经回调传入的 tx 取件（tx.get）——外层 this.repos.get 在事务持有连接互斥锁
        // 期间不可用（tdbc 驱动 mutex 语义），那是死锁不是报错。
        const entryRepo = tx.get(SqliteVfsEntryRepository);
        const revisionRepo = tx.get(SqliteVfsRevisionRepository);
        // 事务内单次 live 扫描（workplace 子树）。删集合与恢复短路共用
        // 这一份快照——不复用 plan 段读数（两个时刻的树，短路的依据可能在事务里早已
        // 不成立），也不做第二次扫描（回滚过程对工作区的扫描保持一遍）。
        const liveHeadRows = await SessionFiles.listHeads(entryRepo, projectId, sessionId);
        // 「需删除路径」在事务内用上面这份 live 快照重算——不新增第二次 live 扫描。
        // 与 toMessage 的空树护栏（S-13）同口径：rewind 分支在 targetTree 为空
        // 时拿不到任何删除（这一路是漏删而非误删，误删由空树护栏兜住）——**两处门口径
        // 必须同改**，只放宽护栏会让 undo_send 侧反过来多删。extraTailDeletePaths（plan
        // 段由 tail 记录反解出的 targetTree 外绝对路径）同样过 live 判定——间隙里已被
        // 删掉的文件没有「物」可删，delete 的 NOT_FOUND 容忍分支会跳过。
        const pathsNeedDelete = new Set<string>();
        if (hasDirectTargetTree) {
            for (const { path } of liveHeadRows) {
                if (!targetTree.has(path)) {
                    pathsNeedDelete.add(path);
                }
            }
            for (const logicalPath of tailDerivedDeletePaths) {
                if (!targetTree.has(logicalPath)) {
                    pathsNeedDelete.add(logicalPath);
                }
            }
        }
        const liveHeadByPath = new Map(liveHeadRows.map((head) => [head.path, head.headVersion]));

        // 需写盘路径的 revision meta 批量预取（按 (path, version) 组对，统一路径 +
        // 全局发号寻址键；version=0 条目无版本行，不进批查）与 live hash 预取。
        const reconcilePairs: Array<{ path: string; version: number }> = [];
        for (const [logicalPath, version] of targetTree) {
            if (version > 0) {
                reconcilePairs.push({ path: logicalPath, version });
            }
        }
        const revisionMetaByKey = await revisionRepo.findMetasByPathVersions(reconcilePairs);
        const liveHashes = await entryRepo.findContentHashesByPaths([...new Set(reconcilePairs.map((pair) => pair.path))]);
        const liveHashByPath = TdbcTransaction.unwrapOrRollback(liveHashes);
        const restorePrefetch: RestorePathPrefetch = { liveHashByPath };
        const prefetch: RestorePathPrefetch = { liveHashByPath, revisionMetaByKey };
        // backfill 会 append 新 revision 使 meta 变化，沿用 prefetch 的 revisionMetaByKey
        // 会有 stale prefetch——此处有意不放 revisionMetaByKey，由 restoreOps.restoreToRevision
        // 逐条 findMetaByPathAndVersion 查最新 meta，不并入 prefetch。
        const prefetchForRestore = useRevisionHeadBackfill ? restorePrefetch : prefetch;
        // 复活已删 entry 分支需要 contentStore：put 幂等确保目标 blob 在位并回取
        // 权威 content_hash（对齐 resetHeadToVersion 的做法）。
        const contentStore = tx.get(SqliteVfsContentStore);
        // restore 操作对象取内部行 restorePathOps（构造参数整改：构造函数清空）；事务
        // 作用域的读写通道按本回调的 tx 取件组装成 deps，循环内复用同一份、逐方法上传。
        const restoreOps = CoreInternal.get("restorePathOps");
        const restoreDeps = { vfs, revisionRepo, entryRepo, contentStore };

        let skippedSameVersion = 0;
        let skippedSameContentHash = 0;
        let restored = 0;
        let deleted = 0;

        // 先清 targetTree 外的 live 路径，再做写盘恢复：rename 后回滚（快照语义）
        // 时旧路径在恢复集合（复活 entry）、现路径在删集合（墓碑 entry）——先删现
        // 路径才能按旧路径复活，反序会撞路径唯一约束。普通场景两个集合不相交，
        // 顺序无影响。
        for (const logicalPath of pathsNeedDelete) {
            const removed = await vfs.deleteInTransaction(tx, logicalPath, { source: "rollback" });
            // NOT_FOUND 等于已删（幂等）；其它已知失败升级为 throw——本方法是 @Transactional
            // 事务复用方法，内部失败以抛错交由外层 execute 入口收口回滚，解包字收口在 unwrapOrRollback。
            if (!removed.ok && !AppErrorOps.is(removed.error, "VFS_NOT_FOUND")) {
                TdbcTransaction.unwrapOrRollback(removed);
            }
            deleted++;
        }

        for (const [logicalPath, version] of targetTree) {
            if (version === 0) {
                // head_version=0 的记录条目按「当时无文件」处理——live 有
                // 该文件则以 source='rollback' 写墓碑删除，live 也没有则 no-op。
                // live head 同为 0（无版本的文件行）时两态一致，同样 no-op。
                if ((liveHeadByPath.get(logicalPath) ?? 0) > 0) {
                    const removed = await vfs.deleteInTransaction(tx, logicalPath, { source: "rollback" });
                    if (!removed.ok && !AppErrorOps.is(removed.error, "VFS_NOT_FOUND")) {
                        TdbcTransaction.unwrapOrRollback(removed);
                    }
                    deleted++;
                }
                continue;
            }
            let restoreResult: Result<RestorePathOutcome, RestorePathError>;
            if (useRevisionHeadBackfill) {
                // live head 已与 checkpoint 目标 version 对齐时，正文无需再 restore（回补也免）。
                if (liveHeadByPath.get(logicalPath) === version) {
                    restoreResult = Result.ok("skipped_same_version");
                } else {
                    // 回补占位行：(path, version) 行缺才补；entry 存在性由 backfillIfNeeded 内部
                    // 探测（file 行 → active 补 live hash，否则补 deleted 墓碑），不再有 entryId 门。
                    const backfilled = await this.backfillMissingRevision.backfillIfNeeded({ revisionRepo, entryRepo, contentStore, logicalPath, targetVersion: version });
                    if (backfilled.ok) {
                        restoreResult = await restoreOps.restoreToRevision(tx, restoreDeps, { logicalPath, version, liveHeadByPath, prefetch: prefetchForRestore });
                    } else {
                        restoreResult = Result.err(backfilled.error);
                    }
                }
            } else {
                restoreResult = await restoreOps.restoreToRevision(tx, restoreDeps, { logicalPath, version, liveHeadByPath, prefetch: prefetchForRestore });
            }
            const outcome = TdbcTransaction.unwrapOrRollback(restoreResult);
            if (outcome === "skipped_same_version") {
                skippedSameVersion++;
            } else if (outcome === "skipped_same_content_hash") {
                skippedSameContentHash++;
            } else if (outcome === "deleted") {
                deleted++;
            } else {
                restored++;
            }
        }

        return {
            skippedSameVersion,
            skippedSameContentHash,
            restored,
            deleted,
        };
    }

    /**
     * Forward-restores the workspace to an anchor checkpoint tree and truncates tail state.
     *
     * 乐观锁重试循环：plan 解析（多次 await 读）与事务开始之间有 TOCTOU 间隙，
     * 事务内重读子树 MAX(version) 与快照对比，不一致代表间隙期间有写入，重试整个
     * plan+事务。冲突持续超过上限才向上报 ROLLBACK_CONFLICT，避免在高频写入会话上死循环。
     *
     * nm-style: keep-public — RollbackFlow 契约方法（规格 §8.2 B10），唯一生产消费方 DefaultMessageRollbackService，实现不能内联进调用点。
     */
    async toMessage({ sessionId, projectId, anchorMessageId, options }: { readonly sessionId: string; readonly projectId: string; readonly anchorMessageId: string; readonly options?: RollbackOptions }): Promise<Result<void, AppError>> {
        this.probeIfEnabled("rollback.begin", { sessionId });

        for (let attempt = 1; ; attempt++) {
            const planResult = await this.resolveRollbackPlan(sessionId, projectId, anchorMessageId);
            if (!planResult.ok) return Result.err(planResult.error);
            const plan = planResult.value;

            // S-13 护栏（CD-01 第 1 步放宽）：targetTree 为空意味着没有 baseline 快照
            // 可对齐，一旦进入 reconcileVfsPaths 会把 live 树里所有路径都当「需删除」
            // 处理——这正是纯文本 chat 路径「聊一轮再 undo_send」把整个会话工作区
            // 删光的根因。**rewind 分支同样要拦**：旧判定写死 `mode === "undo_send"`，
            // 而 rewind 在 `hasDirectTargetTree === false` 时拿不到任何删除
            // （漏删）；只放宽护栏而不看 `hasDirectTargetTree`，undo_send 侧会
            // 反过来多删 ⇒ 两处门口径必须同改（见 reconcileVfsPaths 的对称注释）。
            // 仅 live 树非空时才有破坏力：会话本身无文件时删无可删，正常放行，
            // 回滚表现为纯截断。skipVfsReconcile 只截断消息、不碰文件，放行。
            if (!options?.skipVfsReconcile && plan.targetTree.size === 0) {
                const liveHeads = await SessionFiles.listHeads(this.repos.get(SqliteVfsEntryRepository), projectId, sessionId);
                if (liveHeads.length > 0) {
                    // undo_send 无 baseline：双 messageKey（rewind / undo_send）走 descriptor 通道（translator 无 select）。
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
                // 缺失 revision 检测只对 version>0 的目标条目做：version=0 的条目按
                // 「当时无文件」处理（S-4），本就不存在版本行，不触发回补要求。
                const pathsToDetect = [...plan.targetTree].filter(([, version]) => version > 0).map(([path]) => path);
                const detected = await this.missingRevisions.findPointers({ revisionRepo: this.repos.get(SqliteVfsRevisionRepository) }, { targetTree: plan.targetTree, pathsToReconcile: pathsToDetect });
                if (!detected.ok) return Result.err(detected.error);
                const missing = detected.value;
                if (missing.length > 0 && !options?.revisionHeadBackfill) {
                    // details 保留 camelCase 数组（RollbackErrorGuards.readRevisionBackfillMissingPaths / IPC 提取消费），模板参数才 join 成串。
                    const descriptor = { key: "error.session_fs.rollback_revision_backfill_required", params: { missing_logical_paths: missing.join(", ") } } as const;
                    return Result.err(new AppError("SESSION_FS_ROLLBACK_REVISION_BACKFILL_REQUIRED", { descriptor, missingLogicalPaths: missing, sessionId, messageId: anchorMessageId }));
                }
            }

            const txOutcome = await this.repos.execute(async (tx) => {
                this.probeIfEnabled("rollback.tx.begin", { attempt });
                // 文件面乐观锁——事务刚开始、未写任何东西之前重读
                // workplace 子树 MAX(version)，与 plan 阶段记录的快照对比。
                // 这里必须用 tx 作用域的仓储——驱动事务持锁期间，只有 tx 面能安全
                // 查询（外层 conn 会重入驱动的 mutex 死锁）。比对在 reconcile
                // **之前**：reconcile 自己会发墓碑 / 回补版本行，先写再比会自误报。
                const revisionRepo = tx.get(SqliteVfsRevisionRepository);
                const currentMaxVersion = await revisionRepo.maxVersionUnderPrefix(...workplaceRange(projectId, sessionId));
                this.probeIfEnabled("rollback.tx.max-version-check", {
                    snapshot: plan.maxVersionSnapshot,
                    current: currentMaxVersion,
                });
                if (currentMaxVersion !== plan.maxVersionSnapshot) {
                    // 乐观锁冲突写 failed Outcome：execute 整体回滚并原样交还。
                    return { kind: "failed", error: new AppError("SESSION_FS_ROLLBACK_CONFLICT", {
                        descriptor: { key: "error.session_fs.rollback_conflict", params: { expected_message_count: plan.maxVersionSnapshot, actual_message_count: currentMaxVersion } },
                        expectedMessageCount: plan.maxVersionSnapshot,
                        actualMessageCount: currentMaxVersion,
                        sessionId,
                        messageId: anchorMessageId,
                    }) };
                }

                if (!options?.skipVfsReconcile) {
                    try {
                        const reconcileStats = await this.reconcileVfsPaths(tx, plan, options?.revisionHeadBackfill === true);
                        this.probeIfEnabled("rollback.tx.reconcile-done", {
                            restored: reconcileStats.restored,
                            deleted: reconcileStats.deleted,
                            skipped: reconcileStats.skippedSameVersion + reconcileStats.skippedSameContentHash,
                        });
                    } catch (cause) {
                        // {detail} 取嵌套 descriptor（ErrorMessage.userOf 命中时），否则退回 message 文本（spec G2 组合站点）
                        const detail = ErrorMessage.userOf(cause) ?? (isSessionFsError(cause) || isVfsError(cause) || cause instanceof Error ? cause.message : String(cause));
                        // {detail} 可能是嵌套 descriptor（ErrorMessage.userOf 命中时），translator 递归渲染——走 descriptor 参数通道。
                        // reconcile 管线的失败写 failed Outcome 整体回滚（reconcileVfsPaths 本体的抛错回滚契约不变，异常由 execute 入口收口）。
                        return { kind: "failed", error: new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { descriptor: { key: "error.session_fs.vfs_restore_failed", params: { detail } }, sessionId, messageId: anchorMessageId }) };
                    }
                }
                // CD-01 第 4 步 · tailIds 断言：TruncateTail.truncate 只吃 afterSeq、
                // 按 seq 截断却**不核对**「要删的 tail 还是不是这批 id」。间隙里插进
                // seq 更大的新消息 ⇒ 连带截断，而用户从没回滚过它；间隙里「删一条又
                // 新增一条（行数不变、id 漂移）」同理——逐 id 比对才能拦住。
                // 必须在 reconcile 之后、truncate 之前：与 skipVfsReconcile **无关**
                // （那条只跳 VFS reconcile，消息截断照跑）。
                const txMessages = tx.get(SqliteMessageRepository);
                const actualTailIds = await txMessages.listIdsAfterSeq(sessionId, plan.truncateAfterSeq);
                let sameTail = actualTailIds.length === plan.tailMessageIds.length;
                for (let i = 0; sameTail && i < actualTailIds.length; i++) {
                    sameTail = actualTailIds[i] === plan.tailMessageIds[i];
                }
                if (!sameTail) {
                    // tail 漂移写 failed Outcome 整体回滚（消息面冲突，不进重试循环）。
                    return { kind: "failed", error: new AppError("SESSION_FS_ROLLBACK_TAIL_DRIFT", {
                        descriptor: { key: "error.session_fs.rollback_tail_drift", params: { expected_message_count: plan.tailMessageIds.length, actual_message_count: actualTailIds.length } },
                        expectedMessageCount: plan.tailMessageIds.length,
                        actualMessageCount: actualTailIds.length,
                        sessionId,
                        messageId: anchorMessageId,
                    }) };
                }
                // 截断只删消息与检查点锚点；版本行的回收交提交后安排的清理任务
                // （service 提交后的 Maintenance.schedule 承载）。
                // 事务回调内必须经回调传入的 tx 取件（外层 this.repos.get 重入 mutex 死锁）。
                await this.truncateTail.truncate({messageRepo: tx.get(SqliteMessageRepository), checkpointRepo: tx.get(SqliteMessageCheckpointRepository), sessionKkv: tx.get(SqliteSessionKkvRepository)}, {sessionId: plan.sessionId, afterSeq: plan.truncateAfterSeq});
                this.probeIfEnabled("rollback.tx.truncate-done", {
                    afterSeq: plan.truncateAfterSeq,
                    tailMessages: plan.tailMessageIds.length,
                });
                return { kind: "completed", value: undefined };
            });
            // 成败分流：仅乐观锁冲突才重试；其他错误（护栏、backfill required、vfs restore
            // failed、tail drift）直接向上——tail drift 是消息面冲突，重试会重新
            // 解析 plan、把用户新发的 tail 消息吸收进截断集合，那正是这条断言
            // 要防的静默截断，所以它不进重试循环。
            // failed 的 AppError 已由入口沿 cause 链解包（驱动把事务体内抛出物包成
            // TdbcError 的包装不再外漏，T-SC11b / T-RB-FP-R3 / T-RB-FP-R4 的判定随入口收口）。
            if (txOutcome.kind === "failed") {
                const conflict = txOutcome.error.key === "SESSION_FS_ROLLBACK_CONFLICT";
                if (!conflict || attempt >= ROLLBACK_OPTIMISTIC_RETRY_LIMIT) {
                    // 事务失败原样上回 Result 通道：解出 AppError 还原业务错误码；未知抛出物
                    // 已由入口收进 INFRA_UNEXPECTED_ERROR（事务已整体回滚，无半写状态）。
                    return Result.err(txOutcome.error);
                }
                // 冲突重试前不再做其他事——重新 resolveRollbackPlan 会拉到最新的消息列表。
                continue;
            }
            if (txOutcome.kind !== "completed") {
                // 回调不产生中断分支（VFS/截断管线无可取消 hooks），cancelled/replaced 到不了这里；命中即回调契约被改动。
                return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `transaction callback produced interrupt branch: ${txOutcome.kind}` }));
            }
            this.probeIfEnabled("rollback.tx.commit", { attempt });
            // 成功 → 跳出重试循环。
            break;
        }

        return Result.ok(undefined);
    }
}
