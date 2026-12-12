import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { VfsContentStore } from "../../src/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import {  rejectsErr, unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * DefaultVfsService（统一路径树服务）定向测试。
 *
 * 不经 novel-master-fixture（import 链拉进 agent 域暂红文件，G-34）：自建内存库 +
 * canonical DDL，直测收编后的 DefaultVfsService（入参即全树绝对路径）。replace / glob / grep 仅内部消费、已沉没 manager/vfs/vfs.manager.ts，专属用例改打 VfsManager；门面只保留应用在调的 8 方法。revision-aware
 * 包装链的写路径契约（墓碑 / 版本推进）归 Step 4 重写，不在本文件主题内——正文存储
 * 注入内存版 VfsContentStore 与 repository 定向测试同款（G-9 窗口）。
 */

/** 内存版 VfsContentStore（hash 为递增确定性串，put/get/getMany 与 port 同语义）。 */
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

async function openVfs(): Promise<{ conn: TdbcConnection; vfs: DefaultVfsService; manager: VfsManager }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    const repo = new SqliteVfsEntryRepository(conn, memoryContentStore());
    return { conn, vfs: new DefaultVfsService(new VfsManager(repo)), manager: new VfsManager(repo) };
}

describe("DefaultVfsService (integration)", () => {
    it("creates paths at version 1", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const written = unwrap(await vfs.write("/new.txt", "hello"));
            assert.equal(written.version, 1);
            const read = unwrap(await vfs.read("/new.txt"));
            assert.equal(read.content, "hello");
            assert.equal(read.version, 1);
        } finally {
            await conn.close();
        }
    });

    it("writes with expected version", async () => {
        const { conn, vfs } = await openVfs();
        try {
            unwrap(await vfs.write("/v.txt", "one"));
            const first = unwrap(await vfs.read("/v.txt"));
            const updated = unwrap(await vfs.write("/v.txt", "two"));
            assert.equal(updated.version, first.version + 1);
        } finally {
            await conn.close();
        }
    });

    it("stale expected version：版本比对已移除，不拒绝且覆盖成功", async () => {
        const { conn, vfs } = await openVfs();
        try {
            unwrap(await vfs.write("/stale.txt", "one"));
            unwrap(await vfs.write("/stale.txt", "two"));
            const updated = unwrap(await vfs.write("/stale.txt", "three"));
            assert.equal(updated.version, 3);
            const read = unwrap(await vfs.read("/stale.txt"));
            assert.equal(read.content, "three");
            assert.equal(read.version, 3);
        } finally {
            await conn.close();
        }
    });

    it("replaces first occurrence and all occurrences", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/r.txt", "hello world"));
            const once = unwrap(await manager.replace("/r.txt", "world", "there"));
            assert.equal(once.replacements, 1);
            assert.equal(unwrap(await manager.read("/r.txt")).content, "hello there");

            unwrap(await manager.write("/all.txt", "a X b X"));
            const all = unwrap(await manager.replace("/all.txt", "X", "Y", { replaceAll: true }));
            assert.equal(all.replacements, 2);
            assert.equal(unwrap(await manager.read("/all.txt")).content, "a Y b Y");
        } finally {
            await conn.close();
        }
    });

    it("fails replace when oldString is missing", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/missing.txt", "hello"));
            await rejectsErr(() => manager.replace("/missing.txt", "nope", "x"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_REPLACE_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });

    it("glob and grep", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/docs/a.md", "# A"));
            unwrap(await manager.write("/docs/b.txt", "plain"));
            const paths = unwrap(await manager.glob("**/*.md"));
            assert.deepEqual(paths, ["/docs/a.md"]);
            const hits = unwrap(await manager.grep("#"));
            assert.equal(hits.length, 1);
            assert.equal(hits[0]!.path, "/docs/a.md");
            assert.equal(hits[0]!.line, 1);
        } finally {
            await conn.close();
        }
    });

    it("grep with pathGlob filters by file pattern", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/grep-glob/a.md", "# A"));
            unwrap(await manager.write("/grep-glob/b.txt", "# B"));
            const hits = unwrap(await manager.grep("#", { pathGlob: "/grep-glob/**/*.md" }));
            assert.equal(hits.length, 1);
            assert.equal(hits[0]!.path, "/grep-glob/a.md");
            assert.equal(hits[0]!.line, 1);
        } finally {
            await conn.close();
        }
    });

    it("新装库（无根行）根目录 list 返回 [] 而非 NOT_FOUND", async () => {
        const { conn, vfs } = await openVfs();
        try {
            assert.deepEqual(unwrap(await vfs.list("/")), []);
        } finally {
            await conn.close();
        }
    });

    it("mkdir 建 0 版目录行；lists with recursive depth", async () => {
        const { conn, vfs } = await openVfs();
        try {
            unwrap(await vfs.mkdir("/a"));
            unwrap(await vfs.mkdir("/a/b"));
            unwrap(await vfs.write("/a/b/c", "c"));
            assert.deepEqual(unwrap(await vfs.list("/a")), [
                { path: "/a/b", kind: "directory", relativePath: "b", version: 0 },
            ]);
            assert.deepEqual(
                unwrap(await vfs.list("/a", { recursive: true, maxDepth: 2 })),
                [
                    { path: "/a/b", kind: "directory", relativePath: "b", version: 0 },
                    { path: "/a/b/c", kind: "file", relativePath: "b/c", version: 1 },
                ],
            );
        } finally {
            await conn.close();
        }
    });

    it("list 填 relativePath：缺省相对 dir；显式 relativeTo 重算；越参照点报路径错误", async () => {
        const { conn, vfs } = await openVfs();
        try {
            unwrap(await vfs.mkdir("/a"));
            unwrap(await vfs.write("/a/x", "x"));
            unwrap(await vfs.write("/y", "y"));
            // 缺省 = dir（readdir 语义）
            assert.deepEqual(
                unwrap(await vfs.list("/a")).map((e) => e.relativePath),
                ["x"],
            );
            // 显式 relativeTo = "/"：相对全树根换算
            const againstRoot = unwrap(await vfs.list("/a", { relativeTo: "/" }));
            assert.deepEqual(againstRoot.map((e) => e.relativePath), ["a/x"]);
            // relativeTo = dir 同值：与缺省一致
            assert.deepEqual(
                unwrap(await vfs.list("/a", { relativeTo: "/a" })).map((e) => e.relativePath),
                ["x"],
            );
            // relativeTo 在被列子树之外：条目不在参照点之下，报路径错误
            assert.equal(unwrapErr(await vfs.list("/a", { relativeTo: "/y" })).key, "VFS_INVALID_PATH");
        } finally {
            await conn.close();
        }
    });

    it("relativePath 方法：子路径换算、自身空串、越界报路径错误", async () => {
        const { conn, vfs } = await openVfs();
        try {
            assert.equal(unwrap(vfs.relativePath("/a/b", "/a")), "b");
            assert.equal(unwrap(vfs.relativePath("/a", "/a")), "");
            assert.equal(unwrap(vfs.relativePath("/a/b", "/")), "a/b");
            assert.equal(unwrapErr(vfs.relativePath("/a", "/b")).key, "VFS_INVALID_PATH");
        } finally {
            await conn.close();
        }
    });

    it("mkdir 父目录缺失报 PARENT_NOT_FOUND；父为文件报 NOT_A_DIRECTORY", async () => {
        const { conn, vfs } = await openVfs();
        try {
            await rejectsErr(() => vfs.mkdir("/no-such-parent/child"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_PARENT_NOT_FOUND"));
            });
            unwrap(await vfs.write("/file.txt", "f"));
            await rejectsErr(() => vfs.mkdir("/file.txt/sub"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_A_DIRECTORY"));
            });
        } finally {
            await conn.close();
        }
    });

    it("deletes recursively", async () => {
        const { conn, vfs } = await openVfs();
        try {
            unwrap(await vfs.mkdir("/del"));
            unwrap(await vfs.write("/del/child", "child"));
            unwrap(await vfs.delete("/del", { recursive: true }));
            await rejectsErr(() => vfs.read("/del/child"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });
});
