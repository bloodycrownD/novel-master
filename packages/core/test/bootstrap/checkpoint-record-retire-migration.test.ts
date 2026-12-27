/**
 * checkpoint-record-retire-v1 迁移：版本号补零、旧快照截断点迁移、表列退役与幂等。
 *
 * @module test/bootstrap/checkpoint-record-retire-migration.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { CheckpointRecordRetireV1 } from "../../src/internal/bootstrap/schema-migrations/checkpoint-record-retire-v1.js";
import { CheckpointRecordSnapshotVersionV1 } from "../../src/internal/bootstrap/schema-migrations/checkpoint-record-snapshot-version-v1.js";
import { ChatMessageCheckpointRecordHashV1 } from "../../src/internal/bootstrap/schema-migrations/chat-message-checkpoint-record-hash-v1.js";
import { ChatMessageInheritCheckpointHashV1 } from "../../src/internal/bootstrap/schema-migrations/chat-message-inherit-checkpoint-hash-v1.js";
import { ChatSessionDropCopyColumnsV1 } from "../../src/internal/bootstrap/schema-migrations/chat-session-drop-copy-columns-v1.js";
import { CheckpointPayload } from "../../src/internal/domain/component/message/checkpoint-payload-codec.js";
import { freshCore } from "../helpers/fresh-core.js";
import { execFiveDomainLegacyDdl } from "./helpers/legacy-db-fixtures.js";

const UUID = "0190a3b2-4c5d-7e6f-8091-a2b3c4d5e6f7";
const PADDED_2 = "00000000000000000002";
const PADDED_10 = "00000000000000000010";

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function tableExists(conn: TdbcConnection, table: string): Promise<boolean> {
    const rows = await conn.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [table]);
    return rows.length > 0;
}

async function columnsOf(conn: TdbcConnection, table: string): Promise<Set<string>> {
    const rows = await conn.query<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`);
    return new Set(rows.map((row) => String(row.name)));
}

async function snapshotSchemaAndData(conn: TdbcConnection): Promise<string> {
    const objects = await conn.query<{ type: string; name: string; sql: string | null }>(
        "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
    );
    const data: Array<[string, unknown]> = [];
    for (const object of objects) {
        if (object.type === "table") {
            data.push([String(object.name), await conn.query(`SELECT * FROM "${String(object.name)}"`)]);
        }
    }
    return JSON.stringify({ objects, data });
}

async function createLegacyChatWithRecords(conn: TdbcConnection): Promise<void> {
    await conn.execute(`
        CREATE TABLE chat_message (
          id TEXT NOT NULL PRIMARY KEY,
          session_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          role TEXT NOT NULL,
          content_json TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          checkpoint_record_hash TEXT NULL
        )
    `);
    await conn.execute(`
        CREATE TABLE checkpoint_record (
          record_hash TEXT PRIMARY KEY,
          payload TEXT NOT NULL
        )
    `);
}

async function insertLegacyMessages(conn: TdbcConnection): Promise<{ numericHash: string; mixedHash: string; emptyHash: string }> {
    const numeric = CheckpointPayload.encode([
        { path: "a.md", version: "2" },
        { path: "b.md", version: "10" },
        { path: "c.md", version: "7" },
    ]);
    const mixed = CheckpointPayload.encode([
        { path: "a.md", version: "99" },
        { path: "b.md", version: UUID },
    ]);
    const empty = CheckpointPayload.encode([]);
    await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES (?, ?)", [numeric.recordHash, numeric.payload]);
    await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES (?, ?)", [mixed.recordHash, mixed.payload]);
    await conn.execute("INSERT INTO checkpoint_record (record_hash, payload) VALUES (?, ?)", [empty.recordHash, empty.payload]);
    const message = async (id: string, seq: number, recordHash: string | null): Promise<void> => {
        await conn.execute(
            `INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms, checkpoint_record_hash)
             VALUES (?, 's1', ?, 'user', '{"blocks":[]}', ?, ?)`,
            [id, seq, seq, recordHash],
        );
    };
    await message("m1", 1, mixed.recordHash);
    await message("m2", 2, numeric.recordHash);
    await message("m3", 3, empty.recordHash);
    await message("m4", 4, null);
    await message("m5", 5, "missing-hash");
    await message("m6", 6, numeric.recordHash);
    return { numericHash: numeric.recordHash, mixedHash: mixed.recordHash, emptyHash: empty.recordHash };
}

async function assertRetiredShape(conn: TdbcConnection): Promise<void> {
    assert.equal(await tableExists(conn, "checkpoint_record"), false, "checkpoint_record 表应已删除");
    const columns = await columnsOf(conn, "chat_message");
    assert.equal(columns.has("checkpoint_record_hash"), false, "chat_message 不应再有 checkpoint_record_hash 列");
    assert.equal(columns.has("snapshot_version"), true, "chat_message 应有 snapshot_version 列");
}

describe("checkpoint-record-retire-v1 迁移", () => {
    it("版本号补零：数值、纯数字文本、UUID 混存后按文本序老版本在前、UUID 在后；head_version 同步；blob ref_count 不变", async () => {
        const conn = await openMemoryConn();
        try {
            freshCore(conn);
            await NovelMasterBootstrap.init(conn);
            for (const hash of ["h-num", "h-text", "h-uuid"]) {
                await conn.execute("INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len, ref_count) VALUES (?, 'zlib', x'00', 1, 0)", [hash]);
            }
            await conn.execute("INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (?, '/workplace/a.md', 'active', 1, 'h-num', 'user')", [2]);
            await conn.execute("INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (?, '/workplace/a.md', 'active', 2, 'h-text', 'user')", ["10"]);
            await conn.execute("INSERT INTO vfs_revision (version, path, status, mtime_ms, content_hash, source) VALUES (?, '/workplace/a.md', 'active', 3, 'h-uuid', 'user')", [UUID]);
            await conn.execute("INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES ('/workplace/a.md', '/workplace', 'file', 'h-text', 10, 1)");
            await conn.execute("INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES ('/workplace/b.md', '/workplace', 'file', NULL, '7', 1)");
            await conn.execute("INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES ('/workplace/c.md', '/workplace', 'file', NULL, ?, 1)", [UUID]);
            const blobsBefore = await conn.query<{ content_hash: string; ref_count: number }>("SELECT content_hash, ref_count FROM vfs_content_blob WHERE content_hash IN ('h-num', 'h-text', 'h-uuid') ORDER BY content_hash");

            await CheckpointRecordRetireV1.up(conn);

            const versions = await conn.query<{ version: string; t: string }>("SELECT version, typeof(version) AS t FROM vfs_revision WHERE path = '/workplace/a.md' ORDER BY version");
            assert.deepEqual(versions.map((row) => String(row.version)), [PADDED_2, PADDED_10, UUID], "补零后老版本（按数值序）排在 UUID 前");
            assert.ok(versions.every((row) => row.t === "text"), "补零后的版本号都是文本");
            const heads = await conn.query<{ path: string; head_version: string; t: string }>("SELECT path, head_version, typeof(head_version) AS t FROM vfs_entry WHERE path IN ('/workplace/a.md', '/workplace/b.md', '/workplace/c.md') ORDER BY path");
            assert.deepEqual(heads.map((row) => [String(row.path), String(row.head_version), String(row.t)]), [
                ["/workplace/a.md", PADDED_10, "text"],
                ["/workplace/b.md", "00000000000000000007", "text"],
                ["/workplace/c.md", UUID, "text"],
            ]);
            const blobsAfter = await conn.query<{ content_hash: string; ref_count: number }>("SELECT content_hash, ref_count FROM vfs_content_blob WHERE content_hash IN ('h-num', 'h-text', 'h-uuid') ORDER BY content_hash");
            assert.deepEqual(blobsAfter, blobsBefore, "补零不触发 blob 引用计数变化");
        } finally {
            await conn.close();
        }
    });

    it("旧快照迁移：消息拿到补零后的最大版本号，空清单得空串，无指针 / 悬空指针保持 NULL", async () => {
        const conn = await openMemoryConn();
        try {
            await createLegacyChatWithRecords(conn);
            const { numericHash } = await insertLegacyMessages(conn);

            await CheckpointRecordRetireV1.up(conn);

            await assertRetiredShape(conn);
            const messages = await conn.query<{ id: string; snapshot_version: string | null }>("SELECT id, snapshot_version FROM chat_message ORDER BY seq");
            assert.deepEqual(messages.map((row) => [String(row.id), row.snapshot_version]), [
                ["m1", UUID],
                ["m2", PADDED_10],
                ["m3", ""],
                ["m4", null],
                ["m5", null],
                ["m6", PADDED_10],
            ]);
            assert.equal(numericHash.length > 0, true);
        } finally {
            await conn.close();
        }
    });

    it("第二遍 up 不改任何数据、不报错", async () => {
        const conn = await openMemoryConn();
        try {
            await createLegacyChatWithRecords(conn);
            await insertLegacyMessages(conn);
            await conn.execute("CREATE TABLE vfs_entry (path TEXT PRIMARY KEY, head_version)");
            await conn.execute("CREATE TABLE vfs_revision (path TEXT NOT NULL, version NOT NULL, PRIMARY KEY (path, version))");
            await conn.execute("INSERT INTO vfs_entry (path, head_version) VALUES ('/workplace/a.md', 3)");
            await conn.execute("INSERT INTO vfs_revision (path, version) VALUES ('/workplace/a.md', 3)");
            await conn.execute("INSERT INTO vfs_revision (path, version) VALUES ('/workplace/a.md', ?)", ["12"]);
            await conn.execute("INSERT INTO vfs_revision (path, version) VALUES ('/workplace/a.md', ?)", [UUID]);

            await CheckpointRecordRetireV1.up(conn);
            const afterFirst = await snapshotSchemaAndData(conn);
            await CheckpointRecordRetireV1.up(conn);
            assert.equal(await snapshotSchemaAndData(conn), afterFirst, "第二遍 up 不改变库内容");
        } finally {
            await conn.close();
        }
    });

    it("全新库与 v1.5.23 五域老库走完整 bootstrap 后都没有 checkpoint_record 表 / checkpoint_record_hash 列，且有 snapshot_version 列", async () => {
        const freshConn = await openMemoryConn();
        try {
            freshCore(freshConn);
            await NovelMasterBootstrap.init(freshConn);
            await assertRetiredShape(freshConn);
        } finally {
            await freshConn.close();
        }

        const legacyConn = await openMemoryConn();
        try {
            await execFiveDomainLegacyDdl(legacyConn);
            freshCore(legacyConn);
            await NovelMasterBootstrap.init(legacyConn);
            await assertRetiredShape(legacyConn);
        } finally {
            await legacyConn.close();
        }
    });

    it("四个旧迁移在 checkpoint_record 表不存在时跳过、不写任何东西", async () => {
        const conn = await openMemoryConn();
        try {
            freshCore(conn);
            await NovelMasterBootstrap.init(conn);
            await conn.execute(`
                CREATE TABLE message_checkpoint (
                  session_id TEXT NOT NULL,
                  message_id TEXT NOT NULL,
                  created_at_ms INTEGER NOT NULL,
                  record_hash TEXT NOT NULL,
                  PRIMARY KEY (session_id, message_id)
                ) WITHOUT ROWID
            `);
            const before = await snapshotSchemaAndData(conn);

            await CheckpointRecordSnapshotVersionV1.up(conn);
            assert.equal(await snapshotSchemaAndData(conn), before, "checkpoint-record-snapshot-version-v1 表不存在时不写任何东西");

            await ChatMessageCheckpointRecordHashV1.up(conn);
            assert.equal(await snapshotSchemaAndData(conn), before, "chat-message-checkpoint-record-hash-v1 表不存在时不补列、不删旧表");

            await ChatMessageInheritCheckpointHashV1.up(conn);
            assert.equal(await snapshotSchemaAndData(conn), before, "chat-message-inherit-checkpoint-hash-v1 表不存在时不写任何东西");

            await ChatSessionDropCopyColumnsV1.up(conn);
            assert.equal(await snapshotSchemaAndData(conn), before, "chat-session-drop-copy-columns-v1 无复制列时不写任何东西");
        } finally {
            await conn.close();
        }
    });
});
