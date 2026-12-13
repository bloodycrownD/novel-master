/**
 * `idx_vfs_entry_content_hash` schema 升级测试（W1-P0）。
 *
 * 校验 content_hash 索引在三种场景下的行为（照 vfs-content-pack-schema.test.ts
 * 的索引断言手法）。该索引不进 canonical DDL（vfs-unified-path-rework 落点契约：
 * 老库慢路径 DDL 阶段新列尚不存在会炸），随 blob 触发器守卫依赖并入 align 后
 * 收口点的三条幂等索引（变更点 9）：
 *  1. 新建库 bootstrap 后由 align 后收口点建出；
 *  2. 已升版库删索引后钉回上一代版本，bootstrap 走慢路径由收口点重建；
 *  3. 已升版库再 bootstrap 走快路径，不经过收口点（删索引后不重建——快路径
 *     缺索引只影响查询性能、不影响正确性，spec S-9 已登记为可接受）。
 *
 * 另附查询计划断言：blob 触发器守卫同款谓词的 `NOT EXISTS (vfs_entry.content_hash)`
 * 反查命中该索引（索引与用途绑定，防「建了但谓词不走」的静默失效）。
 *
 * @module test/bootstrap/vfs-entry-content-hash-index.test
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  BASELINE_MIGRATION_IDS, SCHEMA_BOOT_VERSION  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  ErrorMessage  } from "../../src/api/common/i18n/error-message.js";
import {  SchemaMigrationsTable  } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";
import {  execLegacyVfsEntryTable  } from "./helpers/legacy-db-fixtures.js";

const INDEX_NAME = "idx_vfs_entry_content_hash";

/** 迁移后断言形态：错误经 userMessageOf 解析出 `error.infra.baseline_too_old`（文案在 core catalog）。 */
function resolvesBaselineTooOld(error: unknown): boolean {
    const descriptor = ErrorMessage.userOf(error);
    return descriptor != null && descriptor.key === "error.infra.baseline_too_old";
}

async function openInMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open("tdbc:sqlite:file::memory:", {
        driver: BETTER_SQLITE3_DRIVER_NAME,
        filename: ":memory:",
    });
}

async function sqliteMasterSql(
    conn: TdbcConnection,
    type: "table" | "index",
    name: string
): Promise<string | null> {
    const rows = await conn.query<{ sql: string | null }>(
        `SELECT sql FROM sqlite_master WHERE type = '${type}' AND name = '${name}'`
    );
    return rows[0]?.sql ?? null;
}

async function indexExists(conn: TdbcConnection): Promise<boolean> {
    return (await sqliteMasterSql(conn, "index", INDEX_NAME)) != null;
}

async function readUserVersion(conn: TdbcConnection): Promise<number> {
    const rows = await conn.query<{ user_version: number }>(
        "PRAGMA user_version"
    );
    return Number(rows[0]?.user_version ?? 0);
}

describe("idx_vfs_entry_content_hash schema 升级（W1-P0）", () => {
    it("新建库 bootstrap 后由 align 后收口点建出 content_hash 索引", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);

            const indexSql = await sqliteMasterSql(conn, "index", INDEX_NAME);
            assert.ok(indexSql != null, `${INDEX_NAME} 索引应随 bootstrap 收口点建出`);
            // 索引列锁定为 vfs_entry(content_hash)（防建错表/错列）。
            assert.match(indexSql ?? "", /ON\s+vfs_entry\s*\(\s*content_hash\s*\)/i);
            assert.equal(await readUserVersion(conn), SCHEMA_BOOT_VERSION);
        } finally {
            await conn.close();
        }
    });

    it("已升版库删索引后钉回上一代，bootstrap 慢路径经收口点重建索引并升版", async () => {
        const conn = await openInMemoryConnection();
        try {
            // 模拟「已升版到上一代」的老库：完整 bootstrap 后删索引、把
            // user_version 钉回 SCHEMA_BOOT_VERSION - 1，下次 bootstrap 走慢路径。
            await NovelMasterBootstrap.init(conn);
            await conn.execute(`DROP INDEX IF EXISTS ${INDEX_NAME}`);
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);
            assert.equal(await indexExists(conn), false);

            await NovelMasterBootstrap.init(conn);

            assert.equal(
                await indexExists(conn),
                true,
                "慢路径应经 align 后收口点重建 content_hash 索引"
            );
            assert.equal(await readUserVersion(conn), SCHEMA_BOOT_VERSION);
        } finally {
            await conn.close();
        }
    });

    it("已升版库再 bootstrap 走快路径，DDL 不重跑（删索引后不重建）", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            // 版本保持 SCHEMA_BOOT_VERSION 不动，仅删索引——再 bootstrap 走快路径
            // 跳过全部 DDL，索引不应被重建（快路径「不建」的直证；真实库里该形态
            // 只会来自外部改动，快路径的合同就是信任 user_version；分支内测试机
            // 已落 v18 的库同此形态，不补建是已登记的可接受限制）。
            await conn.execute(`DROP INDEX IF EXISTS ${INDEX_NAME}`);
            assert.equal(await readUserVersion(conn), SCHEMA_BOOT_VERSION);

            await NovelMasterBootstrap.init(conn);

            assert.equal(
                await indexExists(conn),
                false,
                "快路径不应重跑 DDL 建 content_hash 索引"
            );
            assert.equal(await readUserVersion(conn), SCHEMA_BOOT_VERSION);
        } finally {
            await conn.close();
        }
    });

    it("blob 触发器守卫同款的 head 引用反查命中 content_hash 索引", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);

            // blob 触发器 DELETE/UPDATE 守卫子查询同款谓词（NOT EXISTS 反查
            // vfs_entry.content_hash；全局发号新表按 version 寻址，无 entry_id 列）。
            const plan = await conn.query<{ detail: string }>(
                `EXPLAIN QUERY PLAN
         SELECT r.version, r.content_hash, b.byte_len
         FROM vfs_revision r
         JOIN vfs_content_blob b ON b.content_hash = r.content_hash
         WHERE r.status = 'active'
           AND r.content_hash IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM vfs_entry e WHERE e.content_hash = r.content_hash)
         ORDER BY r.version`
            );
            const details = plan.map((row) => String(row.detail)).join("\n");
            assert.match(
                details,
                new RegExp(INDEX_NAME),
                `守卫谓词应命中 ${INDEX_NAME}（实际计划：\n${details}）`
            );
        } finally {
            await conn.close();
        }
    });

    it("legacy vfs_entry（path 主键、无 content_hash 列）仍先给基线升级提示，不炸索引 DDL", async () => {
        const conn = await openInMemoryConnection();
        try {
            // pre-v1.4.27 形态：vfs_entry 以 path 为主键、无 content_hash 列。
            // 索引 DDL 若先于基线检查执行会以「no such column: content_hash」炸掉，
            // 顶掉本应给出的升级提示——本用例锁定「基线检查先于 DDL」的顺序。
            await execLegacyVfsEntryTable(conn);

            await assert.rejects(
                () => NovelMasterBootstrap.init(conn),
                (error: unknown) => resolvesBaselineTooOld(error),
                "legacy vfs_entry 应由基线检查拦下并给出升级提示"
            );
        } finally {
            await conn.close();
        }
    });

    it("legacy vfs_entry + 已登记 baseline id（v1.3.10~v1.4.06 形态）同样给升级提示", async () => {
        // 补齐本文件此前漏掉的部分登记形态：v1.3.10 起 saved-model-identity-v1
        // 就已登记，而 content_hash 列要 v1.4.07 才有。BASELINE_MIGRATION_IDS.some()
        // 必然命中并提前 return，随后慢路径 DDL 的
        // `CREATE INDEX ... ON vfs_entry(content_hash)` 裸炸「no such column」。
        // 本用例锁定 hasVfsEntryWithoutContentHash 在 hasBaseline 短路之前判定。
        const conn = await openInMemoryConnection();
        try {
            await execLegacyVfsEntryTable(conn);
            await SchemaMigrationsTable.ensure(conn);
            const baselineId = BASELINE_MIGRATION_IDS[0]!;
            await conn.execute(
                `INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)`,
                [baselineId, 1]
            );

            await assert.rejects(
                () => NovelMasterBootstrap.init(conn),
                (error: unknown) => resolvesBaselineTooOld(error),
                "已登记 baseline id 的 legacy vfs_entry 库也应给出升级提示（而非 no such column）"
            );
        } finally {
            await conn.close();
        }
    });
});
