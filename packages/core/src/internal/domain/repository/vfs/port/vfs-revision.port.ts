/**
 * VFS revision repository port (append-only file history).
 *
 * 统一路径与全局发号形态：版本按全局 `version` 寻址、版本行直接记 `path`；
 * 范围条件（maxVersion / deleteBy）的上界 `rangeEnd` 由调用方按后继公式算好传入：
 * `rangeEnd = succ(rootPath + '/')`（对「rootPath + '/'」整体取末字节 +1）。
 *
 * @module domain/repo/vfs/vfs-revision.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { VfsRevision, VfsRevisionHistoryEntry, VfsRevisionSource, VfsRevisionStatus } from "../../../model/vfs/vfs-revision.js";

/**
 * Input for inserting a new revision row (insert-only)。
 *
 * active 行带正文指纹 `contentHash`；deleted 墓碑为 null。
 */
export type VfsRevisionInsertInput = {
    readonly version: number;
    readonly path: string;
    readonly status: VfsRevisionStatus;
    readonly mtimeMs: number;
    readonly source: VfsRevisionSource;
    readonly contentHash: string | null;
};

/** 版本行查询条件：path / version / pairs 都是可选字段，按需组合。 */
export type VfsRevisionQuery = {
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

/**
 * 按可选条件删版本行：`path + afterVersion` 删某路径某版之后的全部版本；
 * `rootPath + rangeEnd` 按前缀范围删；`versions` 按版本集合删（语句内再验当前版本与存活锚点引用）。
 * 条件按需组合。
 */
export type VfsRevisionDeleteQuery = {
    readonly path?: string;
    readonly afterVersion?: number;
    readonly rootPath?: string;
    readonly rangeEnd?: string;
    readonly versions?: ReadonlyArray<number>;
};

/** 前缀复制参数：来源 / 目标绝对前缀。 */
export type VfsRevisionCopyQuery = {
    readonly fromPrefix: string;
    readonly toPrefix: string;
};

/**
 * Persistence contract for vfs_revision rows.
 */
export interface VfsRevisionPort {
    /** 全局发号或子树观测：`MAX(version)`（空表 / 空子树为 0）；带范围条件时范围含前缀根自身。 */
    queryMaxVersion(query?: VfsRevisionMaxVersionQuery): Promise<Result<number, AppError>>;

    /** 插入一条版本行（不更新既有行）。 */
    insert(input: VfsRevisionInsertInput): Promise<Result<void, AppError>>;

    /** 批量插入版本行，多值 INSERT 分块写入。 */
    insert(inputs: ReadonlyArray<VfsRevisionInsertInput>): Promise<Result<void, AppError>>;

    /**
     * 按条件查版本行（不分正文）：version / path / (path, version) 批量 pairs 可选组合；
     * 结果按 path, version 有序。无命中返回空集合。
     */
    queryByParams(query: VfsRevisionQuery): Promise<Result<ReadonlyArray<VfsRevision>, AppError>>;

    /** 批量取每条路径最新一行（version 最大）；不存在的路径不在结果中。 */
    queryLatestByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsRevisionHistoryEntry>, AppError>>;

    /** 按可选条件删版本行；返回删除行数。 */
    deleteByParams(query: VfsRevisionDeleteQuery): Promise<Result<number, AppError>>;

    /**
     * 把来源前缀下全部版本行复制到目标前缀：版本号从当前全局 MAX(version) 之后按旧号顺序重发，
     * 路径只替换前缀段，搬完按映射回填目标条目 head_version（来源 0 保持 0）；返回「旧版本号 → 新版本号」映射，供检查点记录换版本号。
     */
    copyByPrefix(query: VfsRevisionCopyQuery): Promise<Result<ReadonlyMap<number, number>, AppError>>;
}
