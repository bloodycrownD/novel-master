import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { DefaultVfsIoService } from "../../src/api/service/vfs/impl/vfs-io.service.js";
import {  VfsZipBuild  } from "../../src/internal/domain/component/zip/vfs-zip-build.js";
import {  Concurrency  } from "../../src/api/common/concurrency.js";
import {  LiveHeadRevisionSeedManager  } from "../../src/internal/domain/manager/vfs/live-head-revision-seed.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import {  SqliteVfsContentStore  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content-store.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { freshCore } from "../helpers/fresh-core.js";
import type { RepositoryConstructor, TxRepositories } from "../../src/internal/infra/tdbc/ports/repository-manager.port.js";

novelMasterTestFixture();

/** 按构造器交回手工仓（成类后仓储经取件口在类内取，视图即注入缝）。 */
function reposView(made: ReadonlyArray<readonly [RepositoryConstructor, unknown]>): TxRepositories {
    const byCtor = new Map(made);
    return { get: (ctor) => byCtor.get(ctor) as never };
}

/** n 个根级小文件（约 50 字节）的 zip：预算不提前切，片长由 200 上限决定。 */
function filesZip(count: number): Uint8Array {
    const map = new Map<string, string>();
    for (let i = 0; i < count; i++) {
        map.set(`f${String(i).padStart(5, "0")}.md`, `content-${i}-${"-".repeat(30)}`);
    }
    return VfsZipBuild.build(map);
}

/**
 * revision 对账视图（统一路径模型：版本行直接记 path、version 全局 PK、ref_count
 * 已退役；排除 mtime——批量路径用片时刻，逐条用各文件时刻）。范围谓词含前缀根自身。
 */
async function revisionLedger(conn: import("../../src/api/driver/tdbc.js").TdbcConnection, rootPath: string) {
    const rows = await conn.query<{path: string; version: number; content_hash: string | null; status: string}>(
        `SELECT path AS path, version AS version, content_hash AS content_hash, status AS status
    FROM vfs_revision
    WHERE path >= ? AND path < ?
    ORDER BY path, version`,
        [rootPath, `${rootPath.slice(0, -1)}0`],
    );
    return rows;
}

/** 把 subtree 对账视图归一成可比较形态（剥子树根前缀与全局版本号——两侧根不同、发号必然不同）。 */
function ledgerShape(rows: ReadonlyArray<{path: string; content_hash: string | null; status: string}>, root: string) {
    return rows.map((r) => ({rel: r.path.slice(root.length), content_hash: r.content_hash, status: r.status}));
}

describe("VfsIoPort 导入分片（时间预算切片 + 批量快路径）", () => {
    it("T-C11: 5000 文件按 200 上限切成 ≥ 25 片、片间有让步", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc11-${testIsolationSuffix()}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(projectRoot);
        const io = new DefaultVfsIoService();

        const yieldMock = mock.method(Concurrency, "yieldToEventLoop");
        try {
            const done = unwrap(await io.import({format: "zip", targetDir: projectRoot, bytes: filesZip(5000), fileName: "many.zip", overwriteConfirmed: true}));
            assert.equal(done.kind, "done");
            assert.equal(done.written, 5000);
        } finally {
            yieldMock.mock.restore();
        }
        // 25 片 = 24 次片间让步；每片提交后必调一次 yieldToEventLoop
        assert.ok(yieldMock.mock.callCount() >= 24, `expected ≥24 yields (one per shard gap), got ${yieldMock.mock.callCount()}`);
        const files = unwrap(await vfs.list(projectRoot, {recursive: true})).filter((e) => e.kind === "file");
        assert.equal(files.length, 5000);
    });

    it("T-C11: throwOnInsertLogical 注入到第 2 片时，已写入的新树被补偿删除", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc11b-${testIsolationSuffix()}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(projectRoot);
        // 注入路径不在首片（首片恒为前 8 个）即可，片序随实测耗时漂移；
        // 钩子匹配条目落库绝对路径形态（zip 条目 logical = targetDir 拼接）
        freshCore(ctx.conn).register("vfsIoTestHook", {throwOnInsertLogical: `${projectRoot}/f00200.md`});
        const io = new DefaultVfsIoService();

        // 注入路径按测试钩子契约**直抛原始 Error**（tdbc 包装层保留 message），走 assert.rejects 而不是 rejectsErr。
        await assert.rejects(
            () => io.import({format: "zip", targetDir: projectRoot, bytes: filesZip(5000), fileName: "many.zip", overwriteConfirmed: true}),
            (e: unknown) => e instanceof Error && e.message === "test import failure",
        );
        // 补偿把目标前缀清空（含 targetDir 目录行自身），统一路径模型下经 repo 计数验证
        const leftover = await new SqliteVfsEntryRepository(ctx.conn).listEntriesUnderPrefix(projectRoot);
        assert.equal(leftover.length, 0, "跨片失败后整棵新树（含快路径已提交的片 1）应被补偿删除");
    });

    it("T-C12: 快路径与逐条路径的 revision 结果一致；快路径确实命中", async () => {
        const ctx = getNovelMasterTestContext();
        const fast = unwrap(await ctx.projects.create(`P-tc12fast-${testIsolationSuffix()}`));
        const slow = unwrap(await ctx.projects.create(`P-tc12slow-${testIsolationSuffix()}`));
        const fastRoot = `/projects/${fast.id}/workplace`;
        const slowRoot = `/projects/${slow.id}/workplace`;
        const zip = filesZip(250); // 2 片：200 + 50

        let fastPathHits = 0;
        freshCore(ctx.conn).register("vfsIoTestHook", {onFastPath: () => {
            fastPathHits += 1;
        }});
        const fastIo = new DefaultVfsIoService();
        const doneFast = unwrap(await fastIo.import({format: "zip", targetDir: fastRoot, bytes: zip, fileName: "same.zip", overwriteConfirmed: true}));
        assert.equal(doneFast.kind, "done");
        assert.ok(fastPathHits > 0, "快路径应至少命中一次（每片一次）");

        freshCore(ctx.conn).register("vfsIoTestHook", {disableFastPath: true});
        const slowIo = new DefaultVfsIoService();
        const doneSlow = unwrap(await slowIo.import({format: "zip", targetDir: slowRoot, bytes: zip, fileName: "same.zip", overwriteConfirmed: true}));
        assert.equal(doneSlow.kind, "done");

        const fastLedger = await revisionLedger(ctx.conn, `${fastRoot}/`);
        const slowLedger = await revisionLedger(ctx.conn, `${slowRoot}/`);
        assert.equal(fastLedger.length, 250);
        // 全局发号下两次导入的版本号不同；按 (相对路径, content_hash, status) 形状对账。
        assert.deepEqual(ledgerShape(fastLedger, `${fastRoot}`), ledgerShape(slowLedger, `${slowRoot}`));
        // 每文件恰好一行 active 版本，版本号全库唯一。
        assert.equal(new Set(fastLedger.map((r) => r.version)).size, 250);
        for (const row of fastLedger) {
            assert.equal(row.status, "active");
            assert.ok(row.content_hash != null);
        }
    });

    it("T-C12: 快路径前提不满足（路径已有 entry）返回 fallback；满足时批量种出的 revision 与逐条一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc12b-${testIsolationSuffix()}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const vfs = ctx.projectVfs(projectRoot);
        await vfs.write(`${projectRoot}/exists.md`, "old");

        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        const revisionRepo = new SqliteVfsRevisionRepository(ctx.conn);
        const contentStore = new SqliteVfsContentStore(ctx.conn);

        const beforeLedger = await revisionLedger(ctx.conn, `${projectRoot}/`);
        assert.equal(beforeLedger.some((r) => r.path === `${projectRoot}/fresh.md`), false);

        const fallback = unwrap(await new LiveHeadRevisionSeedManager().insertFreshFilesBatchInTransaction(reposView([[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo], [SqliteVfsContentStore, contentStore]]), {
            targetDir: projectRoot,
            files: [{logicalPath: `${projectRoot}/exists.md`, content: "new"}],
            source: "import",
        }));
        assert.equal(fallback, "fallback");
        assert.equal(unwrap(await vfs.read(`${projectRoot}/exists.md`)).content, "old");
        assert.deepEqual(await revisionLedger(ctx.conn, `${projectRoot}/`), beforeLedger, "fallback 分支不应写库");

        const seeded = unwrap(await new LiveHeadRevisionSeedManager().insertFreshFilesBatchInTransaction(reposView([[SqliteVfsEntryRepository, entryRepo], [SqliteVfsRevisionRepository, revisionRepo], [SqliteVfsContentStore, contentStore]]), {
            targetDir: projectRoot,
            files: [{logicalPath: `${projectRoot}/fresh.md`, content: "fresh-body"}],
            source: "import",
        }));
        assert.equal(seeded, "seeded");

        // 与逐条 insertFileSeeding 的产物对账：status / content_hash（version 全局发号逐例不同）
        const batched = await revisionLedger(ctx.conn, `${projectRoot}/`);
        const freshRow = batched.find((r) => r.path === `${projectRoot}/fresh.md`)!;
        assert.equal(freshRow.status, "active");
        // 前提外的已有行不被批量种子触碰（findExistingPaths 防重）
        const existsRow = batched.find((r) => r.path === `${projectRoot}/exists.md`)!;
        assert.deepEqual(
            {content_hash: existsRow.content_hash, status: existsRow.status},
            {content_hash: beforeLedger.find((r) => r.path === `${projectRoot}/exists.md`)!.content_hash, status: beforeLedger.find((r) => r.path === `${projectRoot}/exists.md`)!.status},
        );

        const separate = unwrap(await ctx.projects.create(`P-tc12c-${testIsolationSuffix()}`));
        const separateRoot = `/projects/${separate.id}/workplace`;
        const perFile = unwrap(await new LiveHeadRevisionSeedManager().insertFileSeedingInTransaction(
            reposView([[SqliteVfsEntryRepository, new SqliteVfsEntryRepository(ctx.conn)], [SqliteVfsRevisionRepository, new SqliteVfsRevisionRepository(ctx.conn)]]),
            { logicalPath: `${separateRoot}/fresh.md`, content: "fresh-body", source: "import" },
        ));
        assert.ok(perFile.version > 0);
        const perFileLedger = await revisionLedger(ctx.conn, `${separateRoot}/`);
        assert.deepEqual(
            {content_hash: freshRow.content_hash, status: freshRow.status},
            {content_hash: perFileLedger[0]!.content_hash, status: perFileLedger[0]!.status},
        );
    });
});
