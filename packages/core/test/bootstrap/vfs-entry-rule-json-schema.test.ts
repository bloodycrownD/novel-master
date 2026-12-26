/**
 * vfs_entry.rule_json 列（工作区规则并进条目行）：新建库由 DDL 直接建出；老库（无该列、
 * user_version 落后一代）bootstrap 后由列对齐补列，并把两张旧规则表按路径回填进条目行——
 * 只回填「条目存在且种类相符」的行，孤儿规则（路径不存在 / 种类不符）丢弃；重跑（重入）幂等，
 * 且不覆盖已经写了的 rule_json。
 *
 * @module test/bootstrap/vfs-entry-rule-json-schema
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
// Result 与仓储同血缘：updateByPath 的返回值断言（deepEqual 整个 Either）要求两侧是同一个
// Ok 类——包侧 @novel-master/core/common 的 Result 与 src/api/common/errors/result.js 不同
// 血缘（Ok 的 value 键形态都不同），混用必红。TdbcOpen 无身份断言，留包侧。
import { Result } from "../../src/api/common/errors/result.js";
import { SqliteVfsEntryRepository } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { VfsRuleCodec } from "../../src/internal/domain/component/vfs/vfs-rule-codec.js";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { SCHEMA_BOOT_VERSION } from "../../src/internal/bootstrap/novel-master-bootstrap.js";

async function openInMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

const hasColumn = async (conn: TdbcConnection, column: string) => (await conn.query<{ name: string }>("SELECT name FROM pragma_table_info('vfs_entry')")).some((row) => row.name === column);

const ruleJsonOf = async (conn: TdbcConnection, path: string) => (await conn.query<{ rule_json: string | null }>("SELECT rule_json FROM vfs_entry WHERE path = ?", [path]))[0]?.rule_json ?? null;

/** 把一个新库倒回「没有 rule_json、只有两张旧规则表」的老库形态，并种上样例数据。 */
async function downgradeAndSeed(conn: TdbcConnection): Promise<void> {
    await conn.execute("ALTER TABLE vfs_entry DROP COLUMN rule_json");
    await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);
    await conn.execute("INSERT INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/projects/p1/workplace', '/projects/p1', 'directory', 0, 1)");
    await conn.execute("INSERT INTO vfs_entry (path, parent_path, entry_kind, content_hash, head_version, mtime_ms) VALUES ('/projects/p1/workplace/a.md', '/projects/p1/workplace', 'file', 'h1', 3, 1)");
    await conn.execute("INSERT INTO workplace_dir_rule (dir_path, rule_enabled, sort_field, sort_order, head_count, tail_count, fill_policy) VALUES ('/projects/p1/workplace', 0, 'updated', 'desc', 5, 20, 'filename')");
    await conn.execute("INSERT INTO workplace_file_rule (path, inclusion_mode) VALUES ('/projects/p1/workplace/a.md', 'hide')");
    // 孤儿规则：路径不存在；种类不符（给文件设了目录规则）。
    await conn.execute("INSERT INTO workplace_dir_rule (dir_path) VALUES ('/projects/p1/workplace/ghost')");
    await conn.execute("INSERT INTO workplace_dir_rule (dir_path) VALUES ('/projects/p1/workplace/a.md')");
}

describe("vfs_entry.rule_json schema 升级", () => {
    it("T-VRJ1 新建库 bootstrap 后有 rule_json 列，且为空（默认值不落库）", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            assert.equal(await hasColumn(conn, "rule_json"), true);
            assert.equal(await ruleJsonOf(conn, "/"), null);
        } finally {
            await conn.close();
        }
    });

    it("T-VRJ2 老库补列后把两张旧规则表按路径回填进条目行，孤儿规则丢弃", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await downgradeAndSeed(conn);
            assert.equal(await hasColumn(conn, "rule_json"), false);
            await NovelMasterBootstrap.init(conn);
            assert.equal(await hasColumn(conn, "rule_json"), true);
            assert.deepEqual(JSON.parse((await ruleJsonOf(conn, "/projects/p1/workplace")) ?? "null"), {enabled: false, sort: {field: "updated", order: "desc"}, take: {head: 5, tail: 20}, fill: "filename"});
            assert.deepEqual(JSON.parse((await ruleJsonOf(conn, "/projects/p1/workplace/a.md")) ?? "null"), {inclusion: "hide"});
            assert.equal(await ruleJsonOf(conn, "/"), null);
            const dropped = await conn.query<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM vfs_entry WHERE rule_json IS NOT NULL");
            assert.equal(Number(dropped[0]?.cnt), 2);
        } finally {
            await conn.close();
        }
    });

    it("T-VRJ3 重入幂等：再跑一次不改已写入的 rule_json，旧表里后加的规则不再回填", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await downgradeAndSeed(conn);
            await NovelMasterBootstrap.init(conn);
            await conn.execute("UPDATE vfs_entry SET rule_json = '{\"inclusion\":\"show\"}' WHERE path = '/projects/p1/workplace/a.md'");
            await conn.execute("INSERT INTO workplace_file_rule (path, inclusion_mode) VALUES ('/projects/p1/workplace', 'hide')");
            await NovelMasterBootstrap.init(conn);
            assert.deepEqual(JSON.parse((await ruleJsonOf(conn, "/projects/p1/workplace/a.md")) ?? "null"), {inclusion: "show"});
            const dropped = await conn.query<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM vfs_entry WHERE rule_json IS NOT NULL");
            assert.equal(Number(dropped[0]?.cnt), 2);
        } finally {
            await conn.close();
        }
    });

    it("T-VRJ4 条目仓储原样存取规则：经 updateByPath 写入后按前缀取到原文，写回默认后为默认原文，条目不存在时为 null", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            const repo = new SqliteVfsEntryRepository(new TdbcTemplate(conn));
            const meta = await conn.query<{ path: string }>("SELECT path FROM vfs_entry WHERE entry_kind = 'directory' AND path = '/projects'");
            assert.equal(meta.length, 1);
            const writtenRule: VfsEntryRule = { kind: "directory", enabled: true, sortField: "updated", sortOrder: "desc", headCount: 5, tailCount: 20, fillPolicy: "filename" };
            const writtenRuleJson = VfsRuleCodec.serialize(writtenRule);
            const written = await repo.updateByPath("/projects", { ruleJson: writtenRuleJson });
            assert.deepEqual(written, Result.ok(undefined));
            assert.equal(unwrap(await repo.queryByPrefix("/")).find((entry) => entry.path === "/projects")?.ruleJson, writtenRuleJson);
            const defaultRuleJson = VfsRuleCodec.serialize(VfsRuleCodec.defaultRule("directory"));
            assert.deepEqual(await repo.updateByPath("/projects", { ruleJson: defaultRuleJson }), Result.ok(undefined));
            // 写回默认规则后读到的原文是默认规则原文（不再是写入的那份）。
            const cleared = unwrap(await repo.queryByPath("/projects"))?.ruleJson;
            assert.notEqual(cleared, writtenRuleJson);
            assert.equal(cleared, defaultRuleJson);
            assert.deepEqual(await repo.updateByPath("/nope/none", { ruleJson: VfsRuleCodec.serialize(writtenRule) }), Result.ok(undefined));
            assert.equal(unwrap(await repo.queryByPath("/nope/none")), null);
        } finally {
            await conn.close();
        }
    });

    it("T-VRJ5 规则原文损坏时仓储查询仍原样返回，不报错（规则解释归调用方）", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            const repo = new SqliteVfsEntryRepository(new TdbcTemplate(conn));
            const badRuleJson = "{not-json";
            unwrap(await repo.updateByPath("/projects", { ruleJson: badRuleJson }));
            const entry = unwrap(await repo.queryByPath("/projects"));
            assert.equal(entry?.ruleJson, badRuleJson);
            const children = unwrap(await repo.queryByParent("/"));
            assert.equal(children.find((child) => child.path === "/projects")?.ruleJson, badRuleJson);
        } finally {
            await conn.close();
        }
    });
});
