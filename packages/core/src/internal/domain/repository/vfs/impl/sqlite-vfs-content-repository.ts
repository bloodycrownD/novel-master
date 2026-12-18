/**
 * SQLite 实现的 {@link VfsContentRepository}。
 *
 * @module domain/repo/vfs/sqlite-vfs-content-repository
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
 * 写侧统一落 `zlib` 二进制 BLOB：op-sqlite 的 blob 绑参语义已在真机验证
 * （见 tdbc-driver-op-sqlite/bindings），不再有 `zlib-b64` 文本分支。
 * 读侧仍由 {@link ZlibCodec.decodeCompressedBytes} 兼容存量 `zlib-b64` / `zlib` + base64
 * 文本两种历史形态。
 *
 * 打包遗产：`vfs_content_pack(_member)` 两表已从
 * canonical DDL 删除，pack 的写读两侧（put 抽回 / gc 清扫 / get 的
 * member 分派）与 mapper 的 pack 语句一并移除——本类自此为纯 blob 内容寻址存储；
 * 存量库的打包物化由迁移体步骤 9 经 `legacy-pack-codec` 解码后落 blob、再 DROP
 * 两表兜底。
 */
export class SqliteVfsContentRepository implements VfsContentRepository {
    constructor(private readonly tdbcTemplate: TdbcTemplate) {}

    async put(plain: string): Promise<Result<string, AppError>> {
        const contentHash = Hash.sha256Hex(plain);
        const existing = await this.tdbcTemplate.query<{ content_hash: string }>(VfsContentStoreSql.putSelectExisting, { contentHash });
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

    /**
   * 按 hash 解出明文；解码 / 解包失败与 blob 缺失走 `Result.err`（错误通道迁移四期：`throw r.error` 清零，决定权交给上层）。
   */
    async get(contentHash: string): Promise<Result<string, AppError>> {
        // 进程内解压产物层（infra/content-cache）：内容是内容寻址的，同 hash
        // 必同正文，命中即免掉「读压缩字节 + inflate」两笔钱。本层的键与
        // session-kkv file_cache 的 content_hash 同一个算法（Hash.sha256Hex(明文)），
        // 两套存储共享同一份内存条目。
        const cached = decodedContentCache.get(contentHash);
        if (cached == null) {
            const rows = await this.tdbcTemplate.query<{ encoding: string; bytes: SqlValue }>(VfsContentStoreSql.get, { contentHash });
            if (rows.length > 0) {
                // blob 命中走原路径（热路径零改动），member 行不参与。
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

            // blob 未命中 → 缺失（pack 两表已随统一路径重做删除，member 分派不复存在；
            // 文案被测试与调用方依赖（resolveScanRows 同款），一个字不能改）。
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
                const rows = await this.tdbcTemplate.query<{ content_hash: string; encoding: string; bytes: SqlValue }>(VfsContentStoreSql.getMany, { hashes: chunk });
                for (const row of rows) {
                    const encoding = String(row.encoding);
                    const compressed = ZlibCodec.decodeCompressedBytes(encoding, row.bytes, "vfs_content_blob.bytes");
                    if (!compressed.ok) return Result.err(compressed.error);
                    const plainUtf8 = ZlibCodec.decompress(compressed.value);
                    if (!plainUtf8.ok) return Result.err(plainUtf8.error);
                    const plain = new TextDecoder().decode(plainUtf8.value);
                    const contentHash = String(row.content_hash);
                    decodedContentCache.set(contentHash, plain);
                    result.set(contentHash, plain);
                }
                // 缺失 hash 不出现在结果中（调用方 resolveScanRows 的缺失升级语义不变；
                // pack 两表已删，member 侧补捞不复存在）。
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

    /**
   * 探测哪些 hash 已有权威副本（blob 行 **或** pack member 行）。
   *
   * @remarks 分块（`CHUNK_SIZE = 500`）逐块查询，IN 过滤外提到 UNION 子查询外层，
   * 故单语句只绑**一份** chunk（500 变量）——早先两个 IN 各绑一份共 1000 变量，
   * 越过老版 SQLite 的 999 变量上限（`SQLITE_MAX_VARIABLE_NUMBER` 在 3.32 前默认
   * 999，Android 系统 SQLite 到 API 31 仍是 3.28 一线），老 Android 机型必踩。
   */
    /** nm-style: keep-public — 实现 VfsContentRepository.findExistingBlobHashes 端口方法；内联会把分块查询 SQL 搬进调用层。 */
    async findExistingBlobHashes(hashes: ReadonlyArray<string>): Promise<Result<Set<string>, AppError>> {
        const result = new Set<string>();
        if (hashes.length !== 0) {
            const CHUNK_SIZE = 500;
            for (let offset = 0; offset < hashes.length; offset += CHUNK_SIZE) {
                const chunk = hashes.slice(offset, offset + CHUNK_SIZE);
                // UNION member 表判定「已存在」：seed / fork-copy / backfill / tree-copy 等
                // 消费方对已打包 hash 不得误报缺失。
                //
                // 【绑参单份】IN 过滤外提到 UNION 子查询之外，只留**一个** IN 子句：早先把
                // 两个 IN 各绑 chunk 一份，单语句变量数 = CHUNK_SIZE × 2 = 1000，越过
                // `SQLITE_MAX_VARIABLE_NUMBER` 的 999 老默认（SQLite 3.32 前、Android 系统
                // SQLite 到 API 31 仍是 3.28 一线，op-sqlite 走的就是系统 SQLite）——调用方
                // 传整 scope 的 hash 列表时老 Android 机型必踩「too many SQL variables」。
                // 外提后单语句 500 变量，压在 999 内，与仓内 checkpoint 多值块 900 /
                // 各处 chunk 500 的既有纪律一致。
                //
                // foreach 展开出单份 chunk 的 ? 占位符，绑参收敛成一份 `[...chunk]`；
                // 结果进 Set 天然去重，用 UNION ALL 免排序开销。
                const rows = await this.tdbcTemplate.query<{ content_hash: string }>(VfsContentStoreSql.findExistingBlobHashes, { hashes: chunk });
                for (const row of rows) {
                    result.add(String(row.content_hash));
                }
            }
        }
        return Result.ok(result);
    }

    /** nm-style: keep-public — 实现 VfsContentRepository.ensureBlob 端口方法；内联会把兜底写路径与 NOT_FOUND 契约搬进调用层。 */
    async ensureBlob(contentHash: string, fallbackPlain: string | null): Promise<Result<string, AppError>> {
        // 与 findExistingBlobHashes 同口径：member 命中也算「已存在」，直接返回不
        // 走 put（否则会把已打包 hash 误判缺失，fallback 为 null 时误抛）。
        const existing = await this.tdbcTemplate.query<{ content_hash: string }>(VfsContentStoreSql.ensureBlob, { contentHash });
        if (existing.length > 0) {
            return Result.ok(contentHash);
        }
        if (fallbackPlain == null) {
            return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `vfs_content_blob 缺失且无可回退明文: ${contentHash}`, contentHash }));
        }
        // 走 put 路径落新行（insert 或复用同 hash 其他行；含 member 抽回）
        return this.put(fallbackPlain);
    }

    /**
   * 全库内容回收：一次清扫掉无引用 blob 行、无引用 pack member 行、以及清扫后
   * 已空的 pack 行（引用集口径统一为 entry ∪ revision）。
   *
   * @returns 回收的无引用 blob / pack member / 空 pack 行数合计（三张表删除行数
   *   之和，非字节数、也不含被引用而保留的行）——调用方只能把它当「回收计数」用，
   *   想看省了多少空间得另查 byte_len。
   *
   * nm-style: keep-public — 实现 VfsContentRepository.gc 端口方法；内联会把三条清扫 SQL 搬进调用层。
   */
    async gc(): Promise<Result<number, AppError>> {
        // 一条 NOT IN 子查询清扫孤立 blob：子查询里显式过滤 NULL content_hash，
        // 避免 NOT IN 遇 NULL 的语义陷阱（NULL 会让整个 NOT IN 结果为空）。
        // pack 两表已删除，孤儿 member / 空 pack 清扫
        // 不复存在。
        const blobResult = await this.tdbcTemplate.execute(VfsContentStoreSql.gcBlobs, {});
        return Result.ok(blobResult.changes);
    }
}

// legacy-port: VfsContentRepository — phase 4（get 失败走 Result，本层透传）
