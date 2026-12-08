/**
 * 统一路径新 schema × 四组新 mapper 的语句级冒烟（Step 2 交付物锁定）。
 *
 * vfs-entry / vfs-revision / message-checkpoint / workplace-dir|file-rule 五个 mapper
 * 全部语句（含 foreach 展开、include 展开、动态片段）在 canonical DDL 建出的新形态表上
 * 各执行一次：语法错误、列名错位、参数序错、XML 转义错误在这一层直接变红——
 * 仓储层（Step 3/4/5/12）消费前先锁语句可执行。
 *
 * @module test/vfs/unified-schema-mapper-smoke
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/template-helper.js";
import { SqlTemplateParser } from "../../src/internal/infra/sql-template/index.js";
import { VfsEntrySql } from "../../src/internal/generated/sql/vfs/vfs_entry.mapper.generated.js";
import { VfsRevisionSql } from "../../src/internal/generated/sql/vfs/vfs_revision.mapper.generated.js";
import { MessageCheckpointSql } from "../../src/internal/generated/sql/message-checkpoint/message_checkpoint.mapper.generated.js";
import { WorkplaceDirRuleSql } from "../../src/internal/generated/sql/workplace/workplace_dir_rule.mapper.generated.js";
import { WorkplaceFileRuleSql } from "../../src/internal/generated/sql/workplace/workplace_file_rule.mapper.generated.js";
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
        const parser = new SqlTemplateParser();
        try {
            await TdbcTemplate.execute(conn, parser, VfsEntrySql.insertDirectoryEntry, { path: "/", mtimeMs: 1 });
            await TdbcTemplate.execute(conn, parser, VfsEntrySql.insertDirectoryEntry, { path: "/workplace", mtimeMs: 1 });
            await TdbcTemplate.execute(conn, parser, VfsEntrySql.insertFileEntry, { path: "/workplace/a.md", contentHash: "h1", headVersion: 1, mtimeMs: 2 });
            await TdbcTemplate.execute(conn, parser, VfsEntrySql.reviveEntryAtPath, { path: "/workplace/b.md", contentHash: "h2", headVersion: 1, mtimeMs: 2 });

            await conn.batch(VfsEntrySql.batchInsertFileEntriesWithHash, [
                ["/workplace/c1.md", "/workplace/c1.md", "/workplace/c1.md", "/workplace/c1.md", "/workplace/c1.md", "h3", 1, 3],
                ["/workplace/c2.md", "/workplace/c2.md", "/workplace/c2.md", "/workplace/c2.md", "/workplace/c2.md", "h4", 1, 3],
            ]);
            await conn.batch(VfsEntrySql.batchInsertDirectoryEntries, [["/workplace/tmp", "/workplace/tmp", "/workplace/tmp", "/workplace/tmp", "/workplace/tmp", 4]]);

            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.findByPath, { path: "/workplace/a.md" })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.findContentHash, { path: "/workplace/a.md" })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.selectHeadVersionByPath, { path: "/workplace/a.md" })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.findContentHashesByPaths, { paths: ["/workplace/a.md", "/workplace/c1.md"] })).length === 2);
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.findExistingPaths, { paths: ["/workplace/a.md"] })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.listByParent, { parentPath: "/workplace" })).length >= 4);
            const end = rangeEndOf("/workplace");
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.listSubtree, { rootPath: "/workplace", rangeEnd: end })).length >= 6);
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.listFileHeadsUnderSubtree, { rootPath: "/workplace", rangeEnd: end })).length >= 4);
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.listDirectoryPathsUnderSubtree, { rootPath: "/workplace", rangeEnd: end })).length >= 2);
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.deleteChildProbe, { rootPath: "/workplace", rangeEnd: end })).length === 1);

            await TdbcTemplate.execute(conn, parser, VfsEntrySql.updateHead, { path: "/workplace/a.md", contentHash: "h1v2", headVersion: 2, mtimeMs: 9 });
            await TdbcTemplate.execute(conn, parser, VfsEntrySql.renamePath, { oldPath: "/workplace/c2.md", newPath: "/workplace/c3.md" });
            await TdbcTemplate.execute(conn, parser, VfsEntrySql.renamePrefix, { oldPrefix: "/workplace/tmp", newPrefix: "/workplace/tmp2", rangeEnd: rangeEndOf("/workplace/tmp") });
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.findByPath, { path: "/workplace/tmp2" })).length === 1);

            await TdbcTemplate.execute(conn, parser, VfsEntrySql.deleteExact, { path: "/workplace/c3.md" });
            await TdbcTemplate.execute(conn, parser, VfsEntrySql.deleteSubtree, { rootPath: "/workplace/tmp2", rangeEnd: rangeEndOf("/workplace/tmp2") });
            assert.ok((await TdbcTemplate.query(conn, parser, VfsEntrySql.findByPath, { path: "/workplace/tmp2" })).length === 0);
        } finally {
            await conn.close();
        }
    });

    it("vfs_revision 全部语句可执行", async () => {
        const conn = await openDb();
        const parser = new SqlTemplateParser();
        try {
            assert.equal((await TdbcTemplate.query<{ max_version: number | null }>(conn, parser, VfsRevisionSql.selectMaxVersion, {}))[0]?.max_version, null);
            await TdbcTemplate.execute(conn, parser, VfsRevisionSql.append, { version: 1, path: "/workplace/a.md", contentHash: "h1", status: "active", mtimeMs: 1, source: "user" });
            await TdbcTemplate.execute(conn, parser, VfsRevisionSql.append, { version: 2, path: "/workplace/a.md", contentHash: null, status: "deleted", mtimeMs: 2, source: "rollback" });

            assert.ok((await TdbcTemplate.query(conn, parser, VfsRevisionSql.findByVersion, { version: 1 })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, VfsRevisionSql.findByPathAndVersion, { path: "/workplace/a.md", version: 2 })).length === 1);
            assert.equal((await TdbcTemplate.query(conn, parser, VfsRevisionSql.listByPath, { path: "/workplace/a.md" })).length, 2);
            assert.equal((await TdbcTemplate.query<{ max_version: number | null }>(conn, parser, VfsRevisionSql.maxVersionUnderPrefix, { rootPath: "/workplace", rangeEnd: rangeEndOf("/workplace") }))[0]?.max_version, 2);

            await TdbcTemplate.execute(conn, parser, VfsRevisionSql.deleteByVersions, { versions: [2] });
            assert.equal((await TdbcTemplate.query(conn, parser, VfsRevisionSql.listByPath, { path: "/workplace/a.md" })).length, 1);
            await TdbcTemplate.execute(conn, parser, VfsRevisionSql.deleteUnderPrefix, { rootPath: "/workplace", rangeEnd: rangeEndOf("/workplace") });
            assert.equal((await TdbcTemplate.query(conn, parser, VfsRevisionSql.listByPath, { path: "/workplace/a.md" })).length, 0);
        } finally {
            await conn.close();
        }
    });

    it("message_checkpoint / checkpoint_record 全部语句可执行", async () => {
        const conn = await openDb();
        const parser = new SqlTemplateParser();
        try {
            await conn.execute("INSERT INTO chat_session (id, project_id, created_at_ms, updated_at_ms) VALUES ('s1', 'p1', 1, 1)");
            await conn.execute("INSERT INTO chat_message (id, session_id, seq, role, content_json, created_at_ms) VALUES ('m1', 's1', 1, 'user', '{}', 1)");

            await TdbcTemplate.execute(conn, parser, MessageCheckpointSql.insertRecordIgnore, { recordHash: "rh1", payload: "1\x1f/a.md" });
            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.findPayloadByHash, { recordHash: "rh1" })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.findPayloadsByHashes, { hashes: ["rh1", "rhX"] })).length === 1);

            await TdbcTemplate.execute(conn, parser, MessageCheckpointSql.insertCheckpointDeleteCheckpoint, { sessionId: "s1", messageId: "m1" });
            await TdbcTemplate.execute(conn, parser, MessageCheckpointSql.insertCheckpointInsertCheckpoint, { sessionId: "s1", messageId: "m1", createdAtMs: 1, recordHash: "rh1" });
            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.hasCheckpoint, { sessionId: "s1", messageId: "m1" })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.hasAnyCheckpointForSession, { sessionId: "s1" })).length === 1);
            assert.equal((await TdbcTemplate.query<{ n: number }>(conn, parser, MessageCheckpointSql.countCheckpointsForMessages, { sessionId: "s1", ids: ["m1", "m2"] }))[0]?.n, 1);
            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.findRecordHashesByMessageIds, { sessionId: "s1", ids: ["m1"] })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.listAliveRecordHashes, {})).length === 1);

            // foreach 动态标签语句是「单条多值 INSERT」：先 parse 渲染占位符组，再以扁平参数一次 execute（与仓储层 seedCheckpoints 同形态）。
            const seedRows = [["s1", "m2", 2, "rh1"], ["s1", "m3", 3, "rh1"]];
            const seedParsed = parser.parse(MessageCheckpointSql.seedCheckpointsInsertCheckpoints, { rows: seedRows });
            assert.ok(seedParsed.ok);
            await conn.execute(seedParsed.ok ? seedParsed.value.sql : "", seedRows.flat());
            assert.equal((await TdbcTemplate.query<{ n: number }>(conn, parser, MessageCheckpointSql.countCheckpointsForMessages, { sessionId: "s1", ids: ["m2", "m3"] }))[0]?.n, 2);

            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.findCheckpointMessageIdAtOrBefore, { sessionId: "s1", maxSeq: 10 })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.findLastCheckpointedMessageId, { sessionId: "s1" })).length === 1);

            await TdbcTemplate.execute(conn, parser, MessageCheckpointSql.deleteRecordsNotReferenced, {});
            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.findPayloadByHash, { recordHash: "rh1" })).length === 1, "被存活锚点引用的 record 不应被回收");

            await TdbcTemplate.execute(conn, parser, MessageCheckpointSql.deleteCheckpointsForMessagesDeleteCheckpoints, { sessionId: "s1", ids: ["m2", "m3"] });
            await TdbcTemplate.execute(conn, parser, MessageCheckpointSql.deleteCheckpointsForSessionDeleteCheckpoints, { sessionId: "s1" });
            assert.ok((await TdbcTemplate.query(conn, parser, MessageCheckpointSql.listAliveRecordHashes, {})).length === 0);
        } finally {
            await conn.close();
        }
    });

    it("workplace_dir_rule / workplace_file_rule 全部语句可执行", async () => {
        const conn = await openDb();
        const parser = new SqlTemplateParser();
        try {
            await TdbcTemplate.execute(conn, parser, WorkplaceDirRuleSql.upsertDirRule, { dirPath: "/workplace", ruleEnabled: 1, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 1000, fillPolicy: "header" });
            await conn.batch(WorkplaceDirRuleSql.batchUpsertDirRules, [["/workplace/卷一", 1, "name", "asc", 0, 1000, "header"]]);
            assert.ok((await TdbcTemplate.query(conn, parser, WorkplaceDirRuleSql.findDirRule, { dirPath: "/workplace" })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, WorkplaceDirRuleSql.listDirRulesUnderPrefix, { rootPath: "/workplace", rangeEnd: rangeEndOf("/workplace") })).length === 2);
            await TdbcTemplate.execute(conn, parser, WorkplaceDirRuleSql.renameRulesUnderPrefix, { oldBase: "/workplace/卷一", newBase: "/workplace/卷二", rangeEnd: rangeEndOf("/workplace/卷一") });
            assert.ok((await TdbcTemplate.query(conn, parser, WorkplaceDirRuleSql.findDirRule, { dirPath: "/workplace/卷二" })).length === 1);
            await TdbcTemplate.execute(conn, parser, WorkplaceDirRuleSql.deleteRulesUnderPrefix, { rootPath: "/workplace/卷二", rangeEnd: rangeEndOf("/workplace/卷二") });
            assert.ok((await TdbcTemplate.query(conn, parser, WorkplaceDirRuleSql.findDirRule, { dirPath: "/workplace/卷二" })).length === 0);

            await TdbcTemplate.execute(conn, parser, WorkplaceFileRuleSql.upsertFileRule, { path: "/workplace/a.md", inclusionMode: "auto" });
            await conn.batch(WorkplaceFileRuleSql.batchUpsertFileRules, [["/workplace/b.md", "show"]]);
            assert.ok((await TdbcTemplate.query(conn, parser, WorkplaceFileRuleSql.findFileRule, { path: "/workplace/a.md" })).length === 1);
            assert.ok((await TdbcTemplate.query(conn, parser, WorkplaceFileRuleSql.listFileRulesUnderPrefix, { rootPath: "/workplace", rangeEnd: rangeEndOf("/workplace") })).length === 2);
            await TdbcTemplate.execute(conn, parser, WorkplaceFileRuleSql.renameRulesUnderPrefix, { oldBase: "/workplace/a.md", newBase: "/workplace/c.md", rangeEnd: rangeEndOf("/workplace/a.md") });
            assert.ok((await TdbcTemplate.query(conn, parser, WorkplaceFileRuleSql.findFileRule, { path: "/workplace/c.md" })).length === 1);
            await TdbcTemplate.execute(conn, parser, WorkplaceFileRuleSql.deleteRulesUnderPrefix, { rootPath: "/workplace", rangeEnd: rangeEndOf("/workplace") });
            assert.ok((await TdbcTemplate.query(conn, parser, WorkplaceFileRuleSql.findFileRule, { path: "/workplace/c.md" })).length === 0);
        } finally {
            await conn.close();
        }
    });
});
