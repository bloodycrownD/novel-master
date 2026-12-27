import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * VfsManager（统一路径树）定向测试。
 *
 * 接收端打 VfsManager 的现有方法：write / read / edit / glob / grep / ls / mkdir / rm。
 * 写路径不再每次编辑记版本、不返回版本号，目录列表没有递归深度与相对路径参照点
 * （相对路径的换算归应用层），版本推进与 relativeTo / relativePath 的用例已随之删除。
 * 装配走登记表：freshCore(conn) 装一代，管理器经内部行取件口直取仓储
 * （正文存储用 SqliteVfsContentRepository，断言不依赖正文存储身份）。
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
    it("write 新文件后能按路径读回正文", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/new.txt", "hello"));
            const read = unwrap(await manager.read("/new.txt"));
            assert.equal(read.path, "/new.txt");
            assert.equal(read.content, "hello");
        } finally {
            await conn.close();
        }
    });

    it("后写覆盖先写（last-write-wins）", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/stale.txt", "one"));
            unwrap(await manager.write("/stale.txt", "two"));
            unwrap(await manager.write("/stale.txt", "three"));
            const read = unwrap(await manager.read("/stale.txt"));
            assert.equal(read.content, "three");
        } finally {
            await conn.close();
        }
    });

    it("edit 替换第一处与全部匹配", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/r.txt", "hello world"));
            const once = unwrap(await manager.edit("/r.txt", "world", "there"));
            assert.equal(once.replacements, 1);
            assert.equal(unwrap(await manager.read("/r.txt")).content, "hello there");

            unwrap(await manager.write("/all.txt", "a X b X"));
            const all = unwrap(await manager.edit("/all.txt", "X", "Y", { replaceAll: true }));
            assert.equal(all.replacements, 2);
            assert.equal(unwrap(await manager.read("/all.txt")).content, "a Y b Y");
        } finally {
            await conn.close();
        }
    });

    it("edit 找不到 oldString 时报 VFS_REPLACE_NOT_FOUND", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.write("/missing.txt", "hello"));
            await rejectsErr(() => manager.edit("/missing.txt", "nope", "x"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_REPLACE_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });

    it("glob 与 grep", async () => {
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

    it("grep 的 pathGlob 按文件模式过滤", async () => {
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

    it("mkdir 建目录行（版本为 NULL）；ls 只列直接子项", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.mkdir("/a"));
            unwrap(await manager.mkdir("/a/b"));
            unwrap(await manager.write("/a/b/c", "c"));
            assert.deepEqual(unwrap(await manager.ls("/a")).map((entry) => [entry.path, entry.kind, entry.version]), [
                ["/a/b", "directory", null],
            ]);
            assert.deepEqual(unwrap(await manager.ls("/a/b")).map((entry) => [entry.path, entry.kind]), [
                ["/a/b/c", "file"],
            ]);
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

    it("rm 递归删除子树", async () => {
        const { conn, manager } = await openVfs();
        try {
            unwrap(await manager.mkdir("/del"));
            unwrap(await manager.write("/del/child", "child"));
            unwrap(await manager.rm("/del", { recursive: true }));
            await rejectsErr(() => manager.read("/del/child"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });
});
