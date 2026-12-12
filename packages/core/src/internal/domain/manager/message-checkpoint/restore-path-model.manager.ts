/**
 * restore 路径结果、deps / params 与 prefetch 契约（restore-path / revive-deleted-entry 共用）。
 *
 * @module domain/manager/message-checkpoint/restore-path-model
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import type { VfsContentStore } from "@/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import type { VfsRevisionRepository, VfsRevisionPointerMeta } from "@/internal/domain/repo/vfs/port/vfs-revision.port.js";
import type { VfsRestorePort } from "@/internal/domain/model/vfs/vfs-restore.js";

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

/** restore 单路径的定位参数（统一路径 + 全局发号：恢复一律按路径寻址 revision）。 */
export type RestorePathParams = {
    /** 事务回调取件口（事务写法定稿）：restore 链只在事务回调内跑，VFS 变更走 InTransaction 形态经它取仓储。 */
    readonly tx: TxRepositories;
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
