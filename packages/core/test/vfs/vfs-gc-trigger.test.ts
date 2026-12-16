/**
 * blob 回收触发器链路验证（统一路径 + 全局发号形态；T-GC4 沿用的 CS-07 回归载体）。
 *
 * 四组活断言：
 * ① T-G1：删版本行（version-cleanup 的 deleteByVersions / purge 链的 deleteUnderPrefix
 *    两个新删除口）→ blob 触发器递减 `vfs_content_blob.ref_count`；entry 仍引用 hash 时
 *    守卫拦住归零删除（CS-07 守卫方向），无 orphan blob 残留。
 * ② T-G2：replaceSubtree 替换链（deletePrefix + copyTree + seedUnderPrefix）后无 orphan
 *    blob、前缀外 blob ref_count 不变、目标树 entry 均有 head revision 支撑（dangling
 *    live = 0）。模板拉取全编排（pullSessionTemplate → initialize → copyScope）依赖
 *    workplace 规则域的 Step 12 键形改造，其 blob 回收回归随 Step 12 收口后的编排测试
 *    承接；本文件锁 replaceSubtree 的通用 sweep/GC 语义。
 * ③ CS-07 守卫族：DELETE/UPDATE 触发器带 vfs_entry 守卫（含守卫常量与触发器 SQL 的
 *    字面量锁）、守卫子查询走 idx_vfs_entry_content_hash（T-GC-GUARD-INDEX 性能牙齿）、
 *    无 entry 引用时仍回收（防守卫写太宽）。
 * ④ 存量库升级路径：user_version 17 与 18（被撤回的 v18 推过的库）两级的旧名无守卫
 *    触发器，经 bootstrap 慢路径重建为 v2 带守卫、旧名 DROP、守卫索引补出。
 *
 * 建库方式（G-34/G-9 窗口）：不经 novel-master-fixture（import 链拉进 agent 域暂红
 * 文件，Step 10 收口）；每用例自建内存库走真实 bootstrap（守卫索引由 align 后收口点
 * 建出，T-LS1a 落点），并补建 vfs_content_pack_member 空表——canonical DDL 已删 pack
 * 两表（Step 1）而 contentStore.put 的防御性抽回仍 DELETE 该表，G-9 窗口（pack 读侧
 * 保留至 Step 18/20）的测试侧绕开位，随 Step 20 pack 清理一并删除。
 *
 * @module test/vfs/vfs-gc-trigger
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { TdbcOpen } from "@novel-master/core/common";
import {  SCHEMA_BOOT_VERSION  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsContentStore  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content-store.repository.js";
import {  VfsTreeCopyManager  } from "../../src/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import {  RevisionAwareVfsManager  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import type {  RepositoryConstructor, TxRepositories  } from "../../src/internal/infra/tdbc/ports/repository-manager.port.js";

// vfs-revision.sql 的触发器 DDL 已随统一路径重做迁 resources/sql/schema/vfs-revision.sql；
// 测试断言锁的是契约字面值，就地内联。
const VFS_BLOB_GC_ENTRY_GUARD_SQL_FRAGMENT = "NOT EXISTS (SELECT 1 FROM vfs_entry";
const VFS_ENTRY_CONTENT_HASH_INDEX_NAME = "idx_vfs_entry_content_hash";
const VFS_BLOB_GC_TRIGGER_NAMES_V2 = ["trg_revision_delete_dec_blob_ref_v2", "trg_revision_update_transfer_blob_ref_v2"] as const;
const VFS_BLOB_GC_TRIGGER_LEGACY_NAMES = ["trg_revision_delete_dec_blob_ref", "trg_revision_update_transfer_blob_ref"] as const;

/**
 * G-9 窗口绕开位：canonical DDL 已删 pack 两表而 contentStore.put 的防御性抽回仍
 * DELETE `vfs_content_pack_member`——补一张空表让 put 链可用（形态照 HEAD 的
 * vfs-content-pack.sql），随 Step 20 pack 清理一并删除。
 */
const G9_PACK_MEMBER_DDL = `CREATE TABLE IF NOT EXISTS vfs_content_pack_member (
  content_hash TEXT NOT NULL PRIMARY KEY,
  pack_id INTEGER NOT NULL,
  offset INTEGER NOT NULL,
  length INTEGER NOT NULL,
  compressed_byte_len INTEGER NOT NULL
) WITHOUT ROWID`;

/** 测试内路径隔离后缀（每用例独立内存库，仍需路径全局唯一）。 */
function isolationSuffix(): string {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** §3.1 后继公式（与 entry 仓储 subtreeRangeEnd 同式）：子树范围上界 = succ(base + '/')。 */
function subtreeRangeEnd(base: string): string {
    const upperSrc = base === "/" ? "/" : `${base}/`;
    return upperSrc.slice(0, -1) + String.fromCharCode(upperSrc.charCodeAt(upperSrc.length - 1) + 1);
}

/** 每用例独立内存库：真实 bootstrap（守卫索引由 align 后收口点建出）+ G-9 绕开位。 */
async function openGcTestConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    // di 测试改道：vfs.write 收尾的 Maintenance.schedule 经 CoreContainer 取件——装一代把 conn 绑进登记表。
    freshCore(conn);
    await NovelMasterBootstrap.init(conn);
    await conn.execute(G9_PACK_MEMBER_DDL);
    return conn;
}

/** 单树服务装配（fixture 同款生产形态）：write 链走真 blob 表，触发器计数可观测。 */
function singleTreeVfs(conn: TdbcConnection): RevisionAwareVfsManager {
    return new RevisionAwareVfsManager();
}

/** 按构造器把手工仓原样交回（保内存夹具接线不变），未列的构造器在 conn 上现造（成类后仓储经取件口在类内取，视图即注入缝）。 */
function reposView(conn: TdbcConnection, made: ReadonlyArray<readonly [RepositoryConstructor, unknown]>): TxRepositories {
    const byCtor = new Map(made);
    return { get: (ctor) => (byCtor.get(ctor) ?? new ctor(conn)) as never };
}

async function blobRefCount(conn: TdbcConnection, hash: string): Promise<number | null> {
    const rows = await conn.query<{ ref_count: number }>(
        `SELECT ref_count FROM vfs_content_blob WHERE content_hash = ?`,
        [hash],
    );
    return rows.length === 0 ? null : Number(rows[0]!.ref_count);
}

async function blobExists(conn: TdbcConnection, hash: string): Promise<boolean> {
    const rows = await conn.query<{ content_hash: string }>(
        `SELECT content_hash FROM vfs_content_blob WHERE content_hash = ?`,
        [hash],
    );
    return rows.length > 0;
}

/** 全库 orphan blob 扫描：既无 revision 引用、也无 entry 引用的 blob 行数。 */
async function orphanBlobCount(conn: TdbcConnection): Promise<number> {
    const rows = await conn.query<{ n: number }>(
        `SELECT COUNT(*) AS n FROM vfs_content_blob b
         WHERE NOT EXISTS (SELECT 1 FROM vfs_revision r WHERE r.content_hash = b.content_hash)
           AND NOT EXISTS (SELECT 1 FROM vfs_entry e WHERE e.content_hash = b.content_hash)`,
    );
    return Number(rows[0]!.n);
}

describe("T-G1: 删版本行 → 触发器递减 blob ref_count，守卫拦住 entry 引用", () => {
    it("deleteByVersions / deleteUnderPrefix 删 revision 后 ref_count 递减；entry 仍引用时 blob 行必须保留", async () => {
        const conn = await openGcTestConnection();
        try {
            const suffix = isolationSuffix();
            const svfs = singleTreeVfs(conn);
            const pathA = `/gc-a-${suffix}.md`;
            const prefixB = `/gc-p-${suffix}`;
            // /a 先写共享内容、再写不同内容把 head 挪走（被删版本行不能是当前版本：
            // deleteByVersions 自带风险 4 的 SQL 层再验）；/b 写共享内容 → 共享 blob
            // 的 revision 引用计数到 2（/a 的历史行 + /b 的 head 行）
            const { version: versionAOld } = unwrap(await svfs.write(pathA, "hello gc test"));
            unwrap(await svfs.write(pathA, "hello gc test revised"));
            const { version: versionB } = unwrap(await svfs.write(`${prefixB}/b.md`, "hello gc test"));
            const contentStore = new SqliteVfsContentStore(conn);
            const revisionRepo = new SqliteVfsRevisionRepository(conn, contentStore);
            const blobHash = await contentStore.put("hello gc test");
            assert.equal(await blobRefCount(conn, blobHash), 2, "初始 ref_count 应为 2（两行 revision 各引用一次）");

            // Step 1：version-cleanup 形态入口 deleteByVersions 删 /a 的历史版本行
            // → DELETE 触发器 −1；/b 的 revision 仍引用 → blob 行保留
            assert.equal(await revisionRepo.deleteByVersions([versionAOld]), 1);
            assert.equal(await blobRefCount(conn, blobHash), 1, "删除一条 revision 后 ref_count 应为 1");
            assert.ok(await blobExists(conn, blobHash), "还有 revision 引用时 blob 行应保留");

            // Step 2：purge 链形态入口 deleteUnderPrefix 删前缀下全部版本行
            // → ref_count 归 0；但两个 entry 的 content_hash 仍引用该 blob
            // → CS-07 守卫必须拦住归零删除（宁可留垃圾不可丢数据）
            assert.equal(await revisionRepo.deleteUnderPrefix(prefixB, subtreeRangeEnd(prefixB)), 1);
            assert.equal(await blobRefCount(conn, blobHash), 0, "两行 revision 都删后触发器应把 ref_count 递减到 0");
            assert.ok(
                await blobExists(conn, blobHash),
                "ref_count 已归零但 entry 仍引用该 hash 时，守卫必须阻止删除（无守卫的旧触发器下这条必红）",
            );

            // 守卫不会主动回收纯垃圾 blob（触发器只在 revision DELETE 时跑）——
            // 「entry 已走后 blob 停留」登记为存储缓慢增长的已知限制；测试显式清掉。
            await conn.execute(`DELETE FROM vfs_entry WHERE content_hash = ?`, [blobHash]);
            await conn.execute(`DELETE FROM vfs_content_blob WHERE content_hash = ?`, [blobHash]);
            assert.equal(await orphanBlobCount(conn), 0, "不应有 orphan blob");
            assert.ok(versionB > versionAOld, "全局发号下两文件版本号连续递增");
        } finally {
            await conn.close();
        }
    });
});

describe("T-G2: replaceSubtree 替换链后无 orphan blob", () => {
    it("前缀外 blob ref_count 不变、目标树 entry 均有 head revision 支撑、无 orphan blob", async () => {
        const conn = await openGcTestConnection();
        try {
            const suffix = isolationSuffix();
            const svfs = singleTreeVfs(conn);
            const entryRepo = new SqliteVfsEntryRepository(conn);
            const contentStore = new SqliteVfsContentStore(conn);
            const revisionRepo = new SqliteVfsRevisionRepository(conn, contentStore);
            const srcPrefix = `/gc-src-${suffix}`;
            const dstPrefix = `/gc-dst-${suffix}`;
            const keepPath = `/gc-keep-${suffix}/keep-${suffix}.md`;

            // 源侧只有 /gc-src 子树；目标侧放一个被替换的旧文件、前缀外放一个保留文件
            const { version: srcVersion } = unwrap(await svfs.write(`${srcPrefix}/new-${suffix}.md`, `new-${suffix}`));
            unwrap(await svfs.write(`${dstPrefix}/old-${suffix}.md`, `old-${suffix}`));
            unwrap(await svfs.write(keepPath, `keep-${suffix}`));

            const newHash = unwrap(await entryRepo.findContentHash(`${srcPrefix}/new-${suffix}.md`))!;
            const keepHash = unwrap(await entryRepo.findContentHash(keepPath))!;
            assert.equal(await blobRefCount(conn, keepHash), 1, "保留文件 blob 初始 ref_count=1");

            // 成类后 replaceSubtree 收事务内取件口：手工仓经视图交回，方法体内自取
            // entry / contentStore 并经内部行 seeder 播种（仓储成员已从参数对象拆除）。
            unwrap(await new VfsTreeCopyManager().replaceSubtreeInTransaction(reposView(conn, [
                [SqliteVfsEntryRepository, entryRepo],
                [SqliteVfsContentStore, contentStore],
                [SqliteVfsRevisionRepository, revisionRepo],
            ]), { from: { pathPrefix: srcPrefix }, to: { pathPrefix: dstPrefix } }));

            // 前缀外保留文件：内容不变，blob 仍被 live head revision 引用，ref_count 不变
            assert.equal(unwrap(await svfs.read(keepPath)).content, `keep-${suffix}`);
            assert.equal(await blobRefCount(conn, keepHash), 1, "前缀外文件 blob ref_count 不应变化");

            // 替换语义：目标前缀内旧文件 entry 已删、新文件已拷入
            const paths = unwrap(await svfs.list(dstPrefix, { recursive: true }))
                .filter((e) => e.kind === "file")
                .map((e) => e.path)
                .sort();
            assert.deepEqual(paths, [`${dstPrefix}/new-${suffix}.md`]);

            // 拷入的新文件：blob 存在且被源/拷贝两行 revision 引用（seedUnderPrefix 播种）
            assert.equal(await blobRefCount(conn, newHash), 2, "新文件 blob 源/拷贝各引用一次");
            // 源侧版本行保留（replaceSubtree 只删目标 entry 行；目标前缀旧版本行是文件历史）
            assert.ok(
                unwrap(await revisionRepo.findByPathAndVersion(`${srcPrefix}/new-${suffix}.md`, srcVersion)) != null,
                "源侧版本行应保留（文件历史语义）",
            );

            // CS-07 守卫生效后的口径：blob 可读性由 entry 与 revision 任一引用保证。
            // 被替换旧文件的 blob 由其 revision（文件历史）继续引用，不落入 orphan；
            // 这里钉住两层——① 仍被 entry 引用的 blob 必须有 head revision 支撑
            //（否则文件当场不可读）；② 全库无「既无 revision 也无 entry 引用」的 blob。
            const danglingLive = await conn.query<{ n: number }>(
                `SELECT COUNT(*) AS n FROM vfs_entry e
                 WHERE e.entry_kind = 'file' AND e.content_hash IS NOT NULL
                   AND NOT EXISTS (SELECT 1 FROM vfs_revision r
                                   WHERE r.path = e.path AND r.content_hash = e.content_hash)`,
            );
            assert.equal(
                Number(danglingLive[0]!.n),
                0,
                "仍被 entry 引用的 blob 必须有 revision 支撑（否则文件不可读）",
            );
            assert.equal(await orphanBlobCount(conn), 0, "替换链后不应有 orphan blob");
        } finally {
            await conn.close();
        }
    });
});

/**
 * CS-07：blob 归零触发器不感知 `vfs_entry` 引用。
 *
 * 病症：触发器数的是 revision 对 blob 的引用，而 `vfs_entry.content_hash` 这一路
 * 引用对归零判定不可见。只要存在「entry 有 content_hash 但没有对应 revision 行」
 * 的状态，该 blob 的 ref_count 可为 0；此时任何一条引用同 hash 的 revision 被删，
 * 无守卫的归零判定就把 blob 行删掉 ⇒ 共享该 hash 的另一条 entry `read` 抛
 * 「vfs_content_blob 缺失」，**文件永久不可读**。
 */
describe("CS-07: blob 归零触发器的 vfs_entry 守卫", () => {
    /**
     * 造「entry 引用 H、`vfs_revision` 无 H 的行、blob H 的 ref_count = 0 待触发」，
     * 外加一条引用 H 的活 revision（删它即可触发 DELETE 触发器）。
     *
     * ⚠️ blob 行**必须先于** entry 行建好：`vfs_entry.content_hash` 指向的行不存在时，
     * 任何读该 entry 的路径都会抛「vfs_content_blob 缺失」。
     */
    async function seedDanglingEntry(
        conn: TdbcConnection,
        body: string,
        suffix: string,
    ): Promise<{ hash: string; revisionVersion: number }> {
        const hash = await new SqliteVfsContentStore(conn).put(body);
        // 悬空 entry：content_hash = hash，但没有任何 revision 行（CS-06 形态）
        await conn.execute(
            `INSERT INTO vfs_entry (path, parent_path, entry_kind, head_version, content_hash, mtime_ms)
             VALUES (?, '/', 'file', 1, ?, 0)`,
            [`/dangling-${suffix}.md`, hash],
        );
        // 持有点的 entry：带一条引用同 hash 的活 revision（INSERT 触发器把 ref_count 计到 1）
        await conn.execute(
            `INSERT INTO vfs_entry (path, parent_path, entry_kind, head_version, content_hash, mtime_ms)
             VALUES (?, '/', 'file', 1, ?, 0)`,
            [`/holder-${suffix}.md`, hash],
        );
        const version = await new SqliteVfsRevisionRepository(conn).selectMaxVersion() + 1;
        await conn.execute(
            `INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source)
             VALUES (?, ?, 'active', 0, ?, 'system')`,
            [version, `/holder-${suffix}.md`, hash],
        );
        return { hash, revisionVersion: version };
    }

    it("T-GC-GUARD-DELETE: entry 仍引用该 hash 时，删 revision 不得回收 blob", async () => {
        const conn = await openGcTestConnection();
        try {
            const suffix = isolationSuffix();
            const { hash, revisionVersion } = await seedDanglingEntry(conn, `guard-body-delete-${suffix}`, suffix);

            await conn.execute(`DELETE FROM vfs_revision WHERE version = ?`, [revisionVersion]);

            assert.ok(
                await blobExists(conn, hash),
                "旧触发器下这条必红（ref_count 归零即删）；守卫生效时必须仍在",
            );
            await conn.execute(`DELETE FROM vfs_content_blob WHERE content_hash = ?`, [hash]);
        } finally {
            await conn.close();
        }
    });

    it("T-GC-GUARD-UPDATE: UPDATE 触发器路径同款守卫（旧 hash 的 blob 不得被回收）", async () => {
        const conn = await openGcTestConnection();
        try {
            const suffix = isolationSuffix();
            const { hash: oldHash, revisionVersion } = await seedDanglingEntry(conn, `guard-body-update-${suffix}`, suffix);
            const newHash = await new SqliteVfsContentStore(conn).put(`guard-body-update-new-${suffix}`);

            await conn.execute(
                `UPDATE vfs_revision SET content_hash = ? WHERE version = ?`,
                [newHash, revisionVersion],
            );

            assert.ok(
                await blobExists(conn, oldHash),
                "`UPDATE OF content_hash` 走的是 UPDATE 触发器那段 DELETE——守卫必须同样生效",
            );
            await conn.execute(
                `DELETE FROM vfs_content_blob WHERE content_hash IN (?, ?)`,
                [oldHash, newHash],
            );
        } finally {
            await conn.close();
        }
    });

    it("T-GC-GUARD-NOREGRESS: 无 entry 引用时 blob 仍被回收（防守卫写太宽）", async () => {
        const conn = await openGcTestConnection();
        try {
            const suffix = isolationSuffix();
            const hash = await new SqliteVfsContentStore(conn).put(`guard-body-noregress-${suffix}`);
            await conn.execute(
                `INSERT INTO vfs_entry (path, parent_path, entry_kind, head_version, content_hash, mtime_ms)
                 VALUES ('/lonely.md', '/', 'file', 1, ?, 0)`,
                [hash],
            );
            const version = await new SqliteVfsRevisionRepository(conn).selectMaxVersion() + 1;
            await conn.execute(
                `INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source)
                 VALUES (?, '/lonely.md', 'active', 0, ?, 'system')`,
                [version, hash],
            );
            // 先删 entry（模拟真实链里「entry 已走」的时刻），再删 revision
            await conn.execute(`DELETE FROM vfs_entry WHERE path = '/lonely.md'`);
            await conn.execute(`DELETE FROM vfs_revision WHERE version = ?`, [version]);

            assert.equal(
                await blobRefCount(conn, hash),
                null,
                "无 entry 引用时 blob 必须仍被回收（守卫写太宽会让垃圾永久滞留）",
            );
        } finally {
            await conn.close();
        }
    });

    it("T-GC-GUARD-BOOTSTRAP: bootstrap 后两个触发器都带守卫，且旧名已不存在", async () => {
        const conn = await openGcTestConnection();
        try {
            const triggers = await conn.query<{ name: string; sql: string }>(
                `SELECT name, sql FROM sqlite_master WHERE type = 'trigger'`,
            );
            for (const name of VFS_BLOB_GC_TRIGGER_NAMES_V2) {
                const found = triggers.find((t) => t.name === name);
                assert.ok(found != null, `新名触发器应存在：${name}`);
                assert.ok(
                    String(found!.sql).includes(VFS_BLOB_GC_ENTRY_GUARD_SQL_FRAGMENT),
                    `${name} 必须带 vfs_entry 守卫`,
                );
                // 字面量锁（cr1-ctests P2-4b）：上面那条是「用同一真源断言同一真源」——
                // 守卫常量一旦被清空/改名但触发器 SQL 未动，`includes("")` 照样成立，
                // 断言会跟着空转。这里不引用任何常量，直接钉 SQL 里必须字面出现
                // `vfs_entry`（守卫子查询的表名）。
                assert.ok(
                    /vfs_entry/i.test(String(found!.sql)),
                    `${name} 的触发器 SQL 必须字面提到 vfs_entry（不依赖导出常量）`,
                );
            }

            // ⚠️ 这条才是拦住 P0 的牙齿：「建了新名」不等于「旧名失效」——
            // 只断言「新名已建」在旧代码里同样成立。必须直接断言旧名不在 sqlite_master。
            const legacy = triggers.filter((t) =>
                VFS_BLOB_GC_TRIGGER_LEGACY_NAMES.includes(
                    t.name as (typeof VFS_BLOB_GC_TRIGGER_LEGACY_NAMES)[number],
                ),
            );
            assert.deepEqual(
                legacy.map((t) => t.name),
                [],
                "旧名触发器必须已被 DROP——它们在 SQLite 里不会因代码不再引用而消失",
            );
        } finally {
            await conn.close();
        }
    });

    /**
     * 守卫常量自身的字面量锁（cr1-ctests P2-4b）。
     *
     * 三处 `String(found!.sql).includes(VFS_BLOB_GC_ENTRY_GUARD_SQL_FRAGMENT)`
     * 都是「用同一真源断言同一真源」：常量被清空（`""`）或改名时，`includes` 立刻
     * 变成恒真，断言跟着空转，而触发器 SQL 其实一点没变。这条独立钉住「常量非空
     * 且字面提到 `vfs_entry`」，让守卫常量被清空/改名时也能红。
     */
    it("T-GC-GUARD-CONST: 守卫常量非空且字面包含 vfs_entry（防 includes(常量) 空转）", () => {
        assert.ok(
            VFS_BLOB_GC_ENTRY_GUARD_SQL_FRAGMENT.length > 0,
            "守卫常量不得被清空——清空后 `sql.includes(常量)` 会恒真，三处断言集体空转",
        );
        assert.ok(
            /vfs_entry/i.test(VFS_BLOB_GC_ENTRY_GUARD_SQL_FRAGMENT),
            "守卫常量必须字面提到 vfs_entry（守卫子查询的表名）",
        );
    });

    /**
     * T-GC-GUARD-INDEX：守卫子查询走 `idx_vfs_entry_content_hash`，不全表扫。
     *
     * 这条是**性能牙齿**：光断言「触发器带守卫」不覆盖 `vfs_entry.content_hash`
     * 上无索引的形态，而守卫落在热路径删版本链（version-cleanup / purge / 补偿）——
     * 一次删 N 条 revision 就 N 次全表扫 `vfs_entry`。守卫子查询在触发体里是字面 SQL，
     * 拿不到参数，所以这里照抄触发器那段 DELETE 逐字 EXPLAIN：SQLite 的查询规划与
     * 真实执行同源，plan 变了就该红。
     */
    it("T-GC-GUARD-INDEX: DELETE 触发器的守卫子查询走 idx_vfs_entry_content_hash 而非 SCAN vfs_entry", async () => {
        const conn = await openGcTestConnection();
        try {
            // 前置：索引真的建出来了，且形态是部分索引（只收 content_hash 非 NULL 的行）。
            const indexes = await conn.query<{ name: string; sql: string | null }>(
                `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'vfs_entry'`,
            );
            const idx = indexes.find((i) => i.name === VFS_ENTRY_CONTENT_HASH_INDEX_NAME);
            assert.ok(
                idx != null,
                `bootstrap 后 ${VFS_ENTRY_CONTENT_HASH_INDEX_NAME} 应存在（收口点建出；缺了守卫就退化成全表扫）`,
            );
            assert.match(
                String(idx!.sql),
                /WHERE\s+content_hash\s+IS\s+NOT\s+NULL/i,
                "守卫索引必须是部分索引：content_hash 可空，目录条目恒 NULL",
            );

            // 照抄 trg_revision_delete_dec_blob_ref_v2 里的那段 DELETE（hash 换成字面量）。
            const probeHash = "0123456789abcdef0123456789abcdef";
            const plan = await conn.query<{ id: number; parent: number; detail: string }>(
                `EXPLAIN QUERY PLAN
                 DELETE FROM vfs_content_blob
                 WHERE content_hash = '${probeHash}' AND ref_count <= 0
                   AND NOT EXISTS (SELECT 1 FROM vfs_entry WHERE content_hash = '${probeHash}')`,
            );
            const detail = plan.map((row) => String(row.detail)).join(" | ");
            assert.match(
                detail,
                new RegExp(VFS_ENTRY_CONTENT_HASH_INDEX_NAME),
                `守卫子查询必须走 ${VFS_ENTRY_CONTENT_HASH_INDEX_NAME}，实际 plan：${detail}`,
            );
            assert.doesNotMatch(
                detail,
                /SCAN\s+vfs_entry\b/i,
                `守卫子查询不得全表扫 vfs_entry，实际 plan：${detail}`,
            );
        } finally {
            await conn.close();
        }
    });
});

/**
 * 存量库升级路径：user_version 17 → 当前 SCHEMA_BOOT_VERSION。
 *
 * 只断言「bootstrap 后触发器带守卫」是不够的——**快路径**在 bootVersion ≥
 * SCHEMA_BOOT_VERSION 时直接 return，真正决定「老用户能不能被救回来」的是
 * 慢路径里的 DROP + CREATE 组合。每组用独立连接把库压回目标版本形态（v2 触发器
 * 换成**无守卫的旧名**），再跑一次 bootstrap 验三件事：
 * ① v2 存在且带守卫；② 旧名已从 sqlite_master 消失；③ 守卫生效**与**回收两向
 * 都对（既要「不误删」，也要「不漏删」）。
 */
describe("CS-07 存量库升级路径（user_version 17 → SCHEMA_BOOT_VERSION）", () => {
    it("T-GC-UPGRADE-17-18: 旧名无守卫触发器 + v17 库 → bootstrap 后 v2 生效、旧名已 DROP", async () => {
        const conn = await openGcTestConnection();
        try {
            // ── 造「user_version = 17 的存量库」形态 ────────────────────────────
            for (const name of VFS_BLOB_GC_TRIGGER_NAMES_V2) {
                await conn.execute(`DROP TRIGGER IF EXISTS ${name}`);
            }
            // 旧名 DELETE 触发器：**无 vfs_entry 守卫**（这就是 P0 的现场）。
            await conn.execute(
                `CREATE TRIGGER trg_revision_delete_dec_blob_ref
                 AFTER DELETE ON vfs_revision
                 WHEN OLD.content_hash IS NOT NULL
                 BEGIN
                   UPDATE vfs_content_blob SET ref_count = ref_count - 1
                   WHERE content_hash = OLD.content_hash;
                   DELETE FROM vfs_content_blob
                   WHERE content_hash = OLD.content_hash AND ref_count <= 0;
                 END`,
            );
            // 旧名 UPDATE 触发器：同款无守卫 DELETE。
            await conn.execute(
                `CREATE TRIGGER trg_revision_update_transfer_blob_ref
                 AFTER UPDATE OF content_hash ON vfs_revision
                 WHEN OLD.content_hash IS NOT NEW.content_hash
                 BEGIN
                   UPDATE vfs_content_blob SET ref_count = ref_count - 1
                   WHERE content_hash = OLD.content_hash AND OLD.content_hash IS NOT NULL;
                   DELETE FROM vfs_content_blob
                   WHERE content_hash = OLD.content_hash AND ref_count <= 0
                     AND OLD.content_hash IS NOT NULL;
                   UPDATE vfs_content_blob SET ref_count = ref_count + 1
                   WHERE content_hash = NEW.content_hash AND NEW.content_hash IS NOT NULL;
                 END`,
            );
            await conn.execute(`PRAGMA user_version = 17`);

            const beforeTriggers = await conn.query<{ name: string; sql: string }>(
                `SELECT name, sql FROM sqlite_master WHERE type = 'trigger'`,
            );
            assert.ok(
                beforeTriggers.some((t) => t.name === "trg_revision_delete_dec_blob_ref"),
                "前置：旧名触发器必须先造出来",
            );
            assert.equal(
                beforeTriggers.find((t) => t.name === "trg_revision_delete_dec_blob_ref")!.sql.includes(
                    VFS_BLOB_GC_ENTRY_GUARD_SQL_FRAGMENT,
                ),
                false,
                "前置：旧名触发器必须**没有**守卫（否则本用例测不到升级）",
            );

            // ── 升级 ──────────────────────────────────────────────────────────
            await NovelMasterBootstrap.init(conn);

            // ── ① v2 存在且带守卫 / ② 旧名已 DROP / user_version 已 bump ───────
            const after = await conn.query<{ name: string; sql: string }>(
                `SELECT name, sql FROM sqlite_master WHERE type = 'trigger'`,
            );
            for (const name of VFS_BLOB_GC_TRIGGER_NAMES_V2) {
                const found = after.find((t) => t.name === name);
                assert.ok(found != null, `升级后新名触发器应存在：${name}`);
                assert.ok(
                    String(found!.sql).includes(VFS_BLOB_GC_ENTRY_GUARD_SQL_FRAGMENT),
                    `${name} 升级后必须带 vfs_entry 守卫`,
                );
            }
            for (const name of VFS_BLOB_GC_TRIGGER_LEGACY_NAMES) {
                assert.ok(
                    !after.some((t) => t.name === name),
                    `升级后旧名触发器必须已 DROP：${name}`,
                );
            }
            const version = await conn.query<{ user_version: number }>(`PRAGMA user_version`);
            assert.equal(
                Number(version[0]!.user_version),
                SCHEMA_BOOT_VERSION,
                `user_version 应被 bump 到 ${SCHEMA_BOOT_VERSION}`,
            );

            // ── ③ 守卫生效方向：entry 仍引用该 hash ⇒ 删 revision 不得回收 blob ──
            const contentStore = new SqliteVfsContentStore(conn);
            const revisionRepo = new SqliteVfsRevisionRepository(conn, contentStore);
            const guardedHash = await contentStore.put(`upgrade-guard-${isolationSuffix()}`);
            await conn.execute(
                `INSERT INTO vfs_entry (path, parent_path, entry_kind, head_version, content_hash, mtime_ms)
                 VALUES ('/dangling.md', '/', 'file', 1, ?, 0)`,
                [guardedHash],
            );
            await conn.execute(
                `INSERT INTO vfs_entry (path, parent_path, entry_kind, head_version, content_hash, mtime_ms)
                 VALUES ('/holder.md', '/', 'file', 1, ?, 0)`,
                [guardedHash],
            );
            const holderVersion = await revisionRepo.selectMaxVersion() + 1;
            await conn.execute(
                `INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source)
                 VALUES (?, '/holder.md', 'active', 0, ?, 'system')`,
                [holderVersion, guardedHash],
            );
            await conn.execute(`DELETE FROM vfs_revision WHERE version = ?`, [holderVersion]);
            assert.ok(
                await blobExists(conn, guardedHash),
                "升级后守卫必须生效：entry 仍引用该 hash 时 blob 不得被回收",
            );

            // ── ③ 回收方向：entry 已删 ⇒ blob 仍被正常回收（守卫没写太宽）─────
            const freeHash = await contentStore.put(`upgrade-free-${isolationSuffix()}`);
            await conn.execute(
                `INSERT INTO vfs_entry (path, parent_path, entry_kind, head_version, content_hash, mtime_ms)
                 VALUES ('/lonely.md', '/', 'file', 1, ?, 0)`,
                [freeHash],
            );
            const lonelyVersion = await revisionRepo.selectMaxVersion() + 1;
            await conn.execute(
                `INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source)
                 VALUES (?, '/lonely.md', 'active', 0, ?, 'system')`,
                [lonelyVersion, freeHash],
            );
            await conn.execute(`DELETE FROM vfs_entry WHERE path = '/lonely.md'`);
            await conn.execute(`DELETE FROM vfs_revision WHERE version = ?`, [lonelyVersion]);
            assert.ok(
                !(await blobExists(conn, freeHash)),
                "升级后回收方向仍要生效：无 entry 引用时 blob 必须被回收",
            );
        } finally {
            await conn.close();
        }
    });
});

/**
 * 第三条升级路径：**被撤回的 v18 已经把部分库推到 `user_version = 18`**。
 *
 * v18（用量详情弹窗的 `chat_message.tool_use_count`）当日撤回、DDL 全撤，但跑过
 * 它的 feature 分支测试机 / 装过开发版的库 `user_version` 已经是 18。若
 * `SCHEMA_BOOT_VERSION` 停在 18，这批库 `18 >= 18` 走**快路径直接 return**——
 * legacy 无守卫触发器永远不会被 DROP、v2 永远建不出来。文件里那段 v18 注记把它
 * 判成「无害孤儿」，那是对**列**的判断，对**触发器**不成立：触发器缺守卫就是
 * P0 现场（删一条共享 hash 的 revision 就把别的 entry 的 blob 删掉，文件永久不可读）。
 *
 * 前置自证（`SCHEMA_BOOT_VERSION > 18`）是硬门：版本若被改回 18，本用例的前置
 * 根本构造不出来，会退化成 17 用例的同形复制、静默失守。
 */
describe("CS-07 第三条升级路径：被撤回 v18 留下的 user_version = 18 库", () => {
    it("T-GC-UPGRADE-18-RECLAIM: 旧名无守卫触发器 + v18 库 → bootstrap 后 v2 生效、旧名已 DROP", async () => {
        assert.ok(
            SCHEMA_BOOT_VERSION > 18,
            `SCHEMA_BOOT_VERSION 必须 > 18（当前 ${SCHEMA_BOOT_VERSION}）：否则 v18 库走快路径，前置构造不出来`,
        );

        const conn = await openGcTestConnection();
        try {
            // ── 造「user_version = 18 的存量库」形态 ────────────────────────────
            // 只造**旧名**（v2 名一并 DROP），且旧名**没有** vfs_entry 守卫——这就是 P0 现场。
            for (const name of VFS_BLOB_GC_TRIGGER_NAMES_V2) {
                await conn.execute(`DROP TRIGGER IF EXISTS ${name}`);
            }
            await conn.execute(
                `CREATE TRIGGER trg_revision_delete_dec_blob_ref
                 AFTER DELETE ON vfs_revision
                 WHEN OLD.content_hash IS NOT NULL
                 BEGIN
                   UPDATE vfs_content_blob SET ref_count = ref_count - 1
                   WHERE content_hash = OLD.content_hash;
                   DELETE FROM vfs_content_blob
                   WHERE content_hash = OLD.content_hash AND ref_count <= 0;
                 END`,
            );
            // 索引也一并拆掉：v18 形态里它不存在，升级后必须由慢路径收口点幂等建回。
            await conn.execute(`DROP INDEX IF EXISTS ${VFS_ENTRY_CONTENT_HASH_INDEX_NAME}`);
            await conn.execute(`PRAGMA user_version = 18`);

            const before = await conn.query<{ name: string; sql: string | null }>(
                `SELECT name, sql FROM sqlite_master WHERE type = 'trigger'`,
            );
            assert.ok(
                before.some((t) => t.name === "trg_revision_delete_dec_blob_ref"),
                "前置：旧名触发器必须先造出来",
            );
            assert.equal(
                before.find((t) => t.name === "trg_revision_delete_dec_blob_ref")!.sql!.includes(
                    VFS_BLOB_GC_ENTRY_GUARD_SQL_FRAGMENT,
                ),
                false,
                "前置：旧名触发器必须**没有**守卫（否则本用例测不到升级）",
            );

            // ── 升级 ──────────────────────────────────────────────────────────
            await NovelMasterBootstrap.init(conn);

            // ── ① v2 存在且带守卫 / ② 旧名已 DROP / user_version 已 bump ───────
            const after = await conn.query<{ name: string; sql: string | null }>(
                `SELECT name, sql FROM sqlite_master WHERE type = 'trigger'`,
            );
            for (const name of VFS_BLOB_GC_TRIGGER_NAMES_V2) {
                const found = after.find((t) => t.name === name);
                assert.ok(found != null, `升级后新名触发器应存在：${name}`);
                assert.ok(
                    String(found!.sql).includes(VFS_BLOB_GC_ENTRY_GUARD_SQL_FRAGMENT),
                    `${name} 升级后必须带 vfs_entry 守卫`,
                );
            }
            for (const name of VFS_BLOB_GC_TRIGGER_LEGACY_NAMES) {
                assert.ok(
                    !after.some((t) => t.name === name),
                    `升级后旧名触发器必须已 DROP：${name}`,
                );
            }
            const version = await conn.query<{ user_version: number }>(`PRAGMA user_version`);
            assert.equal(
                Number(version[0]!.user_version),
                SCHEMA_BOOT_VERSION,
                `user_version 应被 bump 到 ${SCHEMA_BOOT_VERSION}`,
            );

            // ── ③ 守卫生效方向：entry 仍引用该 hash ⇒ 删 revision 不得回收 blob ──
            const contentStore = new SqliteVfsContentStore(conn);
            const revisionRepo = new SqliteVfsRevisionRepository(conn, contentStore);
            const guardedHash = await contentStore.put(`reclaim-guard-${isolationSuffix()}`);
            await conn.execute(
                `INSERT INTO vfs_entry (path, parent_path, entry_kind, head_version, content_hash, mtime_ms)
                 VALUES ('/dangling.md', '/', 'file', 1, ?, 0)`,
                [guardedHash],
            );
            await conn.execute(
                `INSERT INTO vfs_entry (path, parent_path, entry_kind, head_version, content_hash, mtime_ms)
                 VALUES ('/holder.md', '/', 'file', 1, ?, 0)`,
                [guardedHash],
            );
            const holderVersion = await revisionRepo.selectMaxVersion() + 1;
            await conn.execute(
                `INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source)
                 VALUES (?, '/holder.md', 'active', 0, ?, 'system')`,
                [holderVersion, guardedHash],
            );
            await conn.execute(`DELETE FROM vfs_revision WHERE version = ?`, [holderVersion]);
            assert.ok(
                await blobExists(conn, guardedHash),
                "升级后守卫必须生效：entry 仍引用该 hash 时 blob 不得被回收",
            );

            // ── ④ 守卫索引必须同批补出（v18 形态里没有，靠慢路径收口点幂等建回）──
            const indexes = await conn.query<{ name: string }>(
                `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'vfs_entry'`,
            );
            assert.ok(
                indexes.some((i) => i.name === VFS_ENTRY_CONTENT_HASH_INDEX_NAME),
                `升级后 ${VFS_ENTRY_CONTENT_HASH_INDEX_NAME} 必须存在（守卫子查询否则全表扫）`,
            );
        } finally {
            await conn.close();
        }
    });
});
