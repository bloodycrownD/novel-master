import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  VfsServiceFactory, type VfsScope  } from "@novel-master/core/vfs";
import {  VfsZipBuild  } from "../../src/domain/vfs/logic/vfs-zip-build.js";
import {  Concurrency  } from "../../src/common/concurrency.js";
import {  LiveHeadRevisionSeeder  } from "../../src/domain/vfs/logic/seed-live-head-revisions.js";
import {  SqliteVfsEntryRepository  } from "../../src/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import {  SqliteVfsContentStore  } from "../../src/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** n 个根级小文件（约 50 字节）的 zip：预算不提前切，片长由 200 上限决定。 */
function filesZip(count: number): Uint8Array {
    const map = new Map<string, string>();
    for (let i = 0; i < count; i++) {
        map.set(`f${String(i).padStart(5, "0")}.md`, `content-${i}-${"-".repeat(30)}`);
    }
    return VfsZipBuild.build(map);
}

/** revision 与 ref_count 的对账视图（排除 mtime：批量路径用片时刻，逐条用各文件时刻）。 */
async function revisionLedger(conn: import("../../src/infra/tdbc/ports/connection.port.js").TdbcConnection, scopeKey: string) {
    const rows = await conn.query<{path: string; version: number; content_hash: string | null; status: string; ref_count: number}>(
        `SELECT e.path AS path, r.version AS version, r.content_hash AS content_hash, r.status AS status, r.ref_count AS ref_count
    FROM vfs_entry e JOIN vfs_revision r ON r.entry_id = e.entry_id
    WHERE e.scope_key = ? AND e.entry_kind = 'file'
    ORDER BY e.path, r.version`,
        [scopeKey],
    );
    return rows;
}

describe("VfsIoService 导入分片（时间预算切片 + 批量快路径）", () => {
    it("T-C11: 5000 文件按 200 上限切成 ≥ 25 片、片间有让步", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc11-${testIsolationSuffix()}`));
        const vfs = ctx.projectVfs(project.id);
        const scope: VfsScope = {kind: "project", projectId: project.id};
        const io = VfsServiceFactory.createIo(ctx.conn);

        const yieldMock = mock.method(Concurrency, "yieldToEventLoop");
        try {
            const done = unwrap(await io.import(scope, {format: "zip", targetDir: "/", bytes: filesZip(5000), fileName: "many.zip", overwriteConfirmed: true}));
            assert.equal(done.kind, "done");
            assert.equal(done.written, 5000);
        } finally {
            yieldMock.mock.restore();
        }
        // 25 片 = 24 次片间让步；每片提交后必调一次 yieldToEventLoop
        assert.ok(yieldMock.mock.callCount() >= 24, `expected ≥24 yields (one per shard gap), got ${yieldMock.mock.callCount()}`);
        const files = unwrap(await vfs.list("/", {recursive: true})).filter((e) => e.kind === "file");
        assert.equal(files.length, 5000);
    });

    it("T-C11: throwOnInsertLogical 注入到第 2 片时，已写入的新树被补偿删除", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc11b-${testIsolationSuffix()}`));
        const vfs = ctx.projectVfs(project.id);
        const scope: VfsScope = {kind: "project", projectId: project.id};
        // f00200.md 是第 201 个文件 = 第 2 片首个（前 200 个已随第 1 片提交）
        const io = VfsServiceFactory.createIo(ctx.conn, {testHook: {throwOnInsertLogical: "/f00200.md"}});

        // 注入路径按测试钩子契约**直抛原始 Error**（tdbc 包装层保留 message），走 assert.rejects 而不是 rejectsErr。
        await assert.rejects(
            () => io.import(scope, {format: "zip", targetDir: "/", bytes: filesZip(5000), fileName: "many.zip", overwriteConfirmed: true}),
            (e: unknown) => e instanceof Error && e.message === "test import failure",
        );
        const files = unwrap(await vfs.list("/", {recursive: true})).filter((e) => e.kind === "file");
        assert.equal(files.length, 0, "跨片失败后整棵新树（含快路径已提交的片 1）应被补偿删除");
    });

    it("T-C12: 快路径与逐条路径的 revision / ref_count 结果一致；快路径确实命中", async () => {
        const ctx = getNovelMasterTestContext();
        const fast = unwrap(await ctx.projects.create(`P-tc12fast-${testIsolationSuffix()}`));
        const slow = unwrap(await ctx.projects.create(`P-tc12slow-${testIsolationSuffix()}`));
        const fastScope: VfsScope = {kind: "project", projectId: fast.id};
        const slowScope: VfsScope = {kind: "project", projectId: slow.id};
        const zip = filesZip(250); // 2 片：200 + 50

        let fastPathHits = 0;
        const fastIo = VfsServiceFactory.createIo(ctx.conn, {testHook: {onFastPath: () => {
            fastPathHits += 1;
        }}});
        const doneFast = unwrap(await fastIo.import(fastScope, {format: "zip", targetDir: "/", bytes: zip, fileName: "same.zip", overwriteConfirmed: true}));
        assert.equal(doneFast.kind, "done");
        assert.ok(fastPathHits > 0, "快路径应至少命中一次（每片一次）");

        const slowIo = VfsServiceFactory.createIo(ctx.conn, {testHook: {disableFastPath: true}});
        const doneSlow = unwrap(await slowIo.import(slowScope, {format: "zip", targetDir: "/", bytes: zip, fileName: "same.zip", overwriteConfirmed: true}));
        assert.equal(doneSlow.kind, "done");

        const fastLedger = await revisionLedger(ctx.conn, `project:${fast.id}`);
        const slowLedger = await revisionLedger(ctx.conn, `project:${slow.id}`);
        assert.equal(fastLedger.length, 250);
        assert.deepEqual(fastLedger, slowLedger);
        for (const row of fastLedger) {
            assert.equal(row.version, 1);
            assert.equal(row.status, "active");
            assert.equal(row.ref_count, 1);
        }
    });

    it("T-C12: 快路径前提不满足（路径已有 entry）返回 fallback；满足时批量种出的 revision 与逐条一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc12b-${testIsolationSuffix()}`));
        const vfs = ctx.projectVfs(project.id);
        const scopeKey = `project:${project.id}`;
        await vfs.write("/exists.md", "old");

        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        const revisionRepo = new SqliteVfsRevisionRepository(ctx.conn);
        const contentStore = new SqliteVfsContentStore(ctx.conn);

        const beforeLedger = await revisionLedger(ctx.conn, scopeKey);
        assert.equal(beforeLedger.some((r) => r.path === "/fresh.md"), false);

        const fallback = unwrap(await LiveHeadRevisionSeeder.insertFreshFilesBatch({
            entryRepo, revisionRepo, contentStore, scopeKey, targetDir: "/",
            files: [{logicalPath: "/exists.md", content: "new"}],
        }));
        assert.equal(fallback, "fallback");
        assert.equal(unwrap(await vfs.read("/exists.md")).content, "old");
        assert.deepEqual(await revisionLedger(ctx.conn, scopeKey), beforeLedger, "fallback 分支不应写库");

        const seeded = unwrap(await LiveHeadRevisionSeeder.insertFreshFilesBatch({
            entryRepo, revisionRepo, contentStore, scopeKey, targetDir: "/",
            files: [{logicalPath: "/fresh.md", content: "fresh-body"}],
        }));
        assert.equal(seeded, "seeded");

        // 与逐条 insertFileSeeding 的产物对账：version / status / ref_count / content_hash
        const batched = await revisionLedger(ctx.conn, scopeKey);
        const freshRow = batched.find((r) => r.path === "/fresh.md")!;
        assert.equal(freshRow.version, 1);
        assert.equal(freshRow.status, "active");
        assert.equal(freshRow.ref_count, 1);
        // 前提外的已有行不被批量种子触碰（findExistingEntryVersionKeys 防重）
        const existsRow = batched.find((r) => r.path === "/exists.md")!;
        assert.deepEqual(
            {version: existsRow.version, content_hash: existsRow.content_hash, status: existsRow.status, ref_count: existsRow.ref_count},
            {version: beforeLedger.find((r) => r.path === "/exists.md")!.version, content_hash: beforeLedger.find((r) => r.path === "/exists.md")!.content_hash, status: beforeLedger.find((r) => r.path === "/exists.md")!.status, ref_count: beforeLedger.find((r) => r.path === "/exists.md")!.ref_count},
        );

        const separate = unwrap(await ctx.projects.create(`P-tc12c-${testIsolationSuffix()}`));
        const perFile = unwrap(await LiveHeadRevisionSeeder.insertFileSeeding({
            entryRepo: new SqliteVfsEntryRepository(ctx.conn),
            revisionRepo: new SqliteVfsRevisionRepository(ctx.conn),
            scopeKey: `project:${separate.id}`,
            logicalPath: "/fresh.md",
            content: "fresh-body",
        }));
        assert.equal(perFile.version, 1);
        const perFileLedger = await revisionLedger(ctx.conn, `project:${separate.id}`);
        assert.deepEqual(
            {version: freshRow.version, content_hash: freshRow.content_hash, status: freshRow.status, ref_count: freshRow.ref_count},
            {version: perFileLedger[0]!.version, content_hash: perFileLedger[0]!.content_hash, status: perFileLedger[0]!.status, ref_count: perFileLedger[0]!.ref_count},
        );
    });
});
