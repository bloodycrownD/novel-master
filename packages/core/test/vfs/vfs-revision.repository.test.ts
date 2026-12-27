import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { unwrap } from "../helpers/result-unwrap.js";
import { SqliteVfsRevisionRepository } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import { TdbcOpen } from "@novel-master/core/common";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {
    SESSION_KKV_SCHEMA_STATEMENTS,
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * SqliteVfsRevisionRepository 定向测试（统一路径 + 路径寻址新形态，Step 4）。
 *
 * 每个用例自建内存库并执行 canonical DDL（revision + blob）；版本仓储只收 TdbcTemplate、
 * 不再解析正文（正文由内容仓储与版本管理器负责），
 * blob 触发器断言直接在真实 vfs_content_blob 表上手工插入行后观察 ref_count。
 *
 * 锁定契约：版本号字符串存取的 (path, version) 双键寻址、list({ path }) 历史序列（墓碑参与）、
 * queryMaxVersionInRange({ rootPath, rangeEnd }) 范围观测面（含根自身，字典序最大值对应补零后的版本序）、
 * deleteByParams 删除口（快照清单不再保活，仅 head 版本行拒删）与 blob 触发器联动。
 */

/** §3.1 后继公式（与 entry 仓储 subtreeRangeEnd 同式）：子树范围上界 = succ(base + '/')。 */
function subtreeRangeEnd(base: string): string {
    const upperSrc = base === "/" ? "/" : `${base}/`;
    return upperSrc.slice(0, -1) + String.fromCharCode(upperSrc.charCodeAt(upperSrc.length - 1) + 1);
}

async function openRevisionRepo(): Promise<{ conn: TdbcConnection; repo: SqliteVfsRevisionRepository }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    // blob 触发器 DELETE/UPDATE 分支的守卫引用 vfs_entry ⇒ vfs 三组 DDL 都要建；
    // write 链的 scheduleMaintenance 会跑 version-cleanup（读保留上限走 kkv）⇒ kkv 表也要建，
    // 否则任务以 warn 失败收场（噪音）。
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS, ...SESSION_KKV_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    return { conn, repo: new SqliteVfsRevisionRepository(new TdbcTemplate(conn)) };
}

async function insertBlobRow(conn: TdbcConnection, hash: string, refCount = 0): Promise<void> {
    await conn.execute("INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len, ref_count) VALUES (?, 'zlib', x'00', 1, ?)", [hash, refCount]);
}

async function blobRefCount(conn: TdbcConnection, hash: string): Promise<number | null> {
    const rows = await conn.query<{ ref_count: number }>("SELECT ref_count FROM vfs_content_blob WHERE content_hash = ?", [hash]);
    return rows.length === 0 ? null : Number(rows[0]!.ref_count);
}

describe("SqliteVfsRevisionRepository（路径寻址 + 字符串版本）", () => {
    it("queryMaxVersionInRange 空表为 null；insert 后按字符串字典序取范围内最大版本（跨路径）", async () => {
        const { conn, repo } = await openRevisionRepo();
        assert.equal(unwrap(await repo.queryMaxVersionInRange({ rootPath: "/", rangeEnd: subtreeRangeEnd("/") })), null);
        unwrap(await repo.insert({ version: "00000000000000000001", path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "agent" }));
        unwrap(await repo.insert({ version: "00000000000000000002", path: "/b.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "user" }));
        unwrap(await repo.insert({ version: "00000000000000000003", path: "/a.md", contentHash: null, status: "deleted", mtimeMs: 3, source: "user" }));
        assert.equal(unwrap(await repo.queryMaxVersionInRange({ rootPath: "/", rangeEnd: subtreeRangeEnd("/") })), "00000000000000000003");
        assert.equal(await conn.query("SELECT COUNT(*) AS n FROM vfs_revision").then((r) => Number(r[0]!.n)), 3);
    });

    it("list({ path, version }) 点查：source 与墓碑形状往返", async () => {
        const { repo } = await openRevisionRepo();
        unwrap(await repo.insert({ version: 1, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 10, source: "user" }));
        unwrap(await repo.insert({ version: 2, path: "/a.md", contentHash: null, status: "deleted", mtimeMs: 20, source: "user" }));

        const activeRows = unwrap(await repo.queryByParams({ path: "/a.md", version: 1 }));
        assert.equal(activeRows.length, 1);
        const active = activeRows[0]!;
        assert.deepEqual({ version: active.version, path: active.path, status: active.status, source: active.source, contentHash: active.contentHash, mtimeMs: active.mtimeMs }, { version: "1", path: "/a.md", status: "active", source: "user", contentHash: "h1", mtimeMs: 10 });
        const tombstoneRows = unwrap(await repo.queryByParams({ path: "/a.md", version: 2 }));
        assert.equal(tombstoneRows.length, 1);
        const tombstone = tombstoneRows[0]!;
        assert.equal(tombstone.status, "deleted");
        assert.equal(tombstone.source, "user");
        assert.deepEqual(unwrap(await repo.queryByParams({ path: "/other.md", version: 1 })), []);
    });

    it("list({ path })：按 path 的版本序列升序；墓碑参与序列；其他路径不串", async () => {
        const { repo } = await openRevisionRepo();
        unwrap(await repo.insert({ version: 5, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "agent" }));
        unwrap(await repo.insert({ version: 6, path: "/b.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "agent" }));
        unwrap(await repo.insert({ version: 7, path: "/a.md", contentHash: "h3", status: "active", mtimeMs: 3, source: "user" }));
        unwrap(await repo.insert({ version: 8, path: "/a.md", contentHash: null, status: "deleted", mtimeMs: 4, source: "user" }));

        const history = unwrap(await repo.queryByParams({ path: "/a.md" }));
        assert.deepEqual(history.map((h) => h.version), ["5", "7", "8"]);
        assert.deepEqual(history.map((h) => h.status), ["active", "active", "deleted"]);
        assert.deepEqual(history.map((h) => h.source), ["agent", "user", "user"]);
        assert.equal((unwrap(await repo.queryByParams({ path: "/b.md" }))).length, 1);
        assert.equal((unwrap(await repo.queryByParams({ path: "/none.md" }))).length, 0);
    });

    it("list({ path, version })：点查 status / content_hash，行缺失返回空", async () => {
        const { repo } = await openRevisionRepo();
        unwrap(await repo.insert({ version: 1, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "user" }));
        unwrap(await repo.insert({ version: 2, path: "/a.md", contentHash: null, status: "deleted", mtimeMs: 2, source: "user" }));

        const activeRows = unwrap(await repo.queryByParams({ path: "/a.md", version: 1 }));
        assert.equal(activeRows.length, 1);
        assert.deepEqual({ status: activeRows[0]!.status, contentHash: activeRows[0]!.contentHash }, { status: "active", contentHash: "h1" });
        const tombstoneRows = unwrap(await repo.queryByParams({ path: "/a.md", version: 2 }));
        assert.equal(tombstoneRows.length, 1);
        assert.deepEqual({ status: tombstoneRows[0]!.status, contentHash: tombstoneRows[0]!.contentHash }, { status: "deleted", contentHash: null });
        assert.deepEqual(unwrap(await repo.queryByParams({ path: "/a.md", version: 999 })), []);
        assert.deepEqual(unwrap(await repo.queryByParams({ path: "/other.md", version: 1 })), []);
    });

    it("list({ pairs })：批量按 (path, version) 取 meta；缺失 pair 不返回；跨分块完整", async () => {
        const { repo } = await openRevisionRepo();
        const sources = ["agent", "user"] as const;
        for (let i = 0; i < 120; i++) {
            unwrap(await repo.insert({ version: i + 1, path: `/f${i}.md`, contentHash: `h-${i}`, status: "active", mtimeMs: i, source: sources[i % sources.length]! }));
        }
        const pairs = Array.from({ length: 105 }, (_, i) => ({ path: `/f${i}.md`, version: i + 1 }));
        const metas = unwrap(await repo.queryByParams({ pairs }));
        assert.equal(metas.length, 105);
        const byKey = new Map(metas.map((row) => [`${row.path}:${row.version}`, { status: row.status, contentHash: row.contentHash }]));
        assert.deepEqual(byKey.get("/f0.md:1"), { status: "active", contentHash: "h-0" });
        assert.deepEqual(byKey.get("/f104.md:105"), { status: "active", contentHash: "h-104" });
        // 缺失 pair（版本不匹配 / 路径不存在）不返回
        const partial = unwrap(await repo.queryByParams({ pairs: [{ path: "/f0.md", version: 999 }, { path: "/none.md", version: 1 }, { path: "/f1.md", version: 999 }] }));
        assert.equal(partial.length, 0);
        assert.equal((unwrap(await repo.queryByParams({ pairs: [] }))).length, 0);
    });

    it("queryMaxVersionInRange({ rootPath, rangeEnd })：子树范围观测面含前缀根自身、兄弟子树不混入，补零后按字符串比较", async () => {
        const { repo } = await openRevisionRepo();
        unwrap(await repo.insert({ version: "00000000000000000002", path: "/p/x.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "agent" }));
        unwrap(await repo.insert({ version: "00000000000000000010", path: "/p/y.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "agent" }));
        unwrap(await repo.insert({ version: "00000000000000000003", path: "/q/z.md", contentHash: "h3", status: "active", mtimeMs: 3, source: "agent" }));
        assert.equal(unwrap(await repo.queryMaxVersionInRange({ rootPath: "/p", rangeEnd: subtreeRangeEnd("/p") })), "00000000000000000010");
        assert.equal(unwrap(await repo.queryMaxVersionInRange({ rootPath: "/p/x.md", rangeEnd: subtreeRangeEnd("/p/x.md") })), "00000000000000000002");
        assert.equal(unwrap(await repo.queryMaxVersionInRange({ rootPath: "/", rangeEnd: subtreeRangeEnd("/") })), "00000000000000000010");
        assert.equal(unwrap(await repo.queryMaxVersionInRange({ rootPath: "/empty", rangeEnd: subtreeRangeEnd("/empty") })), null);
    });

    it("deleteByVersions：按 version 单键删行；blob 触发器 DELETE 分支递减并在归零且无 entry 引用时删 blob 行", async () => {
        const { conn, repo } = await openRevisionRepo();
        await insertBlobRow(conn, "h1", 0);
        unwrap(await repo.insert({ version: 1, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "agent" }));
        unwrap(await repo.insert({ version: 2, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 2, source: "user" }));
        // 两次 append 各 +1（触发器），初始 0 ⇒ 当前 2
        assert.equal(await blobRefCount(conn, "h1"), 2);

        assert.equal(unwrap(await repo.deleteByParams({ versions: [1] })), 1);
        assert.equal(await blobRefCount(conn, "h1"), 1);
        assert.deepEqual(unwrap(await repo.queryByParams({ path: "/a.md", version: 1 })), []);
        // 剩余行仍可读
        const remaining = unwrap(await repo.queryByParams({ path: "/a.md", version: 2 }))[0] ?? null;
        assert.ok(remaining != null);
        assert.equal(remaining.version, "2");

        assert.equal(unwrap(await repo.deleteByParams({ versions: [2] })), 1);
        // 归零且无 vfs_entry.content_hash 引用 ⇒ 触发器把 blob 行一并删掉
        assert.equal(await blobRefCount(conn, "h1"), null);
        // 分块删除：多个 version 一批
        assert.equal(unwrap(await repo.deleteByParams({ versions: [3, 4, 5] })), 0);
    });

    it("deleteUnderPrefix：按路径前缀范围删行（含根自身），兄弟子树保留", async () => {
        const { repo } = await openRevisionRepo();
        unwrap(await repo.insert({ version: 1, path: "/p/x.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "user" }));
        unwrap(await repo.insert({ version: 2, path: "/p/y.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "user" }));
        unwrap(await repo.insert({ version: 3, path: "/q/z.md", contentHash: "h3", status: "active", mtimeMs: 3, source: "user" }));

        assert.equal(unwrap(await repo.deleteByParams({ rootPath: "/p", rangeEnd: subtreeRangeEnd("/p") })), 2);
        assert.equal((unwrap(await repo.queryByParams({ path: "/p/x.md" }))).length, 0);
        assert.equal((unwrap(await repo.queryByParams({ path: "/p/y.md" }))).length, 0);
        assert.equal((unwrap(await repo.queryByParams({ path: "/q/z.md" }))).length, 1);
    });

    it("deleteByParams：head 版本行在语句层拒删；快照清单不再保活，无引用候选正路放行", async () => {
        const { conn, repo } = await openRevisionRepo();
        unwrap(await repo.insert({ version: "00000000000000000001", path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "user" }));
        unwrap(await repo.insert({ version: "00000000000000000002", path: "/a.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "user" }));
        unwrap(await repo.insert({ version: "00000000000000000003", path: "/b.md", contentHash: "h3", status: "active", mtimeMs: 3, source: "user" }));
        unwrap(await repo.insert({ version: "00000000000000000004", path: "/c.md", contentHash: "h4", status: "active", mtimeMs: 4, source: "user" }));
        // entry 行把 v2 钉成当前版本；DELETE 语句内按同一 (path, version) 口径再验 head。
        await conn.execute("INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES ('/a.md', '/', 'file', 'h2', '00000000000000000002', 1)");

        assert.equal(unwrap(await repo.deleteByParams({ versions: ["00000000000000000002"] })), 0, "head 版本行必须拒删");
        assert.equal(unwrap(await repo.deleteByParams({ pairs: [{ path: "/a.md", version: "00000000000000000002" }] })), 0, "pairs 口径的 head 版本行同样拒删");
        assert.equal(unwrap(await repo.queryByParams({ path: "/a.md", version: "00000000000000000002" })).length, 1, "拒删后行仍在");

        // 快照清单退役后 SQL 不再查 checkpoint_record / message_checkpoint：非 head 行直接放行。
        assert.equal(unwrap(await repo.deleteByParams({ versions: ["00000000000000000001"] })), 1, "非 head 旧版本行可删");
        assert.equal(unwrap(await repo.deleteByParams({ pairs: [{ path: "/b.md", version: "00000000000000000003" }] })), 1, "pairs 无引用候选可删");
        assert.equal(unwrap(await repo.deleteByParams({ versions: ["00000000000000000004"] })), 1, "versions 无引用候选可删");
        assert.equal(unwrap(await repo.queryByParams({ path: "/a.md", version: "00000000000000000001" })).length, 0);
        assert.equal(unwrap(await repo.deleteByParams({ versions: ["00000000000000000002"] })), 0, "head 行仍拒删（防语句全放行假绿）");
    });
});
