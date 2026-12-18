/**
 * SQLite 实现的 {@link VfsContentRepository}。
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
import type { VfsContentRepository } from "../port/vfs-content-repository.port.js";

/**
 * {@link SqliteVfsContentRepository.getMany} 的分块大小：500 既能一次性覆盖多数扫描结果，
 * 又避免单条 SQL 绑参过多带来的额外开销。提至模块级，便于全局调整。
 */
const CONTENT_GETMANY_CHUNK_SIZE = 500;

/**
 * TDBC 后端的内容寻址存储。
 *
 * 写侧统一落 `zlib` 二进制 BLOB；读侧由 {@link ZlibCodec.decodeCompressedBytes}
 * 兼容存量 `zlib-b64` / `zlib` + base64 文本形态。
 */
export class SqliteVfsContentRepository implements VfsContentRepository {
    constructor(private readonly tdbcTemplate: TdbcTemplate) {}

    async put(plain: string): Promise<Result<string, AppError>> {
        const contentHash = Hash.sha256Hex(plain);
        const existing = await this.tdbcTemplate.query<{ content_hash: string }>(VfsContentStoreSql.listHashes, { contentHash });
        // 同 hash 复用已有行，不改 encoding / bytes：存量行可能是 `zlib-b64`
        // 文本形态，读侧认得了就没必要为省空间顺手改写。
        if (existing.length === 0) {
            const utf8 = new TextEncoder().encode(plain);
            const compressed = ZlibCodec.compress(utf8);
            const bytes = ZlibCodec.tightBytes(compressed);
            await this.tdbcTemplate.execute(VfsContentStoreSql.putInsert, {
                contentHash,
                encoding: VFS_CONTENT_ENCODING_ZLIB,
                bytes,
                byteLen: bytes.byteLength,
            });
        }
        return Result.ok(contentHash);
    }

    async putMany(plaintexts: readonly string[]): Promise<Result<string[], AppError>> {
        const hashes: string[] = [];
        const rows: unknown[][] = [];
        const seen = new Set<string>();
        for (const plain of plaintexts) {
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
        await this.tdbcTemplate.insertMultiValues(VfsContentStoreSql.putMany, rows);
        return Result.ok(hashes);
    }

    /** 按 hash 解出明文；解码失败与 blob 缺失走 `Result.err`。 */
    async get(contentHash: string): Promise<Result<string, AppError>> {
        // 进程内解压产物层（infra/content-cache）：内容是内容寻址的，同 hash
        // 必同正文，命中即免掉「读压缩字节 + inflate」两笔钱。本层的键与
        // session-kkv file_cache 的 content_hash 同一个算法（Hash.sha256Hex(明文)），
        // 两套存储共享同一份内存条目。
        const cached = decodedContentCache.get(contentHash);
        if (cached == null) {
            const rows = await this.tdbcTemplate.query<{ content_hash: string; encoding: string; bytes: SqlValue }>(VfsContentStoreSql.listBlobs, { contentHash });
            if (rows.length > 0) {
                const row = rows[0]!;
                const encoding = String(row.encoding);
                const compressed = ZlibCodec.decodeCompressedBytes(encoding, row.bytes, "vfs_content_blob.bytes");
                if (!compressed.ok) return Result.err(compressed.error);
                const plainUtf8 = ZlibCodec.decompress(compressed.value);
                if (!plainUtf8.ok) return Result.err(plainUtf8.error);
                const plain = new TextDecoder().decode(plainUtf8.value);
                decodedContentCache.set(contentHash, plain);
                return Result.ok(plain);
            }

            return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `vfs_content_blob 缺失: ${contentHash}`, contentHash }));
        }
        return Result.ok(cached);
    }

    async getMany(hashes: readonly string[]): Promise<Result<Map<string, string>, AppError>> {
        const result = new Map<string, string>();
        if (hashes.length !== 0) {
            // 先走内存层，只把 miss 的 hash 投进 SQL（见 get 的说明）。去重是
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
            for (let offset = 0; offset < toLoad.length; offset += CONTENT_GETMANY_CHUNK_SIZE) {
                const chunk = toLoad.slice(offset, offset + CONTENT_GETMANY_CHUNK_SIZE);
                const rows = await this.tdbcTemplate.query<{ content_hash: string; encoding: string; bytes: SqlValue }>(VfsContentStoreSql.listBlobs, { hashes: chunk });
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
                // 缺失 hash 不出现在结果中。
            }
        }
        return Result.ok(result);
    }

    /**
   * 按行上的 content_hash 解出 active 文件明文；hash 为空视为正文损坏。
   */
    async getActiveFile(contentHash: string | null): Promise<Result<string, AppError>> {
        if (contentHash == null || contentHash.length === 0) {
            return Result.err(new AppError("VFS_CONTENT_CORRUPT", { detail: "vfs 正文损坏：active 文件 content 与 content_hash 均为 NULL" }));
        }
        return this.get(contentHash);
    }

    /**
   * 批量解 active 文件明文，返回顺序与入参一致；hash 为空报正文损坏，blob 缺失报缺失。
   */
    async getActiveFiles(contentHashes: ReadonlyArray<string | null>): Promise<Result<string[], AppError>> {
        const hashes = new Set<string>();
        for (const contentHash of contentHashes) {
            if (contentHash != null && contentHash.length > 0) {
                hashes.add(contentHash);
            }
        }
        let loaded = new Map<string, string>();
        if (hashes.size > 0) {
            const result = await this.getMany([...hashes]);
            if (!result.ok) {
                return Result.err(result.error);
            }
            loaded = result.value;
        }
        const contents: string[] = [];
        for (const contentHash of contentHashes) {
            if (contentHash == null || contentHash.length === 0) {
                return Result.err(new AppError("VFS_CONTENT_CORRUPT", { detail: "vfs 正文损坏：active 文件 content 与 content_hash 均为 NULL" }));
            }
            const content = loaded.get(contentHash);
            if (content == null) {
                return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `vfs_content_blob 缺失: ${contentHash}`, contentHash }));
            }
            contents.push(content);
        }
        return Result.ok(contents);
    }

    /** 探测哪些 hash 已有 blob 行；按 500 分块逐块查询，压在同语句绑定变量上限内。 */
    async findExistingBlobHashes(hashes: ReadonlyArray<string>): Promise<Result<Set<string>, AppError>> {
        const result = new Set<string>();
        if (hashes.length !== 0) {
            const CHUNK_SIZE = 500;
            for (let offset = 0; offset < hashes.length; offset += CHUNK_SIZE) {
                const chunk = hashes.slice(offset, offset + CHUNK_SIZE);
                // foreach 展开出单份 chunk 的 ? 占位符，结果进 Set 天然去重。
                const rows = await this.tdbcTemplate.query<{ content_hash: string }>(VfsContentStoreSql.listHashes, { hashes: chunk });
                for (const row of rows) {
                    result.add(String(row.content_hash));
                }
            }
        }
        return Result.ok(result);
    }

    /** nm-style: keep-public — 实现 VfsContentRepository.ensureBlob 端口方法；内联会把兜底写路径与 NOT_FOUND 契约搬进调用层。 */
    async ensureBlob(contentHash: string, fallbackPlain: string | null): Promise<Result<string, AppError>> {
        const existing = await this.tdbcTemplate.query<{ content_hash: string }>(VfsContentStoreSql.listHashes, { contentHash });
        if (existing.length > 0) {
            return Result.ok(contentHash);
        }
        if (fallbackPlain == null) {
            return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `vfs_content_blob 缺失且无可回退明文: ${contentHash}`, contentHash }));
        }
        return this.put(fallbackPlain);
    }

    /** 全库内容回收：清扫未被 `vfs_entry` ∪ `vfs_revision` 引用的孤立 blob 行，返回删除行数。 */
    async gc(): Promise<Result<number, AppError>> {
        const blobResult = await this.tdbcTemplate.execute(VfsContentStoreSql.gcBlobs, {});
        return Result.ok(blobResult.changes);
    }
}
