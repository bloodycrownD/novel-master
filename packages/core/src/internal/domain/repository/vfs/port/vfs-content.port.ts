/**
 * VFS 内容寻址存储端口（SHA-256 + zlib → SQLite BLOB）。
 *
 * @module domain/repo/vfs/vfs-content.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * 明文经 SqliteVfsContentRepository 落库；多 revision / live entry 可共享同一 blob。
 */
export interface VfsContentPort {
    /**
     * 将明文插入 blob 表；同 hash 已存在则复用行。
     *
     * @returns content_hash（UTF-8 明文 SHA-256 小写 hex）
     */
    insert(plain: string): Promise<Result<string, AppError>>;

    /**
     * 批量插入 blob 表：已存在的指纹复用不重写，按入参顺序返回内容指纹。
     *
     * @returns content_hash 列表（与入参等长，UTF-8 明文 SHA-256 小写 hex）
     */
    insert(plaintexts: ReadonlyArray<string>): Promise<Result<string[], AppError>>;

    /**
     * 批量按 hash 解出 UTF-8 明文（分块下发 `IN (...)` 查询）。
     *
     * @returns 键为命中的 content_hash，值为对应明文；未命中的 hash 不出现在结果中。
     */
    queryByHashes(hashes: ReadonlyArray<string>): Promise<Result<Map<string, string>, AppError>>;

    /** 删除未被 `vfs_entry` ∪ `vfs_revision` 引用的孤立 blob 行；返回删除的行数。 */
    deleteUnreferenced(): Promise<Result<number, AppError>>;
}
