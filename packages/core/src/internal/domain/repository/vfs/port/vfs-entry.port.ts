/**
 * VFS entry repository port (core-internal).
 *
 * 统一路径模型：全库一棵树，`path` 即对外绝对路径且全局唯一（`UNIQUE(path)`）。
 * 读写收敛成通用表操作：按条件查（path / paths / parent / prefix）、选择性插入与批量插入、
 * 选择性更新（含改路径）与按条件删。`entry_id` 为内部行号，仅仓储层内部使用。
 *
 * @module domain/repo/vfs/vfs-entry.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { VfsEntry, VfsEntryKind } from "../../../model/vfs/vfs-entry.js";

/** 批量按路径写回 head 的单项（version / contentHash / mtimeMs 三列按 path 分派）。 */
export type VfsHeadUpdate = {
    readonly path: string;
    readonly version: number;
    readonly contentHash: string;
    readonly mtimeMs: number;
};

/** 单条插入的列值：kind 必给，其余省略时取默认值（contentHash null / headVersion 0 / mtimeMs 当前 / ruleJson null）。 */
export type VfsEntryInsertInput = {
    readonly path: string;
    readonly entryKind: VfsEntryKind;
    readonly contentHash?: string | null;
    readonly headVersion?: number;
    readonly mtimeMs?: number;
    readonly ruleJson?: string | null;
};

/**
 * 按路径选择性更新的字段：给了哪个列就改哪个列。
 * - `newPath`：改路径并同步派生 `parent_path`；
 * - `fileOnly`：只命中文件行（条件）；
 * - `insertIfMissing`：条目行不存在时按文件行插入给定列。
 */
export type VfsEntryUpdate = {
    readonly newPath?: string;
    readonly contentHash?: string | null;
    readonly headVersion?: number;
    readonly mtimeMs?: number;
    readonly ruleJson?: string | null;
    readonly fileOnly?: boolean;
    readonly insertIfMissing?: boolean;
};

/** 按条件删条目行：paths 按精确路径列表删，pathPrefix 按前缀子树删（含前缀根自身）。 */
export type VfsEntryDeleteQuery = {
    readonly paths?: readonly string[];
    readonly pathPrefix?: string;
};

/** 前缀复制参数：来源前缀子树（含根自身）整段复制到目标前缀，path 只替换前缀段。 */
export type VfsEntryCopyQuery = {
    readonly fromPrefix: string;
    readonly toPrefix: string;
};

/** 搬运前完整性扫描命中项：missing_hash = 文件行缺 content_hash，missing_blob = 哈希无对应 blob 行。 */
export type VfsContentIssue = {
    readonly issue: "missing_hash" | "missing_blob";
    readonly path: string;
    readonly contentHash: string | null;
};

/**
 * Persistence contract for vfs_entry rows. Implemented by SQLite adapter only.
 */
export interface VfsEntryPort {
    /** 按路径点查条目行；不存在返回 null。 */
    queryByPath(path: string): Promise<Result<VfsEntry | null, AppError>>;

    /** 批量按路径查条目行；不存在的路径不在结果中，空入参返回空 Map。 */
    queryByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsEntry>, AppError>>;

    /** 某目录直接子项，按路径有序。 */
    queryByParent(parentPath: string): Promise<Result<ReadonlyArray<VfsEntry>, AppError>>;

    /** 某前缀下（含前缀自身那一行）条目，按路径有序；可按 entryKind 过滤；无命中返回空集合。 */
    queryByPrefix(pathPrefix: string, entryKind?: VfsEntryKind): Promise<Result<ReadonlyArray<VfsEntry>, AppError>>;

    /** 前缀整段复制到目标前缀（path 只替换前缀段，parent_path 按新 path 派生，head_version 先写 0）；返回复制行数。 */
    copyByPrefix(query: VfsEntryCopyQuery): Promise<Result<number, AppError>>;

    /** 搬运前一条 SQL 查来源前缀下内容完整性问题（缺 content_hash / blob 不存在）；无问题返回 null。 */
    findContentIssueByPrefix(pathPrefix: string): Promise<Result<VfsContentIssue | null, AppError>>;

    /** 选择性插入单条条目；目录给 kind 即可，其余列取默认值。 */
    insert(input: VfsEntryInsertInput): Promise<Result<void, AppError>>;

    /** 批量插入条目，每行自带 kind 与列值。 */
    insert(inputs: ReadonlyArray<VfsEntryInsertInput>): Promise<Result<void, AppError>>;

    /**
     * 按路径选择性更新：只改传了值的列（规则原文传 `ruleJson`）。
     * `insertIfMissing` 为 true 且条目不存在时插入文件行；`newPath` 改路径无命中返回 VFS_NOT_FOUND。
     */
    updateByPath(path: string, changes: VfsEntryUpdate): Promise<Result<void, AppError>>;

    /** 按前缀改路径（oldPrefix → newPrefix，含前缀根自身并同步派生 parent_path）；无命中返回 VFS_NOT_FOUND。 */
    updateByPrefix(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>>;

    /** 批量按路径写回文件行 head（head_version / content_hash / mtime_ms）；一条 UPDATE 分片完成。 */
    updateByPaths(inputs: ReadonlyArray<VfsHeadUpdate>): Promise<Result<void, AppError>>;

    /**
     * 按条件删 entry 行：paths 按精确路径删，pathPrefix 按前缀子树删；返回实际删除的行数。
     */
    deleteByParams(query: VfsEntryDeleteQuery): Promise<Result<number, AppError>>;

    /** 计算全树 vfs_entry 行的有序聚合签名（不过滤 entry_kind，路径 / head_version / mtime_ms 逐行拼接）。 */
    computeEntrySignature(): Promise<Result<string, AppError>>;
}
