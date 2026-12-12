/**
 * Minimal VFS port for checkpoint restore (domain layer).
 *
 * 错误通道迁移四期：与 {@link VfsService} 同为 `Result<T, AppError>` 形态，
 * 已知失败走 `Result.err`、基础设施故障由实现层 throw（事务回调内靠抛错回滚）。
 *
 * 事务写法定稿：restore 链只在事务回调内跑（rollback-flow 的 repos.execute
 * 回调），变更成员一律事务内形态（带回调取件口 `TxRepositories`，实现见
 * RevisionAwareVfsService 的 @Transactional 双形态）——事务外形态会在回调内
 * 再开事务，驱动直接抛 NESTED_TRANSACTION。`mkdir` / `read` 是实现的纯转发
 * （不开事务），保持原签名。
 *
 * @module domain/model/vfs/vfs-restore.port
 */

// legacy-port: VfsRestorePort — phase 2

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import type { VfsReadResult } from "./vfs-service.js";

/** Subset of {@link VfsService} used by message-checkpoint restore logic. */
export interface VfsRestorePort {
    mkdir(path: string): Promise<Result<void, AppError>>;
    read(path: string): Promise<Result<VfsReadResult, AppError>>;

    /** 事务内形态：墓碑删占用 / 删 targetTree 外 live 文件（回调取件口取仓储，不再自开事务）。 */
    deleteInTransaction(repos: TxRepositories, path: string): Promise<Result<void, AppError>>;

    /**
   * 事务内形态：将 live head 拨回指定 version（不 append、不 bump）。
   *
   * @remarks restore-path 走 resetHead 语义替代 write 注水。
   */
    resetHeadToVersionInTransaction(repos: TxRepositories, path: string, version: number): Promise<Result<void, AppError>>;
}
