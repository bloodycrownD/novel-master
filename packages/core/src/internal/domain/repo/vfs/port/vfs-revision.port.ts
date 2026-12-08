/**
 * VFS revision repository port (append-only file history).
 *
 * 统一路径与全局发号形态：版本按全局 `version` 寻址、版本行直接记 `path`；
 * ref_count 账本与 (entryId, version) 复合寻址已退役。范围语句（maxVersionUnderPrefix
 * / deleteUnderPrefix）的上界 `rangeEnd` 由调用方按 §3.1 后继公式算好传入：
 * `rangeEnd = succ(rootPath + '/')`（对「rootPath + '/'」整体取末字节 +1）。
 *
 * @module domain/repo/vfs/vfs-revision.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { VfsRevision, VfsRevisionHistoryEntry, VfsRevisionSource, VfsRevisionStatus } from "../../../model/vfs/vfs-revision.js";

/**
 * Input for appending a new revision row (insert-only)。
 *
 * `contentHash` 提供则跳过 ContentStore.put 直接落库（fork/copy 播种 / rename
 * 复用源 blob）；否则 `content` 非空时由 repo put 后只写 hash（put 幂等，同
 * hash 复用行）。deleted 墓碑两字段都省（content_hash 恒 NULL）。
 */
export type VfsRevisionAppendInput = {
    readonly version: number;
    readonly path: string;
    readonly status: VfsRevisionStatus;
    readonly mtimeMs: number;
    readonly source: VfsRevisionSource;
    readonly contentHash?: string | null;
    readonly content?: string | null;
};

/**
 * revision 行轻量元数据（不解 ContentStore 正文）。
 */
export type VfsRevisionPointerMeta = {
    readonly status: VfsRevisionStatus;
    readonly contentHash: string | null;
};

/**
 * (path, version) 批量 meta 查询的 map 键：`${path}:${version}`。
 *
 * 库内 path 以 `/` 开头且 version 为纯数字，末段数字即定界符，键无歧义；
 * 消费方（restore prefetch / reconcile plan）与 {@link VfsRevisionRepository.findMetasByPathVersions}
 * 共用此约定。
 */
export type VfsRevisionPathVersionPair = {
    readonly path: string;
    readonly version: number;
};

/** {@link VfsRevisionRepository.listAllPathVersions} 的行形态（version-cleanup 候选）。 */
export type VfsRevisionPathVersionStatus = VfsRevisionPathVersionPair & {
    readonly status: VfsRevisionStatus;
};

/**
 * Persistence contract for vfs_revision rows.
 */
export interface VfsRevisionRepository {
    /**
   * 全局发号：`MAX(version) + 1`（空表为 1）。
   *
   * 全仓单连接 + AsyncMutex 串行化写，不会撞号；per-entry 防撞号分配器随统一
   * 路径重做退役。批量播种在同一事务内按「基准号 + 序数」连续取号。
   */
    selectMaxVersion(): Promise<number>;

    /** Appends a new revision row; never updates existing rows（blob 触发器按 content_hash 自动计数）。 */
    append(input: VfsRevisionAppendInput): Promise<void>;

    /**
   * 按全局版本号读完整 revision（解正文；正文损坏走 `Result.err`）。
   *
   * @returns `null` when no row exists for the version.
   */
    findByVersion(version: number): Promise<Result<VfsRevision | null, AppError>>;

    /**
   * (path, version) 双键点查——单文件还原 / 回滚按路径恢复的取数口。
   *
   * @returns `null` when no row exists for the pair.
   */
    findByPathAndVersion(path: string, version: number): Promise<Result<VfsRevision | null, AppError>>;

    /**
   * 读取指定 (path, version) 的 status / content_hash（不解正文）。
   *
   * @returns 行不存在时为 `null`
   */
    findMetaByPathAndVersion(path: string, version: number): Promise<VfsRevisionPointerMeta | null>;

    /**
   * 批量读取 (path, version) 的 status / content_hash（不解正文）。
   *
   * @returns 键为 `${path}:${version}`（见 {@link VfsRevisionPathVersionPair}）；
   *   不存在的 pair 不在 map 中。调用方按 chunk 分片（实现侧单语句 OR 展开）。
   */
    findMetasByPathVersions(pairs: ReadonlyArray<VfsRevisionPathVersionPair>): Promise<Map<string, VfsRevisionPointerMeta>>;

    /**
   * 文件历史数据面：按 path 的版本序列（墓碑参与序列；version 升序 = 时间序，
   * 走 idx_vfs_revision_path）。
   */
    listByPath(path: string): Promise<ReadonlyArray<VfsRevisionHistoryEntry>>;

    /**
   * 回滚乐观锁观测面（变更点 23）：子树内 `MAX(version)` 单行查询——子树内任何
   * 写入 / 删除 / rename 都会推高该值，其他会话的写入不落本子树、不误报。
   * 范围含前缀根自身；空子树返回 0。
   */
    maxVersionUnderPrefix(rootPath: string, rangeEnd: string): Promise<number>;

    /**
   * 按路径前缀范围列版本号（hardDelete 同事务清无引用版本的圈定面）：范围含
   * 前缀根自身，上界 `rangeEnd` 按后继公式传参，走 idx_vfs_revision_path。
   */
    listVersionsUnderPrefix(rootPath: string, rangeEnd: string): Promise<number[]>;

    /**
   * 引用现算后的删除口（version 单键）：清理任务与补偿链按应用层算出的
   * 「无引用版本集合」删行，blob 回收由触发器接管。
   *
   * @returns 删除行数
   */
    deleteByVersions(versions: ReadonlyArray<number>): Promise<number>;

    /**
   * 按路径前缀范围删版本行（purge 链删除整个会话 / 项目：整体删除不走保留
   * 上限）；范围含前缀根自身，上界 `rangeEnd` 按后继公式传参。
   *
   * @returns 删除行数
   */
    deleteUnderPrefix(rootPath: string, rangeEnd: string): Promise<number>;

    /**
   * version-cleanup 的候选迭代面：全表 `(version, path, status)` 轻量行（不解
   * 正文），`ORDER BY path, version` 走 idx_vfs_revision_path。引用集现算在
   * 应用层（§3.2 现算路线拍板：不加反向索引），本方法只供按路径分组的候选清单。
   */
    listAllPathVersions(): Promise<ReadonlyArray<VfsRevisionPathVersionStatus>>;
}
