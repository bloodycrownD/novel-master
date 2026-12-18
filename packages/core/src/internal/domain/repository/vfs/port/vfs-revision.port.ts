/**
 * VFS revision repository port (append-only file history).
 *
 * 统一路径与全局发号形态：版本按全局 `version` 寻址、版本行直接记 `path`；
 * 无 ref_count 账本与 (entryId, version) 复合寻址。范围查询（maxVersion /
 * deleteUnderPrefix）的上界 `rangeEnd` 由调用方按 §3.1 后继公式算好传入：
 * `rangeEnd = succ(rootPath + '/')`（对「rootPath + '/'」整体取末字节 +1）。
 *
 * @module domain/repo/vfs/vfs-revision.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { VfsRevision, VfsRevisionHistoryEntry, VfsRevisionSource, VfsRevisionStatus } from "../../../model/vfs/vfs-revision.js";

/**
 * Input for appending a new revision row (insert-only)。
 *
 * active 行带正文指纹 `contentHash`；deleted 墓碑为 null。
 */
export type VfsRevisionAppendInput = {
    readonly version: number;
    readonly path: string;
    readonly status: VfsRevisionStatus;
    readonly mtimeMs: number;
    readonly source: VfsRevisionSource;
    readonly contentHash: string | null;
};

/** 版本行查询条件：path / version / pairs 都是可选字段，按需组合。 */
export type VfsRevisionListQuery = {
    readonly path?: string;
    readonly version?: number;
    readonly pairs?: ReadonlyArray<VfsRevisionPathVersionPair>;
};

/** MAX(version) 查询条件：不带范围取全表，带 rootPath + rangeEnd 取前缀子树。 */
export type VfsRevisionMaxVersionQuery = {
    readonly rootPath?: string;
    readonly rangeEnd?: string;
};

/** (path, version) 查询对（批量查询条件）。 */
export type VfsRevisionPathVersionPair = {
    readonly path: string;
    readonly version: number;
};

/** {@link VfsRevisionPort.listAllPathVersions} 的行形态（version-cleanup 候选）。 */
export type VfsRevisionPathVersionStatus = VfsRevisionPathVersionPair & {
    readonly status: VfsRevisionStatus;
};

/**
 * Persistence contract for vfs_revision rows.
 */
export interface VfsRevisionPort {
    /**
     * 全局发号或子树观测：`MAX(version)`（空表 / 空子树为 0）。
     *
     * 全仓单连接 + AsyncMutex 串行化写，不会撞号（无 per-entry 防撞号分配器）。
     * 批量播种在同一事务内按「基准号 + 序数」连续取号；带范围条件时范围含前缀根自身。
     */
    maxVersion(query?: VfsRevisionMaxVersionQuery): Promise<Result<number, AppError>>;

    /** Appends a new revision row; never updates existing rows（blob 触发器按 content_hash 自动计数）。 */
    append(input: VfsRevisionAppendInput): Promise<Result<void, AppError>>;

    /** 批量追加版本行（导入 / 批量记版本）：多值 INSERT 分块写入。 */
    appendMany(inputs: ReadonlyArray<VfsRevisionAppendInput>): Promise<Result<void, AppError>>;

    /**
     * 按条件查版本行（不分正文）：按 version / path / (path, version) 批量 pairs 组合，
     * 结果按 path, version 有序（同 path 下 version 升序即时间序）。
     */
    list(query: VfsRevisionListQuery): Promise<Result<ReadonlyArray<VfsRevision>, AppError>>;

    /** 批量取每条路径最新一行（version 最大）；不存在的路径不在结果中。 */
    findLatestByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsRevisionHistoryEntry>, AppError>>;

    /**
     * 引用现算后的删除口（version 单键）：清理任务与补偿链按应用层算出的
     * 「无引用版本集合」删行，blob 回收由触发器接管。
     *
     * @returns 删除行数
     */
    deleteByVersions(versions: ReadonlyArray<number>): Promise<Result<number, AppError>>;

    /**
     * 真删某一版之后的全部版本行（回滚强制回退丢弃的历史；不过滤当前 head / 检查点引用）。
     *
     * @returns 删除行数
     */
    deleteVersionsAfter(path: string, version: number): Promise<Result<number, AppError>>;

    /**
     * 按路径前缀范围删版本行（purge 链删除整个会话 / 项目：整体删除不走保留
     * 上限）；范围含前缀根自身，上界 `rangeEnd` 按后继公式传参。
     *
     * @returns 删除行数
     */
    deleteUnderPrefix(rootPath: string, rangeEnd: string): Promise<Result<number, AppError>>;

    /**
     * version-cleanup 的候选迭代面：全表 `(version, path, status)` 轻量行（不解
     * 正文），`ORDER BY path, version` 走 idx_vfs_revision_path。引用集现算在
     * 应用层（现算路线：不加反向索引），本方法只供按路径分组的候选清单。
     */
    listAllPathVersions(): Promise<Result<ReadonlyArray<VfsRevisionPathVersionStatus>, AppError>>;
}
