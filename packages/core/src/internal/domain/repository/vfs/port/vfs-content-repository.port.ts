/**
 * VFS 内容寻址存储端口（SHA-256 + zlib → SQLite BLOB）。
 *
 * @module domain/repo/vfs/vfs-content-repository.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * 明文经 VfsContentRepository 落库；多 revision / live entry 可共享同一 blob。
 */
export interface VfsContentRepository {
    /**
   * 将明文 put 入 blob 表；同 hash 已存在则复用行。
   *
   * @returns content_hash（UTF-8 明文 SHA-256 小写 hex）
   */
    put(plain: string): Promise<Result<string, AppError>>;

    /**
   * 批量 put 入 blob 表：已存在的指纹跳过不重写，按入参顺序返回内容指纹。
   *
   * @returns content_hash 列表（与入参等长，UTF-8 明文 SHA-256 小写 hex）
   */
    putMany(plaintexts: readonly string[]): Promise<Result<string[], AppError>>;

    /**
   * 按 hash 解出 UTF-8 明文；blob 缺失 / encoding 无法解码走 `Result.err`。
   */
    get(contentHash: string): Promise<Result<string, AppError>>;

    /**
   * 批量按 hash 解出 UTF-8 明文（分块下发 `IN (...)` 查询，避免逐条 get 的 N+1）。
   *
   * @returns 键为命中的 content_hash，值为对应明文；未命中的 hash 不出现在结果中。
   */
    getMany(hashes: readonly string[]): Promise<Result<Map<string, string>, AppError>>;

    /** 按行上的 content_hash 解出 active 文件明文；hash 为空视为正文损坏。 */
    getActiveFile(contentHash: string | null): Promise<Result<string, AppError>>;

    /** 批量解 active 文件明文，返回顺序与入参一致；hash 为空报正文损坏，blob 缺失报缺失。 */
    getActiveFiles(contentHashes: ReadonlyArray<string | null>): Promise<Result<string[], AppError>>;

    /**
   * 清扫未被 `vfs_entry` ∪ `vfs_revision` 引用的孤立 blob 行（一条 NOT IN 子查询完成）。
   *
   * @remarks 全库引用集由 SQL 子查询当场计算，调用方无需再传 referencedHashes。
   * @returns 删除的行数
   */
    gc(): Promise<Result<number, AppError>>;

    /**
   * 承诺式 ensure：若指定 content_hash 的 blob 行不存在，则 put 一份明文；
   * 已存在则直接返回 content_hash。
   *
   * @remarks
   * 共享 blob 路径（tree-copy / seed / backfill）在写 revision 之前必须调此方法，
   * 确保触发器 `trg_revision_insert_inc_blob_ref` 的 UPDATE 不命中 0 行。
   * 调用方**不保证**明文完整可用——无明文时传 `null` 仅探测不 put。
   *
   * @param contentHash 目标 blob 的 hash
   * @param fallbackPlain 不存在时用于 put 的明文；为 null 时仅探测不写入
   * @returns blob 不存在且 fallbackPlain 为 null 时返回 `VFS_CONTENT_BLOB_MISSING`
   */
    ensureBlob(contentHash: string, fallbackPlain: string | null): Promise<Result<string, AppError>>;

    /**
   * 批量检查哪些 content_hash 的 blob 行已存在。
   *
   * @returns 已存在的 hash 集合
   */
    findExistingBlobHashes(hashes: ReadonlyArray<string>): Promise<Result<Set<string>, AppError>>;
}
