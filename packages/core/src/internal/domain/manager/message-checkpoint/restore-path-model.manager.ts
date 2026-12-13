/**
 * restore 路径结果、deps / params 与 prefetch 契约（restore-path / revive-deleted-entry 共用），
 * 以及 restore 用的 VFS 能力窄口 {@link VfsRestorePort}（自原 model/vfs/vfs-restore.ts 归位）。
 *
 * @module domain/manager/message-checkpoint/restore-path-model
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { VfsContentStore } from "@/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import type { VfsRevisionRepository, VfsRevisionPointerMeta } from "@/internal/domain/repo/vfs/port/vfs-revision.port.js";
import type { VfsReadResult } from "@/api/model/vfs/vfs-reading.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import type { VfsRevisionSource } from "@/internal/domain/model/vfs/vfs-revision.js";

// legacy-port: VfsRestorePort — phase 2

/**
 * Minimal VFS port for checkpoint restore（本域消费的 VFS 能力窄口）。
 *
 * 错误通道迁移四期：与 {@link VfsPort}（manager/vfs/vfs.manager.ts）同为
 * `Result<T, AppError>` 形态，已知失败走 `Result.err`、基础设施故障由实现层
 * throw（事务回调内靠抛错回滚）。实现方是 RevisionAwareVfsManager
 * （结构满足本口，不反向 import 本域）；消费方全部住本域
 * （restore-path / revive-deleted-entry / RestorePathDeps）。
 *
 * 事务写法定稿：restore 链只在事务回调内跑（rollback-flow 的 repos.execute
 * 回调），全部成员一律事务内形态（带回调取件口 `TxRepositories`）——事务外形态
 * 会在回调内再用事务外取法取仓储，死锁。`mkdirInTransaction` / `readInTransaction`
 * 是父目录链重建（VfsMove.mkdirIgnoreExistingDirectory）与 skills 改名链的回调
 * 复用口（原 `mkdir` / `read` 纯转发靠按回调 tx 现造实例承载，构造零参后改显式
 * 事务形态）。
 */
export interface VfsRestorePort {
    /** 事务内形态：父目录链重建的幂等 mkdir（回调取件口取仓储，不再自开事务）。 */
    mkdirInTransaction(repos: TxRepositories, path: string): Promise<Result<void, AppError>>;

    /** 事务内形态：mkdir ALREADY_EXISTS 后的 file / directory 二段探测读。 */
    readInTransaction(repos: TxRepositories, path: string): Promise<Result<VfsReadResult, AppError>>;

    /** 事务内形态：墓碑删占用 / 删 targetTree 外 live 文件（回调取件口取仓储，不再自开事务）；墓碑 source 由调用点传（restore 链传 { source: "rollback" }）。 */
    deleteInTransaction(repos: TxRepositories, path: string, options: { readonly source: VfsRevisionSource }): Promise<Result<void, AppError>>;

    /**
   * 事务内形态：将 live head 拨回指定 version（不 append、不 bump）。
   *
   * @remarks restore-path 走 resetHead 语义替代 write 注水。
   */
    resetHeadToVersionInTransaction(repos: TxRepositories, path: string, version: number): Promise<Result<void, AppError>>;
}

/** restore 路径的领域失败：checkpoint 指针指向的 revision / 正文缺失，父目录被文件占用，以及下游路径工具透传的路径类码（四期返回值通道透传，联合放宽为全集）。 */
export type RestorePathError = AppError;

/** restore 单路径结果（供 reconcile 统计短路次数）。 */
export type RestorePathOutcome = "skipped_same_version" | "skipped_same_content_hash" | "restored" | "deleted";

/**
 * restore / revive 共用的行为端口与仓储依赖。
 *
 * `entryRepo` 可缺省：只在传入时启用 live hash 短路与 entry 复活探测，未传则
 * 退化为全量 find + write；revive 子集用 `Pick` 把它收成必填。
 */
export type RestorePathDeps = {
    /** 回滚作用域 VFS（墓碑删占用、重建父目录链）。 */
    readonly vfs: VfsRestorePort;
    readonly revisionRepo: VfsRevisionRepository;
    readonly entryRepo?: VfsEntryRepository;
    /** 可选 content store：put 幂等确保目标 blob 在位并回取 content_hash。 */
    readonly contentStore?: VfsContentStore;
};

/** restore 单路径的定位参数（统一路径 + 全局发号：恢复一律按路径寻址 revision）；事务取件口 `tx: TxRepositories` 由方法直收（事务写法定稿②标注与参数成对，与 captureInTransaction 同款）。 */
export type RestorePathParams = {
    readonly logicalPath: string;
    readonly version: number;
    /** live head 快照（path → version）：命中即跳过 restore。 */
    readonly liveHeadByPath?: ReadonlyMap<string, number>;
    /** reconcile 批量预取表；缺省逐条查库。 */
    readonly prefetch?: RestorePathPrefetch;
};

/** reconcile 批量预取的 revision meta / live hash（内存比对，减 N 次 SQL）。
 *
 * `revisionMetaByKey` 的键 = `${path}:${version}`（统一路径 + 全局发号形态下
 * revision 按 (path, version) 寻址；与 `VfsRevisionRepository.findMetasByPathVersions`
 * 的返回键同约定，VfsRevisionPathVersionPair 注释同源）。 */
export type RestorePathPrefetch = {
    readonly revisionMetaByKey?: ReadonlyMap<string, VfsRevisionPointerMeta>;
    readonly liveHashByPath?: ReadonlyMap<string, string | null>;
};
