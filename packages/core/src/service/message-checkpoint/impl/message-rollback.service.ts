/**
 * Default {@link MessageRollbackService} implementation.
 *
 * 统一路径 + 紧凑记录形态（spec 变更点 23）：plan 段不再做 live 全树扫描（目标树
 * 来自锚点记录）；文件面乐观锁 = 锚点会话 workplace 子树内 `MAX(version)` 快照
 * （单行查询，走 `idx_vfs_revision_path`），消息面观测量 = afterSeq 后消息 id 序列
 * 逐 id 比对；live 扫描 / 删集合收窄 workplace 子树、事务内单次扫描；恢复按路径；
 * 回滚删除 targetTree 之外的 live 文件发墓碑版本行（source='rollback'）；
 * head_version=0 的记录条目按「当时无文件」处理（S-4 拍板）。
 *
 * @module service/message-checkpoint/impl/message-rollback.service
 */

import type { ChatMessageData } from "@/domain/chat/model/message.js";
import { ChatMessage } from "@/domain/chat/logic/message/chat-message.js";
import type { RollbackMode } from "@/domain/chat/presentation/rollback-confirm.js";
import { SessionFiles } from "@/domain/message-checkpoint/logic/list-session-files.js";
import { MissingRevisions } from "@/domain/message-checkpoint/logic/detect-missing-revisions.js";
import { RollbackAnchor } from "@/domain/message-checkpoint/logic/resolve-rollback-anchor.js";
import { RollbackTargetTree } from "@/domain/message-checkpoint/logic/resolve-target-tree.js";
import { RestorePath } from "@/domain/message-checkpoint/logic/restore-path.js";
import type { RestorePathPrefetch } from "@/domain/message-checkpoint/logic/restore-path-model.js";
import { Maintenance } from "@/domain/maintenance/maintenance-registry.js";
import { assert } from "@/common/assert.js";
import { Path } from "@/common/path.js";
import { TruncateTail } from "@/service/message-checkpoint/checkpoint-repo-wiring.js";
import { MessageCheckpointFactory } from "@/service/message-checkpoint/message-checkpoint-factory.js";
import type { CheckpointRepoDeps } from "@/domain/message-checkpoint/model/checkpoint-repo-deps.js";
import type { MessageRepository } from "@/domain/chat/repositories/message.port.js";
import { SqliteVfsContentStore } from "@/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { SqliteMessageRepository } from "@/domain/chat/repositories/impl/sqlite-message.repository.js";
import { AppError, AppErrorOps } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import { ErrorGuards, isSessionFsError, isVfsError } from "@/errors/guards.js";
import { ErrorMessage } from "@/i18n/error-message.js";
import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import { TdbcTransaction } from "@/infra/tdbc/logic/transaction-helper.js";
import { SessionApiPromptTokenEntry } from "@/infra/tokenizer/logic/session-api-prompt-token-store.js";
import { SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/domain/session-kkv/model/session-kkv-domains.js";
import { DefaultVfsService } from "@/service/vfs/impl/vfs.service.js";
import { RevisionAwareVfsService } from "@/service/vfs/impl/revision-aware-vfs.service.js";
import { SessionKkvServiceFactory } from "@/service/session-kkv/create-session-kkv-service.js";
import { LogFactory } from "@/infra/log/logger.js";
import type { MessageRollbackService, RollbackOptions, RollbackProbe } from "../message-rollback.port.js";

const log = LogFactory.create("message-checkpoint.rollback");

/** Dependencies for {@link DefaultMessageRollbackService}（共享仓储底座 + 消息仓储 + 连接）。 */
interface MessageRollbackServiceDeps extends CheckpointRepoDeps {
    readonly conn: TdbcConnection;
    readonly messageRepo: MessageRepository;
    /**
   * 回滚链分段打点探针（rollback-large-jank Step 1）：未注入（默认）时
   * 所有探针点零开销；注入方负责 __DEV__ 门控（见 RollbackProbe 注释）。
   */
    readonly probe?: RollbackProbe;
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
   * 变更点 23：文件面乐观锁快照 = plan 解析时锚点会话 workplace 子树内的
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

/**
 * Forward-restores the workspace to an anchor checkpoint tree and truncates tail state.
 */
export class DefaultMessageRollbackService implements MessageRollbackService {
    constructor(private readonly deps: MessageRollbackServiceDeps) {}

    async rollbackToMessage(sessionId: string, projectId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        // 回滚选项互斥（跳过 VFS reconcile 与缺失回补同开没有合法语义）：入参校验失败走返回值（错误通道迁移五期）。
        if (options?.skipVfsReconcile && options?.revisionHeadBackfill) {
            return Result.err(new AppError("SESSION_FS_INVALID_ROLLBACK_OPTIONS", { descriptor: { key: "error.session_fs.invalid_rollback_options" } }));
        }
        this.probeIfEnabled("rollback.begin", { sessionId });

        // 乐观锁重试循环：plan 解析（多次 await 读）与事务开始之间有 TOCTOU 间隙，
        // 事务内重读子树 MAX(version) 与快照对比，不一致代表间隙期间有写入，重试整个
        // plan+事务。冲突持续超过上限才向上报 ROLLBACK_CONFLICT，避免在高频写入会话上死循环。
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
            // 反过来多删 ⇒ 两处门口径必须同改（见 resolve-reconcile-paths 的对称注释）。
            // 仅 live 树非空时才有破坏力：会话本身无文件时删无可删，正常放行，
            // 回滚表现为纯截断。skipVfsReconcile 只截断消息、不碰文件，放行。
            if (!options?.skipVfsReconcile && plan.targetTree.size === 0) {
                const liveHeads = await SessionFiles.listHeads(this.deps.entryRepo, projectId, sessionId);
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
                const detected = await MissingRevisions.findPointers({ revisionRepo: this.deps.revisionRepo }, { targetTree: plan.targetTree, pathsToReconcile: pathsToDetect });
                if (!detected.ok) return Result.err(detected.error);
                const missing = detected.value;
                if (missing.length > 0 && !options?.revisionHeadBackfill) {
                    // details 保留 camelCase 数组（RollbackErrorGuards.readRevisionBackfillMissingPaths / IPC 提取消费），模板参数才 join 成串。
                    const descriptor = { key: "error.session_fs.rollback_revision_backfill_required", params: { missing_logical_paths: missing.join(", ") } } as const;
                    return Result.err(new AppError("SESSION_FS_ROLLBACK_REVISION_BACKFILL_REQUIRED", { descriptor, missingLogicalPaths: missing, sessionId, messageId: anchorMessageId }));
                }
            }

            try {
                await this.deps.conn.transaction(async (tx) => {
                    this.probeIfEnabled("rollback.tx.begin", { attempt });
                    // 变更点 23：文件面乐观锁——事务刚开始、未写任何东西之前重读
                    // workplace 子树 MAX(version)，与 plan 阶段记录的快照对比。
                    // 这里必须用 tx 作用域的仓储——驱动事务持锁期间，只有 tx 面能安全
                    // 查询（外层 conn 会重入驱动的 mutex 死锁）。比对在 reconcile
                    // **之前**：reconcile 自己会发墓碑 / 回补版本行，先写再比会自误报。
                    const txRepos = MessageCheckpointFactory.createRepoDeps(tx);
                    const currentMaxVersion = await txRepos.revisionRepo.maxVersionUnderPrefix(...this.workplaceRange(projectId, sessionId));
                    this.probeIfEnabled("rollback.tx.max-version-check", {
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
                    // （变更点 24；本方法提交后的 Maintenance.schedule 承载）。
                    await TruncateTail.truncate(MessageCheckpointFactory.createTruncateTailDeps(tx), {
                        sessionId: plan.sessionId,
                        afterSeq: plan.truncateAfterSeq,
                    });
                    this.probeIfEnabled("rollback.tx.truncate-done", {
                        afterSeq: plan.truncateAfterSeq,
                        tailMessages: plan.tailMessageIds.length,
                    });
                });
                this.probeIfEnabled("rollback.tx.commit", { attempt });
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

        // 回滚成功后可见 prompt 变了：API 占用双删（进程内热层 + session KKV
        // 行）。本类只持有 conn，就地建一个无状态的 SessionKkvService（删除在
        // `conn.transaction` 块外，已 await，失败只吞 warn）。
        await SessionApiPromptTokenEntry.invalidate(SessionKkvServiceFactory.create(this.deps.conn), sessionId);
        // 回滚物理删尾：工具调用数缓存一并失效（含 hidden 口径下被删的 assistant
        // 行不再计入）。写哨兵空串而非 delete（cr-fix-spec-r2 s3/B-1：与读口
        // 「现算回填前复核原值」配合防陈旧回写），best-effort 同上。
        try {
            await SessionKkvServiceFactory.create(this.deps.conn).set(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY, "");
        } catch (error) {
            log.warn(`工具调用数缓存失效失败（下次读数将现算）：${error instanceof Error ? error.message : String(error)}`);
        }
        // 提交后安排清理（变更点 23 + §3.5 安排点②）：被撤销轮次的版本行交
        // version-cleanup 现算引用后收走，被删锚点释放的孤儿 record 交
        // checkpoint-record-gc。fire-and-forget：不 await、不阻塞
        // rollbackToMessage resolve；放在失效 await 之后排队，避免清理先占连接把
        // 失效挂点挡在后面。
        Maintenance.schedule(this.deps.conn, "version-cleanup", "checkpoint-record-gc");
        this.probeIfEnabled("rollback.done", { sessionId });
        return Result.ok(undefined);
    }

    /**
   * 锚点会话 workplace 子树的范围参数（回滚乐观锁的观测范围，live 扫描 / 删集合
   * 同此口径——会话 meta/ 不参与任何回滚集合）。
   */
    private workplaceRange(projectId: string, sessionId: string): readonly [string, string] {
        const root = SessionFiles.workplaceRoot(projectId, sessionId);
        return [root, Path.subtreeRangeEnd(root)];
    }

    /**
   * 探针 helper：未注入时直接返回（detail 已在调用点求值——量小的标量，
   * 大对象计算由调用方自行包在本 helper 之外），注入时透传给探针。
   */
    private probeIfEnabled(label: string, detail: Record<string, number | string>): void {
        const probe = this.deps.probe;
        if (probe == null) {
            return;
        }
        probe(label, detail);
    }

    /**
   * nm-style: keep-local — plan 解析是独立只读阶段：多次 await 读装配出事务乐观锁依据的
   * 不可变 RollbackPlan 快照（anchor/tail/MAX(version)），内联会把 plan 装配与重试/事务编排混层。
   */
    private async resolveRollbackPlan(sessionId: string, projectId: string, anchorMessageId: string): Promise<Result<RollbackPlan, AppError>> {
        const clicked = await this.deps.messageRepo.findById(anchorMessageId);
        if (clicked == null) {
            const descriptor = { key: "error.session_fs.rollback_message_not_found", params: { message_id: anchorMessageId } } as const;
            return Result.err(new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { descriptor, messageId: anchorMessageId }));
        }
        if (clicked.sessionId !== sessionId) {
            const descriptor = { key: "error.session_fs.rollback_message_session_mismatch", params: { message_id: anchorMessageId } } as const;
            return Result.err(new AppError("SESSION_FS_ROLLBACK_MESSAGE_SESSION_MISMATCH", { descriptor, messageId: anchorMessageId, sessionId }));
        }

        // plan 拉取收窄（rollback-large-jank Step 2）：锚点解析只做 tool_result
        // 前向配对（seq 更大方向）、tail 过滤只取锚点之后，锚点之前的消息对 plan
        // 无用——拉取下界 = 触发消息（clicked）的 seq（含），大会话不再把锚点
        // 之前的几百行 content_json 拉回来白 parse 一遍。
        const messagesRead = await this.deps.messageRepo.listBySessionFromSeq(sessionId, clicked.seq);
        if (messagesRead.kind === "failed") return Result.err(messagesRead.error);
        // plan 装配阶段未注入 hooks：中断分支不可达，命中即不变量破坏（断言而非取消语义）。
        assert(messagesRead.kind === "completed", "resolveRollbackPlan 未注入 hooks，listBySessionFromSeq 不应产生中断");
        const messagesFromClicked = messagesRead.value;
        if (this.deps.probe != null) {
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
            const priorMessageId = await this.deps.checkpointRepo.findCheckpointMessageIdAtOrBefore(sessionId, anchor.seq - 1);
            const priorRecord = priorMessageId == null ? null : await this.deps.checkpointRepo.loadRecordTree(sessionId, priorMessageId);
            targetTree = priorRecord == null ? new Map() : RollbackTargetTree.absoluteTree(projectId, sessionId, priorRecord);
            // prior 为空时回退到 anchor 自身的 checkpoint。
            // 角色卡 / ZIP 导入会在事务末尾给空 checkpoint 的 message 补 baseline 快照，
            // 这样「导入后聊一轮再回滚首条 user」时，虽然 prior（seq<anchor.seq）为空，
            // 但 anchor 自身有 baseline checkpoint 可用，回滚到导入后的状态而非空树。
            if (targetTree.size === 0) {
                const anchorRecord = await this.deps.checkpointRepo.loadRecordTree(sessionId, anchor.id);
                if (anchorRecord != null) {
                    targetTree = RollbackTargetTree.absoluteTree(projectId, sessionId, anchorRecord);
                }
            }
            // undo_send 始终按 prior 基线 diff 当前工作区。空 targetTree 历史上意味着
            // 「删光会话文件」，但 S-13 护栏已在 rollbackToMessage 拦住空 targetTree 的
            // reconcile 调用，避免误删；这里保持 hasDirectTargetTree 语义不变。
            hasDirectTargetTree = true;
        } else {
            const directTargetRecord = await this.deps.checkpointRepo.loadRecordTree(sessionId, anchor.id);
            const resolution = await RollbackTargetTree.resolve(this.deps.checkpointRepo, projectId, sessionId, anchor.id, anchor.seq);
            targetTree = resolution.tree;
            hasDirectTargetTree = directTargetRecord != null;
        }

        // CD-01 第 3 步：plan 段只产出 **tail 记录反解出的删候选**，真正的删集合
        // 在事务内用 live 快照重算（见 reconcileVfsPaths 内的删集合半段）。
        const tailDerivedDeletePaths = new Set<string>();
        if (tailMessageIds.length > 0) {
            // tail 各消息记录里的相对路径按锚点会话前缀拼回绝对路径，判是否落在
            // targetTree 外（需删除）。
            const tailPaths = await this.deps.checkpointRepo.listRecordPathsForMessages(sessionId, tailMessageIds);
            for (const relativePath of tailPaths) {
                const logicalPath = SessionFiles.workplacePath(projectId, sessionId, relativePath);
                if (!targetTree.has(logicalPath)) {
                    tailDerivedDeletePaths.add(logicalPath);
                }
            }
        }

        // 变更点 23：文件面乐观锁快照——锚点会话 workplace 子树内 MAX(version)。
        // 单行查询（idx_vfs_revision_path），plan 段不再做 live 全树扫描。
        const [workplaceRoot, workplaceRangeEnd] = this.workplaceRange(projectId, sessionId);
        const maxVersionSnapshot = await this.deps.revisionRepo.maxVersionUnderPrefix(workplaceRoot, workplaceRangeEnd);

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
   * nm-style: keep-local — 事务内 VFS restore / delete 是独立 IO 管线：live 快照与删除集合
   * 在事务内单次扫描重算，「先删 targetTree 外路径、再按路径恢复 / 复活」是顺序不变量；
   * 内联会把这段状态机拆进 rollbackToMessage 的重试/事务编排。
   */
    private async reconcileVfsPaths(tx: TdbcConnection, plan: RollbackPlan, useRevisionHeadBackfill: boolean): Promise<VfsReconcileStats> {
        const { targetTree, tailDerivedDeletePaths, projectId, sessionId, hasDirectTargetTree } = plan;
        // 统一路径模型：单树服务 + 绝对路径（scoped 壳随变更点 12 收编）。
        // source='rollback'：回滚删除 targetTree 外 live 文件（含 S-4 的「当时无文件」
        // 墓碑删除）发 source='rollback' 的墓碑版本行——删除也是版本（§3.2），在文件
        // 历史可见；「回滚恢复不产生版本」特指把指针拨回的那一半。
        const vfs = new RevisionAwareVfsService(tx, new DefaultVfsService(new SqliteVfsEntryRepository(tx)), { source: "rollback" });
        const { entryRepo, revisionRepo } = MessageCheckpointFactory.createRepoDeps(tx);
        // 变更点 23：事务内单次 live 扫描（workplace 子树）。删集合与恢复短路共用
        // 这一份快照——不复用 plan 段读数（两个时刻的树，短路的依据可能在事务里早已
        // 不成立），也不做第二次扫描（PRD 验收「回滚过程对工作区的扫描从两遍减到一遍」）。
        const liveHeadRows = await SessionFiles.listHeads(entryRepo, projectId, sessionId);
        // 「需删除路径」在事务内用上面这份 live 快照重算——不新增第二次 live 扫描。
        // 与 rollbackToMessage 的空树护栏（S-13）同口径：rewind 分支在 targetTree 为空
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
        // 会有 stale prefetch——此处有意不放 revisionMetaByKey，由 RestorePath.restoreToRevision
        // 逐条 findMetaByPathAndVersion 查最新 meta，不并入 prefetch。
        const prefetchForRestore = useRevisionHeadBackfill ? restorePrefetch : prefetch;
        // 复活已删 entry 分支需要 contentStore：put 幂等确保目标 blob 在位并回取
        // 权威 content_hash（对齐 resetHeadToVersion 的做法）。
        const contentStore = new SqliteVfsContentStore(tx);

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
                // S-4 拍板：head_version=0 的记录条目按「当时无文件」处理——live 有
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
            let restoreResult: Awaited<ReturnType<typeof RestorePath.restoreToRevision>>;
            if (useRevisionHeadBackfill) {
                const backfilled = await RestorePath.restoreToRevisionWithBackfill({ vfs, revisionRepo, entryRepo, tx }, { logicalPath, version, liveHeadByPath, prefetch: prefetchForRestore });
                restoreResult = backfilled.map((r) => r.outcome);
            } else {
                restoreResult = await RestorePath.restoreToRevision({ vfs, revisionRepo, entryRepo, contentStore }, { logicalPath, version, liveHeadByPath, prefetch: prefetchForRestore });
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
}
