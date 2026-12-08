/**
 * Message checkpoint / rollback service factory.
 *
 * @module service/message-checkpoint/message-checkpoint-factory
 */

import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import type { TruncateTailDeps } from "@/internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.js";
import type { CheckpointRepoDeps } from "@/internal/domain/manager/message-checkpoint/checkpoint-repo-deps.manager.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { DefaultMessageCheckpointService } from "@/internal/domain/manager/message-checkpoint/message-checkpoint.manager.js";
import { DefaultMessageRollbackService } from "@/internal/domain/manager/message-checkpoint/message-rollback.manager.js";
import type { RollbackProbe } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";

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

export const MessageCheckpointFactory = {
    /**
   * Creates a {@link DefaultMessageCheckpointService} for the given connection.
   *
   * nm-style: keep-public — 边界隔离壳：`api/message-checkpoint.ts` 只导出本工厂，
   * 不导出实现类 `DefaultMessageCheckpointService`；删掉这个方法会把实现类暴露到 public 面。
   * 与 `createRollback` 不同，它没有装配逻辑（无 repo 构造、无 deps 展开）。
   */
    create(conn: TdbcConnection): DefaultMessageCheckpointService {
        return new DefaultMessageCheckpointService({ conn });
    },

    /** Creates a {@link DefaultMessageRollbackService} for the given connection. */
    createRollback(conn: TdbcConnection, options?: MessageRollbackServiceOptions): DefaultMessageRollbackService {
        return new DefaultMessageRollbackService({
            conn,
            messageRepo: new SqliteMessageRepository(conn, options?.yieldFn),
            ...MessageCheckpointFactory.createRepoDeps(conn),
            probe: options?.probe,
            // 事务内 VFS 装配（缺口 D）：rollback 降 manager 后不再引 api/service，
            // revision-aware 包装（source='rollback'）改由 bootstrap 注入——bootstrap
            // 引 manager 合法，RollbackFlow 契约与参数不变。
            createVfs: (tx) => new RevisionAwareVfsService(tx, new VfsManager(new SqliteVfsEntryRepository(tx)), { source: "rollback" }),
        });
    },

    /** 构造 checkpoint / VFS 修复族共享的三个仓储依赖（conn 或事务 tx 均可）。 */
    createRepoDeps(conn: TdbcConnection): CheckpointRepoDeps {
        return {
            entryRepo: new SqliteVfsEntryRepository(conn),
            revisionRepo: new SqliteVfsRevisionRepository(conn),
            checkpointRepo: new SqliteMessageCheckpointRepository(conn),
        };
    },

    /**
   * 从事务连接构造 {@link TruncateTailDeps}。
   *
   * 截断只删消息与检查点锚点（变更点 24），依赖只带 message / checkpoint / kkv
   * 三项；checkpoint 复用 {@link MessageCheckpointFactory.createRepoDeps}。
   */
    createTruncateTailDeps(tx: TdbcConnection): TruncateTailDeps {
        return {
            messageRepo: new SqliteMessageRepository(tx),
            checkpointRepo: new SqliteMessageCheckpointRepository(tx),
            sessionKkv: new SqliteSessionKkvRepository(tx),
        };
    },
} as const;
