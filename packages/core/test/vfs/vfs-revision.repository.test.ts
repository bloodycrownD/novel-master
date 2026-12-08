import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  memoryContentStore  } from "../helpers/memory-content-store.js";
import {  SqliteVfsRevisionRepository  } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {
    MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS,
    SESSION_KKV_SCHEMA_STATEMENTS,
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * SqliteVfsRevisionRepository 定向测试（统一路径 + 全局发号新形态，Step 4）。
 *
 * 每个用例自建内存库并执行 canonical DDL（revision + blob）；正文存储注入内存版
 * VfsContentStore（pack member 语句随 G-9 窗口暂不可用，本测试与正文存储层正交），
 * blob 触发器断言直接在真实 vfs_content_blob 表上手工插入行后观察 ref_count。
 *
 * 锁定契约：全局发号（跨文件连续）、(path, version) 双键寻址、listByPath 历史序列
 * （墓碑参与）、maxVersionUnderPrefix 范围观测面（含根自身）、deleteByVersions /
 * deleteUnderPrefix 删除口与 blob 触发器联动。
 */

/** §3.1 后继公式（与 entry 仓储 subtreeRangeEnd 同式）：子树范围上界 = succ(base + '/')。 */
function subtreeRangeEnd(base: string): string {
    const upperSrc = base === "/" ? "/" : `${base}/`;
    return upperSrc.slice(0, -1) + String.fromCharCode(upperSrc.charCodeAt(upperSrc.length - 1) + 1);
}

async function openRevisionRepo(seed?: Record<string, string>): Promise<{ conn: TdbcConnection; repo: SqliteVfsRevisionRepository }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    // blob 触发器 DELETE/UPDATE 分支的守卫引用 vfs_entry ⇒ vfs 三组 DDL 都要建；
    // deleteByVersions 的 SQL 层再验（风险 4 双保险）读存活锚点 record ⇒ checkpoint
    // 两表要建；write 链的 scheduleMaintenance 会跑 version-cleanup（读保留上限走
    // kkv）⇒ kkv 表也要建，否则任务以 warn 失败收场（噪音）。
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS, ...MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS, ...SESSION_KKV_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    return { conn, repo: new SqliteVfsRevisionRepository(conn, memoryContentStore(seed)) };
}

async function insertBlobRow(conn: TdbcConnection, hash: string, refCount = 0): Promise<void> {
    await conn.execute("INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len, ref_count) VALUES (?, 'zlib', x'00', 1, ?)", [hash, refCount]);
}

async function blobRefCount(conn: TdbcConnection, hash: string): Promise<number | null> {
    const rows = await conn.query<{ ref_count: number }>("SELECT ref_count FROM vfs_content_blob WHERE content_hash = ?", [hash]);
    return rows.length === 0 ? null : Number(rows[0]!.ref_count);
}

describe("SqliteVfsRevisionRepository（全局发号 + path 寻址）", () => {
    it("selectMaxVersion 空表为 0；append 后按全局连续发号（跨路径）", async () => {
        const { conn, repo } = await openRevisionRepo();
        assert.equal(await repo.selectMaxVersion(), 0);
        await repo.append({ version: 1, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "agent" });
        await repo.append({ version: 2, path: "/b.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "user" });
        await repo.append({ version: 3, path: "/a.md", contentHash: null, status: "deleted", mtimeMs: 3, source: "user" });
        assert.equal(await repo.selectMaxVersion(), 3);
        assert.equal(await conn.query("SELECT COUNT(*) AS n FROM vfs_revision").then((r) => Number(r[0]!.n)), 3);
    });

    it("findByPathAndVersion / findByVersion 双键点查：source 与墓碑形状往返", async () => {
        const { repo } = await openRevisionRepo({ h1: "正文-h1" });
        await repo.append({ version: 1, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 10, source: "import" });
        await repo.append({ version: 2, path: "/a.md", contentHash: null, status: "deleted", mtimeMs: 20, source: "rollback" });

        const active = unwrap(await repo.findByPathAndVersion("/a.md", 1));
        assert.deepEqual({ version: active.version, path: active.path, status: active.status, source: active.source, contentHash: active.contentHash, mtimeMs: active.mtimeMs }, { version: 1, path: "/a.md", status: "active", source: "import", contentHash: "h1", mtimeMs: 10 });
        const tombstone = unwrap(await repo.findByPathAndVersion("/a.md", 2));
        assert.equal(tombstone.status, "deleted");
        assert.equal(tombstone.content, null);
        assert.equal(tombstone.source, "rollback");
        assert.equal(await repo.findByPathAndVersion("/other.md", 1).then((r) => unwrap(r)), null);
        assert.equal(await repo.findByVersion(999).then((r) => unwrap(r)), null);
    });

    it("content 经 ContentStore 解出：append 传 content 时落 hash；contentHash 直传时跳过 put", async () => {
        const { repo } = await openRevisionRepo();
        await repo.append({ version: 1, path: "/a.md", content: "正文", status: "active", mtimeMs: 1, source: "user" });
        const rev = unwrap(await repo.findByPathAndVersion("/a.md", 1));
        assert.equal(rev.content, "正文");
        assert.ok(rev.contentHash != null && rev.contentHash.length > 0);
    });

    it("listByPath：按 path 的版本序列升序；墓碑参与序列；其他路径不串", async () => {
        const { repo } = await openRevisionRepo();
        await repo.append({ version: 5, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "agent" });
        await repo.append({ version: 6, path: "/b.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "agent" });
        await repo.append({ version: 7, path: "/a.md", contentHash: "h3", status: "active", mtimeMs: 3, source: "user" });
        await repo.append({ version: 8, path: "/a.md", contentHash: null, status: "deleted", mtimeMs: 4, source: "user" });

        const history = await repo.listByPath("/a.md");
        assert.deepEqual(history.map((h) => h.version), [5, 7, 8]);
        assert.deepEqual(history.map((h) => h.status), ["active", "active", "deleted"]);
        assert.deepEqual(history.map((h) => h.source), ["agent", "user", "user"]);
        assert.equal((await repo.listByPath("/b.md")).length, 1);
        assert.equal((await repo.listByPath("/none.md")).length, 0);
    });

    it("findMetaByPathAndVersion：轻量 meta 点查（status / content_hash），行缺失返回 null", async () => {
        const { repo } = await openRevisionRepo({ h1: "正文-h1" });
        await repo.append({ version: 1, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "import" });
        await repo.append({ version: 2, path: "/a.md", contentHash: null, status: "deleted", mtimeMs: 2, source: "rollback" });

        const active = await repo.findMetaByPathAndVersion("/a.md", 1);
        assert.deepEqual(active, { status: "active", contentHash: "h1" });
        const tombstone = await repo.findMetaByPathAndVersion("/a.md", 2);
        assert.deepEqual(tombstone, { status: "deleted", contentHash: null });
        assert.equal(await repo.findMetaByPathAndVersion("/a.md", 999), null);
        assert.equal(await repo.findMetaByPathAndVersion("/other.md", 1), null);
    });

    it("findMetasByPathVersions：批量 meta 按 `${path}:${version}` 键返回；缺失 pair 不进 map；跨分块完整", async () => {
        const { repo } = await openRevisionRepo();
        const sources = ["agent", "user", "import", "rename", "rollback", "restore", "system"] as const;
        for (let i = 0; i < 120; i++) {
            await repo.append({ version: i + 1, path: `/f${i}.md`, contentHash: `h-${i}`, status: "active", mtimeMs: i, source: sources[i % sources.length]! });
        }
        const pairs = Array.from({ length: 105 }, (_, i) => ({ path: `/f${i}.md`, version: i + 1 }));
        const metas = await repo.findMetasByPathVersions(pairs);
        assert.equal(metas.size, 105);
        assert.deepEqual(metas.get("/f0.md:1"), { status: "active", contentHash: "h-0" });
        assert.deepEqual(metas.get("/f104.md:105"), { status: "active", contentHash: "h-104" });
        // 缺失 pair（版本不匹配 / 路径不存在）不进 map
        const partial = await repo.findMetasByPathVersions([{ path: "/f0.md", version: 999 }, { path: "/none.md", version: 1 }, { path: "/f1.md", version: 999 }]);
        assert.equal(partial.size, 0);
        assert.equal((await repo.findMetasByPathVersions([])).size, 0);
    });

    it("maxVersionUnderPrefix：子树范围观测面含前缀根自身、兄弟子树不混入", async () => {
        const { repo } = await openRevisionRepo();
        await repo.append({ version: 1, path: "/p/x.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "agent" });
        await repo.append({ version: 2, path: "/p/y.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "agent" });
        await repo.append({ version: 3, path: "/q/z.md", contentHash: "h3", status: "active", mtimeMs: 3, source: "agent" });
        assert.equal(await repo.maxVersionUnderPrefix("/p", subtreeRangeEnd("/p")), 2);
        assert.equal(await repo.maxVersionUnderPrefix("/p/x.md", subtreeRangeEnd("/p/x.md")), 1);
        assert.equal(await repo.maxVersionUnderPrefix("/", subtreeRangeEnd("/")), 3);
        assert.equal(await repo.maxVersionUnderPrefix("/empty", subtreeRangeEnd("/empty")), 0);
    });

    it("deleteByVersions：按 version 单键删行；blob 触发器 DELETE 分支递减并在归零且无 entry 引用时删 blob 行", async () => {
        const { conn, repo } = await openRevisionRepo({ h1: "正文-h1" });
        await insertBlobRow(conn, "h1", 0);
        await repo.append({ version: 1, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "agent" });
        await repo.append({ version: 2, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 2, source: "user" });
        // 两次 append 各 +1（触发器），初始 0 ⇒ 当前 2
        assert.equal(await blobRefCount(conn, "h1"), 2);

        assert.equal(await repo.deleteByVersions([1]), 1);
        assert.equal(await blobRefCount(conn, "h1"), 1);
        assert.equal(await repo.findByPathAndVersion("/a.md", 1).then((r) => unwrap(r)), null);
        // 剩余行仍可读
        assert.equal(unwrap(await repo.findByPathAndVersion("/a.md", 2)).version, 2);

        assert.equal(await repo.deleteByVersions([2]), 1);
        // 归零且无 vfs_entry.content_hash 引用 ⇒ 触发器把 blob 行一并删掉
        assert.equal(await blobRefCount(conn, "h1"), null);
        // 分块删除：多个 version 一批
        assert.equal(await repo.deleteByVersions([3, 4, 5]), 0);
    });

    it("deleteUnderPrefix：按路径前缀范围删行（含根自身），兄弟子树保留", async () => {
        const { repo } = await openRevisionRepo();
        await repo.append({ version: 1, path: "/p/x.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "import" });
        await repo.append({ version: 2, path: "/p/y.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "import" });
        await repo.append({ version: 3, path: "/q/z.md", contentHash: "h3", status: "active", mtimeMs: 3, source: "import" });

        assert.equal(await repo.deleteUnderPrefix("/p", subtreeRangeEnd("/p")), 2);
        assert.equal((await repo.listByPath("/p/x.md")).length, 0);
        assert.equal((await repo.listByPath("/p/y.md")).length, 0);
        assert.equal((await repo.listByPath("/q/z.md")).length, 1);
    });

    it("deleteByVersions 风险 4 双保险：head 行与存活锚点引用行在语句层拒删（候选与删除之间插队有第二道闸）", async () => {
        const { conn, repo } = await openRevisionRepo();
        await repo.append({ version: 1, path: "/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "user" });
        await repo.append({ version: 2, path: "/a.md", contentHash: "h2", status: "active", mtimeMs: 2, source: "user" });
        await repo.append({ version: 3, path: "/b.md", contentHash: "h3", status: "active", mtimeMs: 3, source: "user" });
        await repo.append({ version: 4, path: "/c.md", contentHash: "h4", status: "active", mtimeMs: 4, source: "user" });
        // entry 行把 v2 钉成当前版本（其余为清理候选形态）；两个锚点 record 分别以
        // 「首条目」与「非首条目」形态引用 v1 / v3——对应再验谓词的 substr 与 instr
        // 两个分支（payload 条目 = version\x1F相对路径、条目间 \x1E 分隔）。
        await conn.execute("INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES ('/a.md', '/', 'file', 'h2', 2, 1)");
        await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES ('rh-first', '1' || char(31) || '/a.md')");
        await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES ('rh-mid', '99' || char(31) || '/z.md' || char(30) || '3' || char(31) || '/b.md')");
        await conn.execute("INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash) VALUES ('s1', 'm1', 1, 'rh-first')");
        await conn.execute("INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash) VALUES ('s1', 'm2', 2, 'rh-mid')");

        // 每行候选删除都在语句内按同一 version 单键口径再验：head 拒删（对应候选
        // 计算后被 resetHeadToVersion 拨回的插队）、两条锚点引用拒删（对应插入新
        // 检查点的插队）；版本边界（123 ≠ 1234）由条目以 \x1F 收口保证。
        assert.equal(await repo.deleteByVersions([2]), 0, "head 版本行必须拒删");
        assert.equal(await repo.deleteByVersions([1]), 0, "首条目形态的锚点引用必须拒删");
        assert.equal(await repo.deleteByVersions([3]), 0, "非首条目形态的锚点引用必须拒删");
        // 行仍在的复核走轻量 meta 点查（findByPathAndVersion 会解正文、夹具未 seed 对应 blob）。
        assert.ok(await repo.findMetaByPathAndVersion("/a.md", 1), "拒删后行仍在");
        assert.ok(await repo.findMetaByPathAndVersion("/a.md", 2), "拒删后行仍在");
        assert.ok(await repo.findMetaByPathAndVersion("/b.md", 3), "拒删后行仍在");

        // 锚点删除后（截断/回滚链的后续时点）引用解除，同批候选可删；无引用行正路放行。
        await conn.execute("DELETE FROM message_checkpoint WHERE record_hash = 'rh-first'");
        assert.equal(await repo.deleteByVersions([1]), 1, "锚点删除后引用解除可删");
        assert.equal(await repo.deleteByVersions([4]), 1, "无引用候选正路放行（防语句全拒假绿）");
    });
});
