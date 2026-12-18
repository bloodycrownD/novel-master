/**
 * VFS entry repository port (core-internal).
 *
 * 统一路径模型：全库一棵树，`path` 即对外绝对路径且全局唯一（`UNIQUE(path)`），
 * 不再有 scope 维度。读查询按条件分为四类：单路径点查（findByPath）、批量点查
 * （findByPaths）、parent 等值列目录（listByParent）、前缀子树范围（listUnderPrefix）。
 * `entry_id` 为内部行号，仅仓储层内部使用，不再被检查点 / 历史引用。
 *
 * @module domain/repo/vfs/vfs-entry.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { VfsEntry } from "../../../model/vfs/vfs-entry.js";
import type { VfsEntryMetaChanges } from "@/api/model/vfs/vfs-entry-meta.js";

/** 批量写回文件行 head 的单项（record 批量记版本后统一落 head 用）。 */
export type VfsHeadUpdate = {
    readonly path: string;
    readonly version: number;
    readonly contentHash: string;
    readonly mtimeMs: number;
};

/**
 * Persistence contract for vfs_entry rows. Implemented by SQLite adapter only.
 *
 * 路径归一化失败、`VFS_NOT_FOUND` 等已知失败走 `Result.err`，调用方逐层接力；
 * 事务回调内需回滚时由调用方 throw。
 */
export interface VfsEntryPort {
    /** 按路径读条目行事实（不解正文）；正文由调用方按 contentHash 取。 */
    findByPath(path: string): Promise<Result<VfsEntry | null, AppError>>;

    /** 批量按路径取条目行（不解正文）；不存在的路径不在结果中。 */
    findByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsEntry>, AppError>>;

    /** 某前缀下（含前缀自身那一行）全部条目，按路径有序。 */
    listUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<VfsEntry>, AppError>>;

    /** 某目录直接子项，按路径有序（ls 用）。 */
    listByParent(parentPath: string): Promise<Result<ReadonlyArray<VfsEntry>, AppError>>;

    /** 改条目元信息：给了的字段覆盖，没给的不动；条目不存在返回 false。规则在这里序列化成原文。 */
    updateMeta(path: string, changes: VfsEntryMetaChanges): Promise<Result<boolean, AppError>>;

    insertDirectory(path: string): Promise<Result<void, AppError>>;

    /**
     * 不升版写回 live head（补偿专用）。
     *
     * @remarks
     * entry 已存在 → 按指定 version / content_hash / mtime 写回，不 `version+1`；
     * entry 不存在 → 按指定 version + content_hash 插入（`content=NULL`）。
     * 这是补偿专用口，日常写入走写文件入口。
     */
    setHeadContentHash(path: string, input: { version: number; contentHash: string | null; mtimeMs: number }): Promise<Result<void, AppError>>;

    /** 批量写回文件行 head（head_version / content_hash / mtime_ms）；一条 UPDATE 分片完成。 */
    setHeadsContentHash(inputs: ReadonlyArray<VfsHeadUpdate>): Promise<Result<void, AppError>>;

    /**
     * 只写文件条目的 content_hash 与 mtime_ms，不动 head_version；条目不存在时以 head_version 0 插入文件行。
     */
    setContentHashAndMtime(path: string, input: { contentHash: string | null; mtimeMs: number }): Promise<Result<void, AppError>>;

    /**
     * 删除 entry 行；递归模式下连子树一起删（含目录行自身）。
     *
     * @returns 实际删除的行数（changes）；命中 0 行时返回 `Result.err(VFS_NOT_FOUND)`。
     */
    delete(path: string, options: { readonly recursive: boolean }): Promise<Result<number, AppError>>;

    /**
     * 递归删除前缀子树下所有 entry；前缀下无任何 entry 时静默返回 0。
     *
     * @remarks
     * 与 {@link delete} 的 `recursive:true` 分支的区别：后者在 `changes()===0` 时返回
     * `Result.err(VFS_NOT_FOUND)`，而本方法先用 {@link listUnderPrefix} 探测，空前缀直接返回，
     * 避免 `deleteVfsPrefix` / purge 链对空目录报错中断 revision GC。
     *
     * @returns 实际删除的行数（探测为空时返回 0）
     */
    deleteRecursiveIfAny(prefix: string): Promise<Result<number, AppError>>;

    /**
     * 计算全树 vfs_entry 行的有序聚合签名（workplace 读时校验缓存用）。
     *
     * 实现：范围查询按 path 排序后拼接 `path:head_version:mtime_ms`；
     * 不过滤 `entry_kind`（mkdir 空目录也必须改变签名）。两串相等 ⟺ 行集合逐行相等。
     *
     * @remarks 相比三元组指纹（count/max mtime/max version），本签名对
     *   rename / 回滚 / 树拷贝等保留 mtime 的写路径均敏感。
     */
    computeEntrySignature(): Promise<Result<string, AppError>>;

    /** 列出前缀下文件行 head（检查点捕获与 GC 用）。 */
    listFileHeadsUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<{ entryId: number; path: string; headVersion: number; mtimeMs: number }>, AppError>>;

    /**
     * 单事务内重命名单个 entry 的路径（path 与 parent_path 同一条 UPDATE；
     * parent_path 按新路径在语句内派生，不作调用方参数）。
     */
    renamePathInScope(oldPath: string, newPath: string): Promise<Result<void, AppError>>;

    /**
     * 单事务内批量改写目录前缀下所有子 entry 的 path 与 parent_path（同一条
     * UPDATE，范围含被改目录行自身——等值分支）。
     */
    renamePrefixInScope(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>>;

    /**
     * 扫描前缀下所有文件 entry 的元数据（不解正文）。
     *
     * @returns 包含 entryId, path, contentHash, headVersion, mtimeMs 的列表
     */
    scanFileEntriesWithMeta(pathPrefix?: string): Promise<Result<ReadonlyArray<{ entryId: number; path: string; contentHash: string | null; headVersion: number; mtimeMs: number; ruleJson: string | null }>, AppError>>;

    /**
     * 批量插入文件 entry（共享 blob，content=NULL）。
     *
     * @remarks 每条 entry 的 `headVersion` 由调用方显式传入；使用 conn.batch
     *   在一个原生调用内完成所有 INSERT。
     */
    batchInsertFileEntriesWithHash(entries: ReadonlyArray<{ path: string; contentHash: string; headVersion: number; mtimeMs: number; ruleJson?: string | null }>): Promise<Result<void, AppError>>;

    /** 批量插入目录 entry（head_version=0, content_hash=NULL）；`ruleJsonByPath` 给出的路径带上规则（整树拷贝用）。 */
    batchInsertDirectoryEntries(paths: ReadonlyArray<string>, ruleJsonByPath?: ReadonlyMap<string, string | null>): Promise<Result<void, AppError>>;
}
