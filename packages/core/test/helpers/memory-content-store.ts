import { AppError } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/either.js";
import type { VfsContentStore } from "../../src/internal/domain/repo/vfs/port/vfs-content-store.port.js";

/**
 * 内存版 VfsContentStore（测试夹具）。
 *
 * 与真实 SqliteVfsContentStore 同契约：put 按**内容寻址幂等**（同明文同 hash、
 * 同 hash 复用行）——RevisionAwareVfsService 的写链依赖「entry put 与 revision
 * append 的 put 得到同一 hash」这一不变量，非内容寻址的假 store 会让该不变量
 * 在夹具里假红。G-9 窗口（pack 读侧保留至 Step 18/20）下，无 pack 表的新装库
 * 不能用默认 SqliteVfsContentStore，故各仓储/服务定向测试注入本 store。
 */
export function memoryContentStore(seed?: Record<string, string>): VfsContentStore {
    const blobs = new Map<string, string>(Object.entries(seed ?? {}));
    const byPlain = new Map<string, string>();
    for (const [hash, plain] of blobs) byPlain.set(plain, hash);
    let seq = 0;
    return {
        put: async (plain) => {
            const existing = byPlain.get(plain);
            if (existing != null) return existing;
            const hash = `hash-${seq += 1}`;
            blobs.set(hash, plain);
            byPlain.set(plain, hash);
            return hash;
        },
        get: async (hash) => {
            const plain = blobs.get(hash);
            return plain != null ? Result.ok(plain) : Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `blob 缺失: ${hash}`, contentHash: hash }));
        },
        getMany: async (hashes) => {
            const map = new Map<string, string>();
            for (const hash of hashes) {
                const plain = blobs.get(hash);
                if (plain != null) map.set(hash, plain);
            }
            return Result.ok(map);
        },
        gc: async () => 0,
        ensureBlob: async (hash, fallbackPlain) => {
            if (!blobs.has(hash)) {
                if (fallbackPlain == null) throw new AppError("VFS_NOT_FOUND", { detail: `blob 缺失: ${hash}` });
                blobs.set(hash, fallbackPlain);
            }
            return hash;
        },
        findExistingBlobHashes: async (hashes) => new Set([...hashes].filter((hash) => blobs.has(hash))),
    };
}
