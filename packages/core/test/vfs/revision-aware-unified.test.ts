import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import {  memoryContentStore  } from "../helpers/memory-content-store.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  RevisionAwareVfsService  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import type { VfsContentStore } from "../../src/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  CheckpointPayload  } from "../../src/internal/domain/component/message-checkpoint/checkpoint-payload.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
    MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * RevisionAwareVfsService 版本链定向测试（统一路径 + 全局发号形态，Step 4）。
 *
 * 锁定变更点 14/15 与 §3.2 契约：删除发墓碑（删除也是版本）、resetHead 拨回
 * 不产新版本、hardDelete 同事务删 entry 行 + 该路径无引用版本行（被存活锚点
 * 检查点引用的版本保留——2026-12-05 用户拍板的变更点 15 字面口径）、
 * renamePath / renamePrefix 发 source='rename' 同内容新版本行 + head 推进 +
 * 旧路径历史保留；head_version=0 的文件行 rename 不发版本行。
 */

async function openVfs(options: { readonly source?: "agent" | "user" } = {}): Promise<{ conn: TdbcConnection; vfs: RevisionAwareVfsService; entryRepo: SqliteVfsEntryRepository; revisionRepo: SqliteVfsRevisionRepository; store: VfsContentStore }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS, ...MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    const store = memoryContentStore();
    const entryRepo = new SqliteVfsEntryRepository(conn, store);
    const revisionRepo = new SqliteVfsRevisionRepository(conn, store);
    // di 测试改道：vfs.write 收尾的 Maintenance.schedule 经 CoreInternal 取件——装一代把 conn 绑进登记表。
    freshCore(conn);
    const vfs = new RevisionAwareVfsService(conn, new VfsManager(entryRepo), { source: options.source, contentStore: store });
    return { conn, vfs, entryRepo, revisionRepo, store };
}

describe("RevisionAwareVfsService 版本链（统一路径 + 全局发号）", () => {
    it("write / read 往返：版本按全局号单调；source 随构造选项落库（缺省 user）", async () => {
        const { vfs, revisionRepo } = await openVfs();
        const v1 = unwrap(await vfs.write("/a.md", "one"));
        const v2 = unwrap(await vfs.write("/b.md", "two"));
        assert.deepEqual([v1.version, v2.version], [1, 2]);
        const read = unwrap(await vfs.read("/b.md"));
        assert.equal(read.content, "two");
        assert.equal(read.version, 2);
        assert.deepEqual((await revisionRepo.listByPath("/b.md")).map((h) => h.source), ["user"]);
    });

    it("删除文件发墓碑：status='deleted'、content_hash NULL、source 取写入通道；entry 行删除", async () => {
        const { conn, vfs, revisionRepo } = await openVfs({ source: "agent" });
        unwrap(await vfs.write("/t.md", "body"));
        unwrap(await vfs.delete("/t.md"));

        const entry = await vfs.read("/t.md");
        assert.ok(!entry.ok && entry.error.key === "VFS_NOT_FOUND");
        const history = await revisionRepo.listByPath("/t.md");
        assert.equal(history.length, 2);
        assert.deepEqual({ status: history[1]!.status, contentHash: history[1]!.contentHash, source: history[1]!.source }, { status: "deleted", contentHash: null, source: "agent" });
        assert.equal(Number((await conn.query("SELECT COUNT(*) AS n FROM vfs_entry WHERE path = '/t.md'")).at(0)?.n), 0);
    });

    it("递归删除目录：子树每个 live head 各发一条墓碑，目录行删除", async () => {
        const { conn, vfs } = await openVfs();
        unwrap(await vfs.mkdir("/dir"));
        unwrap(await vfs.write("/dir/x.md", "x"));
        unwrap(await vfs.write("/dir/y.md", "y"));
        unwrap(await vfs.delete("/dir", { recursive: true }));

        const tombstones = await conn.query<{ path: string; status: string }>("SELECT path, status FROM vfs_revision WHERE status = 'deleted' ORDER BY path");
        assert.deepEqual(tombstones.map((r) => String(r.path)), ["/dir/x.md", "/dir/y.md"]);
        assert.equal(Number((await conn.query("SELECT COUNT(*) AS n FROM vfs_entry WHERE path LIKE '/dir%'")).at(0)?.n), 0);
    });

    it("resetHeadToVersion：head 拨回所选版本、不产新版本行", async () => {
        const { vfs, revisionRepo } = await openVfs();
        const v1 = unwrap(await vfs.write("/a.md", "one"));
        const v2 = unwrap(await vfs.write("/a.md", "two"));
        assert.ok(v2.version > v1.version);
        unwrap(await vfs.resetHeadToVersion("/a.md", v1.version));

        const read = unwrap(await vfs.read("/a.md"));
        assert.equal(read.content, "one");
        assert.equal(read.version, v1.version);
        assert.equal((await revisionRepo.listByPath("/a.md")).length, 2);
    });

    it("hardDelete：entry 行删除、该路径无引用版本行同事务清掉（变更点 15 字面口径）", async () => {
        const { vfs, revisionRepo } = await openVfs();
        unwrap(await vfs.write("/h.md", "keep-history"));
        unwrap(await vfs.write("/h.md", "keep-history-2"));
        unwrap(await vfs.hardDelete("/h.md"));

        const entry = await vfs.read("/h.md");
        assert.ok(!entry.ok && entry.error.key === "VFS_NOT_FOUND");
        assert.deepEqual(await revisionRepo.listByPath("/h.md"), []);

        // 目录递归：子树历史版本同口径清掉
        unwrap(await vfs.mkdir("/hd"));
        unwrap(await vfs.write("/hd/x.md", "x"));
        unwrap(await vfs.hardDelete("/hd", { recursive: true }));
        assert.deepEqual(await revisionRepo.listByPath("/hd/x.md"), []);
    });

    it("hardDelete：被存活锚点检查点引用的版本保留、无引用版本清掉（回滚仍可达）", async () => {
        const { conn, vfs, revisionRepo } = await openVfs();
        const v1 = unwrap(await vfs.write("/h.md", "kept-by-checkpoint"));
        unwrap(await vfs.write("/h.md", "swept-unreferenced"));
        // 预埋一条存活锚点检查点，payload 引用 v1（回滚按路径恢复可达的历史版本）
        const record = CheckpointPayload.encode([{ path: "h.md", version: v1.version }]);
        await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES (?, ?)", [record.recordHash, record.payload]);
        await conn.execute("INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash) VALUES (?, ?, ?, ?)", ["s-cp", "m-cp", 1, record.recordHash]);

        unwrap(await vfs.hardDelete("/h.md"));

        const entry = await vfs.read("/h.md");
        assert.ok(!entry.ok && entry.error.key === "VFS_NOT_FOUND");
        assert.deepEqual((await revisionRepo.listByPath("/h.md")).map((h) => h.version), [v1.version]);
    });

    it("renamePath：entry 改名 + source='rename' 同内容新版本行 + head 推进；旧路径历史保留", async () => {
        const { vfs, revisionRepo } = await openVfs();
        const v1 = unwrap(await vfs.write("/a.md", "one"));
        const v2 = unwrap(await vfs.write("/a.md", "two"));
        const hashBefore = (await revisionRepo.listByPath("/a.md")).at(-1)!.contentHash;

        unwrap(await vfs.renamePath("/a.md", "/b.md"));

        await rejectsErr(vfs.read("/a.md"));
        const read = unwrap(await vfs.read("/b.md"));
        assert.equal(read.content, "two");
        const oldHistory = await revisionRepo.listByPath("/a.md");
        assert.deepEqual(oldHistory.map((h) => h.version), [v1.version, v2.version]);
        const newHistory = await revisionRepo.listByPath("/b.md");
        assert.equal(newHistory.length, 1);
        assert.equal(newHistory[0]!.source, "rename");
        assert.equal(newHistory[0]!.contentHash, hashBefore);
        assert.ok(newHistory[0]!.version > v2.version);
        assert.equal(read.version, newHistory[0]!.version);
        // 改名后的下次写入接全局号继续
        const next = unwrap(await vfs.write("/b.md", "three"));
        assert.ok(next.version > newHistory[0]!.version);
    });

    it("renamePath：head_version=0 的文件行只改路径、不发版本行（§3.2）", async () => {
        const { vfs, entryRepo, revisionRepo, store } = await openVfs();
        // head_version=0 是迁移可产生的形态（§6.1 步骤 12③）：先建目录行再造 0 号文件行
        unwrap(await entryRepo.insertDirectory("/z"));
        const zeroHash = await store.put("zero-content");
        unwrap(await entryRepo.batchInsertFileEntriesWithHash([{ path: "/z/zero.md", contentHash: zeroHash, headVersion: 0, mtimeMs: 1 }]));

        unwrap(await vfs.renamePath("/z/zero.md", "/z/zero-renamed.md"));

        const entry = unwrap(await entryRepo.findByPath("/z/zero-renamed.md"));
        assert.ok(entry != null && entry.version === 0);
        assert.equal((await revisionRepo.listByPath("/z/zero-renamed.md")).length, 0);
        assert.equal((await revisionRepo.listByPath("/z/zero.md")).length, 0);
    });

    it("renamePrefix：子树整体改前缀，受影响文件各发 source='rename' 版本行，旧路径历史保留", async () => {
        const { vfs, revisionRepo } = await openVfs();
        unwrap(await vfs.mkdir("/d"));
        const v1 = unwrap(await vfs.write("/d/x.md", "x"));
        const v2 = unwrap(await vfs.write("/d/sub/y.md", "y"));

        unwrap(await vfs.renamePrefix("/d", "/e"));

        await rejectsErr(vfs.read("/d/x.md"));
        assert.equal(unwrap(await vfs.read("/e/x.md")).content, "x");
        assert.equal(unwrap(await vfs.read("/e/sub/y.md")).content, "y");
        const newRows = await revisionRepo.listByPath("/e/x.md");
        assert.equal(newRows.length, 1);
        assert.equal(newRows[0]!.source, "rename");
        assert.equal(unwrap(await vfs.read("/e/x.md")).version, newRows[0]!.version);
        assert.deepEqual((await revisionRepo.listByPath("/d/x.md")).map((h) => h.version), [v1.version]);
        assert.deepEqual((await revisionRepo.listByPath("/d/sub/y.md")).map((h) => h.version), [v2.version]);
        // /d 目录行自身已随前缀改写消失
        const dirErr = await vfs.read("/d");
        assert.ok(!dirErr.ok);
    });
});
