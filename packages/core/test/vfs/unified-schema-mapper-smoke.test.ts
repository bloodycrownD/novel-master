/**
 * 统一路径新 schema × 三组 mapper 的语句级冒烟。
 *
 * vfs-entry / vfs-revision / chat-message 三组 mapper 的读写语句（含 foreach 展开、
 * include 展开、动态片段）在 canonical DDL 建出的新形态表上各执行一次：语法错误、
 * 列名错位、参数序错、XML 转义错误在这一层直接变红。
 *
 * @module test/vfs/unified-schema-mapper-smoke
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection, Row } from "../../src/api/driver/tdbc.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsEntrySql } from "../../src/internal/generated/sql/vfs/vfs_entry.mapper.generated.js";
import { VfsRevisionSql } from "../../src/internal/generated/sql/vfs/vfs_revision.mapper.generated.js";
import { ChatMessageSql } from "../../src/internal/generated/sql/message/chat_message.mapper.generated.js";
import {
    CHAT_SCHEMA_STATEMENTS,
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/** §3.1 后继公式：rangeEnd = succ(rootPath + '/')。 */
function rangeEndOf(rootPath: string): string {
    const suffix = rootPath + "/";
    return suffix.slice(0, -1) + String.fromCharCode(suffix.charCodeAt(suffix.length - 1) + 1);
}

async function openDb(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS, ...CHAT_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    return conn;
}

describe("统一路径新 schema × 新 mapper 语句冒烟", () => {
    it("vfs_entry 全部语句可执行", async () => {
        const conn = await openDb();
        const template = new TdbcTemplate(conn);
        try {
            await template.batch(VfsEntrySql.insert, {}, [["/", "/", "/", "/", "/", "directory", null, 0, 1, null]]);
            await template.batch(VfsEntrySql.insert, {}, [["/workplace", "/workplace", "/workplace", "/workplace", "/workplace", "directory", null, 0, 1, null]]);
            await template.batch(VfsEntrySql.insert, {}, [["/workplace/a.md", "/workplace/a.md", "/workplace/a.md", "/workplace/a.md", "/workplace/a.md", "file", "h1", 1, 2, null]]);
            await template.batch(VfsEntrySql.insert, {}, [["/workplace/b.md", "/workplace/b.md", "/workplace/b.md", "/workplace/b.md", "/workplace/b.md", "file", "h2", 1, 2, null]]);

            await conn.batch(VfsEntrySql.insert, [
                ["/workplace/c1.md", "/workplace/c1.md", "/workplace/c1.md", "/workplace/c1.md", "/workplace/c1.md", "file", "h3", 1, 3, null],
                ["/workplace/c2.md", "/workplace/c2.md", "/workplace/c2.md", "/workplace/c2.md", "/workplace/c2.md", "file", "h4", 1, 3, null],
            ]);
            await conn.batch(VfsEntrySql.insert, [["/workplace/tmp", "/workplace/tmp", "/workplace/tmp", "/workplace/tmp", "/workplace/tmp", "directory", null, 0, 4, null]]);

            assert.ok((await template.query(VfsEntrySql.list, { path: "/workplace/a.md" })).length === 1);
            assert.ok((await template.query(VfsEntrySql.list, { paths: ["/workplace/a.md", "/workplace/c1.md"] })).length === 2);
            assert.ok((await template.query(VfsEntrySql.list, { paths: ["/workplace/a.md"] })).length === 1);
            assert.ok((await template.query(VfsEntrySql.list, { parentPath: "/workplace" })).length >= 4);
            const end = rangeEndOf("/workplace");
            const subtreeRows = await template.query<{ path: string; entry_kind: string }>(VfsEntrySql.list, { rootPath: "/workplace", rangeEnd: end });
            assert.ok(subtreeRows.length >= 6);
            assert.ok(subtreeRows.filter((row) => row.entry_kind === "file").length >= 4);
            assert.ok(subtreeRows.filter((row) => row.entry_kind === "directory").length >= 2);

            await template.execute(VfsEntrySql.update, { path: "/workplace/a.md", contentHash: "h1v2", headVersion: 2, mtimeMs: 9 });
            await template.execute(VfsEntrySql.update, { path: "/workplace/c2.md", newPath: "/workplace/c3.md" });
            await template.execute(VfsEntrySql.update, { oldPrefix: "/workplace/tmp", newPrefix: "/workplace/tmp2", rangeEnd: rangeEndOf("/workplace/tmp") });
            assert.ok((await template.query(VfsEntrySql.list, { path: "/workplace/tmp2" })).length === 1);
            await template.execute(VfsEntrySql.updateByPaths, { rowsJson: JSON.stringify([{ path: "/workplace/a.md", version: "3", contentHash: "h1v3", mtimeMs: 10 }]) });

            await template.execute(VfsEntrySql.deleteByParams, { paths: ["/workplace/c3.md"] });
            await template.execute(VfsEntrySql.deleteByParams, { rootPath: "/workplace/tmp2", rangeEnd: rangeEndOf("/workplace/tmp2") });
            assert.ok((await template.query(VfsEntrySql.list, { path: "/workplace/tmp2" })).length === 0);
        } finally {
            await conn.close();
        }
    });

    it("vfs_revision 全部语句可执行", async () => {
        const conn = await openDb();
        const template = new TdbcTemplate(conn);
        const maxVersion = async (rootPath: string): Promise<string | null> => {
            const rows = await template.query<Row>(VfsRevisionSql.queryMaxVersionInRange, { rootPath, rangeEnd: rangeEndOf(rootPath) });
            const value = rows[0] == null ? null : Object.values(rows[0])[0];
            return value == null ? null : String(value);
        };
        try {
            assert.equal(await maxVersion("/workplace"), null);
            await template.insertMultiValues(VfsRevisionSql.insert, [
                ["00000000000000000001", "/workplace/a.md", "h1", "active", 1, "user"],
                ["00000000000000000002", "/workplace/a.md", null, "deleted", 2, "agent"],
            ]);

            assert.ok((await template.query(VfsRevisionSql.queryByParams, { version: "00000000000000000001" })).length === 1);
            assert.ok((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace/a.md", version: "00000000000000000002" })).length === 1);
            assert.equal((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace/a.md" })).length, 2);
            assert.equal((await template.query(VfsRevisionSql.queryLatestByPaths, { paths: ["/workplace/a.md"] })).length, 1);
            assert.equal(await maxVersion("/workplace"), "00000000000000000002");
            assert.equal(await maxVersion("/other"), null);
            await template.execute(VfsRevisionSql.updatePath, { from: "/workplace/a.md", to: "/workplace/b.md" });
            await template.execute(VfsRevisionSql.updatePathByPrefix, { from: "/workplace", to: "/workplace2", rangeEnd: rangeEndOf("/workplace") });
            assert.equal((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace2/b.md" })).length, 2);
            await template.execute(VfsRevisionSql.deleteAfterVersion, { rootPath: "/workplace2", rangeEnd: rangeEndOf("/workplace2"), cutVersion: "00000000000000000001" });
            assert.equal((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace2/b.md" })).length, 1);
            await template.execute(VfsRevisionSql.deleteByParams, { versions: ["00000000000000000002"] });
            assert.equal((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace2/b.md" })).length, 1);
            await template.execute(VfsRevisionSql.deleteByParams, { rootPath: "/workplace2", rangeEnd: rangeEndOf("/workplace2") });
            assert.equal((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace2/b.md" })).length, 0);
        } finally {
            await conn.close();
        }
    });

    it("chat_message 全部语句可执行（含 snapshot_version 与截断上限查询）", async () => {
        const conn = await openDb();
        const template = new TdbcTemplate(conn);
        try {
            await conn.execute("INSERT INTO chat_session (id, project_id, created_at_ms, updated_at_ms) VALUES ('s1', 'p1', 1, 1)");
            await template.execute(ChatMessageSql.insert, {
                id: "m1",
                sessionId: "s1",
                seq: 1,
                role: "user",
                contentJson: '{"blocks":[]}',
                createdAtMs: 1,
                hidden: 0,
                attachmentsJson: null,
                promptTokens: null,
                completionTokens: null,
                totalTokens: null,
                cacheReadTokens: null,
                cacheCreationTokens: null,
                modelName: null,
                firstTokenMs: null,
                durationMs: null,
                extraJson: null,
                snapshotVersion: "00000000000000000010",
            });
            assert.equal((await template.query(ChatMessageSql.queryByParams, { sessionId: "s1" })).length, 1);
            assert.equal((await template.query(ChatMessageSql.queryById, { id: "m1" })).length, 1);
            const last = await template.query<{ seq: number; snapshot_version: string | null }>(ChatMessageSql.queryLastBySession, { sessionId: "s1" });
            assert.equal(last[0]!.snapshot_version, "00000000000000000010");
            assert.deepEqual(await template.query(ChatMessageSql.listSnapshotCeilings, {}), [{ session_id: "s1", project_id: "p1", ceiling: "00000000000000000010" }]);

            await template.execute(ChatMessageSql.updateByParams, { id: "m1", snapshotVersion: "" });
            const cleared = await template.query<{ snapshot_version: string | null }>(ChatMessageSql.queryById, { id: "m1" });
            assert.equal(cleared[0]!.snapshot_version, "");
            assert.deepEqual(await template.query(ChatMessageSql.listSnapshotCeilings, {}), []);

            await template.execute(ChatMessageSql.updateByParams, { id: "m1", snapshotVersion: "00000000000000000011" });
            await template.execute(ChatMessageSql.clearSnapshotVersionsBySession, { sessionId: "s1" });
            const clearedAll = await template.query<{ snapshot_version: string | null }>(ChatMessageSql.queryById, { id: "m1" });
            assert.equal(clearedAll[0]!.snapshot_version, null);
            await template.execute(ChatMessageSql.deleteByParams, { sessionId: "s1" });
            assert.equal((await template.query(ChatMessageSql.queryByParams, { sessionId: "s1" })).length, 0);
        } finally {
            await conn.close();
        }
    });
});
