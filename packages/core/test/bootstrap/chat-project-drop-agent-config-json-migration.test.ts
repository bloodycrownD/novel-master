/**
 * `chat-project-drop-agent-config-json-v1` 迁移：老库的 `chat_project.agent_config_json`
 * 列直接删除，项目行其他列保持完好。
 *
 * @module test/bootstrap/chat-project-drop-agent-config-json-migration
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { SchemaMigrationsTable } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";

const MIGRATION_ID = "chat-project-drop-agent-config-json-v1";

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

describe("chat-project-drop-agent-config-json-v1 迁移", () => {
    it("老库升级后旧列消失，项目行其他列完好", async () => {
        const conn = await openMemoryConn();
        try {
            await NovelMasterBootstrap.init(conn);
            await conn.execute("ALTER TABLE chat_project ADD COLUMN agent_config_json TEXT NULL");
            await conn.execute(
                "INSERT INTO chat_project (id, name, created_at_ms, updated_at_ms, deleted_at_ms, agent_config_json) VALUES (?, ?, ?, ?, ?, ?)",
                ["p-legacy", "旧项目", 100, 200, null, JSON.stringify({ mode: "custom", definition: { name: "旧智能体" } })],
            );
            await conn.execute("DELETE FROM schema_migrations WHERE id = ?", [MIGRATION_ID]);
            await conn.execute("PRAGMA user_version = 37");

            await NovelMasterBootstrap.init(conn);

            const applied = await SchemaMigrationsTable.listAppliedIds(conn);
            assert.ok(applied.has(MIGRATION_ID), "迁移在 bootstrap 事务内执行并登记");

            const columns = (await conn.query<{ name: string }>("SELECT name FROM pragma_table_info('chat_project')")).map((column) => column.name);
            assert.ok(!columns.includes("agent_config_json"), "旧列 agent_config_json 已删除");

            const rows = await conn.query<{
                id: string;
                name: string;
                created_at_ms: number;
                updated_at_ms: number;
                deleted_at_ms: number | null;
            }>("SELECT id, name, created_at_ms, updated_at_ms, deleted_at_ms FROM chat_project");
            assert.deepEqual(rows, [
                {
                    id: "p-legacy",
                    name: "旧项目",
                    created_at_ms: 100,
                    updated_at_ms: 200,
                    deleted_at_ms: null,
                },
            ]);
        } finally {
            await conn.close();
        }
    });
});
