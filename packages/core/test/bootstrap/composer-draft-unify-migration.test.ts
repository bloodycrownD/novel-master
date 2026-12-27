/**
 * composer-draft-unify-v1 迁移：旧 `chat_session.composer_draft_json` 搬进
 * session kkv（composer 域 `draft` 键）、批注补空数组、删旧列、清 `user_vfs_pending`
 * 死域残留、幂等重跑（T-MG1）。
 *
 * @module test/bootstrap/composer-draft-unify-migration.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { NovelMasterBootstrap, SCHEMA_BOOT_VERSION } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { ComposerDraftUnifyV1 } from "../../src/internal/bootstrap/schema-migrations/composer-draft-unify-v1.js";
import { ComposerDraftSchema } from "../../src/api/model/chat/composer-draft.schema.js";
import { freshCore } from "../helpers/fresh-core.js";

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

const columnsOf = async (conn: TdbcConnection, table: string): Promise<Set<string>> =>
    new Set((await conn.query<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)).map((row) => String(row.name)));

const composerDraftRows = async (conn: TdbcConnection, sessionId: string) =>
    await conn.query<{ value: string }>("SELECT value FROM session_kkv_entry WHERE session_id = ? AND domain = 'composer' AND key = 'draft'", [sessionId]);

/** 在已 bootstrap 的库上把旧列加回来并塞三行存量草稿（正常 / 坏 JSON / 全空）。 */
async function seedLegacyDraftRows(conn: TdbcConnection): Promise<{ normal: string; corrupt: string; empty: string }> {
    await conn.execute("ALTER TABLE chat_session ADD COLUMN composer_draft_json TEXT NULL");
    const normal = randomUUID();
    const corrupt = randomUUID();
    const empty = randomUUID();
    const normalJson = JSON.stringify({
        text: "写了一半的正文",
        attachments: [{ name: "/ch.md", source: "attach", type: "text", content: null, path: "/ch.md" }],
        tokenRanges: [{ start: 0, end: 2 }],
    });
    await conn.execute("INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms, composer_draft_json) VALUES (?, 'p1', 'normal', 1, 1, ?)", [normal, normalJson]);
    await conn.execute("INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms, composer_draft_json) VALUES (?, 'p1', 'corrupt', 1, 1, ?)", [corrupt, "{not json"]);
    await conn.execute("INSERT INTO chat_session (id, project_id, title, created_at_ms, updated_at_ms, composer_draft_json) VALUES (?, 'p1', 'empty', 1, 1, ?)", [empty, JSON.stringify({ text: "", attachments: [] })]);
    return { normal, corrupt, empty };
}

const seedPendingRows = async (conn: TdbcConnection): Promise<void> => {
    await conn.execute("INSERT INTO session_kkv_entry (session_id, domain, key, value) VALUES ('s1', 'user_vfs_pending', 'queue', '[]')");
    await conn.execute("INSERT INTO session_kkv_entry (session_id, domain, key, value) VALUES ('s1', 'unrelated', 'k', 'v')");
};

describe("composer-draft-unify-v1 迁移 (T-MG1)", () => {
    it("旧列草稿搬进 session kkv（含 tokenRanges、无 annotates 补 []）、坏 JSON 与全空行跳过、旧列删除", async () => {
        const conn = await openMemoryConn();
        try {
            freshCore(conn);
            await NovelMasterBootstrap.init(conn);
            await seedPendingRows(conn);
            const { normal, corrupt, empty } = await seedLegacyDraftRows(conn);

            await ComposerDraftUnifyV1.up(conn);

            const normalRows = await composerDraftRows(conn, normal);
            assert.equal(normalRows.length, 1, "正常旧草稿搬进 kkv");
            assert.deepEqual(ComposerDraftSchema.parseJson(normalRows[0]!.value), {
                text: "写了一半的正文",
                attachments: [{ name: "/ch.md", source: "attach", type: "text", content: null, path: "/ch.md" }],
                tokenRanges: [{ start: 0, end: 2 }],
                annotates: [],
            }, "正文/附件/区间原样保留，annotates 补空数组");

            assert.equal((await composerDraftRows(conn, corrupt)).length, 0, "坏 JSON 行解析不出内容，不写 kkv");
            assert.equal((await composerDraftRows(conn, empty)).length, 0, "全空草稿序列化为 null，跳过");
            assert.equal((await columnsOf(conn, "chat_session")).has("composer_draft_json"), false, "旧列已删除");
            assert.equal((await conn.query("SELECT * FROM session_kkv_entry WHERE domain = 'user_vfs_pending'")).length, 0, "user_vfs_pending 残留清空");
            assert.equal((await conn.query<{ value: string }>("SELECT value FROM session_kkv_entry WHERE domain = 'unrelated'")).length, 1, "别的域不动");
        } finally {
            await conn.close();
        }
    });

    it("存量库慢路径：user_version 回拨后整库 bootstrap 触发迁移，版本升到 SCHEMA_BOOT_VERSION", async () => {
        const conn = await openMemoryConn();
        try {
            freshCore(conn);
            await NovelMasterBootstrap.init(conn);
            await seedPendingRows(conn);
            const { normal } = await seedLegacyDraftRows(conn);
            await conn.execute("DELETE FROM schema_migrations WHERE id = 'composer-draft-unify-v1'");
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);

            await NovelMasterBootstrap.init(conn);

            assert.equal((await columnsOf(conn, "chat_session")).has("composer_draft_json"), false, "bootstrap 慢路径删掉旧列");
            assert.equal((await composerDraftRows(conn, normal)).length, 1, "旧草稿搬进 kkv");
            const version = (await conn.query<{ user_version: number }>("PRAGMA user_version"))[0]?.user_version;
            assert.equal(version, SCHEMA_BOOT_VERSION);
        } finally {
            await conn.close();
        }
    });

    it("幂等：第二遍 up 与迁移后重复 bootstrap 都不改数据、不报错", async () => {
        const conn = await openMemoryConn();
        try {
            freshCore(conn);
            await NovelMasterBootstrap.init(conn);
            await seedLegacyDraftRows(conn);
            await ComposerDraftUnifyV1.up(conn);

            const draftBefore = await conn.query("SELECT * FROM session_kkv_entry ORDER BY session_id, domain, key");
            const columnsBefore = await columnsOf(conn, "chat_session");
            await ComposerDraftUnifyV1.up(conn);
            assert.deepEqual(await conn.query("SELECT * FROM session_kkv_entry ORDER BY session_id, domain, key"), draftBefore, "第二遍 up 不改 kkv");
            assert.deepEqual(await columnsOf(conn, "chat_session"), columnsBefore, "第二遍 up 不改表结构");

            await NovelMasterBootstrap.init(conn);
            await NovelMasterBootstrap.init(conn);
            assert.deepEqual(await conn.query("SELECT * FROM session_kkv_entry ORDER BY session_id, domain, key"), draftBefore, "重复 bootstrap 不动数据");
        } finally {
            await conn.close();
        }
    });

    it("全新库 bootstrap 直接是目标形态：无 composer_draft_json 列、无 composer 域草稿行", async () => {
        const conn = await openMemoryConn();
        try {
            freshCore(conn);
            await NovelMasterBootstrap.init(conn);
            assert.equal((await columnsOf(conn, "chat_session")).has("composer_draft_json"), false);
            assert.equal((await conn.query("SELECT * FROM session_kkv_entry WHERE domain = 'composer'")).length, 0);
            assert.equal((await conn.query("SELECT * FROM session_kkv_entry WHERE domain = 'user_vfs_pending'")).length, 0);
        } finally {
            await conn.close();
        }
    });
});
