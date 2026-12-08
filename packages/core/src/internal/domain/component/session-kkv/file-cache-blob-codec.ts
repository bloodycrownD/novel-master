/**
 * file_cache 域 blob 编解码：FileCachePayload JSON 字符串 ↔ 两表写库字段。
 *
 * 压缩 / 哈希 / 字节收整（ZlibCodec.tightBytes、ZlibCodec.decodeCompressedBytes 等）
 * 哈希复用 common/hash.ts 的 Hash.sha256Hex（原 vfs hash-content 上收），
 * 落库形态与存量兼容口径对齐
 * SqliteVfsContentStore，不另起实现。
 *
 * @module domain/component/session-kkv/file-cache-blob-codec
 */

import { Hash } from "@/api/common/hash.js";
import { ZlibCodec, VFS_CONTENT_ENCODING_ZLIB } from "@/internal/domain/component/common/zlib-codec.js";
import { RuleSnapshotCodec } from "@/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** 本模块的领域失败：blob 字节损坏或 encoding 不识别（与 vfs content-store 同一语义）。 */
type FileCacheBlobError = AppError<"VFS_CONTENT_CORRUPT" | "VFS_CONTENT_UNSUPPORTED_FORMAT">;

/** {@link FileCacheBlobCodec.hashPayload} 产物：entry 引用行字段 + 待压缩明文。 */
interface HashedFileCachePayload {
    /** sha256(body)，blob 表主键（mtime 不参与哈希）。 */
    readonly contentHash: string;
    /** 留在 entry 引用行的 mtime——同 body 不同 mtime 共享 blob 且各自还原。 */
    readonly mtimeMs: number;
    /** body 明文（未压缩）：blob 行已存在时无需再压缩，直接丢弃。 */
    readonly body: string;
}

export const FileCacheBlobCodec = {
    /**
   * 只哈希不压缩：set 侧「先查 blob 是否已存在、未命中才压缩」的前半段。
   * 压缩（尤其 Hermes 纯 JS deflate）远贵于哈希——压缩后回填（置位/压缩清
   * 域后的常规路径）内容多数未变，blob 已在库里时压缩产物会被 INSERT OR
   * IGNORE 整体丢弃，纯属浪费。
   *
   * nm-style: keep-public — 「先哈希查存在、未命中才压缩」的两段式 blob 共享协议由 hashPayload / compressBodyForBlob 成对承载（中间隔着仓储的 blob 存在性检查），内联任一半都会把贵操作压缩的省略不变量搬进仓储。
   */
    hashPayload(value: string): HashedFileCachePayload | null {
        const payload = RuleSnapshotCodec.parseFileCachePayload(value);
        if (!payload.ok) {
            return null;
        }
        return {
            contentHash: Hash.sha256Hex(payload.value.body),
            mtimeMs: payload.value.mtimeMs,
            body: payload.value.body,
        };
    },

    /**
     * 压缩 body 为 blob 行字段（blob 未命中时才调用）。
     * nm-style: keep-public — 与 hashPayload 成对的两段式 blob 共享协议后半段（仅在 blob 未命中分支执行，见 hashPayload 标记）；内联会把「未命中才压缩」的分支结构搬进仓储。
     */
    compressBodyForBlob(body: string): {
        encoding: string;
        bytes: Uint8Array;
        byteLen: number;
    } {
        const compressed = ZlibCodec.compress(new TextEncoder().encode(body));
        const bytes = ZlibCodec.tightBytes(compressed);
        return {
            encoding: VFS_CONTENT_ENCODING_ZLIB,
            bytes,
            byteLen: bytes.byteLength,
        };
    },

    /**
   * 将 blob 行解出 body 明文。
   *
   * @remarks 失败返回 `Err`（不支持的 encoding / 解压失败 / 字节形态异常）；
   * repository 按 miss 自愈返回 null（上层 RuleSnapshotCodec.parseFileCachePayload 当 miss
   * 重读，复用既有容错链路）。
   */
    decodeBlobBody(encoding: string, bytes: unknown): Result<string, FileCacheBlobError> {
        const compressed = ZlibCodec.decodeCompressedBytes(encoding, bytes, "session_file_cache_blob.bytes");
        if (!compressed.ok) return Result.err(compressed.error);
        const plainUtf8 = ZlibCodec.decompress(compressed.value);
        if (!plainUtf8.ok) return Result.err(plainUtf8.error);
        return Result.ok(new TextDecoder().decode(plainUtf8.value));
    },
} as const;
