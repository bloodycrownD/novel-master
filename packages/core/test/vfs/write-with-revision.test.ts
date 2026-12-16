import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  memoryContentStore  } from "../helpers/memory-content-store.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  WriteWithRevision  } from "../../src/internal/domain/manager/vfs/write-with-revision.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import type { RepositoryConstructor, TxRepositories } from "../../src/internal/infra/tdbc/ports/repository-manager.port.js";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * WriteWithRevision.writeInTransaction 定向测试（统一路径 + 全局发号形态，Step 4）。
 *
 * 自 `write-same-content-shortcircuit.test.ts` 语义平移（旧测试锁的
 * VfsServiceFactory / scope 寻址已随变更点 11 退役）：同文短路与
 * last-write-wins 行为保留；新增全局发号（跨文件连续，不再是 per-entry 从 1
 * 起号）、source 来源贯通、restore 专用「跳过同文短路」。
 */

async function openWriteCtx(): Promise<{ conn: TdbcConnection; entryRepo: SqliteVfsEntryRepository; revisionRepo: SqliteVfsRevisionRepository }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    const store = memoryContentStore();
    return { conn, entryRepo: new SqliteVfsEntryRepository(conn, store), revisionRepo: new SqliteVfsRevisionRepository(conn, store) };
}

/** 按构造器把手工仓原样交回（保内存夹具接线不变）；名单外的构造器现场造一个绑同一连接的（ParentDirs 内部的 entry 仓取同一只）。 */
function reposView(conn: TdbcConnection, made: ReadonlyArray<readonly [RepositoryConstructor, unknown]>): TxRepositories {
    const byCtor = new Map(made);
    return { get: (ctor) => (byCtor.get(ctor) ?? new ctor(conn)) as never };
}

async function revisionRowsForPath(conn: TdbcConnection, path: string): Promise<Array<{ version: number; source: string; content_hash: string | null; status: string }>> {
    return (await conn.query("SELECT version, source, content_hash, status FROM vfs_revision WHERE path = ? ORDER BY version", [path])).map((row) => ({
        version: Number(row.version),
        source: String(row.source),
        content_hash: row.content_hash == null ? null : String(row.content_hash),
        status: String(row.status),
    }));
}

describe("WriteWithRevision.writeInTransaction（全局发号 + source + 同文短路）", () => {
    it("T-SC1 平移：同文 write 两次，version 与 revision 行数不变", async () => {
        const { conn, entryRepo, revisionRepo } = await openWriteCtx();
        freshCore(conn);
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo]]);
        const first = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "same-body", source: "user" }));
        const second = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "same-body", source: "user" }));
        assert.equal(second.version, first.version);
        assert.equal((await revisionRowsForPath(conn, "/a.md")).length, 1);
    });

    it("T-SC2 平移：异文 write 升版；entry 与 revision 的 content_hash 非空、head 指向同一版本", async () => {
        const { conn, entryRepo, revisionRepo } = await openWriteCtx();
        freshCore(conn);
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo]]);
        unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "alpha", source: "user" }));
        const next = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "beta", source: "user" }));
        const rows = await revisionRowsForPath(conn, "/a.md");
        assert.equal(rows.length, 2);
        assert.equal(next.version, rows[1]!.version);
        for (const row of rows) {
            assert.ok(row.content_hash != null && row.content_hash.length > 0);
        }
        const entry = unwrap(await entryRepo.findByPath("/a.md"));
        assert.ok(entry != null);
        assert.equal(entry.version, rows[1]!.version);
        assert.equal(entry.content, "beta");
        const entryHashRow = await conn.query<{ content_hash: string | null }>("SELECT content_hash FROM vfs_entry WHERE path = '/a.md'");
        assert.ok(entryHashRow[0] != null && entryHashRow[0]!.content_hash != null && entryHashRow[0]!.content_hash.length > 0);
    });

    it("T-SC3 平移：后写直接覆盖为最新版（last-write-wins，无版本比对短路回旧内容）", async () => {
        const { conn, entryRepo, revisionRepo } = await openWriteCtx();
        freshCore(conn);
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo]]);
        unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "live", source: "user" }));
        unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "newer", source: "user" }));
        const back = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "live", source: "user" }));
        assert.ok(back.version > 2, "覆盖后版本应递增");
        const entry = unwrap(await entryRepo.findByPath("/a.md"));
        assert.equal(entry.version, back.version);
        assert.equal(entry.content, "live");
    });

    it("全局发号：不同文件的首版连续取全局 MAX+1，不再每文件从 1 起号", async () => {
        const { conn, entryRepo, revisionRepo } = await openWriteCtx();
        freshCore(conn);
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo]]);
        const v1 = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "a", source: "agent" }));
        const v2 = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/b.md", content: "b", source: "agent" }));
        const v3 = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/c.md", content: "c", source: "agent" }));
        assert.deepEqual([v1.version, v2.version, v3.version], [1, 2, 3]);
        assert.equal(await revisionRepo.selectMaxVersion(), 3);
        assert.equal(Number((await conn.query("SELECT COUNT(*) AS n FROM vfs_revision")).at(0)?.n), 3);
    });

    it("source 来源贯通：agent / user / import 各自落版本行 source", async () => {
        const { conn, entryRepo, revisionRepo } = await openWriteCtx();
        freshCore(conn);
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo]]);
        unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "x", source: "agent" }));
        unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/b.md", content: "y", source: "import" }));
        unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "x2", source: "user" }));
        const historyA = await revisionRepo.listByPath("/a.md");
        assert.deepEqual(historyA.map((h) => h.source), ["agent", "user"]);
        assert.deepEqual((await revisionRepo.listByPath("/b.md")).map((h) => h.source), ["import"]);
    });

    it("skipSameContentShortcircuit：同文也发新版本（restore 不走同文短路，§3.2）", async () => {
        const { conn, entryRepo, revisionRepo } = await openWriteCtx();
        freshCore(conn);
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo]]);
        const first = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "same", source: "restore" }));
        const second = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/a.md", content: "same", source: "restore", skipSameContentShortcircuit: true }));
        assert.ok(second.version > first.version);
        assert.equal((await revisionRowsForPath(conn, "/a.md")).length, 2);
    });

    it("目录路径拒绝写入；新建分支默认执行文件名校验、skipNameValidation 跳过", async () => {
        const { conn, entryRepo, revisionRepo } = await openWriteCtx();
        freshCore(conn);
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo]]);
        unwrap(await entryRepo.insertDirectory("/d"));
        const dirErr = unwrapErr(await new WriteWithRevision().writeInTransaction(repos, { path: "/d", content: "x", source: "user" }));
        assert.equal(dirErr.key, "VFS_IS_DIRECTORY");

        const nameErr = unwrapErr(await new WriteWithRevision().writeInTransaction(repos, { path: "/d/bad\nname.md", content: "x", source: "user" }));
        assert.equal(nameErr.key, "VFS_INVALID_NAME");
        const skipped = unwrap(await new WriteWithRevision().writeInTransaction(repos, { path: "/d/导入名[1].md", content: "x", source: "import", skipNameValidation: true }));
        assert.ok(skipped.version > 0);
    });
});
