import { Result } from "@/api/common/errors/result.js";
import assert from "node:assert/strict";
import {  rmSync, statSync, mkdtempSync  } from "node:fs";
import {  tmpdir  } from "node:os";
import {  join  } from "node:path";
import {  after, before, describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common"
import type { TdbcConnection } from "@novel-master/core/driver/tdbc"
import { DbMaintenance } from "../../src/internal/domain/manager/maintenance/db-maintenance.manager.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  SESSION_KKV_DOMAIN_FILE_CACHE  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import { SqliteDbMaintenanceRepository } from "../../src/internal/domain/repository/db-maintenance/impl/sqlite-db-maintenance.repository.js";
import type { DbMaintenanceService } from "../../src/internal/infra/db-maintenance/index.js";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";

/**
 * T-DM 系列必须用**临时文件库**：`:memory:` 库的 VACUUM 是 no-op、
 * freelist 无意义，无法验证物理空间回收。临时目录经 node:os tmpdir() +
 * mkdtemp 随机后缀生成（严禁硬编码 /tmp——session-copy.perf.ts 硬编码
 * 路径在 Windows 上挂掉的前车之鉴），after 钩子统一清理。
 */

const tmpDir = mkdtempSync(join(tmpdir(), "nm-db-maintenance-"));
const dbPath = join(tmpDir, "maintenance.db");
let conn: TdbcConnection;
let maintenance: DbMaintenanceService;

before(async () => {
    BetterSqlite3Register.register();
    // 文件库 open 形态照 test/helpers/novel-master.ts：URL 与 options 双写
    // filename，Windows 绝对路径塞进 URL 的解析歧义由 options 覆盖兜底。
    conn = await TdbcOpen.open(`tdbc:sqlite:file:${dbPath}`, {
        driver: BETTER_SQLITE3_DRIVER_NAME,
        filename: dbPath,
    });
    // di 测试改道（对象装配方案「测试」节）：先装一代把 conn 绑进 CoreContainer——
    // bootstrap 启动链路（技能种入 / 种子 agent / 启动维护）与 DbMaintenance 的
    // repos 行都经 CoreContainer.get("conn") 取当前连接，与生产「组装根先装 conn
    // 再 init」同序。
    freshCore(conn);
    await NovelMasterBootstrap.init(conn);
    maintenance = new DbMaintenance();
});

after(async () => {
    // 先关连接再删目录：Windows 上文件句柄未释放时 rmSync 会 EBUSY。
    await conn.close();
    rmSync(tmpDir, { recursive: true, force: true });
});

/**
 * 解包 Result：维护服务的读统计与两条维护链路现统一返回 Result（仓储统一返回 Result），
 * 用例只关心成功路径的值，失败直接抛出让用例变红。
 */
function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
    if (!result.ok) {
        throw new Error(`维护服务返回错误：${String(result.error)}`);
    }
    return result.value;
}

/** 直查某会话 entry 引用行的 content_hash 全集。 */
async function entryHashes(sessionId: string): Promise<string[]> {
    const rows = await conn.query<{ content_hash: string }>(
        "SELECT content_hash FROM session_file_cache_entry WHERE session_id = ?",
        [sessionId]
    );
    return rows.map((r) => String(r.content_hash));
}

/** 直查 blob 表总行数。 */
async function blobTotalRows(): Promise<number> {
    const rows = await conn.query<{ n: number }>(
        "SELECT COUNT(*) AS n FROM session_file_cache_blob"
    );
    return Number(rows[0]?.n ?? 0);
}

/**
 * 构造**不可压缩**的确定性正文（线性同余伪随机 ASCII）。
 *
 * @remarks T-DM4 需要真实占用整页：重复字符（"x".repeat(16KB) 之类）经 zlib
 * 后只剩几十字节，删掉几行连一个页都腾不出来，freelist 恒为 0，断言就废了。
 * 同理正文必须逐行不同，否则 content_hash 相同会被去重合并成一行。
 */
function pseudoRandomBody(seed: number, chars: number): string {
    let state = seed >>> 0;
    let out = "";
    for (let i = 0; i < chars; i++) {
        state = (state * 1664525 + 1013904223) >>> 0;
        out += String.fromCharCode(33 + (state % 90));
    }
    return out;
}

/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}


describe("数据库维护（infra/db-maintenance）", () => {
    it("T-DM1 文件库：写入→删除产生 freelist→maintenance 回收（freelist 归零、体积下降、缓存 GC 生效）", async () => {
        const sk = testSessionKkv(conn);
        const bulkSession = "dm1-bulk";
        const keepSession = "dm1-keep";

        // 制造体积：40 个互不相同的大 body（body 唯一才不会被去重合并，
        // 每个 16KB 约占 4 页），另加 1 个 keep 会话的独立 body 验证被引用
        // blob 不被误删。
        const bulkKey = "full:/dm1-bulk.md";
        for (let i = 0; i < 40; i++) {
            const body = `dm1-${String(i).padStart(4, "0")}-` + "x".repeat(16 * 1024);
            await sk.set(
                bulkSession,
                SESSION_KKV_DOMAIN_FILE_CACHE,
                `${bulkKey}:${i}`,
                FileCacheCodec.serializeFileCachePayload({ body, mtimeMs: i })
            );
        }
        await sk.set(
            keepSession,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            "full:/dm1-keep.md",
            FileCacheCodec.serializeFileCachePayload({
                body: "dm1-keep-body",
                mtimeMs: 42,
            })
        );
        assert.equal(await blobTotalRows(), 41);

        // 删除部分数据产生 freelist：先删 bulk 全部 entry 引用行（40 个 blob
        // 成孤儿），再手动直删其中一半孤儿 blob（约 80 页释放进 freelist）；
        // 剩下一半孤儿 blob 留给 maintenance 链路里的缓存 GC 回收。
        const bulkHashes = await entryHashes(bulkSession);
        assert.equal(bulkHashes.length, 40);
        await conn.execute(
            "DELETE FROM session_file_cache_entry WHERE session_id = ?",
            [bulkSession]
        );
        for (const hash of bulkHashes.slice(0, 20)) {
            await conn.execute(
                "DELETE FROM session_file_cache_blob WHERE content_hash = ?",
                [hash]
            );
        }
        assert.equal(await blobTotalRows(), 21);

        // getStorageStats 与 PRAGMA 直读一致，且已产生可回收空间。
        const stats = unwrap(await maintenance.getStorageStats());
        const fl = await conn.query<{ freelist_count: number }>(
            "PRAGMA freelist_count"
        );
        const pc = await conn.query<{ page_count: number }>("PRAGMA page_count");
        const ps = await conn.query<{ page_size: number }>("PRAGMA page_size");
        assert.ok(stats.freelistPages > 0, "删除数据后 freelist 应大于 0");
        assert.equal(stats.freelistPages, Number(fl[0]?.freelist_count ?? -1));
        assert.equal(stats.pageCount, Number(pc[0]?.page_count ?? -1));
        assert.equal(stats.pageSize, Number(ps[0]?.page_size ?? -1));
        // 可回收 = 空闲页字节 + 已软删估算（方案 §5 新口径）；本用例场景无软删
        // 数据，softDeletedBytes 恒为 0，等式退化为原口径。
        assert.equal(stats.reclaimableBytes, stats.freelistPages * stats.pageSize + stats.softDeletedBytes);

        // 库是 WAL 模式：量主库文件前先把 -wal 内容全部落盘并清空，否则
        // 维护前的数据还全在 -wal 里，主库体积没有比较意义。
        await conn.query("PRAGMA wal_checkpoint(TRUNCATE)");
        const fileSizeBefore = statSync(dbPath).size;
        const walSizeBefore = statSync(`${dbPath}-wal`).size;

        const result = unwrap(await maintenance.runDatabaseMaintenance());
        await conn.query("PRAGMA wal_checkpoint(TRUNCATE)");

        // VACUUM 后 freelist 归零（PRAGMA 直读复核），库文件体积严格下降
        //（已前置断言 freelist > 0，VACUUM 归还空闲页后必然缩小，`<` 是安全断言）。
        assert.equal(result.after.freelistPages, 0);
        const flAfter = await conn.query<{ freelist_count: number }>(
            "PRAGMA freelist_count"
        );
        assert.equal(Number(flAfter[0]?.freelist_count ?? -1), 0);
        const fileSizeAfter = statSync(dbPath).size;
        assert.equal(walSizeBefore, 0, "维护前 -wal 已清空");
        assert.ok(
            fileSizeAfter < fileSizeBefore,
            `VACUUM 后文件体积应严格下降：before=${fileSizeBefore} after=${fileSizeAfter}`
        );
        assert.ok(result.reclaimedBytes > 0);

        // 缓存 GC 在维护链路里被调用：剩余 20 个孤儿 blob 全部回收，只剩
        // keep 会话仍被引用的 1 个 blob。
        assert.equal(await blobTotalRows(), 1);
        const keepHashes = await entryHashes(keepSession);
        assert.equal(keepHashes.length, 1);
        assert.equal(
            unwrap(await sk.get(
                keepSession,
                SESSION_KKV_DOMAIN_FILE_CACHE,
                "full:/dm1-keep.md"
            )),
            FileCacheCodec.serializeFileCachePayload({ body: "dm1-keep-body", mtimeMs: 42 })
        );
    });

    it("T-DM2 事务中调用 runDatabaseMaintenance 得到错误而非静默", async () => {
        // 防护面不变：实测 DELETE journal 下事务内 wal_checkpoint 不报错，防护
        // 完全落在 VACUUM 的原生报错上（SQLite 拒绝事务内 VACUUM）。
        //
        // di 测试改道（对象装配方案「测试」节）：维护服务不再接连接（红线
        // 「管理器不碰连接」），「把事务连接喂给维护链路」的旧误用面随构造参数
        // 一起消失；新形态下维护链的 VACUUM 语句经事务视图（repos.execute 回调
        // 发的 tx 取件口）进事务即撞 SQLite 原生拒绝，事务入口把错误原样交还——
        // 断言「事务中调维护的 VACUUM 得到错误而非静默成功」。
        const outcome = await Transactional.execute(async (tx) => {
            await tx.get(SqliteDbMaintenanceRepository).vacuum();
            return Result.ok(null);
        });
        assert.equal(outcome.ok, false, "事务内 VACUUM 必须失败（SQLite 原生拒绝），不得静默成功");
    });

    it("T-DM3 启动维护链路去重：同进程第二次 runStartupOnce 返回 null", async () => {
        // 去重标记是**模块级、进程级**的（不是连接级），与本文件其它用例的
        // 执行顺序解耦：用例内先跑一次让标记落位，再断言第二次短路。
        // T-DM1/T-DM2 走的是 `maintenance.runDatabaseMaintenance` 手动路径，
        // 不碰这个标记，故首个调用必然是真执行。
        const first = unwrap(await new DbMaintenance().runStartupOnce());
        assert.notEqual(first, null, "首个调用应真执行维护链路");

        const second = unwrap(await new DbMaintenance().runStartupOnce());
        assert.equal(second, null, "同进程第二次调用应短路返回 null");
    });

    it("T-DM4 手动「数据清理」不受启动去重标记影响：仍真执行并 VACUUM 回收", async () => {
        // 前置：确保启动去重标记已落位，手动路径必须与它无关。
        unwrap(await new DbMaintenance().runStartupOnce());

        // 制造 freelist：24 份互不相同、且不可压缩的 8KB body（约占 48 页），
        // 写完连 entry 引用行与 blob 行一起删掉。
        const sk = testSessionKkv(conn);
        const session = "dm4-temp";
        for (let i = 0; i < 24; i++) {
            await sk.set(
                session,
                SESSION_KKV_DOMAIN_FILE_CACHE,
                `full:/dm4-${i}.md`,
                FileCacheCodec.serializeFileCachePayload({
                    body: pseudoRandomBody(i + 1, 8 * 1024),
                    mtimeMs: i,
                })
            );
        }
        const hashes = await entryHashes(session);
        assert.equal(hashes.length, 24, "24 份正文互不相同（未被去重合并）");
        await conn.execute(
            "DELETE FROM session_file_cache_entry WHERE session_id = ?",
            [session]
        );
        for (const hash of hashes) {
            await conn.execute(
                "DELETE FROM session_file_cache_blob WHERE content_hash = ?",
                [hash]
            );
        }
        const freelistBefore = Number(
            (
                await conn.query<{ freelist_count: number }>("PRAGMA freelist_count")
            )[0]!.freelist_count
        );
        assert.ok(freelistBefore > 0, "删除数据后 freelist 应大于 0");

        // 去重标记已置，但手动路径照样真执行并把 freelist 清零。
        // 判据在下方：若手动路径被启动去重标记 gate 住，freelistAfter 会停在 >0，下方断言即红。
        const result = unwrap(await maintenance.runDatabaseMaintenance());
        assert.equal(result.after.freelistPages, 0, "VACUUM 后 freelist 归零");
        const freelistAfter = Number(
            (
                await conn.query<{ freelist_count: number }>("PRAGMA freelist_count")
            )[0]!.freelist_count
        );
        assert.equal(freelistAfter, 0, "PRAGMA 直读复核：VACUUM 真跑了");
    });

    it("T-DM5 启动那一次维护链不清已软删数据：runStartupChain 后消息、blob、kkv、软删估算全部原样", async () => {
        // 项目删除/复制整改 §4：删除只做标记，数据留到手动「数据清理」才真删，
        // 启动链不得带上「清理已软删数据」步。runStartupOnce = runStartupChain
        // 加进程级去重（T-DM3 已验），去重闩锁此时已被 T-DM3 置位——这里直接调
        // 真执行体 runStartupChain，与闩锁解耦。
        await conn.execute(
            "INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms, deleted_at_ms) VALUES ('dm5-del', '软删项目', 1, 1, 1000)"
        );
        await conn.execute(
            "INSERT INTO chat_session (id, project_id, created_at_ms, updated_at_ms) VALUES ('dm5-del-s1', 'dm5-del', 1, 1)"
        );
        await conn.execute(
            "INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms) VALUES ('dm5-m1', 'dm5-del-s1', 1, 'user', 'dm5-content', 1)"
        );
        await conn.execute(
            "INSERT INTO session_kkv_entry (session_id, domain, key, value) VALUES ('dm5-del-s1', 'rule_snapshot', 'full:/dm5.md', 'dm5-kkv-value')"
        );
        // 软删会话独占的 file_cache blob 与软删项目子树引用的 vfs blob 各一份。
        await conn.execute(
            "INSERT INTO session_file_cache_blob (content_hash, encoding, bytes, byte_len) VALUES ('hash-dm5-fc', 'zlib', x'00', 111)"
        );
        await conn.execute(
            "INSERT INTO session_file_cache_entry (session_id, key, content_hash, mtime_ms) VALUES ('dm5-del-s1', 'full:/dm5-cache.md', 'hash-dm5-fc', 1)"
        );
        await conn.execute(
            "INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len) VALUES ('hash-dm5-vfs', 'zlib', x'00', 44)"
        );
        await conn.execute(
            "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (900001, '/projects/dm5-del/sessions/dm5-del-s1/messages/0.md', 'active', 1, 'hash-dm5-vfs', 'system')"
        );

        const before = unwrap(await maintenance.getStorageStats());
        // 估算 = 消息正文(11) + 会话键值(13) + file_cache blob(111) + vfs blob(44)。
        assert.equal(before.softDeletedBytes, 11 + 13 + 111 + 44);

        unwrap(await new DbMaintenance().runStartupChain());

        // 数据全部原样：消息 / kkv / 两个 blob（含 entry、revision 引用行）都在。
        const counts = await conn.query<{ n: number }>(
            "SELECT (SELECT COUNT(*) FROM chat_message WHERE id = 'dm5-m1') AS n"
        );
        assert.equal(Number(counts[0]?.n ?? -1), 1, "消息行仍在");
        const kkv = await conn.query<{ n: number }>(
            "SELECT COUNT(*) AS n FROM session_kkv_entry WHERE session_id = 'dm5-del-s1'"
        );
        assert.equal(Number(kkv[0]?.n ?? -1), 1, "会话键值行仍在");
        const blobs = await conn.query<{ n: number }>(
            "SELECT COUNT(*) AS n FROM session_file_cache_blob WHERE content_hash = 'hash-dm5-fc'"
        );
        assert.equal(Number(blobs[0]?.n ?? -1), 1, "file_cache blob 仍在（entry 引用未删，GC 不回收）");
        const vfsBlobs = await conn.query<{ n: number }>(
            "SELECT COUNT(*) AS n FROM vfs_content_blob WHERE content_hash = 'hash-dm5-vfs'"
        );
        assert.equal(Number(vfsBlobs[0]?.n ?? -1), 1, "vfs blob 仍在（revision/entry 未删，触发器不回收）");
        const after = unwrap(await maintenance.getStorageStats());
        assert.equal(after.softDeletedBytes, before.softDeletedBytes, "启动链后软删估算不变（数据未被清理）");
    });

    it("T-DM6 可回收体积包含已软删数据：软删范围独占的 blob 计入、存活范围共享的不计入", async () => {
        // 口径见 resources/sql/mapper/db-maintenance.mapper.xml（softDeleted* 语句族）：blob 独占
        // 判定照清理体删 blob 的同一口径（引用集 = entry/revision 全集，全部引用
        // 行都落软删项目子树才算）；file_cache blob 照 file-cache-gc 的全表引用集。
        const baseline = unwrap(await maintenance.getStorageStats()).softDeletedBytes;
        await conn.execute(
            "INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms, deleted_at_ms) VALUES ('dm6-del', '软删项目', 1, 1, 1000)"
        );
        await conn.execute(
            "INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms) VALUES ('dm6-live', '存活项目', 1, 1)"
        );
        await conn.execute(
            "INSERT INTO chat_session (id, project_id, created_at_ms, updated_at_ms) VALUES ('dm6-del-s1', 'dm6-del', 1, 1)"
        );
        await conn.execute(
            "INSERT INTO chat_session (id, project_id, created_at_ms, updated_at_ms) VALUES ('dm6-live-s1', 'dm6-live', 1, 1)"
        );
        // 软删会话的消息（content_json 计入；raw_json 列已随 legacy 清理退役）与会话键值。
        await conn.execute(
            "INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms) VALUES ('dm6-m1', 'dm6-del-s1', 1, 'user', 'dm6-content', 1)"
        );
        await conn.execute(
            "INSERT INTO session_kkv_entry (session_id, domain, key, value) VALUES ('dm6-del-s1', 'rule_snapshot', 'full:/dm6.md', 'dm6-kkv-value')"
        );
        // blob A 仅软删会话引用（计入）；blob B 软删+存活共享（不计入）；blob C 仅
        // 存活会话引用（不计入）。
        await conn.execute(
            "INSERT INTO session_file_cache_blob (content_hash, encoding, bytes, byte_len) VALUES ('hash-dm6-a', 'zlib', x'00', 111)"
        );
        await conn.execute(
            "INSERT INTO session_file_cache_blob (content_hash, encoding, bytes, byte_len) VALUES ('hash-dm6-b', 'zlib', x'00', 222)"
        );
        await conn.execute(
            "INSERT INTO session_file_cache_blob (content_hash, encoding, bytes, byte_len) VALUES ('hash-dm6-c', 'zlib', x'00', 333)"
        );
        await conn.execute(
            "INSERT INTO session_file_cache_entry (session_id, key, content_hash, mtime_ms) VALUES ('dm6-del-s1', 'full:/a.md', 'hash-dm6-a', 1)"
        );
        await conn.execute(
            "INSERT INTO session_file_cache_entry (session_id, key, content_hash, mtime_ms) VALUES ('dm6-del-s1', 'full:/b.md', 'hash-dm6-b', 1)"
        );
        await conn.execute(
            "INSERT INTO session_file_cache_entry (session_id, key, content_hash, mtime_ms) VALUES ('dm6-live-s1', 'full:/b-live.md', 'hash-dm6-b', 1)"
        );
        await conn.execute(
            "INSERT INTO session_file_cache_entry (session_id, key, content_hash, mtime_ms) VALUES ('dm6-live-s1', 'full:/c.md', 'hash-dm6-c', 1)"
        );
        // vfs blob D 由软删项目子树的 revision 引用（计入）；blob E 由存活项目子树
        // 的 revision 引用（不计入）。
        await conn.execute(
            "INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len) VALUES ('hash-dm6-d', 'zlib', x'00', 44)"
        );
        await conn.execute(
            "INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len) VALUES ('hash-dm6-e', 'zlib', x'00', 55)"
        );
        await conn.execute(
            "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (900002, '/projects/dm6-del/sessions/dm6-del-s1/messages/0.md', 'active', 1, 'hash-dm6-d', 'system')"
        );
        await conn.execute(
            "INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (900003, '/projects/dm6-live/sessions/dm6-live-s1/messages/0.md', 'active', 1, 'hash-dm6-e', 'system')"
        );

        const stats = unwrap(await maintenance.getStorageStats());
        // 计入 = 消息正文(11) + 会话键值(13) + blob A(111) + vfs blob D(44)；
        // blob B/C 与 blob E 被独占判定排除。raw_json 列已退役，正文只计 content_json。
        assert.equal(stats.softDeletedBytes, baseline + 11 + 13 + 111 + 44);
        // reclaimableBytes = 空闲页字节 + 已软删估算（口径见 port 注释）。
        const fl = await conn.query<{ freelist_count: number }>("PRAGMA freelist_count");
        const ps = await conn.query<{ page_size: number }>("PRAGMA page_size");
        assert.equal(
            stats.reclaimableBytes,
            Number(fl[0]?.freelist_count ?? -1) * Number(ps[0]?.page_size ?? -1) + stats.softDeletedBytes
        );
    });
});
