/**
 * VFS revision repository port (append-only file history).
 *
 * 复合主键 `(path, version)` 形态：版本号新写入为 UUID 字符串，存量老行读侧 String 化；
 * 同一条路径下按创建序（rowid）排序。范围条件（时间倒流 / 按前缀范围删）的上界
 * `rangeEnd` 由调用方按后继公式算好传入：`rangeEnd = succ(rootPath + '/')`
 * （对「rootPath + '/'」整体取末字节 +1）。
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
    readonly version: string;
    readonly path: string;
    readonly status: VfsRevisionStatus;
    readonly mtimeMs: number;
    readonly source: VfsRevisionSource;
    readonly contentHash: string | null;
};

/** 版本行查询条件：path / version / pairs 都是可选字段，按需组合。 */
export type VfsRevisionQuery = {
    readonly path?: string;
    readonly version?: string;
    readonly pairs?: ReadonlyArray<VfsRevisionPathVersionPair>;
};

/** 前缀范围查询条件：rootPath + rangeEnd 限定子树（含前缀根自身）。 */
export type VfsRevisionRangeQuery = {
    readonly rootPath: string;
    readonly rangeEnd: string;
};

/** (path, version) 查询对（批量查询 / 清理删除条件）。 */
export type VfsRevisionPathVersionPair = {
    readonly path: string;
    readonly version: string;
};

/** 时间倒流条件：rootPath 子树 + 截断点，比它更晚产生的版本一律删。 */
export type VfsRevisionRewindQuery = VfsRevisionRangeQuery & { readonly cutVersion: string };

/**
 * 按可选条件删版本行（供版本清理用）：`versions` / `pairs` 按版本集合删，语句内再验当前版本
 * 引用；`rootPath + rangeEnd` 按前缀范围删。条件按需组合。
 */
export type VfsRevisionDeleteQuery = {
    readonly rootPath?: string;
    readonly rangeEnd?: string;
    readonly versions?: ReadonlyArray<string>;
    readonly pairs?: ReadonlyArray<VfsRevisionPathVersionPair>;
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
    /** 插入一条版本行（不更新既有行）。 */
    insert(input: VfsRevisionInsertInput): Promise<Result<void, AppError>>;

    /** 批量插入版本行，多值 INSERT 分块写入。 */
    insert(inputs: ReadonlyArray<VfsRevisionInsertInput>): Promise<Result<void, AppError>>;

    /**
     * 按条件查版本行（不分正文）：version / path / (path, version) 批量 pairs 可选组合；
     * 结果按 path, 创建序（rowid）排列，条目带 seq。无命中返回空集合。
     */
    queryByParams(query: VfsRevisionQuery): Promise<Result<ReadonlyArray<VfsRevision>, AppError>>;

    /** 批量取每条路径最新创建的一行（MAX(rowid)，不按版本号比较）；不存在的路径不在结果中。 */
    queryLatestByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsRevisionHistoryEntry>, AppError>>;

    /** 区间内最大版本号（按文本比较）；区间内没有任何版本时返回 null。 */
    queryMaxVersionInRange(query: VfsRevisionRangeQuery): Promise<Result<string | null, AppError>>;

    /** 按可选条件删版本行；返回删除行数。 */
    deleteByParams(query: VfsRevisionDeleteQuery): Promise<Result<number, AppError>>;

    /**
     * 把来源前缀下全部版本行复制到目标前缀：沿用原版本号（新路径下版本号可重复），
     * 路径只替换前缀段，按来源创建序搬运；返回复制行数。
     */
    copyByPrefix(query: VfsRevisionCopyQuery): Promise<Result<number, AppError>>;

    /** 时间倒流：删掉 rootPath 子树下比 cutVersion 更晚产生的版本行，返回删除行数。 */
    deleteAfterVersion(query: VfsRevisionRewindQuery): Promise<Result<number, AppError>>;

    /** 移动 / 改名：单个路径下的版本行改到新路径。 */
    updatePath(from: string, to: string): Promise<Result<void, AppError>>;

    /** 移动 / 改名：from 子树下的版本行整段改到 to 子树下。 */
    updatePathByPrefix(from: string, to: string): Promise<Result<void, AppError>>;
}
