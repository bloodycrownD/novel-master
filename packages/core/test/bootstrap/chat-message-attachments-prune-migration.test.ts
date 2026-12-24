/**
 * chat-message-attachments-prune-v1 迁移：真实 SQLite 上跑真实迁移模块与迁移登记表。
 *
 * @module test/bootstrap/chat-message-attachments-prune-migration.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";

const MIGRATION_ID = "chat-message-attachments-prune-v1";

const LEGAL_ATTACHMENT = { name: "/a.md", source: "user_ops", type: "text", content: null, path: "/a.md", action: "annotate" };

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function insertRow(conn: TdbcConnection, id: string, attachmentsJson: string | null): Promise<void> {
    await conn.execute("INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms, attachments_json) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, "session-1", Number(id.slice(-1)), "user", JSON.stringify({ blocks: [{ type: "text", text: "hi" }] }), 1, attachmentsJson]);
}

async function readAttachments(conn: TdbcConnection): Promise<Record<string, string | null>> {
    const rows = await conn.query<{ id: string; attachments_json: string | null }>("SELECT id, attachments_json FROM chat_message ORDER BY id");
    return Object.fromEntries(rows.map((row) => [row.id, row.attachments_json]));
}

describe("chat-message-attachments-prune-v1 迁移", () => {
    it("非法附件逐条丢弃，坏 JSON 写回 NULL，合规行字节不变", async () => {
        const conn = await openMemoryConn();
        try {
            await NovelMasterBootstrap.init(conn);
            const legalText = JSON.stringify([LEGAL_ATTACHMENT]);
            await insertRow(conn, "row-1", JSON.stringify([LEGAL_ATTACHMENT, { ...LEGAL_ATTACHMENT, name: "/legacy.md", path: "/legacy.md", legacyUnknownKey: "x" }]));
            await insertRow(conn, "row-2", "{not json");
            await insertRow(conn, "row-3", legalText);
            await insertRow(conn, "row-4", "[]");
            await insertRow(conn, "row-5", null);
            await conn.execute("DELETE FROM schema_migrations WHERE id = ?", [MIGRATION_ID]);

            await NovelMasterBootstrap.init(conn);

            assert.deepEqual(await readAttachments(conn), {
                "row-1": legalText,
                "row-2": null,
                "row-3": legalText,
                "row-4": "[]",
                "row-5": null,
            });
        } finally {
            await conn.close();
        }
    });

    it("再跑一遍结果不变（幂等）", async () => {
        const conn = await openMemoryConn();
        try {
            await NovelMasterBootstrap.init(conn);
            await insertRow(conn, "row-1", JSON.stringify([{ bad: true }]));
            await conn.execute("DELETE FROM schema_migrations WHERE id = ?", [MIGRATION_ID]);
            await NovelMasterBootstrap.init(conn);
            const first = await readAttachments(conn);

            await conn.execute("DELETE FROM schema_migrations WHERE id = ?", [MIGRATION_ID]);
            await NovelMasterBootstrap.init(conn);

            assert.deepEqual(await readAttachments(conn), first);
        } finally {
            await conn.close();
        }
    });
});
