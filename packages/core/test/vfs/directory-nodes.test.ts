import {  AppErrorOps, type AppError  } from "../../src/api/common/errors/app-error.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { VfsContentStore } from "../../src/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * VFS 目录节点行为定向测试（VfsManager，统一路径形态）。
 *
 * 不经 novel-master-fixture（import 链拉进 agent 域暂红文件，G-34）：自建内存库 +
 * canonical DDL。workplace 视图（buildListRows）断言不在此文件——规则域键形改造
 * 排 Step 12，该主题随其测试翻修（Step 19）落位。
 */

/** 事务回调内的域失败走「抛错回滚」通道：沿 cause 解出 AppError 供 key 断言。 */
function vfsAppError(e: unknown): AppError {
    if (AppErrorOps.is(e)) return e;
    const cause = (e as {cause?: unknown}).cause;
    assert.ok(AppErrorOps.is(cause), `预期 VFS 域 AppError（直接或经 cause 包装），实际 ${String(e)}`);
    return cause;
}

/** 内存版 VfsContentStore（hash 为递增确定性串）。 */
function memoryContentStore(): VfsContentStore {
    const blobs = new Map<string, string>();
    let seq = 0;
    return {
        put: async (plain) => {
            const hash = `hash-${seq += 1}`;
            blobs.set(hash, plain);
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

async function openVfs(): Promise<{ conn: TdbcConnection; vfs: VfsManager }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    return { conn, vfs: new VfsManager(new SqliteVfsEntryRepository(conn, memoryContentStore())) };
}

describe("VFS directory nodes", () => {
    it("mkdir creates empty directory visible in list", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.mkdir(drafts));
            const listed = unwrap(await vfs.list(root));
            assert.deepEqual(listed, [
                { path: drafts, kind: "directory", relativePath: "drafts", version: 0 },
            ]);
            assert.deepEqual(unwrap(await vfs.list(drafts)), []);
            const paths = unwrap(await vfs.glob("**/.keep", { cwd: root }));
            assert.equal(paths.length, 0);
        } finally {
            await conn.close();
        }
    });

    it("delete empty directory and reject non-empty without recursive", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-del";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.mkdir(drafts));
            unwrap(await vfs.delete(drafts));
            assert.deepEqual(unwrap(await vfs.list(root)), []);

            unwrap(await vfs.mkdir(drafts));
            unwrap(await vfs.write(`${drafts}/a.md`, "x"));
            // 判空在事务回调内靠抛错回滚；delete 方法边界把域失败收进 Err（四期签名
            // Result 承诺），这里按 Err 消费并断 key。
            await rejectsErr(() => vfs.delete(drafts), (e: unknown) => {
                assert.equal(vfsAppError(e).key, "VFS_DIRECTORY_NOT_EMPTY");
                return true;
            });
            unwrap(await vfs.delete(drafts, { recursive: true }));
            assert.deepEqual(unwrap(await vfs.list(root)), []);
        } finally {
            await conn.close();
        }
    });

    it("read/write/replace fail on directory paths", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-io";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.mkdir(drafts));
            for (const fn of [
                () => vfs.read(drafts),
                () => vfs.write(drafts, "x"),
                () => vfs.replace(drafts, "a", "b"),
            ]) {
                await rejectsErr(fn, (e: unknown) => {
                    assert.ok(AppErrorOps.is(e, "VFS_IS_DIRECTORY"));
                });
            }
        } finally {
            await conn.close();
        }
    });

    it("write ensures parent directory chain", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-parent";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.write(`${drafts}/a.md`, "hi"));
            const listed = unwrap(await vfs.list(root));
            assert.ok(listed.some((e) => e.path === drafts && e.kind === "directory"));
        } finally {
            await conn.close();
        }
    });

    it("update write does not recreate deleted parent directory rows", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-norecreate";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.write(`${drafts}/a.md`, "hi"));
            // 更新 write 后按 path 直删目录行（统一路径模型：无 scope 维度）
            await conn.execute(
                `DELETE FROM vfs_entry WHERE path = ? AND entry_kind = 'directory'`,
                [drafts],
            );
            unwrap(await vfs.write(`${drafts}/a.md`, "updated"));
            const listed = unwrap(await vfs.list(root));
            assert.ok(!listed.some((e) => e.path === drafts && e.kind === "directory"));
            assert.equal(unwrap(await vfs.read(`${drafts}/a.md`)).content, "updated");
        } finally {
            await conn.close();
        }
    });

    it("recursive delete succeeds for virtual directory without directory row", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-virtual";
            unwrap(await vfs.mkdir(root));
            const dir = `${root}/55`;
            unwrap(await vfs.write(`${dir}/诗歌.txt`, "poem"));
            await conn.execute(
                `DELETE FROM vfs_entry WHERE path = ? AND entry_kind = 'directory'`,
                [dir],
            );

            unwrap(await vfs.delete(dir, { recursive: true }));

            await rejectsErr(() => vfs.read(`${dir}/诗歌.txt`), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });

    it("recursive delete of a non-existent path reports NOT_FOUND（递归放行语义属 RevisionAware 包装层，Step 4 重写）", async () => {
        const { conn, vfs } = await openVfs();
        try {
            await rejectsErr(() => vfs.delete("/dir-nodes-ghost/ghost", { recursive: true }), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });

    it("mkdir fails when parent path is a file row", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const parentFile = "/dir-nodes-mkdirfile/parent-file";
            unwrap(await vfs.mkdir("/dir-nodes-mkdirfile"));
            unwrap(await vfs.write(parentFile, "content"));
            await rejectsErr(() => vfs.mkdir(`${parentFile}/child`), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_A_DIRECTORY"));
            });
        } finally {
            await conn.close();
        }
    });

    it("mkdir requires existing parent", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const nested = "/dir-nodes-nested/nested/leaf";
            unwrap(await vfs.mkdir("/dir-nodes-nested"));
            await rejectsErr(() => vfs.mkdir(nested), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_PARENT_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });

    it("grep skips directory rows; glob skips directory paths", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-grep";
            unwrap(await vfs.mkdir(root));
            const dir = `${root}/dir`;
            unwrap(await vfs.mkdir(dir));
            unwrap(await vfs.write(`${dir}/.keep`, "placeholder"));
            const hits = unwrap(await vfs.grep("placeholder", { pathPrefix: root }));
            assert.equal(hits.length, 1);
            assert.equal(hits[0]!.path, `${dir}/.keep`);
            const paths = unwrap(await vfs.glob("**/*", { cwd: root }));
            assert.ok(!paths.includes(dir));
            assert.ok(paths.includes(`${dir}/.keep`));
        } finally {
            await conn.close();
        }
    });
});
