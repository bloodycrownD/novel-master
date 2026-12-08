/**
 * skill_register 建表与存量库升级路径（skill-register 迭代，T-R1 / T-R2 / T-R5-4）。
 *
 * - 空库 bootstrap 后 `skill_register` 存在；旧负清单表 `skill_disabled_rule` 与
 *   冗余索引 idx_skill_disabled_scope 在新装库不存在（旧表由存量库的
 *   skill-register-v1 迁移体搬行后 DROP，见 skill-register-migration.test.ts）。
 * - 列集恰为三列（唯一键两列 + enabled），复合主键序 (scope_key, skill_name)。
 * - v6 撞车库（main 侧 v1.4.29 的 v6 与 skills 分支的 v6 内容不同）：重跑 DDL 补齐。
 * - 存量库升级：幂等补建表并升 version；重复 bootstrap 不报错、表结构不重复。
 *
 * @module test/bootstrap/skills-schema
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  SCHEMA_BOOT_VERSION  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";

async function openMemory() {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", {
        driver: BETTER_SQLITE3_DRIVER_NAME,
        filename: ":memory:",
    });
}

async function tableExists(
    conn: Awaited<ReturnType<typeof openMemory>>,
    name: string
): Promise<boolean> {
    const rows = await conn.query<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${name}'`
    );
    return rows.length === 1;
}

async function indexExists(
    conn: Awaited<ReturnType<typeof openMemory>>,
    name: string
): Promise<boolean> {
    const rows = await conn.query<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name = '${name}'`
    );
    return rows.length === 1;
}

describe("skill_register 建表（T-R1 / T-R2 / T-R5-4）", () => {
    it("T-R1-1：空库 bootstrap 后 skill_register 存在、旧负清单表与冗余索引不存在", async () => {
        const conn = await openMemory();
        await NovelMasterBootstrap.init(conn);

        assert.equal(await tableExists(conn, "skill_register"), true);
        assert.equal(await tableExists(conn, "skill_disabled_rule"), false, "旧负清单表不应在新装库建出");
        assert.equal(await indexExists(conn, "idx_skill_disabled_scope"), false, "冗余索引不应存在");

        await conn.close();
    });

    it("T-R1-2 / T-R3-1：列集恰为 scope_key/skill_name/enabled，复合主键序正确，无展示元数据列", async () => {
        const conn = await openMemory();
        await NovelMasterBootstrap.init(conn);

        const cols = await conn.query<{ name: string; pk: number }>(
            "SELECT name, pk FROM pragma_table_info('skill_register')"
        );
        assert.deepEqual(cols.map((c) => c.name), ["scope_key", "skill_name", "enabled"], "列集恰为三列（唯一键两列 + enabled）");
        assert.deepEqual(
            cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name),
            ["scope_key", "skill_name"],
            "复合主键序 = (scope_key, skill_name)"
        );
        // 展示名/描述/路径/有效无效可实时从 SKILL.md 读出，不入表（R3 最少字段）。
        for (const banned of ["displayName", "description", "path", "valid"]) {
            assert.ok(!cols.some((c) => c.name === banned), `不应存在可实时读出的列：${banned}`);
        }

        await conn.close();
    });

    it("T-R2-1：重复 (scope_key, skill_name) 插入被拒；同 name 不同 scope 两行共存", async () => {
        const conn = await openMemory();
        await NovelMasterBootstrap.init(conn);

        await conn.execute(
            `INSERT INTO skill_register (scope_key, skill_name, enabled) VALUES ('project:p1', 'foo', 1)`
        );
        await assert.rejects(
            () =>
                conn.execute(
                    `INSERT INTO skill_register (scope_key, skill_name, enabled) VALUES ('project:p1', 'foo', 0)`
                ),
            /UNIQUE constraint failed/
        );
        // 同名不同域互不冲突
        await conn.execute(
            `INSERT INTO skill_register (scope_key, skill_name, enabled) VALUES ('project:p2', 'foo', 1)`
        );

        await conn.close();
    });

    it("T-R5-4：'global' 行与 project:{pid} 行按 PK 隔离", async () => {
        const conn = await openMemory();
        await NovelMasterBootstrap.init(conn);

        await conn.execute(`INSERT INTO skill_register (scope_key, skill_name, enabled) VALUES ('global', 'x', 0)`);
        await conn.execute(`INSERT INTO skill_register (scope_key, skill_name, enabled) VALUES ('project:p1', 'x', 1)`);

        const globalRows = await conn.query<{ skill_name: string; enabled: number }>(
            "SELECT skill_name, enabled FROM skill_register WHERE scope_key = 'global'"
        );
        assert.deepEqual(globalRows, [{ skill_name: "x", enabled: 0 }], "global 域查询不含项目行");
        const projectRows = await conn.query<{ skill_name: string; enabled: number }>(
            "SELECT skill_name, enabled FROM skill_register WHERE scope_key = 'project:p1'"
        );
        assert.deepEqual(projectRows, [{ skill_name: "x", enabled: 1 }], "项目域查询不含 global 行");

        await conn.close();
    });

    it("v6 撞车库（被 main 侧 v1.4.29 的 v6 迁移过、无技能表）重跑 DDL 补建 skill_register", async () => {
        const conn = await openMemory();
        // v6 版本号曾在两条分支各自使用：main v1.4.29 与 skills 分支各自 +1。
        // 被前者迁移过的库 user_version=6 但没有技能表——必须靠 v7 重跑全量 DDL 补建。
        await conn.execute("PRAGMA user_version = 6");
        assert.equal(await tableExists(conn, "skill_register"), false);

        await NovelMasterBootstrap.init(conn);

        assert.equal(
            await tableExists(conn, "skill_register"),
            true,
            "v6 撞车库应补建技能注册表"
        );
        const versionRows = await conn.query<{ user_version: number }>(
            "PRAGMA user_version"
        );
        assert.equal(
            Number(versionRows[0]!.user_version),
            SCHEMA_BOOT_VERSION,
            "boot version 应升到当前 SCHEMA_BOOT_VERSION"
        );

        await conn.close();
    });

    it("存量库（boot version 5）升级：幂等补建表并升级，重复 bootstrap 安全", async () => {
        const conn = await openMemory();
        // 模拟 v5 存量库：版本号停在 5，且没有技能注册表
        await conn.execute("PRAGMA user_version = 5");
        assert.equal(await tableExists(conn, "skill_register"), false);

        await NovelMasterBootstrap.init(conn);

        assert.equal(
            await tableExists(conn, "skill_register"),
            true,
            "升级路径应补建表"
        );
        const versionRows = await conn.query<{ user_version: number }>(
            "PRAGMA user_version"
        );
        assert.equal(
            Number(versionRows[0]!.user_version),
            SCHEMA_BOOT_VERSION,
            "boot version 应升到当前 SCHEMA_BOOT_VERSION"
        );

        // 复合主键形态：重复 (scope_key, skill_name) 插入应被拒绝
        await conn.execute(
            `INSERT INTO skill_register (scope_key, skill_name, enabled) VALUES ('project:p1', 'foo', 1)`
        );
        await assert.rejects(
            () =>
                conn.execute(
                    `INSERT INTO skill_register (scope_key, skill_name, enabled) VALUES ('project:p1', 'foo', 0)`
                ),
            /UNIQUE constraint failed/
        );

        // 再跑一遍 bootstrap（幂等）：表不重复、不报错
        await NovelMasterBootstrap.init(conn);
        assert.equal(await tableExists(conn, "skill_register"), true);

        await conn.close();
    });
});
