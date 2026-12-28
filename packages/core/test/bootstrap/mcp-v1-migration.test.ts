/**
 * mcp-v1 迁移：旧 KKV（nm-mcp 的 servers / disabledTools）搬进 mcp_server 表并删旧键。
 *
 * @module test/bootstrap/mcp-v1-migration
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { SchemaMigrationsTable } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";
import { McpV1 } from "../../src/internal/bootstrap/schema-migrations/mcp-v1.js";
import { McpServer } from "../../src/api/model/mcp/mcp-server.js";
import { McpServerRepository } from "../../src/internal/domain/repository/mcp/impl/mcp-server.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { KKV_SCHEMA_STATEMENTS, MCP_SCHEMA_STATEMENTS } from "../../src/internal/generated/schema/schema.generated.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function seedLegacyMcpRows(conn: TdbcConnection): Promise<void> {
    for (const sql of KKV_SCHEMA_STATEMENTS) {
        await conn.execute(sql);
    }
    const servers = [
        { id: "zhiyu", description: "智语", enabled: true, transport: { type: "http", url: "https://zhiyu.example.com/mcp" }, timeoutMs: 120000, auth: { type: "none" } },
        // 形态注记：现行 McpConfigParser 的别名表只认 stdio / http（含 streamable-http 系别名），
        // 不再认旧的 sse 类型——种子改用 streamable-http 验证别名归一（落库 transport_type 为 http）。
        { id: "sse-server", description: "", enabled: false, transport: { type: "streamable-http", url: "https://sse.example.com/mcp" }, timeoutMs: 45000, auth: { type: "bearer", secretRef: "mcp/sse-server/bearer" } },
    ];
    const disabledTools = { zhiyu: ["write", "delete"], "sse-server": ["query"] };
    await conn.execute("INSERT INTO kkv_entry (module, key, value) VALUES ('nm-mcp', 'servers', ?)", [JSON.stringify(servers)]);
    await conn.execute("INSERT INTO kkv_entry (module, key, value) VALUES ('nm-mcp', 'disabledTools', ?)", [JSON.stringify(disabledTools)]);
}

async function count(conn: TdbcConnection, sql: string): Promise<number> {
    const rows = await conn.query<{ n: number }>(sql);
    return Number(rows[0]?.n ?? 0);
}

interface McpRow {
    id: string;
    description: string;
    enabled: number;
    transport_type: string;
    url: string;
    auth_type: string;
    secret_ref: string | null;
    config_json: string;
    tools_json: string;
    created_at_ms: number;
    updated_at_ms: number;
}

async function queryMcpRows(conn: TdbcConnection): Promise<McpRow[]> {
    return conn.query<McpRow>("SELECT id, description, enabled, transport_type, url, auth_type, secret_ref, config_json, tools_json, created_at_ms, updated_at_ms FROM mcp_server ORDER BY rowid");
}

describe("mcp-v1 迁移", () => {
    it("有旧数据：搬进 mcp_server（逐字段对上）并删掉两个 KKV 键", async () => {
        const conn = await openMemoryConn();
        try {
            await seedLegacyMcpRows(conn);
            await NovelMasterBootstrap.init(conn);

            const applied = await SchemaMigrationsTable.listAppliedIds(conn);
            assert.ok(applied.has("mcp-v1"), "migration 在 bootstrap 事务内执行并登记");

            const rows = await queryMcpRows(conn);
            assert.deepEqual(rows.map((row) => row.id), ["zhiyu", "sse-server"], "按数组顺序逐行写入");
            const [zhiyu, sse] = rows;
            assert.deepEqual(
                { description: zhiyu!.description, enabled: zhiyu!.enabled, transport_type: zhiyu!.transport_type, url: zhiyu!.url, auth_type: zhiyu!.auth_type, secret_ref: zhiyu!.secret_ref, config_json: zhiyu!.config_json },
                { description: "智语", enabled: 1, transport_type: "http", url: "https://zhiyu.example.com/mcp", auth_type: "none", secret_ref: null, config_json: JSON.stringify({ timeoutMs: 120000 }) },
            );
            assert.deepEqual(JSON.parse(zhiyu!.tools_json), { write: { status: "disabled" }, delete: { status: "disabled" } });
            assert.ok(zhiyu!.created_at_ms > 0);
            assert.equal(zhiyu!.updated_at_ms, zhiyu!.created_at_ms);
            assert.deepEqual(
                { description: sse!.description, enabled: sse!.enabled, transport_type: sse!.transport_type, url: sse!.url, auth_type: sse!.auth_type, secret_ref: sse!.secret_ref, config_json: sse!.config_json },
                { description: "", enabled: 0, transport_type: "http", url: "https://sse.example.com/mcp", auth_type: "bearer", secret_ref: "mcp/sse-server/bearer", config_json: JSON.stringify({ timeoutMs: 45000 }) },
            );
            assert.deepEqual(JSON.parse(sse!.tools_json), { query: { status: "disabled" } });
            assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM kkv_entry WHERE module = 'nm-mcp'"), 0, "两个旧 KKV 键已删");
        } finally {
            await conn.close();
        }
    });

    it("没旧数据：空操作，mcp_server 为空且 migration 仍登记", async () => {
        const conn = await openMemoryConn();
        try {
            await NovelMasterBootstrap.init(conn);
            assert.ok((await SchemaMigrationsTable.listAppliedIds(conn)).has("mcp-v1"));
            assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM mcp_server"), 0);
            assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM kkv_entry WHERE module = 'nm-mcp'"), 0);
            await McpV1.up(conn, {});
            assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM mcp_server"), 0, "迁移体本身在空库上也是 no-op");
        } finally {
            await conn.close();
        }
    });

    it("重跑幂等：删掉登记再跑一次，表里已有行时跳过搬运、不重复", async () => {
        const conn = await openMemoryConn();
        try {
            await seedLegacyMcpRows(conn);
            await NovelMasterBootstrap.init(conn);
            const before = await queryMcpRows(conn);
            await conn.execute("DELETE FROM schema_migrations WHERE id = 'mcp-v1'");
            await NovelMasterBootstrap.init(conn);
            const after = await queryMcpRows(conn);
            assert.deepEqual(after, before, "重跑后行集逐字段不变");
            assert.equal(after.length, 2);
            assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM kkv_entry WHERE module = 'nm-mcp'"), 0);
        } finally {
            await conn.close();
        }
    });

    it("失败整体回滚：写入后删键前抛错，表为空、旧键仍在", async () => {
        const conn = await openMemoryConn();
        try {
            for (const sql of [...KKV_SCHEMA_STATEMENTS, ...MCP_SCHEMA_STATEMENTS]) {
                await conn.execute(sql);
            }
            await seedLegacyMcpRows(conn);
            await assert.rejects(
                () => conn.transaction((tx) => McpV1.up(tx, { onStep: (step) => { if (step === "2") throw new Error("inject-rollback"); } })),
                /inject-rollback/,
            );
            assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM mcp_server"), 0, "已插入的行随事务回滚");
            assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM kkv_entry WHERE module = 'nm-mcp'"), 2, "旧 KKV 键仍在");
        } finally {
            await conn.close();
        }
    });

    it("备份含 mcp_server：backupTableRepository.dump 读出 mcp_server 行", async () => {
        const conn = await openMemoryConn();
        try {
            await NovelMasterBootstrap.init(conn);
            freshCore(conn);
            const repository = new McpServerRepository(new TdbcTemplate(conn));
            unwrap(await repository.insert(new McpServer("backup-mcp", "备份用", true, "http", "https://backup.example.com/mcp", "none", null, { timeoutMs: 120000 })));
            const snapshot = unwrap(await getInternalRow("backupTableRepository").dump(conn));
            assert.equal(snapshot.mcp_server.length, 1);
            assert.equal(snapshot.mcp_server[0]!.id, "backup-mcp");
            assert.equal(snapshot.mcp_server[0]!.transport_type, "http");
            assert.equal(snapshot.mcp_server[0]!.secret_ref, null);
        } finally {
            await conn.close();
        }
    });
});
