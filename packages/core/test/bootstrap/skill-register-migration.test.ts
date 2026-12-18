/**
 * skill-register-v1 迁移（T-R7-1..4）。
 *
 * 夹具是 v24 形态的极小旧库：只手工建旧负清单表并种入两域禁用行，其余表由
 * bootstrap 慢路径的 canonical DDL 补齐（vfs-unified-path-v1 在此形态自检 no-op，
 * 只有 skill-register-v1 真正搬行——hooks 步骤通知因此只来自本迁移体，T-R7-4
 * 的注入点判定才可单值）。五域老库全链路（v23 改名 → v25 搬行）的用例在
 * vfs-unified-path-migration.test.ts。
 *
 * @module test/bootstrap/skill-register-migration
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  NovelMasterBootstrap, SCHEMA_BOOT_VERSION  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  SchemaMigrationsTable  } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";
import {  SqliteSkillRegisterRepository  } from "../../src/internal/domain/repository/skills/impl/sqlite-skill-register.repository.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { unwrap } from "../helpers/result-unwrap.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

/** v24 形态的极小夹具库：旧负清单表 + 两域禁用行（其余表由慢路径 DDL 补齐）。 */
async function openLegacyRegisterConn(): Promise<TdbcConnection> {
    const conn = await openMemoryConn();
    await conn.execute("CREATE TABLE skill_disabled_rule (scope_key TEXT NOT NULL, skill_name TEXT NOT NULL, PRIMARY KEY (scope_key, skill_name))");
    await conn.execute("INSERT INTO skill_disabled_rule (scope_key, skill_name) VALUES ('global', '自动大纲')");
    await conn.execute("INSERT INTO skill_disabled_rule (scope_key, skill_name) VALUES ('project:p-legacy', '翻译技能')");
    await conn.execute("PRAGMA user_version = 24");
    return conn;
}

async function count(conn: TdbcConnection, sql: string): Promise<number> {
    const rows = await conn.query<{ n: number }>(sql);
    return Number(rows[0]?.n ?? 0);
}

/** 整库快照（全部用户表全行 + 索引/触发器名清单）——T-R7-4 的「保持旧状态」比对面。 */
async function snapshotDb(conn: TdbcConnection): Promise<string> {
    const tables = (await conn.query<{ name: string }>("SELECT name AS name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((row) => String(row.name));
    const others = (await conn.query<{ name: string }>("SELECT name AS name FROM sqlite_master WHERE type IN ('index', 'trigger') AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((row) => String(row.name));
    const parts: string[] = [];
    for (const table of tables) parts.push(`${table}=${JSON.stringify(await conn.query(`SELECT * FROM "${table}"`))}`);
    return JSON.stringify({ others, parts });
}

describe("skill-register-v1 迁移（T-R7）", () => {
    it("T-R7-1：旧表禁用行以 enabled=0 搬入注册表（行数全量对账）、旧表 DROP、关闭状态不丢", async () => {
        const conn = await openLegacyRegisterConn();
        await NovelMasterBootstrap.init(conn);

        const applied = await SchemaMigrationsTable.listAppliedIds(conn);
        assert.ok(applied.has("skill-register-v1"), "迁移在 bootstrap 事务内执行并登记");

        const rows = await conn.query<{ scope_key: string; skill_name: string; enabled: number }>(
            "SELECT scope_key, skill_name, enabled FROM skill_register ORDER BY scope_key, skill_name"
        );
        assert.deepEqual(
            rows,
            [
                { scope_key: "global", skill_name: "自动大纲", enabled: 0 },
                { scope_key: "project:p-legacy", skill_name: "翻译技能", enabled: 0 },
            ],
            "旧表行以 (scope_key, skill_name, enabled=0) 原样搬入"
        );
        assert.equal(rows.length, 2, "搬入行数 = 夹具旧表行数（锁迁移体的 COUNT 核对——INSERT OR IGNORE 静默吞行在此必红）");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'skill_disabled_rule'"), 0, "旧表已 DROP");

        // R7 直查：已关闭技能迁移后仍处于关闭（不得重新打开）。
        const disabled = unwrap(await new SqliteSkillRegisterRepository(new TdbcTemplate(conn)).listDisabledNames("project:p-legacy"));
        assert.deepEqual(disabled, ["翻译技能"], "listDisabledNames 仍返回迁移前的禁用名");

        const versionRows = await conn.query<{ user_version: number }>("PRAGMA user_version");
        assert.equal(Number(versionRows[0]!.user_version), SCHEMA_BOOT_VERSION, "boot version 应升到当前 SCHEMA_BOOT_VERSION");

        await conn.close();
    });

    it("T-R7-2：全新空库 bootstrap——迁移登记、迁移体 no-op（注册表为空）、user_version 升满", async () => {
        const conn = await openMemoryConn();
        await NovelMasterBootstrap.init(conn);

        const applied = await SchemaMigrationsTable.listAppliedIds(conn);
        assert.ok(applied.has("skill-register-v1"), "全新库迁移也登记（no-op 登记）");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM skill_register"), 0, "全新库无旧行可搬，注册表为空");
        const versionRows = await conn.query<{ user_version: number }>("PRAGMA user_version");
        assert.equal(Number(versionRows[0]!.user_version), SCHEMA_BOOT_VERSION);

        await conn.close();
    });

    it("T-R7-3：重复 bootstrap 幂等（行集不变）；两个独立夹具库迁移结果一致", async () => {
        const conn1 = await openLegacyRegisterConn();
        await NovelMasterBootstrap.init(conn1);
        const query = "SELECT scope_key, skill_name, enabled FROM skill_register ORDER BY scope_key, skill_name";
        const rows1 = await conn1.query<{ scope_key: string; skill_name: string; enabled: number }>(query);
        assert.equal(rows1.length, 2);

        await NovelMasterBootstrap.init(conn1);
        assert.deepEqual(await conn1.query<{ scope_key: string; skill_name: string; enabled: number }>(query), rows1, "重复 bootstrap 行集不变、不报错");

        const conn2 = await openLegacyRegisterConn();
        await NovelMasterBootstrap.init(conn2);
        assert.deepEqual(await conn2.query<{ scope_key: string; skill_name: string; enabled: number }>(query), rows1, "两个独立夹具库迁移结果一致");

        await conn1.close();
        await conn2.close();
    });

    it("T-R7-4：步骤 1 后注入抛错——bootstrap 整体失败、整库快照与迁移前相等、迁移 id 未登记", async () => {
        const conn = await openLegacyRegisterConn();
        const before = await snapshotDb(conn);

        // 极小夹具下只有 skill-register-v1 会发步骤通知（vfs-unified-path-v1 自检 no-op
        // 在 notifyStep 之前返回），注入点单值。
        await assert.rejects(
            () => NovelMasterBootstrap.init(conn, { onStep: (step) => { if (step === "1") throw new Error("inject-rollback"); } }),
            /inject-rollback/
        );

        assert.equal(await snapshotDb(conn), before, "迁移失败后整库保持迁移前完整状态");
        // 整个 bootstrap 事务回滚的旁证：assertMinimumBaseline 在事务内建的 schema_migrations
        // 表也一并回滚（极小夹具库此前没有该表）。
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'"), 0, "迁移登记表本身也被回滚，失败迁移的登记不落库");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'skill_disabled_rule'"), 1, "旧表仍在（未走到 DROP）");
        // 重跑（无注入）迁移成功。
        await NovelMasterBootstrap.init(conn);
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM skill_register"), 2, "重跑迁移成功搬行");

        await conn.close();
    });
});
