/**
 * chat-message-inherit-checkpoint-hash-v1 迁移：老消息没有快照指针的，补成同会话里
 * 序号在它之前最近一条带指针消息的指针；连续空位逐层补齐，会话之间不串，
 * 之前没有任何带指针消息的空位保持为空，重复执行结果不变。
 *
 * @module test/bootstrap/chat-message-inherit-checkpoint-hash-migration.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { SCHEMA_MIGRATIONS } from "../../src/internal/bootstrap/schema-migrations/index.js";
import { ChatMessageInheritCheckpointHashV1 } from "../../src/internal/bootstrap/schema-migrations/chat-message-inherit-checkpoint-hash-v1.js";

const MIGRATION_ID = "chat-message-inherit-checkpoint-hash-v1";

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function insertMessage(conn: TdbcConnection, id: string, sessionId: string, seq: number, recordHash: string | null): Promise<void> {
    await conn.execute(
        `INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms, checkpoint_record_hash)
         VALUES (?, ?, ?, 'user', '{"blocks":[{"type":"text","text":"x"}]}', ?, ?)`,
        [id, sessionId, seq, seq, recordHash],
    );
}

async function hashesOfSession(conn: TdbcConnection, sessionId: string): Promise<(string | null)[]> {
    const rows = await conn.query<{ checkpoint_record_hash: string | null }>(
        "SELECT checkpoint_record_hash FROM chat_message WHERE session_id = ? ORDER BY seq",
        [sessionId],
    );
    return rows.map((row) => row.checkpoint_record_hash);
}

describe("chat-message-inherit-checkpoint-hash-v1 迁移", () => {
    it("登记在迁移列表", () => {
        assert.ok(SCHEMA_MIGRATIONS.some((migration) => migration.id === MIGRATION_ID));
    });

    it("连续空位逐层继承，会话之间不串，无前驱的空位保持为空，重复执行结果不变", async () => {
        const conn = await openMemoryConn();
        try {
            await NovelMasterBootstrap.init(conn);
            // 模拟退役前的旧形态：快照表与消息指针列都在（新装库不再建这张表与这一列）。
            await conn.execute("CREATE TABLE checkpoint_record (record_hash TEXT PRIMARY KEY, payload TEXT NOT NULL)");
            await conn.execute("ALTER TABLE chat_message ADD COLUMN checkpoint_record_hash TEXT NULL");
            await insertMessage(conn, "m1", "s1", 1, null);
            await insertMessage(conn, "m2", "s1", 2, "rh-1");
            await insertMessage(conn, "m3", "s1", 3, null);
            await insertMessage(conn, "m4", "s1", 4, null);
            await insertMessage(conn, "m5", "s1", 5, "rh-2");
            await insertMessage(conn, "m6", "s1", 6, null);
            await insertMessage(conn, "n1", "s2", 1, null);
            await insertMessage(conn, "p1", "s3", 1, "rh-3");
            await insertMessage(conn, "p2", "s3", 4, null);

            await ChatMessageInheritCheckpointHashV1.up(conn);

            assert.deepEqual(await hashesOfSession(conn, "s1"), [null, "rh-1", "rh-1", "rh-1", "rh-2", "rh-2"]);
            assert.deepEqual(await hashesOfSession(conn, "s2"), [null]);
            // 序号中间有空洞（p2 的 seq 是 4）也按「之前最近一条」继承。
            assert.deepEqual(await hashesOfSession(conn, "s3"), ["rh-3", "rh-3"]);

            await ChatMessageInheritCheckpointHashV1.up(conn);
            assert.deepEqual(await hashesOfSession(conn, "s1"), [null, "rh-1", "rh-1", "rh-1", "rh-2", "rh-2"]);
        } finally {
            await conn.close();
        }
    });
});
