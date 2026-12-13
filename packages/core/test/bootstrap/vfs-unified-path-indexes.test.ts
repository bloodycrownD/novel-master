/**
 * 统一路径三服务索引的 bootstrap 收口点测试（变更点 9 子项 → Step 3，T-LS1a 的落地载体）。
 *
 * idx_vfs_entry_parent / idx_vfs_revision_path / idx_vfs_entry_content_hash 三条
 * 服务索引不进 canonical DDL——老库慢路径 DDL 阶段 parent_path 与 vfs_revision.path
 * 两列尚不存在，建索引会炸整个事务（spec §3.1 落点契约）。落点 = 迁移体重建表后建
 * （Step 11，覆盖存量老库）+ bootstrap align 之后收口点幂等建（本文件锁的这一半：
 * 新装库与内存测试库的索引靠它建出，迁移库收口点语句为 no-op）。三件事：
 *  1. 新装库 bootstrap 后三条索引齐全且形态正确（列集 / 列序 / 部分索引 WHERE 子句）；
 *  2. EXPLAIN 断言消费方谓词真实吃到索引——parent_path 等值列目录走 idx_vfs_entry_parent、
 *     vfs_revision 按 path 查历史走 idx_vfs_revision_path；
 *  3. 三条一起删除后钉回上一代版本，慢路径经收口点把三条一起建回（幂等重建）。
 *
 * @module test/bootstrap/vfs-unified-path-indexes.test
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  SCHEMA_BOOT_VERSION  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";

/** 收口点三条索引的形态契约：名称 → 建出 SQL 必须逐段匹配的正则。 */
const INDEX_CONTRACTS: readonly { readonly name: string; readonly shape: RegExp }[] = [
    { name: "idx_vfs_entry_parent", shape: /^CREATE INDEX idx_vfs_entry_parent ON vfs_entry\(parent_path\)$/ },
    { name: "idx_vfs_revision_path", shape: /^CREATE INDEX idx_vfs_revision_path ON vfs_revision\(path, version\)$/ },
    { name: "idx_vfs_entry_content_hash", shape: /^CREATE INDEX idx_vfs_entry_content_hash ON vfs_entry\(content_hash\) WHERE content_hash IS NOT NULL$/ },
];

async function openInMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function sqliteMasterSql(conn: TdbcConnection, name: string): Promise<string | null> {
    const rows = await conn.query<{ sql: string | null }>(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = '${name}'`);
    return rows[0]?.sql ?? null;
}

/** 造少量树行让查询计划的代价估算倾向索引（无 ANALYZE 统计时小表可能选全表扫描）。 */
async function seedPlanRows(conn: TdbcConnection): Promise<void> {
    // 根行 `/` 与顶层 `/workplace` 已由 bootstrap 种子段建出（变更点 9 / Step 7），直插会撞 UNIQUE(path)；
    // 版本号按全局发号从 MAX(version)+1 续——bootstrap 启动段（general/agent-config seed）已占用前面的号
    const rows = await conn.query<{ max: number }>(`SELECT COALESCE(MAX(version), 0) AS max FROM vfs_revision`);
    let version = rows[0]?.max ?? 0;
    for (let i = 0; i < 50; i++) {
        version += 1;
        const path = `/workplace/f${i}.md`;
        await conn.execute(`INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES ('${path}', '/workplace', 'file', 'h-${i}', ${version}, 1)`);
        await conn.execute(`INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (${version}, '${path}', 'active', 1, 'h-${i}', 'system')`);
    }
}

describe("统一路径三服务索引的 bootstrap 收口点（变更点 9 / T-LS1a）", () => {
    it("新装库 bootstrap 后三条服务索引齐全且形态正确", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);

            for (const contract of INDEX_CONTRACTS) {
                const sql = await sqliteMasterSql(conn, contract.name);
                assert.ok(sql != null, `${contract.name} 应随 bootstrap 收口点建出`);
                assert.match(sql ?? "", contract.shape, `${contract.name} 形态不对：${sql}`);
            }
        } finally {
            await conn.close();
        }
    });

    it("parent_path 等值列目录查询走 idx_vfs_entry_parent", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await seedPlanRows(conn);

            const plan = await conn.query<{ detail: string }>(`EXPLAIN QUERY PLAN SELECT path FROM vfs_entry WHERE parent_path = '/workplace' ORDER BY path`);
            const details = plan.map((r) => String(r.detail)).join("\n");
            assert.match(details, /SEARCH .* USING INDEX idx_vfs_entry_parent \(parent_path=\?\)/, `parent 等值查询应走收口点建出的 idx_vfs_entry_parent（实际计划：\n${details}）`);
        } finally {
            await conn.close();
        }
    });

    it("vfs_revision 按 path 查历史走 idx_vfs_revision_path", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await seedPlanRows(conn);

            const plan = await conn.query<{ detail: string }>(`EXPLAIN QUERY PLAN SELECT version, content_hash FROM vfs_revision WHERE path = '/workplace/f3.md' ORDER BY version`);
            const details = plan.map((r) => String(r.detail)).join("\n");
            assert.match(details, /SEARCH .* USING INDEX idx_vfs_revision_path \(path=\?\)/, `按 path 查历史应走收口点建出的 idx_vfs_revision_path（实际计划：\n${details}）`);
        } finally {
            await conn.close();
        }
    });

    it("三条索引一起删除后钉回上一代，慢路径经收口点幂等建回", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            for (const contract of INDEX_CONTRACTS) {
                await conn.execute(`DROP INDEX IF EXISTS ${contract.name}`);
            }
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);

            await NovelMasterBootstrap.init(conn);

            for (const contract of INDEX_CONTRACTS) {
                const sql = await sqliteMasterSql(conn, contract.name);
                assert.ok(sql != null, `慢路径应经收口点重建 ${contract.name}`);
                assert.match(sql ?? "", contract.shape);
            }
        } finally {
            await conn.close();
        }
    });
});
