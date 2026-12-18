/**
 * 列目录索引与性能（T-LS1a → Step 2/3）。
 *
 * 锁三件事（spec §8 / §3.1）：
 *  1. EXPLAIN 断言——parent_path 等值查询走 idx_vfs_entry_parent、子树范围查询
 *     （含根自身等值分支、上界按 §3.1 后继公式）走 UNIQUE(path) 自动索引；
 *  2. 行数断言——5000 文件子树中列 10 个直接下级，读出恰好 10 行（验收 prd「列目录
 *     开销只与这一层有关」，等值索引查找的产出行数 = 直接下级数，不是整棵子树）；
 *  3. 兄弟目录隔离——/ch 与 /chapter 并存时，/ch 的范围扫描不含 /chapter 行
 *     （上界必须是 '/ch0' 即「/ch/」末字节 +1，用 '/ci' 会把第 4 字节 a(0x61) > i 之外的
 *     /chapter 误扫进区间）、renamePrefix /ch 后 /chapter 子树原样、根层列目录不含根行自身。
 *
 * 索引自建说明：三条服务索引不在 canonical DDL（老库慢路径 DDL 阶段新列不存在会炸），
 * 落点契约 = 迁移体（Step 11）+ bootstrap align 后收口点（变更点 9，已在
 * novel-master-bootstrap.ts 落地，收口点侧断言见 test/bootstrap/vfs-unified-path-indexes.test.ts）。
 * 本测试锁 mapper 语句层面的计划与行数，在内存库上按 canonical DDL 建表后手动执行与
 * 收口点相同的三条 CREATE INDEX IF NOT EXISTS，保持本测试不依赖 bootstrap 全流程即可跑绿。
 *
 * @module test/vfs/vfs-entry-listing-index
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsEntrySql } from "../../src/internal/generated/sql/vfs/vfs_entry.mapper.generated.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/** §3.1 后继公式：rangeEnd = succ(rootPath + '/')，即对「rootPath + '/'」整体取末字节 +1。 */
function rangeEndOf(rootPath: string): string {
    const suffix = rootPath + "/";
    const last = suffix.charCodeAt(suffix.length - 1);
    return suffix.slice(0, -1) + String.fromCharCode(last + 1);
}

async function openIndexedMemoryDb(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    // 与 bootstrap align 后收口点（变更点 9，Step 3）同款三条幂等索引。
    await conn.execute("CREATE INDEX IF NOT EXISTS idx_vfs_entry_parent ON vfs_entry(parent_path)");
    await conn.execute("CREATE INDEX IF NOT EXISTS idx_vfs_revision_path ON vfs_revision(path, version)");
    await conn.execute("CREATE INDEX IF NOT EXISTS idx_vfs_entry_content_hash ON vfs_entry(content_hash) WHERE content_hash IS NOT NULL");
    return conn;
}

/** EXPLAIN QUERY PLAN 的 detail 拼接（多行计划断言用）。 */
async function queryPlan(conn: TdbcConnection, sql: string): Promise<string> {
    const rows = await conn.query<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`);
    return rows.map((r) => String(r.detail)).join("\n");
}

describe("vfs_entry 列目录索引与性能（T-LS1a）", () => {
    it("parent_path 等值列目录走 idx_vfs_entry_parent，读出行数 = 直接下级数（5000 文件子树列 10 下级读 10 行）", async () => {
        const conn = await openIndexedMemoryDb();
        const template = new TdbcTemplate(conn);
        try {
            // 根行 + 三层目录 + big（10 个直接下级 d0..d9，每个 500 文件 = 5000 文件子树）。
            for (const dir of ["/", "/meta", "/workplace", "/projects", "/projects/p1", "/projects/p1/workplace", "/projects/p1/workplace/big"]) {
                await template.execute(VfsEntrySql.insert, { path: dir, entryKind: "directory", contentHash: null, headVersion: 0, mtimeMs: 1, ruleJson: null });
            }
            const rows: (readonly unknown[])[] = [];
            for (let d = 0; d < 10; d++) {
                const dir = `/projects/p1/workplace/big/d${d}`;
                await template.execute(VfsEntrySql.insert, { path: dir, entryKind: "directory", contentHash: null, headVersion: 0, mtimeMs: 1, ruleJson: null });
                for (let f = 0; f < 500; f++) {
                    const p = `${dir}/f${f}.md`;
                    rows.push([p, p, p, p, p, `hash-${p}`, 1, 1, null]);
                }
            }
            await conn.batch(VfsEntrySql.batchInsertFileEntriesWithHash, rows);

            const plan = await queryPlan(conn, `SELECT path FROM vfs_entry WHERE parent_path = '/projects/p1/workplace/big' ORDER BY path`);
            assert.match(plan, /SEARCH .* USING INDEX idx_vfs_entry_parent \(parent_path=\?\)/, `parent 等值查询应走 idx_vfs_entry_parent（实际计划：\n${plan}）`);

            const listed = await template.query<{ path: string }>(VfsEntrySql.list, { parentPath: "/projects/p1/workplace/big" });
            assert.equal(listed.length, 10, "列 10 个直接下级应恰好读出 10 行（不是 5000 行子树）");
            assert.deepEqual(listed.map((r) => r.path), Array.from({ length: 10 }, (_, d) => `/projects/p1/workplace/big/d${d}`));
        } finally {
            await conn.close();
        }
    });

    it("子树范围查询走 UNIQUE(path) 自动索引，且结果含前缀根自身", async () => {
        const conn = await openIndexedMemoryDb();
        const template = new TdbcTemplate(conn);
        try {
            for (const dir of ["/", "/ch", "/chapter"]) {
                await template.execute(VfsEntrySql.insert, { path: dir, entryKind: "directory", contentHash: null, headVersion: 0, mtimeMs: 1, ruleJson: null });
            }
            await conn.batch(VfsEntrySql.batchInsertFileEntriesWithHash, [
                ["/ch/a.md", "/ch/a.md", "/ch/a.md", "/ch/a.md", "/ch/a.md", "h1", 1, 1, null],
                ["/ch/sub/b.md", "/ch/sub/b.md", "/ch/sub/b.md", "/ch/sub/b.md", "/ch/sub/b.md", "h2", 1, 1, null],
                ["/chapter/x.md", "/chapter/x.md", "/chapter/x.md", "/chapter/x.md", "/chapter/x.md", "h3", 1, 1, null],
            ]);

            const plan = await queryPlan(conn, `SELECT path FROM vfs_entry WHERE path >= '/ch' AND path < '${rangeEndOf("/ch")}' ORDER BY path`);
            // 只读 path 列时 SQLite 会标 COVERING INDEX（自动索引覆盖查询），同样走 UNIQUE(path)。
            assert.match(plan, /SEARCH .* USING (COVERING )?INDEX sqlite_autoindex_vfs_entry_1 \(path>\? AND path<\?\)/, `范围子树查询应走 UNIQUE(path) 自动索引（实际计划：\n${plan}）`);

            const subtree = await template.query<{ path: string }>(VfsEntrySql.list, { rootPath: "/ch", rangeEnd: rangeEndOf("/ch") });
            // 含根自身等值分支：目录行 /ch 自身必须在结果里。
            assert.deepEqual(subtree.map((r) => r.path), ["/ch", "/ch/a.md", "/ch/sub/b.md"], "范围扫描应含前缀根自身且不含 /chapter 兄弟子树");
        } finally {
            await conn.close();
        }
    });

    it("兄弟目录隔离：renamePrefix /ch → /ch2 后 /chapter 子树原样、改写子树 parent_path 正确", async () => {
        const conn = await openIndexedMemoryDb();
        const template = new TdbcTemplate(conn);
        try {
            for (const dir of ["/", "/ch", "/ch/sub", "/chapter"]) {
                await template.execute(VfsEntrySql.insert, { path: dir, entryKind: "directory", contentHash: null, headVersion: 0, mtimeMs: 1, ruleJson: null });
            }
            await conn.batch(VfsEntrySql.batchInsertFileEntriesWithHash, [
                ["/ch/a.md", "/ch/a.md", "/ch/a.md", "/ch/a.md", "/ch/a.md", "h1", 1, 1, null],
                ["/ch/sub/b.md", "/ch/sub/b.md", "/ch/sub/b.md", "/ch/sub/b.md", "/ch/sub/b.md", "h2", 1, 1, null],
                ["/chapter/x.md", "/chapter/x.md", "/chapter/x.md", "/chapter/x.md", "/chapter/x.md", "h3", 1, 1, null],
            ]);

            await template.execute(VfsEntrySql.renamePrefix, { oldPrefix: "/ch", newPrefix: "/ch2", rangeEnd: rangeEndOf("/ch") });

            const paths = (await conn.query<{ path: string }>("SELECT path FROM vfs_entry ORDER BY path")).map((r) => r.path);
            assert.deepEqual(paths, ["/", "/ch2", "/ch2/a.md", "/ch2/sub", "/ch2/sub/b.md", "/chapter", "/chapter/x.md"], "renamePrefix 只应改写 [oldPrefix, 后继) 区间（含目录行自身），/chapter 子树原样");

            // parent_path 同一条 UPDATE 内随新路径派生：/ch2 的直接下级应为 a.md 与 sub。
            const children = await template.query<{ path: string }>(VfsEntrySql.list, { parentPath: "/ch2" });
            assert.deepEqual(children.map((r) => r.path), ["/ch2/a.md", "/ch2/sub"], "renamePrefix 后 parent_path 应随新路径在同一 UPDATE 内派生");
        } finally {
            await conn.close();
        }
    });

    it("根层列目录行数正确：parent_path='/' 只含第一层行，根行自身（parent_path=''）不出现在任何列目录结果里", async () => {
        const conn = await openIndexedMemoryDb();
        const template = new TdbcTemplate(conn);
        try {
            for (const dir of ["/", "/meta", "/workplace", "/projects", "/projects/p1"]) {
                await template.execute(VfsEntrySql.insert, { path: dir, entryKind: "directory", contentHash: null, headVersion: 0, mtimeMs: 1, ruleJson: null });
            }
            const rootLevel = await template.query<{ path: string }>(VfsEntrySql.list, { parentPath: "/" });
            assert.deepEqual(rootLevel.map((r) => r.path), ["/meta", "/projects", "/workplace"], "根层列目录应恰好是第一层行（按 path 序）");
        } finally {
            await conn.close();
        }
    });
});
