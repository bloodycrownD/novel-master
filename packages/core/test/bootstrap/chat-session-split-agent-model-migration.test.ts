/**
 * `chat-session-split-agent-model-v1` 迁移：老库 `chat_session.agent_config_json` 里的
 * agentId / modelId 搬到独立的 agent_id / model_id 两列，旧列删除，其他列保持完好。
 *
 * @module test/bootstrap/chat-session-split-agent-model-migration
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { SchemaMigrationsTable } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";

const MIGRATION_ID = "chat-session-split-agent-model-v1";

interface LegacySessionRow {
    readonly id: string;
    readonly title: string | null;
    readonly composerDraftJson: string | null;
    readonly parentSessionId: string | null;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
    readonly deletedAtMs: number | null;
    readonly agentConfigJson: string | null;
}

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

/** 把当前表结构退回带 `agent_config_json` 的老形态（没有 agent_id / model_id 两列）。 */
async function downgradeToLegacyShape(conn: TdbcConnection): Promise<void> {
    await conn.execute("ALTER TABLE chat_session DROP COLUMN agent_id");
    await conn.execute("ALTER TABLE chat_session DROP COLUMN model_id");
    await conn.execute("ALTER TABLE chat_session ADD COLUMN agent_config_json TEXT NULL");
}

async function insertLegacyRow(conn: TdbcConnection, row: LegacySessionRow): Promise<void> {
    await conn.execute(
        "INSERT INTO chat_session (id, project_id, title, composer_draft_json, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, agent_config_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [row.id, "project-1", row.title, row.composerDraftJson, row.parentSessionId, row.createdAtMs, row.updatedAtMs, row.deletedAtMs, row.agentConfigJson],
    );
}

describe("chat-session-split-agent-model-v1 迁移", () => {
    it("老库升级后 agentId / modelId 落到独立两列，旧 JSON 列消失，其他列完好", async () => {
        const conn = await openMemoryConn();
        try {
            await NovelMasterBootstrap.init(conn);
            await downgradeToLegacyShape(conn);
            const rows: LegacySessionRow[] = [
                {
                    id: "s-full",
                    title: "完整配置",
                    composerDraftJson: JSON.stringify({ text: "草稿" }),
                    parentSessionId: null,
                    createdAtMs: 100,
                    updatedAtMs: 200,
                    deletedAtMs: null,
                    agentConfigJson: JSON.stringify({ agentId: "agent-a", modelId: "model-a" }),
                },
                {
                    id: "s-agent-only",
                    title: "只有智能体",
                    composerDraftJson: null,
                    parentSessionId: "parent-1",
                    createdAtMs: 101,
                    updatedAtMs: 201,
                    deletedAtMs: null,
                    agentConfigJson: JSON.stringify({ agentId: "agent-b" }),
                },
                {
                    id: "s-model-only",
                    title: "只有模型",
                    composerDraftJson: null,
                    parentSessionId: null,
                    createdAtMs: 102,
                    updatedAtMs: 202,
                    deletedAtMs: null,
                    agentConfigJson: JSON.stringify({ modelId: "model-c" }),
                },
                {
                    id: "s-bad-json",
                    title: "坏 JSON",
                    composerDraftJson: null,
                    parentSessionId: null,
                    createdAtMs: 103,
                    updatedAtMs: 203,
                    deletedAtMs: null,
                    agentConfigJson: "{not valid json",
                },
                {
                    id: "s-null",
                    title: null,
                    composerDraftJson: null,
                    parentSessionId: null,
                    createdAtMs: 104,
                    updatedAtMs: 204,
                    deletedAtMs: 300,
                    agentConfigJson: null,
                },
                {
                    id: "s-empty",
                    title: "空串",
                    composerDraftJson: null,
                    parentSessionId: null,
                    createdAtMs: 105,
                    updatedAtMs: 205,
                    deletedAtMs: null,
                    agentConfigJson: "",
                },
            ];
            for (const row of rows) {
                await insertLegacyRow(conn, row);
            }
            await conn.execute("DELETE FROM schema_migrations WHERE id = ?", [MIGRATION_ID]);
            await conn.execute("PRAGMA user_version = 36");

            await NovelMasterBootstrap.init(conn);

            const applied = await SchemaMigrationsTable.listAppliedIds(conn);
            assert.ok(applied.has(MIGRATION_ID), "迁移在 bootstrap 事务内执行并登记");

            const columns = (await conn.query<{ name: string }>("SELECT name FROM pragma_table_info('chat_session')")).map((column) => column.name);
            assert.ok(columns.includes("agent_id"), "新列 agent_id 存在");
            assert.ok(columns.includes("model_id"), "新列 model_id 存在");
            assert.ok(!columns.includes("agent_config_json"), "旧列 agent_config_json 已删除");

            const migrated = await conn.query<{
                id: string;
                title: string | null;
                composer_draft_json: string | null;
                parent_session_id: string | null;
                created_at_ms: number;
                updated_at_ms: number;
                deleted_at_ms: number | null;
                agent_id: string | null;
                model_id: string | null;
            }>("SELECT id, title, composer_draft_json, parent_session_id, created_at_ms, updated_at_ms, deleted_at_ms, agent_id, model_id FROM chat_session");
            const byId = new Map(migrated.map((row) => [row.id, row]));

            assert.deepEqual(
                { agentId: byId.get("s-full")?.agent_id, modelId: byId.get("s-full")?.model_id },
                { agentId: "agent-a", modelId: "model-a" },
                "完整配置搬到两列",
            );
            assert.deepEqual(
                { agentId: byId.get("s-agent-only")?.agent_id, modelId: byId.get("s-agent-only")?.model_id },
                { agentId: "agent-b", modelId: null },
                "只有 agentId 时 modelId 落 NULL",
            );
            for (const id of ["s-model-only", "s-bad-json", "s-null", "s-empty"]) {
                assert.deepEqual(
                    { agentId: byId.get(id)?.agent_id, modelId: byId.get(id)?.model_id },
                    { agentId: null, modelId: null },
                    `${id} 没有可搬的 agentId，两列都落 NULL`,
                );
            }

            assert.deepEqual(byId.get("s-full"), {
                id: "s-full",
                title: "完整配置",
                composer_draft_json: JSON.stringify({ text: "草稿" }),
                parent_session_id: null,
                created_at_ms: 100,
                updated_at_ms: 200,
                deleted_at_ms: null,
                agent_id: "agent-a",
                model_id: "model-a",
            });
            assert.deepEqual(byId.get("s-agent-only"), {
                id: "s-agent-only",
                title: "只有智能体",
                composer_draft_json: null,
                parent_session_id: "parent-1",
                created_at_ms: 101,
                updated_at_ms: 201,
                deleted_at_ms: null,
                agent_id: "agent-b",
                model_id: null,
            });
            assert.deepEqual(byId.get("s-null"), {
                id: "s-null",
                title: null,
                composer_draft_json: null,
                parent_session_id: null,
                created_at_ms: 104,
                updated_at_ms: 204,
                deleted_at_ms: 300,
                agent_id: null,
                model_id: null,
            });
        } finally {
            await conn.close();
        }
    });
});
