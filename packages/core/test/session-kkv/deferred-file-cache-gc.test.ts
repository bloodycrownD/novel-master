import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE  } from "@/api/model/session-kkv/session-kkv-domains.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  FileCacheGcTask  } from "../../src/internal/domain/manager/maintenance/file-cache-gc.manager.js";
import {  SqliteSessionKkvRepository  } from "../../src/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  getNovelMasterTestContext, novelMasterTestFixture, purgeSoftDeleted, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 直查 entry 引用行，拿当前 content_hash。 */
async function currentEntryHash(
    conn: TdbcConnection,
    sessionId: string,
    key: string
): Promise<string | null> {
    const rows = await conn.query<{ content_hash: string }>(
        "SELECT content_hash FROM session_file_cache_entry WHERE session_id = ? AND key = ?",
        [sessionId, key]
    );
    return rows.length === 0 ? null : String(rows[0]!.content_hash);
}

/** 直查 blob 表按 hash 的行数。 */
async function blobCountByHash(
    conn: TdbcConnection,
    contentHash: string
): Promise<number> {
    const rows = await conn.query<{ n: number }>(
        "SELECT COUNT(*) AS n FROM session_file_cache_blob WHERE content_hash = ?",
        [contentHash]
    );
    return Number(rows[0]!.n);
}

/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

describe("file_cache 缓存 blob 延期 GC", () => {
    it("T-G1 手工制造孤儿 blob：GC 回收无引用行，被引用 blob 保留", async () => {
        const ctx = getNovelMasterTestContext();
        const conn = ctx.conn;
        const sk = testSessionKkv(conn);
        const s1 = `g1a-${testIsolationSuffix()}`;
        const s2 = `g1b-${testIsolationSuffix()}`;
        const s3 = `g1c-${testIsolationSuffix()}`;
        const key = "full:/gc.md";
        const sharedBody = `g1-shared-${testIsolationSuffix()}`;
        const soloBody = `g1-solo-${testIsolationSuffix()}`;

        unwrap(await sk.set(
            s1,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            key,
            FileCacheCodec.serializeFileCachePayload({ body: sharedBody, mtimeMs: 1 })
        ));
        unwrap(await sk.set(
            s2,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            key,
            FileCacheCodec.serializeFileCachePayload({ body: sharedBody, mtimeMs: 2 })
        ));
        unwrap(await sk.set(
            s3,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            key,
            FileCacheCodec.serializeFileCachePayload({ body: soloBody, mtimeMs: 3 })
        ));
        const sharedHash = await currentEntryHash(conn, s1, key);
        const soloHash = await currentEntryHash(conn, s3, key);

        // 手工删掉 s1 的引用行：shared blob 仍被 s2 引用，不是孤儿
        await conn.execute(
            "DELETE FROM session_file_cache_entry WHERE session_id = ?",
            [s1]
        );
        assert.equal(unwrap(await new SqliteSessionKkvRepository(new TdbcTemplate(conn)).deleteOrphanBlobs()), 0);
        assert.equal(await blobCountByHash(conn, sharedHash!), 1);
        assert.equal(await blobCountByHash(conn, soloHash!), 1);

        // 再删掉 s2 的引用行：shared blob 成孤儿，GC 回收；solo blob 保留
        await conn.execute(
            "DELETE FROM session_file_cache_entry WHERE session_id = ?",
            [s2]
        );
        assert.equal(unwrap(await new SqliteSessionKkvRepository(new TdbcTemplate(conn)).deleteOrphanBlobs()), 1);
        assert.equal(await blobCountByHash(conn, sharedHash!), 0);
        assert.equal(await blobCountByHash(conn, soloHash!), 1);
        // 幂等：重复执行删 0 行
        assert.equal(unwrap(await new SqliteSessionKkvRepository(new TdbcTemplate(conn)).deleteOrphanBlobs()), 0);
    });

    it("T-G2 sessions.delete + purge 真删链路调度 GC 且不影响仍引用同 blob 的其他会话", async () => {
        const ctx = getNovelMasterTestContext();
        const conn = ctx.conn;
        const sk = testSessionKkv(conn);
        const project = unwrap(await ctx.projects.create(`P-g2-${testIsolationSuffix()}`));
        const s1 = unwrap(await ctx.sessions.create(project.id));
        const s2 = unwrap(await ctx.sessions.create(project.id));
        const s3 = unwrap(await ctx.sessions.create(project.id));
        const key = "full:/del.md";
        const sharedBody = `g2-shared-${testIsolationSuffix()}`;
        const soloBody = `g2-solo-${testIsolationSuffix()}`;

        unwrap(await sk.set(
            s1.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            key,
            FileCacheCodec.serializeFileCachePayload({ body: sharedBody, mtimeMs: 1 })
        ));
        unwrap(await sk.set(
            s2.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            key,
            FileCacheCodec.serializeFileCachePayload({ body: sharedBody, mtimeMs: 2 })
        ));
        unwrap(await sk.set(
            s3.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            key,
            FileCacheCodec.serializeFileCachePayload({ body: soloBody, mtimeMs: 3 })
        ));
        const sharedHash = await currentEntryHash(conn, s1.id, key);
        const soloHash = await currentEntryHash(conn, s3.id, key);

        // 删独占 body 的 s3：delete 标记软删，显式跑 purgeDeletedSoft 清引用，独占 blob 由 GC 回收
        unwrap(await ctx.sessions.deleteByParams({ ids: [s3.id] }));
        await purgeSoftDeleted();
        // 直构任务跑 GC：SRC Maintenance 的登记表在夹具进程里没有任务（登记发生在
        // bootstrap 的模块实例里），runOne 会落空拿不到任务。
        await new FileCacheGcTask().run();
        assert.equal(await blobCountByHash(conn, soloHash!), 0);

        // 删共享 body 的 s1：s2 仍引用 shared blob，GC 不得误删，s2 命中不受影响
        unwrap(await ctx.sessions.deleteByParams({ ids: [s1.id] }));
        await purgeSoftDeleted();
        await new FileCacheGcTask().run();
        assert.equal(await currentEntryHash(conn, s1.id, key), null);
        assert.equal(await blobCountByHash(conn, sharedHash!), 1);
        assert.equal(
            unwrap(await sk.get(s2.id, SESSION_KKV_DOMAIN_FILE_CACHE, key)),
            FileCacheCodec.serializeFileCachePayload({ body: sharedBody, mtimeMs: 2 })
        );
    });
});
