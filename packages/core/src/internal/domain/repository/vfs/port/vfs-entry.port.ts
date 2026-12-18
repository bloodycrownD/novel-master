/**
 * VFS entry repository port (core-internal).
 *
 * 统一路径模型：全库一棵树，`path` 即对外绝对路径且全局唯一（`UNIQUE(path)`），
 * 不再有 scope 维度。三类核心读语句：点查（`path = ?`）、parent
 * 等值列目录（`WHERE parent_path = ?`，读出行数恰为直接下级数）、范围子树
 * （`path >= root AND path < succ(root + '/')`，含根自身等值分支）。`entry_id`
 * 为内部行号，仅仓储层内部使用，不再被检查点 / 历史引用。
 *
 * @module domain/repo/vfs/vfs-entry.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { VfsEntry } from "../../../model/vfs/vfs-entry.js";
import type { VfsContentSize } from "../../../model/vfs/vfs-content-size.js";
import type { VfsEntryMeta, VfsEntryMetaChanges } from "@/api/model/vfs/vfs-entry-meta.js";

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
 * 错误通道迁移四期：路径归一化失败、`VFS_NOT_FOUND` 等已知失败走 `Result.err`，
 * 调用方逐层接力（`if (!r.ok) return r`）；事务回调内需回滚时由调用方 throw。
 */
export interface VfsEntryPort {
    /** 按路径读条目行事实（不解正文）；正文由调用方按 contentHash 取。 */
    findByPath(path: string): Promise<Result<VfsEntry | null, AppError>>;

    /** 按路径取条目头信息（不解正文）；不存在返回 null。 */
    findEntryHeader(path: string): Promise<Result<(VfsEntryMeta & { readonly contentHash: string | null }) | null, AppError>>;

    /** 批量按路径取条目头信息（不解正文，含 content_hash）；不存在的路径不在结果中。 */
    findEntryHeadersByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsEntryMeta & { readonly contentHash: string | null }>, AppError>>;

    /** 某前缀下（含前缀自身那一行）全部条目的元信息，按路径有序。 */
    listEntryMetaUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<VfsEntryMeta>, AppError>>;

    /** 某目录直接子项的元信息，按路径有序（ls 用）。 */
    listEntryMetaByParent(parentPath: string): Promise<Result<ReadonlyArray<VfsEntryMeta>, AppError>>;


    /**
     * 原样改写一个条目上的规则；传 null 清掉。内容是否合法由规则管理器负责。
     *
     * @returns 条目不存在时 false
     */
    updateRuleJson(path: string, ruleJson: string | null): Promise<Result<boolean, AppError>>;

    /** 改条目元信息：给了的字段覆盖，没给的不动；条目不存在返回 false。规则在这里序列化成原文。 */
    updateMeta(path: string, changes: VfsEntryMetaChanges): Promise<Result<boolean, AppError>>;

    /**
   * 读取文件行的 `content_hash`（不解正文）。
   *
   * @returns 目录行 / 无 hash / 路径不存在时为 `null`
   */
    findContentHash(path: string): Promise<Result<string | null, AppError>>;

    /**
   * 批量读取文件行的 `content_hash`（不解正文）。
   *
   * @returns 键为规范化绝对 path；目录行 / 无 hash / 路径不存在时值为 `null`
   */
    findContentHashesByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, string | null>, AppError>>;

    /**
   * 按路径轻量探测文件 content 大小（不读正文，供读取侧降级闸门使用）。
   *
   * SQL 只取长度：内联行用 `length(content)`（字符数）；正文在 content store
   * 的行查 `vfs_content_blob.byte_len`（压缩侧字节，明文下界）。
   *
   * @returns 目录行 / 路径不存在 / blob 缺失等无法探测的情形返回 `null`，
   *   由调用方决定回退行为
   */
    findContentSizeByPath(path: string): Promise<Result<VfsContentSize | null, AppError>>;

    /**
   * 以 contentHash 插入文件行（head 版本 1）。
   *
   * @remarks tree-copy / seed 共享 blob 时使用。
   */
    insertWithContentHash(path: string, contentHash: string): Promise<Result<{ version: number }, AppError>>;

    /**
   * 按路径原位重建文件 entry 行（回滚 / 文件历史对已硬删 entry 的复活专用）。
   *
   * @remarks 统一路径模型下恢复一律按路径进行，entry_id 由
   *   AUTOINCREMENT 新分配、不再被检查点 / 历史引用；content 置 NULL、共享既有
   *   blob；head_version / mtime_ms 取目标版本。
   */
    reviveEntryAtVersion(input: { path: string; contentHash: string; headVersion: number; mtimeMs: number }): Promise<Result<void, AppError>>;

    /**
   * Inserts a new file entry at an explicit head version.
   *
   * @remarks Used when re-creating a path whose vfs_entry was removed but revision history remains.
   */
    insertAtVersion(path: string, contentHash: string, version: number): Promise<Result<{ version: number }, AppError>>;

    insertDirectory(path: string): Promise<Result<void, AppError>>;

    /**
   * 以 contentHash 更新文件行并按 nextVersion 落 head。
   *
   * @param nextVersion - 新 head 版本号，由 service 层按全局发号语义分配，
   *   写入为 last-write-wins，不做版本比对。
   */
    updateWithContentHash(path: string, contentHash: string, nextVersion: number): Promise<Result<{ version: number }, AppError>>;

    /**
   * 不升版写回 live head（补偿专用）。
   *
   * @remarks
   * entry 已存在 → 按指定 version / content_hash / mtime 写回，不 `version+1`；
   * entry 不存在 → 按指定 version + content_hash 插入（`content=NULL`）。
   * 禁止补偿路径复用会 bump 的 {@link updateWithContentHash}。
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
   * `Result.err(VFS_NOT_FOUND)`，而本方法先用 {@link listEntryMetaUnderPrefix} 探测，空前缀直接返回，
   * 避免 `deleteVfsPrefix` / purge 链对空目录报错中断 revision GC。
   *
   * 命名说明：本仓库其他批量方法统一用 `batchXxx` 前缀，这里用 `deleteRecursiveIfAny`
   * 是刻意的语义型命名——强调「有则递归删、空则静默」的容错语义，而非单纯的「批量」。
   * 作为约定例外保留。
   *
   * @returns 实际删除的行数（探测为空时返回 0）
   */
    deleteRecursiveIfAny(prefix: string): Promise<Result<number, AppError>>;

    /** 全树文件路径（glob 用）。 */
    listAllPaths(): Promise<Result<string[], AppError>>;

    listDirectoryPathsUnderPrefix(pathPrefix: string): Promise<Result<string[], AppError>>;

    /** 按 path 前缀一次取子树内所有文件行的 path 与正文（vfs_entry JOIN vfs_content_blob，导出用）。 */
    listFileContentsUnderSubtree(pathPrefix: string): Promise<Result<ReadonlyArray<{ path: string; content: string }>, AppError>>;

    /** 按一组绝对路径一次取回文件行的 path 与正文（vfs_entry JOIN vfs_content_blob，导出用）；超过绑定上限时内部分批，blob 缺失的路径不在结果中。 */
    listFileContentsByPaths(paths: ReadonlyArray<string>): Promise<Result<ReadonlyArray<{ path: string; content: string }>, AppError>>;

    /** Lists directory paths with mtimes under a prefix (dir time sort, spec D7). */
    listDirectoryMetaUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<{ path: string; mtimeMs: number }>, AppError>>;

    /** Lists file paths and mtimes under a prefix without reading `content`. */
    listFileMetaUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<{ path: string; mtimeMs: number }>, AppError>>;

    /**
   * 计算全树 vfs_entry 行的有序聚合签名（workplace 读时校验缓存用）。
   *
   * 实现：范围语句按 path 排序后拼接 `path:head_version:mtime_ms`；
   * 不过滤 `entry_kind`（mkdir 空目录也必须改变签名）。两串相等 ⟺ 行集合逐行相等。
   *
   * @remarks 相比三元组指纹（count/max mtime/max version），本签名对
   *   rename / 回滚 / 树拷贝等保留 mtime 的写路径均敏感。
   */
    computeEntrySignature(): Promise<Result<string, AppError>>;

    /**
   * Lists live file heads under a path prefix (for checkpoint capture / GC)。
   */
    listFileHeadsUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<{ entryId: number; path: string; headVersion: number; mtimeMs: number }>, AppError>>;

    /**
   * 单事务内重命名单个 entry 的路径（path 与 parent_path 同一条 UPDATE；
   * parent_path 按新路径在语句内派生，不作调用方参数）。
   *
   * @remarks 实例必须经事务取件口（repos.get / tx.get）现取：语句落在实例绑定
   * 的连接上，事务回调内取的实例绑的就是回调事务的连接。
   */
    renamePathInScope(oldPath: string, newPath: string): Promise<Result<void, AppError>>;

    /**
   * 单事务内批量改写目录前缀下所有子 entry 的 path 与 parent_path（同一条
   * UPDATE，范围含被改目录行自身——等值分支）。
   *
   * @remarks 实例必须经事务取件口（repos.get / tx.get）现取：语句落在实例绑定
   * 的连接上，事务回调内取的实例绑的就是回调事务的连接。
   */
    renamePrefixInScope(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>>;

    /**
   * 扫描前缀下所有文件 entry 的元数据（不解正文）。
   *
   * @returns 包含 entryId, path, contentHash, headVersion, mtimeMs 的列表
   */
    scanFileEntriesWithMeta(pathPrefix?: string): Promise<Result<ReadonlyArray<{ entryId: number; path: string; contentHash: string | null; headVersion: number; mtimeMs: number; ruleJson: string | null }>, AppError>>;

    /** 批量检查哪些路径已存在（文件或目录行）。 */
    findExistingPaths(paths: ReadonlyArray<string>): Promise<Result<Set<string>, AppError>>;

    /**
     * 批量插入文件 entry（共享 blob，content=NULL）。
     *
     * @remarks 每条 entry 的 `headVersion` 由调用方显式传入：全局发号形态下
     *   head 必须指向同事务内落好的 revision 行；树拷贝先插入条目再由
     *   只插入条目行（head_version=0），版本行由用户保存 / 检查点捕获另记。
     *   使用 conn.batch 在一个原生调用内完成所有 INSERT。
     */
    batchInsertFileEntriesWithHash(entries: ReadonlyArray<{ path: string; contentHash: string; headVersion: number; mtimeMs: number; ruleJson?: string | null }>): Promise<Result<void, AppError>>;

    /** 批量插入目录 entry（head_version=0, content_hash=NULL）；`ruleJsonByPath` 给出的路径带上规则（整树拷贝用）。 */
    batchInsertDirectoryEntries(paths: ReadonlyArray<string>, ruleJsonByPath?: ReadonlyMap<string, string | null>): Promise<Result<void, AppError>>;
}

/** re-export entry kind type for impl convenience. */
export type { VfsEntryKind } from "../../../model/vfs/vfs-entry.js";
