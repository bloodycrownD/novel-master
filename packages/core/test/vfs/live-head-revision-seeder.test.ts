import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  memoryContentStore  } from "../helpers/memory-content-store.js";
import {  LiveHeadRevisionSeedManager  } from "../../src/internal/domain/manager/vfs/live-head-revision-seed.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import {  SqliteVfsContentStore  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content-store.repository.js";
import type { VfsContentStore } from "../../src/internal/domain/repository/vfs/port/vfs-content-store.port.js";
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
 * LiveHeadRevisionSeedManager 定向测试（纯版本播种 + 全局发号形态，Step 4）。
 *
 * replaceSubtree 链的链尾播种契约（变更点 14）：为前缀下每个 live head 走统一
 * 全局发号入口新建 revision 行（content_hash 复用既有 blob）并把 entry head
 * 重指向全局号；fork/copy 的播种主体是 ForkCopySeeder.prepareTarget（变更点 19，
 * 复用同一个 seedUnderPrefix——其端到端接线依赖 Step 12 的 workplace 域收口，
 * 此处以 seedUnderPrefix 直测承载同一契约）。
 */

async function openSeederCtx(): Promise<{ conn: TdbcConnection; entryRepo: SqliteVfsEntryRepository; revisionRepo: SqliteVfsRevisionRepository; store: VfsContentStore }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    const store = memoryContentStore();
    return { conn, entryRepo: new SqliteVfsEntryRepository(conn, store), revisionRepo: new SqliteVfsRevisionRepository(conn, store), store };
}

/** 按构造器把手工仓原样交回（保内存夹具接线不变）。 */
function reposView(conn: TdbcConnection, made: ReadonlyArray<readonly [RepositoryConstructor, unknown]>): TxRepositories {
    const byCtor = new Map(made);
    return { get: (ctor) => (byCtor.get(ctor) ?? new ctor(conn)) as never };
}

/** 造「copyTree 刚拷完」的形态：目录行 + 占位 head_version=1 的文件行（blob 已落）。 */
async function seedProvisionalTree(entryRepo: SqliteVfsEntryRepository, store: VfsContentStore, files: ReadonlyArray<{ path: string; content: string }>): Promise<void> {
    const dirs = new Set<string>();
    for (const f of files) {
        const parts = f.path.split("/").filter(Boolean);
        for (let i = 1; i < parts.length; i++) dirs.add(`/${parts.slice(0, i).join("/")}`);
    }
    unwrap(await entryRepo.batchInsertDirectoryEntries([...dirs]));
    const mtimeMs = Date.now();
    const entries = [];
    for (const f of files) {
        entries.push({ path: f.path, contentHash: await store.put(f.content), headVersion: 1, mtimeMs });
    }
    unwrap(await entryRepo.batchInsertFileEntriesWithHash(entries));
}

describe("LiveHeadRevisionSeedManager（纯版本播种 + 全局发号）", () => {
    it("seedUnderPrefix：每个 live head 发全局号 revision 行并把 entry head 重指向该号（content_hash 复用）", async () => {
        const { conn, entryRepo, revisionRepo, store } = await openSeederCtx();
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo], [SqliteVfsContentStore, store]]);
        // 先落一个全局版本（模拟树里已有其他历史），播种基准号从 2 起
        await revisionRepo.append({ version: 1, path: "/other.md", contentHash: await store.put("o"), status: "active", mtimeMs: 1, source: "user" });
        await seedProvisionalTree(entryRepo, store, [{ path: "/t/a.md", content: "a" }, { path: "/t/b.md", content: "b" }]);

        const seeded = unwrap(await new LiveHeadRevisionSeedManager().seedUnderPrefixInTransaction(repos, { pathPrefix: "/t", source: "system" }));
        assert.equal(seeded, 2);
        assert.equal(await revisionRepo.selectMaxVersion(), 3);

        for (const path of ["/t/a.md", "/t/b.md"]) {
            const entry = unwrap(await entryRepo.findByPath(path));
            assert.ok(entry != null);
            const history = await revisionRepo.listByPath(path);
            assert.equal(history.length, 1);
            assert.deepEqual({ version: history[0]!.version, source: history[0]!.source, status: history[0]!.status }, { version: entry.version, source: "system", status: "active" });
            // entry head 的 content_hash 与播种 revision 行一致（复用同一 blob）
            const hashRow = await conn.query<{ content_hash: string | null }>("SELECT content_hash FROM vfs_entry WHERE path = ?", [path]);
            assert.equal(history[0]!.contentHash, hashRow[0]!.content_hash);
            // head 指向的 revision 行 (path, version) 一致
            const rev = unwrap(await revisionRepo.findByPathAndVersion(path, entry.version));
            assert.ok(rev != null && rev.path === path);
        }
        // 占位 1 已被重指向，树内不再有 head=1 的行
        const heads = await entryRepo.listFileHeadsUnderPrefix("/t");
        assert.deepEqual(heads.map((h) => h.headVersion).sort((a, b) => a - b), [2, 3]);
    });

    it("seedUnderPrefix：excludePrefixes 隔离豁免；空前缀播种 0 行", async () => {
        const { conn, entryRepo, revisionRepo, store } = await openSeederCtx();
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo], [SqliteVfsContentStore, store]]);
        await seedProvisionalTree(entryRepo, store, [{ path: "/t/a.md", content: "a" }, { path: "/t/meta/skill.md", content: "s" }]);
        const seeded = unwrap(await new LiveHeadRevisionSeedManager().seedUnderPrefixInTransaction(repos, { pathPrefix: "/t", excludePrefixes: ["/t/meta"], source: "system" }));
        assert.equal(seeded, 1);
        assert.equal((await revisionRepo.listByPath("/t/meta/skill.md")).length, 0);
        assert.equal(unwrap(await new LiveHeadRevisionSeedManager().seedUnderPrefixInTransaction(repos, { pathPrefix: "/empty", source: "system" })), 0);
    });

    it("insertFreshFilesBatch：片内全新路径 → 批量建 entry + 全局号 revision（播种本片文件集）", async () => {
        const { conn, entryRepo, revisionRepo, store } = await openSeederCtx();
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo], [SqliteVfsContentStore, store]]);
        const result = unwrap(await new LiveHeadRevisionSeedManager().insertFreshFilesBatchInTransaction(repos, {
            targetDir: "/t",
            files: [{ logicalPath: "/t/a.md", content: "a" }, { logicalPath: "/t/sub/b.md", content: "b" }],
            source: "import",
        }));
        assert.equal(result, "seeded");
        assert.equal(await revisionRepo.selectMaxVersion(), 2);
        for (const path of ["/t/a.md", "/t/sub/b.md"]) {
            const entry = unwrap(await entryRepo.findByPath(path));
            assert.ok(entry != null && entry.version >= 1);
            const history = await revisionRepo.listByPath(path);
            assert.equal(history.length, 1);
            assert.deepEqual({ version: history[0]!.version, source: history[0]!.source }, { version: entry.version, source: "import" });
        }
        // 父目录链已补齐
        assert.ok(unwrap(await entryRepo.findByPath("/t/sub")) != null);
    });

    it("insertFreshFilesBatch：片内出现已存在路径 → fallback（不写库）", async () => {
        const { conn, entryRepo, revisionRepo, store } = await openSeederCtx();
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo], [SqliteVfsContentStore, store]]);
        unwrap(await entryRepo.insertDirectory("/t"));
        unwrap(await entryRepo.insertAtVersion("/t/a.md", "已有", 1));
        const result = unwrap(await new LiveHeadRevisionSeedManager().insertFreshFilesBatchInTransaction(repos, {
            targetDir: "/t",
            files: [{ logicalPath: "/t/a.md", content: "a" }],
            source: "import",
        }));
        assert.equal(result, "fallback");
        assert.equal(await revisionRepo.selectMaxVersion(), 0);
    });

    it("insertFileSeeding：新路径按全局号新建 entry + revision；已有路径续号 update", async () => {
        const { conn, entryRepo, revisionRepo, store } = await openSeederCtx();
        const repos = reposView(conn, [[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo], [SqliteVfsContentStore, store]]);
        unwrap(await entryRepo.insertDirectory("/t"));
        const first = unwrap(await new LiveHeadRevisionSeedManager().insertFileSeedingInTransaction(repos, { logicalPath: "/t/a.md", content: "a", source: "import" }));
        const second = unwrap(await new LiveHeadRevisionSeedManager().insertFileSeedingInTransaction(repos, { logicalPath: "/t/a.md", content: "a2", source: "import" }));
        assert.deepEqual([first.version, second.version], [1, 2]);
        const history = await revisionRepo.listByPath("/t/a.md");
        assert.deepEqual(history.map((h) => h.version), [1, 2]);
        assert.equal(unwrap(await entryRepo.findByPath("/t/a.md"))!.version, 2);
    });
});
