import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * glob 通配匹配（VfsManager.glob）：建内存库写入几条路径后按模式匹配。
 */

async function openVfs(): Promise<{ conn: TdbcConnection; vfs: VfsManager }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    freshCore(conn);
    return { conn, vfs: new VfsManager() };
}

describe("VfsManager.glob", () => {
    it("matches single-segment wildcards", async () => {
        const { conn, vfs } = await openVfs();
        try {
            unwrap(await vfs.write("/readme.md", "a"));
            unwrap(await vfs.write("/readme.txt", "b"));
            assert.deepEqual(unwrap(await vfs.glob("*.md")), ["/readme.md"]);
            assert.deepEqual(unwrap(await vfs.glob("*.txt")), ["/readme.txt"]);
        } finally {
            await conn.close();
        }
    });

    it("matches ** across directories", async () => {
        const { conn, vfs } = await openVfs();
        try {
            unwrap(await vfs.write("/chapters/a/foo.md", "a"));
            unwrap(await vfs.write("/chapters/a/foo.txt", "b"));
            assert.deepEqual(unwrap(await vfs.glob("**/*.md")), ["/chapters/a/foo.md"]);
            assert.deepEqual(unwrap(await vfs.glob("**/*.txt")), ["/chapters/a/foo.txt"]);
        } finally {
            await conn.close();
        }
    });

    it("matches ? for single character", async () => {
        const { conn, vfs } = await openVfs();
        try {
            unwrap(await vfs.write("/abc", "a"));
            unwrap(await vfs.write("/abbc", "b"));
            assert.deepEqual(unwrap(await vfs.glob("/a?c")), ["/abc"]);
            assert.deepEqual(unwrap(await vfs.glob("/ab?c")), ["/abbc"]);
        } finally {
            await conn.close();
        }
    });

    it("cwd limits the search to one directory（模式仍按整条路径匹配）", async () => {
        const { conn, vfs } = await openVfs();
        try {
            unwrap(await vfs.write("/x/a.md", "a"));
            unwrap(await vfs.write("/y/a.md", "b"));
            assert.deepEqual(unwrap(await vfs.glob("**/*.md", { cwd: "/x" })), ["/x/a.md"]);
        } finally {
            await conn.close();
        }
    });
});
