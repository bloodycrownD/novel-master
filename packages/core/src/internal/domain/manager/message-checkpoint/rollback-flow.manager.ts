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
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { MissingRevisions } from "@/internal/domain/manager/message-checkpoint/detect-missing-revisions.manager.js";
import { RollbackAnchor } from "@/internal/domain/component/message-checkpoint/resolve-rollback-anchor.js";
import { RollbackTargetTree } from "@/internal/domain/manager/message-checkpoint/resolve-target-tree.manager.js";
import { createRestorePathOps } from "@/internal/domain/manager/message-checkpoint/restore-path.manager.js";
import { BackfillMissingRevision } from "./backfill-missing-revision.manager.js";
import type { RestorePathError, RestorePathOutcome, RestorePathPrefetch } from "@/internal/domain/manager/message-checkpoint/restore-path-model.manager.js";
import { assert } from "@/api/common/assert.js";
import { Path } from "@/api/common/path.js";
import { TruncateTail } from "@/internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.js";
import type { CheckpointRepoDeps } from "@/internal/domain/manager/message-checkpoint/checkpoint-repo-deps.manager.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ErrorGuards } from "@/api/common/errors/guards.js";
import { isSessionFsError, isVfsError } from "@/internal/domain/component/common/error-domain-guards.js";
import { ErrorMessage } from "@/api/common/i18n/error-message.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";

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

/** {@link RollbackFlowOps.toMessage} 依赖（共享仓储底座 + 消息仓储 + 连接 + VFS 装配）。 */
export interface RollbackFlowDeps extends CheckpointRepoDeps {
    readonly conn: TdbcConnection;
    readonly messageRepo: MessageRepository;
    /**
     * 回滚链分段打点探针：未注入（默认）时所有探针点零开销。
     */
    readonly probe?: RollbackProbe;
    /**
     * 事务内 VFS 服务的装配接缝：reconcile 的删除/恢复要发 `source='rollback'`
     * 的墓碑版本行，写路径权威在 service 层的 revision-aware 包装（它实现
     * {@link VfsService} 端口）。manager 不装配 service 实现，由调用方注入
     * `(tx) => RevisionAwareVfsService` 形状的工厂。
     */
    readonly createVfs: (tx: TdbcConnection) => VfsService;
}

/**
 * deps 绑死后的回滚族 ops（规格 §8.2 B10：运行时元组收成闭包、持有者构造一次）。
 */
export interface RollbackFlowOps {
    /**
     * Forward-restores the workspace to an anchor checkpoint tree and truncates tail state.
     *
     * 乐观锁重试循环：plan 解析（多次 await 读）与事务开始之间有 TOCTOU 间隙，
     * 事务内重读子树 MAX(version) 与快照对比，不一致代表间隙期间有写入，重试整个
     * plan+事务。冲突持续超过上限才向上报 ROLLBACK_CONFLICT，避免在高频写入会话上死循环。
     */
    toMessage(params: { readonly sessionId: string; readonly projectId: string; readonly anchorMessageId: string; readonly options?: RollbackOptions }): Promise<Result<void, AppError>>;
}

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

// nm-style: keep-public — DefaultMessageRollbackService 构造体绑定的 ops 工厂（元组收闭包、持有者构造一次），实现体不能内联进构造体。
// nm-style: keep-bare — 规格 §8.2 B10 指名的回滚族 ops 工厂，与 createBackfillRunnerOps / createBackfillBaselineOps 同款裸函数形态；唯一生产消费方 DefaultMessageRollbackService 构造体绑定。
export function createRollbackFlowOps(deps: RollbackFlowDeps): RollbackFlowOps {
    const { conn, probe } = deps;

    /** 探针 helper：未注入时直接返回（detail 已在调用点求值——量小的标量，大对象计算由调用方自行包在本 helper 之外）。 */
    const probeIfEnabled = (label: string, detail: Record<string, number | string>): void => {
        if (probe != null) probe(label, detail);
    };

    /**
     * plan 解析是独立只读阶段：多次 await 读装配出事务乐观锁依据的不可变 RollbackPlan
     * 快照（anchor/tail/MAX(version)），与重试/事务编排分离。
     *
     * nm-style: keep-local — 独立只读 IO 阶段（多次 await 读），内联进重试循环会把状态机拆散。
     */
    const resolveRollbackPlan = async (sessionId: string, projectId: string, anchorMessageId: string): Promise<Result<RollbackPlan, AppError>> => {
        const clicked = await deps.messageRepo.findById(anchorMessageId);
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
        const messagesRead = await deps.messageRepo.listBySessionFromSeq(sessionId, clicked.seq);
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
            probeIfEnabled("rollback.plan.messages", {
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
            const priorMessageId = await deps.checkpointRepo.findCheckpointMessageIdAtOrBefore(sessionId, anchor.seq - 1);
            const priorRecord = priorMessageId == null ? null : await deps.checkpointRepo.loadRecordTree(sessionId, priorMessageId);
            targetTree = priorRecord == null ? new Map() : RollbackTargetTree.absoluteTree(projectId, sessionId, priorRecord);
            // prior 为空时回退到 anchor 自身的 checkpoint。
            // 角色卡 / ZIP 导入会在事务末尾给空 checkpoint 的 message 补 baseline 快照，
            // 这样「导入后聊一轮再回滚首条 user」时，虽然 prior（seq<anchor.seq）为空，
            // 但 anchor 自身有 baseline checkpoint 可用，回滚到导入后的状态而非空树。
            if (targetTree.size === 0) {
                const anchorRecord = await deps.checkpointRepo.loadRecordTree(sessionId, anchor.id);
                if (anchorRecord != null) {
                    targetTree = RollbackTargetTree.absoluteTree(projectId, sessionId, anchorRecord);
                }
            }
            // undo_send 始终按 prior 基线 diff 当前工作区。空 targetTree 历史上意味着
            // 「删光会话文件」，但 S-13 护栏已在 toMessage 拦住空 targetTree 的
            // reconcile 调用，避免误删；这里保持 hasDirectTargetTree 语义不变。
            hasDirectTargetTree = true;
        } else {
            const directTargetRecord = await deps.checkpointRepo.loadRecordTree(sessionId, anchor.id);
            const resolution = await RollbackTargetTree.resolve(deps.checkpointRepo, projectId, sessionId, anchor.id, anchor.seq);
            targetTree = resolution.tree;
            hasDirectTargetTree = directTargetRecord != null;
        }

        // CD-01 第 3 步：plan 段只产出 **tail 记录反解出的删候选**，真正的删集合
        // 在事务内用 live 快照重算（见 reconcileVfsPaths 内的删集合半段）。
        const tailDerivedDeletePaths = new Set<string>();
        if (tailMessageIds.length > 0) {
            // tail 各消息记录里的相对路径按锚点会话前缀拼回绝对路径，判是否落在
            // targetTree 外（需删除）。
            const tailPaths = await deps.checkpointRepo.listRecordPathsForMessages(sessionId, tailMessageIds);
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
        const maxVersionSnapshot = await deps.revisionRepo.maxVersionUnderPrefix(workplaceRoot, workplaceRangeEnd);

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
    };

    /**
     * 事务内 VFS restore / delete 是独立 IO 管线：live 快照与删除集合在事务内单次扫描
     * 重算，「先删 targetTree 外路径、再按路径恢复 / 复活」是顺序不变量。**调用方必须在
     * 事务回调内**：VFS 服务的删除/恢复靠抛错驱动整体回滚。
     *
     * nm-style: keep-local — 事务内独立 IO 管线（单次 live 扫描 + 先删后恢复的顺序不变量），内联进重试循环会把状态机拆散。
     */
    const reconcileVfsPaths = async (tx: TdbcConnection, plan: RollbackPlan, useRevisionHeadBackfill: boolean): Promise<VfsReconcileStats> => {
        const { targetTree, tailDerivedDeletePaths, projectId, sessionId, hasDirectTargetTree } = plan;
        // 统一路径模型：单树服务 + 绝对路径。
        // source='rollback'：回滚删除 targetTree 外 live 文件（含 S-4 的「当时无文件」
        // 墓碑删除）发 source='rollback' 的墓碑版本行——删除也是版本（§3.2），在文件
        // 历史可见；「回滚恢复不产生版本」特指把指针拨回的那一半。
        const vfs = deps.createVfs(tx);
        // 事务回调内必须用回调传入的 tx 现造仓储——外层根连接在事务持有连接互斥锁
        // 期间不可用（tdbc 驱动 mutex 语义），那是死锁不是报错。
        const entryRepo = new SqliteVfsEntryRepository(tx);
        const revisionRepo = new SqliteVfsRevisionRepository(tx);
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
        const contentStore = new SqliteVfsContentStore(tx);
        // restore ops 事务作用域内现建一次（deps 绑死，循环内复用）。
        const restoreOps = createRestorePathOps({ vfs, revisionRepo, entryRepo, contentStore });

        let skippedSameVersion = 0;
        let skippedSameContentHash = 0;
        let restored = 0;
        let deleted = 0;

        // 先清 targetTree 外的 live 路径，再做写盘恢复：rename 后回滚（快照语义）
        // 时旧路径在恢复集合（复活 entry）、现路径在删集合（墓碑 entry）——先删现
        // 路径才能按旧路径复活，反序会撞路径唯一约束。普通场景两个集合不相交，
        // 顺序无影响。
        for (const logicalPath of pathsNeedDelete) {
            const removed = await vfs.delete(logicalPath);
            // NOT_FOUND 等于已删（幂等）；其它已知失败升级为 throw 保回滚（总纲 §五例外 2），
            // 解包字收口在 unwrapOrRollback（门⑦）。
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
                    const removed = await vfs.delete(logicalPath);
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
                    const backfilled = await BackfillMissingRevision.backfillIfNeeded({ revisionRepo, entryRepo, contentStore, logicalPath, targetVersion: version });
                    if (backfilled.ok) {
                        restoreResult = await restoreOps.restoreToRevision({ logicalPath, version, liveHeadByPath, prefetch: prefetchForRestore });
                    } else {
                        restoreResult = Result.err(backfilled.error);
                    }
                }
            } else {
                restoreResult = await restoreOps.restoreToRevision({ logicalPath, version, liveHeadByPath, prefetch: prefetchForRestore });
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
    };


    return {
        /**
         * Forward-restores the workspace to an anchor checkpoint tree and truncates tail state.
         *
         * 乐观锁重试循环：plan 解析（多次 await 读）与事务开始之间有 TOCTOU 间隙，
         * 事务内重读子树 MAX(version) 与快照对比，不一致代表间隙期间有写入，重试整个
         * plan+事务。冲突持续超过上限才向上报 ROLLBACK_CONFLICT，避免在高频写入会话上死循环。
         *
         * nm-style: keep-public — RollbackFlowOps 契约方法（规格 §8.2 B10），持有者构造体绑定 ops，实现不能内联进调用点。
         */
        async toMessage({ sessionId, projectId, anchorMessageId, options }): Promise<Result<void, AppError>> {
            probeIfEnabled("rollback.begin", { sessionId });

            for (let attempt = 1; ; attempt++) {
                const planResult = await resolveRollbackPlan(sessionId, projectId, anchorMessageId);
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
                    const liveHeads = await SessionFiles.listHeads(deps.entryRepo, projectId, sessionId);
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
                    const detected = await MissingRevisions.findPointers({ revisionRepo: deps.revisionRepo }, { targetTree: plan.targetTree, pathsToReconcile: pathsToDetect });
                    if (!detected.ok) return Result.err(detected.error);
                    const missing = detected.value;
                    if (missing.length > 0 && !options?.revisionHeadBackfill) {
                        // details 保留 camelCase 数组（RollbackErrorGuards.readRevisionBackfillMissingPaths / IPC 提取消费），模板参数才 join 成串。
                        const descriptor = { key: "error.session_fs.rollback_revision_backfill_required", params: { missing_logical_paths: missing.join(", ") } } as const;
                        return Result.err(new AppError("SESSION_FS_ROLLBACK_REVISION_BACKFILL_REQUIRED", { descriptor, missingLogicalPaths: missing, sessionId, messageId: anchorMessageId }));
                    }
                }

                try {
                    await conn.transaction(async (tx) => {
                        probeIfEnabled("rollback.tx.begin", { attempt });
                        // 文件面乐观锁——事务刚开始、未写任何东西之前重读
                        // workplace 子树 MAX(version)，与 plan 阶段记录的快照对比。
                        // 这里必须用 tx 作用域的仓储——驱动事务持锁期间，只有 tx 面能安全
                        // 查询（外层 conn 会重入驱动的 mutex 死锁）。比对在 reconcile
                        // **之前**：reconcile 自己会发墓碑 / 回补版本行，先写再比会自误报。
                        const revisionRepo = new SqliteVfsRevisionRepository(tx);
                        const currentMaxVersion = await revisionRepo.maxVersionUnderPrefix(...workplaceRange(projectId, sessionId));
                        probeIfEnabled("rollback.tx.max-version-check", {
                            snapshot: plan.maxVersionSnapshot,
                            current: currentMaxVersion,
                        });
                        if (currentMaxVersion !== plan.maxVersionSnapshot) {
                            throw new AppError("SESSION_FS_ROLLBACK_CONFLICT", {
                                descriptor: { key: "error.session_fs.rollback_conflict", params: { expected_message_count: plan.maxVersionSnapshot, actual_message_count: currentMaxVersion } },
                                expectedMessageCount: plan.maxVersionSnapshot,
                                actualMessageCount: currentMaxVersion,
                                sessionId,
                                messageId: anchorMessageId,
                            });
                        }

                        if (!options?.skipVfsReconcile) {
                            try {
                                const reconcileStats = await reconcileVfsPaths(tx, plan, options?.revisionHeadBackfill === true);
                                probeIfEnabled("rollback.tx.reconcile-done", {
                                    restored: reconcileStats.restored,
                                    deleted: reconcileStats.deleted,
                                    skipped: reconcileStats.skippedSameVersion + reconcileStats.skippedSameContentHash,
                                });
                            } catch (cause) {
                                // {detail} 取嵌套 descriptor（ErrorMessage.userOf 命中时），否则退回 message 文本（spec G2 组合站点）
                                const detail = ErrorMessage.userOf(cause) ?? (isSessionFsError(cause) || isVfsError(cause) || cause instanceof Error ? cause.message : String(cause));
                                // {detail} 可能是嵌套 descriptor（ErrorMessage.userOf 命中时），translator 递归渲染——走 descriptor 参数通道。
                                throw new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { descriptor: { key: "error.session_fs.vfs_restore_failed", params: { detail } }, sessionId, messageId: anchorMessageId });
                            }
                        }
                        // CD-01 第 4 步 · tailIds 断言：TruncateTail.truncate 只吃 afterSeq、
                        // 按 seq 截断却**不核对**「要删的 tail 还是不是这批 id」。间隙里插进
                        // seq 更大的新消息 ⇒ 连带截断，而用户从没回滚过它；间隙里「删一条又
                        // 新增一条（行数不变、id 漂移）」同理——逐 id 比对才能拦住。
                        // 必须在 reconcile 之后、truncate 之前：与 skipVfsReconcile **无关**
                        // （那条只跳 VFS reconcile，消息截断照跑）。
                        const txMessages = new SqliteMessageRepository(tx);
                        const actualTailIds = await txMessages.listIdsAfterSeq(sessionId, plan.truncateAfterSeq);
                        let sameTail = actualTailIds.length === plan.tailMessageIds.length;
                        for (let i = 0; sameTail && i < actualTailIds.length; i++) {
                            sameTail = actualTailIds[i] === plan.tailMessageIds[i];
                        }
                        if (!sameTail) {
                            throw new AppError("SESSION_FS_ROLLBACK_TAIL_DRIFT", {
                                descriptor: { key: "error.session_fs.rollback_tail_drift", params: { expected_message_count: plan.tailMessageIds.length, actual_message_count: actualTailIds.length } },
                                expectedMessageCount: plan.tailMessageIds.length,
                                actualMessageCount: actualTailIds.length,
                                sessionId,
                                messageId: anchorMessageId,
                            });
                        }
                        // 截断只删消息与检查点锚点；版本行的回收交提交后安排的清理任务
                        // （service 提交后的 Maintenance.schedule 承载）。
                        // 事务回调内必须用回调传入的 tx 现造仓储（外层 conn 重入 mutex 死锁）。
                        await TruncateTail.truncate({messageRepo: new SqliteMessageRepository(tx), checkpointRepo: new SqliteMessageCheckpointRepository(tx), sessionKkv: new SqliteSessionKkvRepository(tx)}, {sessionId: plan.sessionId, afterSeq: plan.truncateAfterSeq});
                        probeIfEnabled("rollback.tx.truncate-done", {
                            afterSeq: plan.truncateAfterSeq,
                            tailMessages: plan.tailMessageIds.length,
                        });
                    });
                    probeIfEnabled("rollback.tx.commit", { attempt });
                    // 成功 → 跳出重试循环。
                    break;
                } catch (error) {
                    // 仅乐观锁冲突才重试；其他错误（护栏、backfill required、vfs restore
                    // failed、tail drift）直接向上——tail drift 是消息面冲突，重试会重新
                    // 解析 plan、把用户新发的 tail 消息吸收进截断集合，那正是这条断言
                    // 要防的静默截断，所以它不进重试循环。
                    // 判定走 cause 链解包：驱动会把事务体内抛出的非 TdbcError 包一层，裸 AppErrorOps.is
                    // 判不中 ⇒ 重试从未生效（T-SC11b / T-RB-FP-R3 / T-RB-FP-R4 暴露）——统一走
                    // ErrorGuards.unwrapTxDomainError（visited 防环，取代手写深度上限循环）。
                    const txDomain = ErrorGuards.unwrapTxDomainError(error);
                    const conflict = txDomain != null && txDomain.key === "SESSION_FS_ROLLBACK_CONFLICT";
                    if (!conflict || attempt >= ROLLBACK_OPTIMISTIC_RETRY_LIMIT) {
                        // 事务抛出物解包后回返回值通道：解出 AppError 还原业务错误码；余下未知抛出物
                        // 收进 INFRA_UNEXPECTED_ERROR（事务已整体回滚，无半写状态）。
                        if (txDomain != null) return Result.err(txDomain);
                        return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
                    }
                    // 冲突重试前不再做其他事——重新 resolveRollbackPlan 会拉到最新的消息列表。
                }
            }

            return Result.ok(undefined);
        },
    };
}
