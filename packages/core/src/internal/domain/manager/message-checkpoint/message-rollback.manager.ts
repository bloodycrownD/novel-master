/**
 * Default {@link MessageRollbackService} implementation.
 *
 * 回滚状态机本体（plan 解析、乐观锁重试循环、事务内 VFS reconcile + tail 截断）
 * 在 {@link RollbackFlow.toMessage}；本类只注入事务内 VFS 装配（revision-aware
 * 包装，service 层的写路径权威）并收口提交后的失效挂点与清理安排。
 *
 * @module domain/manager/message-checkpoint/message-rollback
 */

import { RollbackFlow, type RollbackOptions, type RollbackProbe } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import type { CheckpointRepoDeps } from "@/internal/domain/manager/message-checkpoint/checkpoint-repo-deps.manager.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import { SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/api/model/session-kkv/session-kkv-domains.js";
import { createSessionKkvService } from "@/internal/domain/repo/session-kkv/create-session-kkv-service.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { LogFactory } from "@/api/common/log/logger.js";

const log = LogFactory.create("message-checkpoint.rollback");

/** {@link MessageCheckpointFactory.createRollback} 可选装配项（均缺省 = 现状行为）。 */
export interface MessageRollbackServiceOptions {
    /**
   * 回滚链分段打点探针（rollback-large-jank Step 1）：mobile 在 __DEV__
   * 下注入；desktop/cli 不注入（恒 no-op）。
   */
    readonly probe?: RollbackProbe;
    /**
   * plan 拉取列表行解析的片间让步（rollback-large-jank Step 2）：mobile
   * 传 createQuantumYield(16)；缺省不传 → 直通同步 map（现状行为）。
   */
    readonly yieldFn?: () => Promise<void>;
}

/** Dependencies for {@link DefaultMessageRollbackService}（共享仓储底座 + 消息仓储 + 连接）。 */
interface MessageRollbackServiceDeps extends CheckpointRepoDeps {
    readonly conn: TdbcConnection;
    readonly messageRepo: MessageRepository;
    /**
   * 回滚链分段打点探针（rollback-large-jank Step 1）：未注入（默认）时
   * 所有探针点零开销；注入方负责 __DEV__ 门控（见 RollbackProbe 注释）。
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
 * Forward-restores the workspace to an anchor checkpoint tree and truncates tail state.
 */
export class DefaultMessageRollbackService {
    constructor(private readonly deps: MessageRollbackServiceDeps) {}

    async rollbackToMessage(sessionId: string, projectId: string, anchorMessageId: string, options?: RollbackOptions): Promise<Result<void, AppError>> {
        // 回滚选项互斥（跳过 VFS reconcile 与缺失回补同开没有合法语义）：入参校验失败走返回值（错误通道迁移五期）。
        if (options?.skipVfsReconcile && options?.revisionHeadBackfill) {
            return Result.err(new AppError("SESSION_FS_INVALID_ROLLBACK_OPTIONS", { descriptor: { key: "error.session_fs.invalid_rollback_options" } }));
        }
        // 重试循环 + 事务体在 RollbackFlow；事务内 VFS 用 revision-aware 包装装配
        //（source='rollback'：墓碑删除的版本行来源标记），工厂在事务回调内以 tx 现造。
        const rolled = await RollbackFlow.toMessage(this.deps, { sessionId, projectId, anchorMessageId, options });
        if (!rolled.ok) return Result.err(rolled.error);

        // 回滚成功后可见 prompt 变了：API 占用双删（进程内热层 + session KKV
        // 行）。本类只持有 conn，就地建一个无状态的 SessionKkvService（删除在
        // `conn.transaction` 块外，已 await，失败只吞 warn）。
        await SessionApiPromptTokenEntry.invalidate(createSessionKkvService(this.deps.conn), sessionId);
        // 回滚物理删尾：工具调用数缓存一并失效（含 hidden 口径下被删的 assistant
        // 行不再计入）。写哨兵空串而非 delete（cr-fix-spec-r2 s3/B-1：与读口
        // 「现算回填前复核原值」配合防陈旧回写），best-effort 同上。
        try {
            await createSessionKkvService(this.deps.conn).set(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY, "");
        } catch (error) {
            log.warn(`工具调用数缓存失效失败（下次读数将现算）：${error instanceof Error ? error.message : String(error)}`);
        }
        // 提交后安排清理（变更点 23 + §3.5 安排点②）：被撤销轮次的版本行交
        // version-cleanup 现算引用后收走，被删锚点释放的孤儿 record 交
        // checkpoint-record-gc。fire-and-forget：不 await、不阻塞
        // rollbackToMessage resolve；放在失效 await 之后排队，避免清理先占连接把
        // 失效挂点挡在后面。
        Maintenance.schedule(this.deps.conn, "version-cleanup", "checkpoint-record-gc");
        const probe = this.deps.probe;
        if (probe != null) {
            probe("rollback.done", { sessionId });
        }
        return Result.ok(undefined);
    }
}
