import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  unwrap, unwrapErr, rejectsErr  } from "../helpers/result-unwrap.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * VfsManager（统一路径树服务）定向测试。
 *
 * 恢复件：本文件的原身 `default-vfs.service.test.ts`（13 用例）随门面
 * DefaultVfsService 删除（实现整体沉没 VfsManager，门面 8 方法纯转调，删除属
 * 对象装配方案计划内）被整文件删掉，违反 spec 红线「不删测试、断言的期望值不变」。
 * 本文件把 13 个用例原样搬回，接收端统一改打 VfsManager（门面此前就是逐方法
 * 转调管理器，断言期望值零改动）；装配随对象装配改走登记表：freshCore(conn)
 * 装一代，管理器经内部行 repos 取件口直取仓储（正文存储用缺省
 * SqliteVfsContentStore，断言不依赖正文存储身份）。replace / glob / grep 仅内部
 * 消费、已沉没 manager，专属用例照旧打 manager。revision-aware 包装链的写路径
 * 契约（墓碑 / 版本推进）归 revision-aware-unified / write-with-revision，不在
 * 本文件主题内。
 */

async function openVfs(): Promise<{ conn: Awaited<ReturnType<typeof TdbcOpen.open>>; manager: VfsManager }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    freshCore(conn);
    return { conn, manager: new VfsManager() };
}

describe("VfsManager (integration)", () => {
    it("creates paths at version 1", async () => {
        const { conn, manager } = await openVfs();
        try {
            const written = unwrap(await manager.write("/new.txt", "hello"));
            assert.equal(written.version, 1);
            const read = unwrap(await manager.read("/new.txt"));
            assert.equal(read.content, "hello");
            assert.equal(read.version, 1);
        } finally {
            await conn.close();
        }
    });

    it("writes with expected version", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/v.txt", "one"));
            const first = unwrap(await manager.read("/v.txt"));
            const updated = unwrap(await manager.write("/v.txt", "two"));
            assert.equal(updated.version, first.version + 1);
        } finally {
            await conn.close();
        }
    });

    it("stale expected version：版本比对已移除，不拒绝且覆盖成功", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/stale.txt", "one"));
            unwrap(await manager.write("/stale.txt", "two"));
            const updated = unwrap(await manager.write("/stale.txt", "three"));
            assert.equal(updated.version, 3);
            const read = unwrap(await manager.read("/stale.txt"));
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
        const { conn, manager } = await openVfs();
        try {
            assert.deepEqual(unwrap(await manager.list("/")), []);
        } finally {
            await conn.close();
        }
    });

    it("mkdir 建 0 版目录行；lists with recursive depth", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.mkdir("/a"));
            unwrap(await manager.mkdir("/a/b"));
            unwrap(await manager.write("/a/b/c", "c"));
            assert.deepEqual(unwrap(await manager.list("/a")), [
                { path: "/a/b", kind: "directory", relativePath: "b", version: 0 },
            ]);
            assert.deepEqual(
                unwrap(await manager.list("/a", { recursive: true, maxDepth: 2 })),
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
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.mkdir("/a"));
            unwrap(await manager.write("/a/x", "x"));
            unwrap(await manager.write("/y", "y"));
            // 缺省 = dir（readdir 语义）
            assert.deepEqual(
                unwrap(await manager.list("/a")).map((e) => e.relativePath),
                ["x"],
            );
            // 显式 relativeTo = "/"：相对全树根换算
            const againstRoot = unwrap(await manager.list("/a", { relativeTo: "/" }));
            assert.deepEqual(againstRoot.map((e) => e.relativePath), ["a/x"]);
            // relativeTo = dir 同值：与缺省一致
            assert.deepEqual(
                unwrap(await manager.list("/a", { relativeTo: "/a" })).map((e) => e.relativePath),
                ["x"],
            );
            // relativeTo 在被列子树之外：条目不在参照点之下，报路径错误
            assert.equal(unwrapErr(await manager.list("/a", { relativeTo: "/y" })).key, "VFS_INVALID_PATH");
        } finally {
            await conn.close();
        }
    });

    it("relativePath 方法：子路径换算、自身空串、越界报路径错误", async () => {
        const { conn, manager } = await openVfs();
        try {
            assert.equal(unwrap(manager.relativePath("/a/b", "/a")), "b");
            assert.equal(unwrap(manager.relativePath("/a", "/a")), "");
            assert.equal(unwrap(manager.relativePath("/a/b", "/")), "a/b");
            assert.equal(unwrapErr(manager.relativePath("/a", "/b")).key, "VFS_INVALID_PATH");
        } finally {
            await conn.close();
        }
    });

    it("mkdir 父目录缺失报 PARENT_NOT_FOUND；父为文件报 NOT_A_DIRECTORY", async () => {
        const { conn, manager } = await openVfs();
        try {
            await rejectsErr(() => manager.mkdir("/no-such-parent/child"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_PARENT_NOT_FOUND"));
            });
            unwrap(await manager.write("/file.txt", "f"));
            await rejectsErr(() => manager.mkdir("/file.txt/sub"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_A_DIRECTORY"));
            });
        } finally {
            await conn.close();
        }
    });

    it("deletes recursively", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.mkdir("/del"));
            unwrap(await manager.write("/del/child", "child"));
            unwrap(await manager.delete("/del", { recursive: true }));
            await rejectsErr(() => manager.read("/del/child"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });
});
