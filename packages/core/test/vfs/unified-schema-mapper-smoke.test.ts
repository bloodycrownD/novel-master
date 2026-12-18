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
import { MessageCheckpointSql } from "../../src/internal/generated/sql/message-checkpoint/message_checkpoint.mapper.generated.js";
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
            await template.execute(VfsEntrySql.insertDirectoryEntry, { path: "/", mtimeMs: 1 });
            await template.execute(VfsEntrySql.insertDirectoryEntry, { path: "/workplace", mtimeMs: 1 });
            await template.execute(VfsEntrySql.insertFileEntry, { path: "/workplace/a.md", contentHash: "h1", headVersion: 1, mtimeMs: 2 });
            await template.execute(VfsEntrySql.reviveEntryAtPath, { path: "/workplace/b.md", contentHash: "h2", headVersion: 1, mtimeMs: 2 });

            await conn.batch(VfsEntrySql.batchInsertFileEntriesWithHash, [
                ["/workplace/c1.md", "/workplace/c1.md", "/workplace/c1.md", "/workplace/c1.md", "/workplace/c1.md", "h3", 1, 3, null],
                ["/workplace/c2.md", "/workplace/c2.md", "/workplace/c2.md", "/workplace/c2.md", "/workplace/c2.md", "h4", 1, 3, null],
            ]);
            await conn.batch(VfsEntrySql.batchInsertDirectoryEntries, [["/workplace/tmp", "/workplace/tmp", "/workplace/tmp", "/workplace/tmp", "/workplace/tmp", 4, null]]);

            assert.ok((await template.query(VfsEntrySql.findByPath, { path: "/workplace/a.md" })).length === 1);
            assert.ok((await template.query(VfsEntrySql.findContentHash, { path: "/workplace/a.md" })).length === 1);
            assert.ok((await template.query(VfsEntrySql.selectHeadVersionByPath, { path: "/workplace/a.md" })).length === 1);
            assert.ok((await template.query(VfsEntrySql.findContentHashesByPaths, { paths: ["/workplace/a.md", "/workplace/c1.md"] })).length === 2);
            assert.ok((await template.query(VfsEntrySql.findExistingPaths, { paths: ["/workplace/a.md"] })).length === 1);
            assert.ok((await template.query(VfsEntrySql.listByParent, { parentPath: "/workplace" })).length >= 4);
            const end = rangeEndOf("/workplace");
            assert.ok((await template.query(VfsEntrySql.listSubtree, { rootPath: "/workplace", rangeEnd: end })).length >= 6);
            assert.ok((await template.query(VfsEntrySql.listFileHeadsUnderSubtree, { rootPath: "/workplace", rangeEnd: end })).length >= 4);
            assert.ok((await template.query(VfsEntrySql.listDirectoryPathsUnderSubtree, { rootPath: "/workplace", rangeEnd: end })).length >= 2);
            assert.ok((await template.query(VfsEntrySql.deleteChildProbe, { rootPath: "/workplace", rangeEnd: end })).length === 1);

            await template.execute(VfsEntrySql.updateHead, { path: "/workplace/a.md", contentHash: "h1v2", headVersion: 2, mtimeMs: 9 });
            await template.execute(VfsEntrySql.renamePath, { oldPath: "/workplace/c2.md", newPath: "/workplace/c3.md" });
            await template.execute(VfsEntrySql.renamePrefix, { oldPrefix: "/workplace/tmp", newPrefix: "/workplace/tmp2", rangeEnd: rangeEndOf("/workplace/tmp") });
            assert.ok((await template.query(VfsEntrySql.findByPath, { path: "/workplace/tmp2" })).length === 1);

            await template.execute(VfsEntrySql.deleteExact, { path: "/workplace/c3.md" });
            await template.execute(VfsEntrySql.deleteSubtree, { rootPath: "/workplace/tmp2", rangeEnd: rangeEndOf("/workplace/tmp2") });
            assert.ok((await template.query(VfsEntrySql.findByPath, { path: "/workplace/tmp2" })).length === 0);
        } finally {
            await conn.close();
        }
    });

    it("vfs_revision 全部语句可执行", async () => {
        const conn = await openDb();
        const template = new TdbcTemplate(conn);
        try {
            assert.equal((await template.query<{ max_version: number | null }>(VfsRevisionSql.selectMaxVersion, {}))[0]?.max_version, null);
            await template.execute(VfsRevisionSql.append, { version: 1, path: "/workplace/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "user" });
            await template.execute(VfsRevisionSql.append, { version: 2, path: "/workplace/a.md", contentHash: null, status: "deleted", mtimeMs: 2, source: "agent" });

            assert.ok((await template.query(VfsRevisionSql.findByVersion, { version: 1 })).length === 1);
            assert.ok((await template.query(VfsRevisionSql.findByPathAndVersion, { path: "/workplace/a.md", version: 2 })).length === 1);
            assert.equal((await template.query(VfsRevisionSql.listByPath, { path: "/workplace/a.md" })).length, 2);
            assert.equal((await template.query<{ max_version: number | null }>(VfsRevisionSql.maxVersionUnderPrefix, { rootPath: "/workplace", rangeEnd: rangeEndOf("/workplace") }))[0]?.max_version, 2);

            await template.execute(VfsRevisionSql.deleteByVersions, { versions: [2] });
            assert.equal((await template.query(VfsRevisionSql.listByPath, { path: "/workplace/a.md" })).length, 1);
            await template.execute(VfsRevisionSql.deleteUnderPrefix, { rootPath: "/workplace", rangeEnd: rangeEndOf("/workplace") });
            assert.equal((await template.query(VfsRevisionSql.listByPath, { path: "/workplace/a.md" })).length, 0);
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

            await template.execute(MessageCheckpointSql.insertRecordIgnore, { recordHash: "rh1", payload: "1\x1f/a.md" });
            assert.ok((await template.query(MessageCheckpointSql.findPayloadByHash, { recordHash: "rh1" })).length === 1);
            assert.ok((await template.query(MessageCheckpointSql.findPayloadsByHashes, { hashes: ["rh1", "rhX"] })).length === 1);

            await template.execute(MessageCheckpointSql.insertCheckpointDeleteCheckpoint, { sessionId: "s1", messageId: "m1" });
            await template.execute(MessageCheckpointSql.insertCheckpointInsertCheckpoint, { sessionId: "s1", messageId: "m1", createdAtMs: 1, recordHash: "rh1" });
            assert.ok((await template.query(MessageCheckpointSql.hasCheckpoint, { sessionId: "s1", messageId: "m1" })).length === 1);
            assert.ok((await template.query(MessageCheckpointSql.hasAnyCheckpointForSession, { sessionId: "s1" })).length === 1);
            assert.equal((await template.query<{ n: number }>(MessageCheckpointSql.countCheckpointsForMessages, { sessionId: "s1", ids: ["m1", "m2"] }))[0]?.n, 1);
            assert.ok((await template.query(MessageCheckpointSql.findRecordHashesByMessageIds, { sessionId: "s1", ids: ["m1"] })).length === 1);
            assert.ok((await template.query(MessageCheckpointSql.listAliveRecordHashes, {})).length === 1);

            // foreach 动态标签语句是「单条多值 INSERT」：先 parse 渲染占位符组，再以扁平参数一次 execute（与仓储层 seedCheckpoints 同形态）。
            const seedRows = [["s1", "m2", 2, "rh1"], ["s1", "m3", 3, "rh1"]];
            const seedParsed = parser.parse(MessageCheckpointSql.seedCheckpointsInsertCheckpoints, { rows: seedRows });
            assert.ok(seedParsed.ok);
            await conn.execute(seedParsed.ok ? seedParsed.value.sql : "", seedRows.flat());
            assert.equal((await template.query<{ n: number }>(MessageCheckpointSql.countCheckpointsForMessages, { sessionId: "s1", ids: ["m2", "m3"] }))[0]?.n, 2);

            assert.ok((await template.query(MessageCheckpointSql.findCheckpointMessageIdAtOrBefore, { sessionId: "s1", maxSeq: 10 })).length === 1);
            assert.ok((await template.query(MessageCheckpointSql.findLastCheckpointedMessageId, { sessionId: "s1" })).length === 1);

            await template.execute(MessageCheckpointSql.deleteRecordsNotReferenced, {});
            assert.ok((await template.query(MessageCheckpointSql.findPayloadByHash, { recordHash: "rh1" })).length === 1, "被存活锚点引用的 record 不应被回收");

            await template.execute(MessageCheckpointSql.deleteCheckpointsForMessagesDeleteCheckpoints, { sessionId: "s1", ids: ["m2", "m3"] });
            await template.execute(MessageCheckpointSql.deleteCheckpointsForSessionDeleteCheckpoints, { sessionId: "s1" });
            assert.ok((await template.query(MessageCheckpointSql.listAliveRecordHashes, {})).length === 0);
        } finally {
            await conn.close();
        }
    });
});
