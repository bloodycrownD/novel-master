import { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  rejectsErr, unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  RevisionAwareVfsService  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import {  SqliteVfsContentStore  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import {  RestorePathOps  } from "../../src/internal/domain/manager/message-checkpoint/restore-path.manager.js";
import {  ReviveDeletedEntryOps  } from "../../src/internal/domain/manager/message-checkpoint/revive-deleted-entry.manager.js";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import { CoreInternal } from "../../src/api/registry/core-internal.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { Result } from "../../src/api/common/errors/either.js";
import type { Outcome } from "../../src/api/common/errors/outcome.js";
import type { TxRepositories } from "../../src/internal/infra/tdbc/ports/repository-manager.port.js";
import {
    KKV_SCHEMA_STATEMENTS,
    MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS,
    SESSION_KKV_SCHEMA_STATEMENTS,
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";
// di 测试改道（拍板⑪）：write 链的提交后安排点（Maintenance.schedule）改从登记表取 conn 条目、
// version-cleanup / blob-gc 任务经内部行 repos 取仓储——本文件自建内存库、不装完整登记表
// （不引 core-rows：那会把整条服务桶导出链拖进装配），只把本链消费的四行（conn / repos /
// directoryChain / vfsManager）经 bindCoreInternal 绑进最小取件口假登记表，并补 kkv 表
// （清理任务的保留上限读它）。
import {  bindCoreInternal  } from "../../src/api/registry/core-internal.js";
import {  RepositoryManager  } from "../../src/internal/infra/tdbc/logic/repository-manager.js";
import {  DirectoryChain  } from "../../src/internal/domain/manager/message-checkpoint/ensure-directory-chain.manager.js";

/**
 * RestorePath / ReviveDeletedEntryOps 的 (path, version) 寻址定向测试（Step 4 收口）。
 *
 * checkpoint 域的 revision 寻址自 Step 4 起按 `(path, version)`（统一路径 + 全局
 * 发号，变更点 23 的「恢复按路径进行」方向）：meta 点查 / 正文点查 / 批量 meta 键
 * 均以 logicalPath 为键，不再经 entryId。fixture 链（G-34）暂不可运行，本文件自建
 * 内存库直驱 restore 链承载行为回归。
 */

async function openRestoreCtx(): Promise<{
    conn: TdbcConnection;
    vfs: RevisionAwareVfsService;
    entryRepo: SqliteVfsEntryRepository;
    revisionRepo: SqliteVfsRevisionRepository;
}> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    // vfs 三组 DDL 之外：deleteByVersions 的 SQL 层再验读 checkpoint 两表、write 链
    // 的 scheduleMaintenance 跑 version-cleanup（保留上限读 kkv）——缺表会让再验
    // 语句与后台任务以「no such table」失败。
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS, ...MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS, ...SESSION_KKV_SCHEMA_STATEMENTS, ...KKV_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    // 绑最小取件口：Maintenance.schedule 读 conn 条目、清理任务经内部行 repos 取仓储
    //（RepositoryManager 自身经取值属性读 conn）、restore / revive 链经内部行
    // directoryChain 取目录链、vfs.read 经内部行 vfsManager 取单树管理器
    //（构造参数整改后 RevisionAwareVfsService 零参）。本链不消费其余行，误取即断言红。
    bindCoreInternal({
        get: (name: string) => {
            assert.equal(["conn", "repos", "directoryChain", "vfsManager"].includes(name), true, `本用例登记表只供 conn / repos / directoryChain / vfsManager，误取行：${name}`);
            if (name === "conn") return conn;
            if (name === "repos") return new RepositoryManager();
            if (name === "vfsManager") return new VfsManager();
            return new DirectoryChain();
        },
    } as never);
    // 夹具与生产同构（checkpoint-db 同款）：pack 写/读分派拆除后默认
    // SqliteVfsContentStore 完全可用，写链（经内部行 repos 现造的仓储，默认 DB store）
    // 与本夹具定向仓储共享同一 blob 键空间——内存假 store 会与 repos 现造仓储键空间
    // 分裂（写入落 DB、点查走内存假 store），报 blob 缺失假红。事务内的 contentStore
    // 由各用例经回调取件口 tx.get(SqliteVfsContentStore) 现造（外连接实例在事务回调
    // 内 put 会排队连接 mutex，死锁）。
    const entryRepo = new SqliteVfsEntryRepository(conn);
    const revisionRepo = new SqliteVfsRevisionRepository(conn);
    // 对象装配拍板②：RevisionAwareVfsService 构造零参（inner 经取值属性取内部行
    // vfsManager，仓储一律经内部行 repos 取），与本夹具自建仓储同连接、同默认 store。
    const vfs = new RevisionAwareVfsService();
    return { conn, vfs, entryRepo, revisionRepo };
}

/**
 * 事务写法定稿：restore / revive 链在事务回调内跑，回调提供 tx 取件口与按它
 * 现造的单树 VFS——外连接实例在回调内排队连接 mutex，死锁，deps 一律回调内
 * 现造（生产 reconcileVfsPaths 装配同构）。Result → Outcome 收口（err 分支
 * 整体回滚、原样交还）。
 */
function inTx<T>(run: (tx: TxRepositories, txVfs: RevisionAwareVfsService) => Promise<Result<T, AppError>>): Promise<Outcome<T>> {
    return CoreInternal.get("repos").execute(async (tx) => {
        const txVfs = new RevisionAwareVfsService();
        const r = await run(tx, txVfs);
        return r.ok ? { kind: "completed", value: r.value } : { kind: "failed", error: r.error };
    });
}

describe("RestorePath / ReviveDeletedEntryOps 的 (path, version) 寻址", () => {
    it("restoreToRevision：meta 点查后按 (path, version) 取正文，resetHead 拨回", async () => {
        const { vfs, entryRepo, revisionRepo } = await openRestoreCtx();
        const v1 = unwrap(await vfs.write("/a.md", "one"));
        const v2 = unwrap(await vfs.write("/a.md", "two"));
        assert.ok(v2.version > v1.version);

        const outcome = outcomeValue(await inTx((tx, txVfs) => new RestorePathOps().restoreToRevision(tx, { vfs: txVfs, revisionRepo: tx.get(SqliteVfsRevisionRepository), entryRepo: tx.get(SqliteVfsEntryRepository), contentStore: tx.get(SqliteVfsContentStore) }, { logicalPath: "/a.md", version: v1.version })));
        assert.equal(outcome, "restored");
        const read = unwrap(await vfs.read("/a.md"));
        assert.equal(read.content, "one");
        assert.equal(read.version, v1.version);
    });

    it("hash 短路：live content_hash 与目标 meta 相同 → skipped_same_content_hash（走 findMetaByPathAndVersion 点查）", async () => {
        const { vfs, entryRepo, revisionRepo } = await openRestoreCtx();
        const v1 = unwrap(await vfs.write("/h.md", "same-body"));
        unwrap(await vfs.write("/h.md", "other-body"));
        // live head 拨回 v1：live hash 与 v1 相同，restore 应在 meta 段短路
        unwrap(await vfs.resetHeadToVersion("/h.md", v1.version));

        const outcome = outcomeValue(await inTx((tx, txVfs) => new RestorePathOps().restoreToRevision(tx, { vfs: txVfs, revisionRepo: tx.get(SqliteVfsRevisionRepository), entryRepo: tx.get(SqliteVfsEntryRepository), contentStore: tx.get(SqliteVfsContentStore) }, { logicalPath: "/h.md", version: v1.version })));
        assert.equal(outcome, "skipped_same_content_hash");
    });

    it("目标版本是墓碑 → deleted 结局（meta 点查命中 deleted，文件被删）", async () => {
        const { vfs, entryRepo, revisionRepo } = await openRestoreCtx();
        const v1 = unwrap(await vfs.write("/d.md", "body"));
        // 模拟 backfill 对 entry 已删场景回补的墓碑（revive-deleted-entry 注释里的
        // deleted 分支来源）：entry 行仍在，墓碑挂在同 path 的下一全局号上
        const tombstoneVersion = v1.version + 1;
        await revisionRepo.append({ version: tombstoneVersion, path: "/d.md", contentHash: null, status: "deleted", mtimeMs: 1, source: "system" });

        const outcome = outcomeValue(await inTx((tx, txVfs) => new RestorePathOps().restoreToRevision(tx, { vfs: txVfs, revisionRepo: tx.get(SqliteVfsRevisionRepository), entryRepo: tx.get(SqliteVfsEntryRepository), contentStore: tx.get(SqliteVfsContentStore) }, { logicalPath: "/d.md", version: tombstoneVersion })));
        assert.equal(outcome, "deleted");
        await rejectsErr(vfs.read("/d.md"));
    });

    it("目标 revision 行真缺 → SESSION_FS_RESTORE_REVISION_MISSING", async () => {
        const { vfs, entryRepo, revisionRepo } = await openRestoreCtx();
        const v1 = unwrap(await vfs.write("/m.md", "body"));
        // head 挪到 v2 后 v1 成为历史版本；deleteByVersions 自带 SQL 层再验（非当前
        // 版本才可删），对 head 拨回/清理的竞态防线不能靠删 head 行绕过——造「历史
        // 版本被清理收走」的真实形态再断言行缺。
        unwrap(await vfs.write("/m.md", "body-2"));
        unwrap(await revisionRepo.deleteByVersions([v1.version]));

        const failed = await inTx((tx, txVfs) => new RestorePathOps().restoreToRevision(tx, { vfs: txVfs, revisionRepo: tx.get(SqliteVfsRevisionRepository), entryRepo: tx.get(SqliteVfsEntryRepository), contentStore: tx.get(SqliteVfsContentStore) }, { logicalPath: "/m.md", version: v1.version }));
        assert.equal(failed.kind, "failed");
        if (failed.kind !== "failed") return;
        assert.equal(failed.error.key, "SESSION_FS_RESTORE_REVISION_MISSING");
    });

    it("ReviveDeletedEntryOps.revive：entry 已硬删时按 (path, version) 取正文并按路径复活 entry", async () => {
        const { vfs, entryRepo, revisionRepo } = await openRestoreCtx();
        const v1 = unwrap(await vfs.write("/r.md", "revive-me"));
        // 统一路径 + 全局发号下 revive 按路径寻址（记录不再带 entryId）；此处断言
        // entry 行在删前确实存在（revive 复活的就是这条 entry 的路径）。
        assert.ok(unwrap(await entryRepo.findByPath("/r.md")).entryId);
        // 夹具造「entry 行已硬删、版本行仍在」状态：生产中该状态由被存活锚点引用的
        // 版本产生（hardDelete 同事务只清无引用版本，变更点 15 字面口径），直删
        // entry 行等价复现，不经 hardDelete（那会把这份无引用版本一起清掉）。
        unwrap(await entryRepo.delete("/r.md", { recursive: false }));
        assert.equal((await revisionRepo.listByPath("/r.md")).length, 1);

        const outcome = outcomeValue(await inTx((tx, txVfs) => new ReviveDeletedEntryOps().revive(tx, { vfs: txVfs, entryRepo: tx.get(SqliteVfsEntryRepository), revisionRepo: tx.get(SqliteVfsRevisionRepository), contentStore: tx.get(SqliteVfsContentStore) }, { logicalPath: "/r.md", version: v1.version })));
        assert.equal(outcome, "restored");
        const read = unwrap(await vfs.read("/r.md"));
        assert.equal(read.content, "revive-me");
        assert.equal(read.version, v1.version);
    });
});
