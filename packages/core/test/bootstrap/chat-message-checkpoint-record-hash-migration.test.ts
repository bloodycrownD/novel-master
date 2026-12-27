/**
 * chat-message-checkpoint-record-hash-v1 迁移：老库 `message_checkpoint` 每行的
 * record_hash 写进消息行 `checkpoint_record_hash`，再删掉指针表；消息其他列与
 * `checkpoint_record` 行不受影响。
 *
 * @module test/bootstrap/chat-message-checkpoint-record-hash-migration.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { SCHEMA_BOOT_VERSION } from "../../src/internal/bootstrap/novel-master-bootstrap.js";

const MIGRATION_ID = "chat-message-checkpoint-record-hash-v1";

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function tableExists(conn: TdbcConnection, table: string): Promise<boolean> {
    const rows = await conn.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [table]);
    return rows.length > 0;
}

describe("chat-message-checkpoint-record-hash-v1 迁移", () => {
    it("老库指针表哈希搬进消息行后删表，消息其他列与 checkpoint_record 不变", async () => {
        const conn = await openMemoryConn();
        try {
            await NovelMasterBootstrap.init(conn);
            await conn.execute("ALTER TABLE chat_message DROP COLUMN checkpoint_record_hash");
            await conn.execute(`
                CREATE TABLE message_checkpoint (
                  session_id TEXT NOT NULL,
                  message_id TEXT NOT NULL,
                  created_at_ms INTEGER NOT NULL,
                  record_hash TEXT NOT NULL,
                  PRIMARY KEY (session_id, message_id)
                ) WITHOUT ROWID
            `);
            await conn.execute(
                `INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms, hidden, attachments_json, prompt_tokens, model_name, extra_json)
                 VALUES ('m1', 's1', 1, 'assistant', '{"blocks":[{"type":"text","text":"one"}]}', 11, 1, '[{"name":"/a.md"}]', 42, 'vendor-model', '{"k":"v"}')`,
            );
            await conn.execute(
                `INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms)
                 VALUES ('m2', 's1', 2, 'user', '{"blocks":[{"type":"text","text":"two"}]}', 22)`,
            );
            await conn.execute(
                `INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms)
                 VALUES ('m3', 's1', 3, 'assistant', '{"blocks":[{"type":"text","text":"three"}]}', 33)`,
            );
            await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES ('rh-1', 'payload-1')");
            await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES ('rh-2', 'payload-2')");
            await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES ('rh-orphan', 'payload-orphan')");
            await conn.execute("INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash) VALUES ('s1', 'm1', 100, 'rh-1')");
            await conn.execute("INSERT INTO message_checkpoint (session_id, message_id, created_at_ms, record_hash) VALUES ('s1', 'm3', 300, 'rh-2')");
            await conn.execute("DELETE FROM schema_migrations WHERE id = ?", [MIGRATION_ID]);
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);

            await NovelMasterBootstrap.init(conn);

            assert.equal(await tableExists(conn, "message_checkpoint"), false, "指针表应已删除");
            const columns = await conn.query<{ name: string }>("SELECT name FROM pragma_table_info('chat_message')");
            assert.ok(columns.some((column) => column.name === "checkpoint_record_hash"), "消息行应有 checkpoint_record_hash 列");
            const messages = await conn.query<{
                id: string;
                session_id: string;
                seq: number;
                role: string;
                content_json: string;
                created_at_ms: number;
                hidden: number;
                attachments_json: string | null;
                prompt_tokens: number | null;
                model_name: string | null;
                extra_json: string | null;
                checkpoint_record_hash: string | null;
            }>(
                `SELECT id, session_id, seq, role, content_json, created_at_ms, hidden, attachments_json, prompt_tokens, model_name, extra_json, checkpoint_record_hash
                   FROM chat_message ORDER BY seq`,
            );
            assert.deepEqual(
                messages.map((row) => ({ id: row.id, hash: row.checkpoint_record_hash })),
                [
                    { id: "m1", hash: "rh-1" },
                    { id: "m2", hash: null },
                    { id: "m3", hash: "rh-2" },
                ],
                "每行消息各自带上对应指针哈希，无指针消息保持 NULL",
            );
            assert.deepEqual(
                {
                    sessionId: messages[0]!.session_id,
                    seq: messages[0]!.seq,
                    role: messages[0]!.role,
                    contentJson: messages[0]!.content_json,
                    createdAtMs: messages[0]!.created_at_ms,
                    hidden: messages[0]!.hidden,
                    attachmentsJson: messages[0]!.attachments_json,
                    promptTokens: messages[0]!.prompt_tokens,
                    modelName: messages[0]!.model_name,
                    extraJson: messages[0]!.extra_json,
                },
                {
                    sessionId: "s1",
                    seq: 1,
                    role: "assistant",
                    contentJson: '{"blocks":[{"type":"text","text":"one"}]}',
                    createdAtMs: 11,
                    hidden: 1,
                    attachmentsJson: '[{"name":"/a.md"}]',
                    promptTokens: 42,
                    modelName: "vendor-model",
                    extraJson: '{"k":"v"}',
                },
                "消息其他列原样保留",
            );
            const records = await conn.query<{ record_hash: string; payload: string }>("SELECT record_hash, payload FROM checkpoint_record ORDER BY record_hash");
            assert.deepEqual(records, [
                { record_hash: "rh-1", payload: "payload-1" },
                { record_hash: "rh-2", payload: "payload-2" },
                { record_hash: "rh-orphan", payload: "payload-orphan" },
            ], "checkpoint_record 行不受影响");
        } finally {
            await conn.close();
        }
    });
});
