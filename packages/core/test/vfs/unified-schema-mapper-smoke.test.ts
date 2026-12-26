/**
 * 统一路径新 schema × 四组新 mapper 的语句级冒烟（Step 2 交付物锁定）。
 *
 * vfs-entry / vfs-revision / message-checkpoint 三组 mapper
 * 全部语句（含 foreach 展开、include 展开、动态片段）在 canonical DDL 建出的新形态表上
 * 各执行一次：语法错误、列名错位、参数序错、XML 转义错误在这一层直接变红——
 * 仓储层消费前先锁语句可执行。工作区规则表的 mapper 已随「规则并入条目」删除，不再在这里冒烟。
 *
 * @module test/vfs/unified-schema-mapper-smoke
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { SqlTemplateParser } from "../../src/internal/infra/sql-template/index.js";
import { VfsEntrySql } from "../../src/internal/generated/sql/vfs/vfs_entry.mapper.generated.js";
import { VfsRevisionSql } from "../../src/internal/generated/sql/vfs/vfs_revision.mapper.generated.js";
import { MessageCheckpointSql } from "../../src/internal/generated/sql/message/message_checkpoint.mapper.generated.js";
import {
    CHAT_SCHEMA_STATEMENTS,
    MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS,
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
    WORKPLACE_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/** §3.1 后继公式：rangeEnd = succ(rootPath + '/')。 */
function rangeEndOf(rootPath: string): string {
    const suffix = rootPath + "/";
    return suffix.slice(0, -1) + String.fromCharCode(suffix.charCodeAt(suffix.length - 1) + 1);
}

async function openDb(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS, ...MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS, ...CHAT_SCHEMA_STATEMENTS, ...WORKPLACE_SCHEMA_STATEMENTS]) {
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
        try {
            assert.equal((await template.query<{ max_version: number | null }>(VfsRevisionSql.queryMaxVersion, {}))[0]?.max_version, null);
            await template.insertMultiValues(VfsRevisionSql.insert, [[1, "/workplace/a.md", "h1", "active", 1, "user"], [2, "/workplace/a.md", null, "deleted", 2, "agent"]]);

            assert.ok((await template.query(VfsRevisionSql.queryByParams, { version: 1 })).length === 1);
            assert.ok((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace/a.md", version: 2 })).length === 1);
            assert.equal((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace/a.md" })).length, 2);
            assert.equal((await template.query<{ max_version: number | null }>(VfsRevisionSql.queryMaxVersion, { rootPath: "/workplace", rangeEnd: rangeEndOf("/workplace") }))[0]?.max_version, 2);

            await template.execute(VfsRevisionSql.deleteByParams, { versions: [2] });
            assert.equal((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace/a.md" })).length, 1);
            await template.execute(VfsRevisionSql.deleteByParams, { rootPath: "/workplace", rangeEnd: rangeEndOf("/workplace") });
            assert.equal((await template.query(VfsRevisionSql.queryByParams, { path: "/workplace/a.md" })).length, 0);
        } finally {
            await conn.close();
        }
    });

    it("message_checkpoint / checkpoint_record 全部语句可执行", async () => {
        const conn = await openDb();
        const template = new TdbcTemplate(conn);
        const parser = new SqlTemplateParser();
        try {
            await conn.execute("INSERT INTO chat_session (id, project_id, created_at_ms, updated_at_ms) VALUES ('s1', 'p1', 1, 1)");
            await conn.execute("INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms) VALUES ('m1', 's1', 1, 'user', '{}', 1)");

            // 语句清单已随锚点查询翻修重生成（旧 findPayloadByHash / hasCheckpoint 一族并入
            // queryRecordsByParams / queryByParams），这里对现存十条语句各执行一次。

            // insertRecordIgnore + queryRecordsByParams（foreach 多 hash）
            await template.execute(MessageCheckpointSql.insertRecordIgnore, { recordHash: "rh1", payload: "1\x1f/a.md" });
            assert.equal((await template.query(MessageCheckpointSql.queryRecordsByParams, { recordHashes: ["rh1", "rhX"] })).length, 1);

            // insertAnchor + queryByParams（动态 where 两形态）+ listAliveRecordHashes + findCheckpointMessageIdAtOrBefore
            await template.execute(MessageCheckpointSql.insertAnchor, { sessionId: "s1", messageId: "m1", createdAtMs: 1, recordHash: "rh1" });
            assert.equal((await template.query(MessageCheckpointSql.queryByParams, { sessionId: "s1" })).length, 1);
            assert.equal((await template.query(MessageCheckpointSql.queryByParams, { sessionId: "s1", messageIds: ["m1"] })).length, 1);
            assert.equal((await template.query(MessageCheckpointSql.listAliveRecordHashes, {})).length, 1);
            assert.equal((await template.query(MessageCheckpointSql.findCheckpointMessageIdAtOrBefore, { sessionId: "s1", maxSeq: 10 })).length, 1);

            // insertBatchAnchors：foreach 动态标签语句是「单条多值 INSERT」：先 parse 渲染占位符组，
            // 再以扁平参数一次 execute（与仓储层同形态）。
            const batchRows = [["s1", "m2", 2, "rh1"], ["s1", "m3", 3, "rh1"]];
            const batchParsed = parser.parse(MessageCheckpointSql.insertBatchAnchors, { rows: batchRows });
            assert.ok(batchParsed.ok);
            await conn.execute(batchParsed.ok ? batchParsed.value.sql : "", batchRows.flat());
            assert.equal((await template.query(MessageCheckpointSql.queryByParams, { sessionId: "s1", messageIds: ["m2", "m3"] })).length, 2);

            // deleteByParams 按消息 id 删；删后锚点面收缩
            await template.execute(MessageCheckpointSql.deleteByParams, { sessionId: "s1", messageIds: ["m2"] });
            assert.equal((await template.query(MessageCheckpointSql.queryByParams, { sessionId: "s1", messageIds: ["m2"] })).length, 0);

            // deleteRecordsNotReferenced：rh1 仍被 m1 / m3 的存活锚点引用，不应被回收
            await template.execute(MessageCheckpointSql.deleteRecordsNotReferenced, {});
            assert.equal((await template.query(MessageCheckpointSql.queryRecordsByParams, { recordHashes: ["rh1"] })).length, 1, "被存活锚点引用的 record 不应被回收");

            // insertDeleteAnchor 单锚点删除 + deleteByParams 整会话删除 → 锚点清空 → 孤儿 record 被回收
            await template.execute(MessageCheckpointSql.insertDeleteAnchor, { sessionId: "s1", messageId: "m1" });
            await template.execute(MessageCheckpointSql.deleteByParams, { sessionId: "s1" });
            await template.execute(MessageCheckpointSql.deleteRecordsNotReferenced, {});
            assert.equal((await template.query(MessageCheckpointSql.queryRecordsByParams, { recordHashes: ["rh1"] })).length, 0, "无锚点引用的 record 应被回收");
            assert.equal((await template.query(MessageCheckpointSql.listAliveRecordHashes, {})).length, 0);
        } finally {
            await conn.close();
        }
    });
});
