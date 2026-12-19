/**
 * SQLite 实现的 {@link VfsContentPort}。
 *
 * @module domain/repo/vfs/sqlite-vfs-content.repository
 */

import type { SqlValue } from "@/api/driver/tdbc.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { Hash } from "@/api/common/util/hash.js";
import { ZlibCodec, VFS_CONTENT_ENCODING_ZLIB } from "../../../component/common/zlib-codec.js";
import { decodedContentCache } from "@/internal/infra/content-cache/logic/decoded-content-cache.js";
import { VfsContentStoreSql } from "@/internal/generated/sql/vfs/vfs_content_store.mapper.generated.js";
import type { VfsContentPort } from "../port/vfs-content.port.js";

/**
 * TDBC 后端的内容寻址存储。
 *
 * 写侧统一落 `zlib` 二进制 BLOB；读侧由 {@link ZlibCodec.decodeCompressedBytes}
 * 兼容存量 `zlib-b64` / `zlib` + base64 文本形态。
 */
export class SqliteVfsContentRepository implements VfsContentPort {
    constructor(private readonly tdbcTemplate: TdbcTemplate) {}

    async insert(plain: string): Promise<Result<string, AppError>>;
    async insert(plaintexts: ReadonlyArray<string>): Promise<Result<string[], AppError>>;
    async insert(input: string | ReadonlyArray<string>): Promise<Result<string | string[], AppError>> {
        if (typeof input === "string") {
            const contentHash = Hash.sha256Hex(input);
            const utf8 = new TextEncoder().encode(input);
            const bytes = ZlibCodec.tightBytes(ZlibCodec.compress(utf8));
            await this.tdbcTemplate.insertMultiValues(VfsContentStoreSql.insert, [[contentHash, VFS_CONTENT_ENCODING_ZLIB, bytes, bytes.byteLength]]);
            return Result.ok(contentHash);
        }
        const hashes: string[] = [];
        const rows: unknown[][] = [];
        const seen = new Set<string>();
        for (const plain of input) {
            const contentHash = Hash.sha256Hex(plain);
            hashes.push(contentHash);
            if (seen.has(contentHash)) {
                continue;
            }
            seen.add(contentHash);
            const utf8 = new TextEncoder().encode(plain);
            const bytes = ZlibCodec.tightBytes(ZlibCodec.compress(utf8));
            rows.push([contentHash, VFS_CONTENT_ENCODING_ZLIB, bytes, bytes.byteLength]);
        }
        if (rows.length > 0) {
            await this.tdbcTemplate.insertMultiValues(VfsContentStoreSql.insert, rows);
        }
        return Result.ok(hashes);
    }

    /** 按 hash 批量解出明文；未命中的 hash 不出现在结果中。 */
    async queryByHashes(hashes: ReadonlyArray<string>): Promise<Result<Map<string, string>, AppError>> {
        const result = new Map<string, string>();
        if (hashes.length !== 0) {
            // 先走内存层，只把 miss 的 hash 投进 SQL。去重是
            // 顺手的：IN 查询对重复值本来就无害，但 miss 列表去重后分片更干净。
            const toLoad: string[] = [];
            const seen = new Set<string>();
            for (const hash of hashes) {
                const cached = decodedContentCache.get(hash);
                if (cached != null) {
                    result.set(hash, cached);
                    continue;
                }
                if (!seen.has(hash)) {
                    seen.add(hash);
                    toLoad.push(hash);
                }
            }
            if (toLoad.length > 0) {
                const rows = await this.tdbcTemplate.query<{ content_hash: string; encoding: string; bytes: SqlValue }>(VfsContentStoreSql.queryByHashes, { hashes: toLoad });
                const decoded = Result.collect(rows.map((row): Result<{ readonly contentHash: string; readonly plain: string }, AppError> => {
                    const encoding = String(row.encoding);
                    const compressed = ZlibCodec.decodeCompressedBytes(encoding, row.bytes, "vfs_content_blob.bytes");
                    if (!compressed.ok) return Result.err(compressed.error);
                    const plainUtf8 = ZlibCodec.decompress(compressed.value);
                    if (!plainUtf8.ok) return Result.err(plainUtf8.error);
                    return Result.ok({ contentHash: String(row.content_hash), plain: new TextDecoder().decode(plainUtf8.value) });
                }));
                if (!decoded.ok) return Result.err(decoded.error);
                for (const { contentHash, plain } of decoded.value) {
                    decodedContentCache.set(contentHash, plain);
                    result.set(contentHash, plain);
                }
            }
        }
        return Result.ok(result);
    }

    /** 全库内容回收：清扫未被 `vfs_entry` ∪ `vfs_revision` 引用的孤立 blob 行，返回删除行数。 */
    async deleteUnreferenced(): Promise<Result<number, AppError>> {
        const blobResult = await this.tdbcTemplate.execute(VfsContentStoreSql.deleteUnreferenced, {});
        return Result.ok(blobResult.changes);
    }
}
