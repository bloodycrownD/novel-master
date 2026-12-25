/**
 * 技能注册表退役契约（skill-register-drop-v1）。
 *
 * 历史注记：本文件原锁 skill_register 建表与存量库升级路径（T-R1 / T-R2 /
 * T-R5-4）。注册表已随「启停状态改存 SKILL.md front matter `status`」拍板退役：
 * 迁移链保留历史建表体 SkillRegisterV1 后接幂等 DROP（SkillRegisterDropV1），
 * 建表期契约（列集 / 复合主键 / 查重）随表删除，改锁现行契约——
 *
 * - 空库 bootstrap 后 `skill_register` 不存在；旧负清单表 `skill_disabled_rule`
 *   与冗余索引 idx_skill_disabled_scope 也不存在。
 * - 存量库升级路径：v5 / v6 撞车库升到当前 SCHEMA_BOOT_VERSION，升级过程
 *   建了又删、终态无表；重复 bootstrap 幂等安全。
 *
 * @module test/bootstrap/skills-schema
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
import {  freshCore  } from "../helpers/fresh-core.js";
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

describe("技能注册表退役（skill-register-drop-v1）", () => {
    it("空库 bootstrap 后 skill_register 不存在，旧负清单表与冗余索引也不存在", async () => {
        const conn = await openMemory();
        freshCore(conn); // di 测试改道：bootstrap 种内置技能经 CoreContainer 取当代条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);

        assert.equal(await tableExists(conn, "skill_register"), false, "注册表已随 drop 迁移退役");
        assert.equal(await tableExists(conn, "skill_disabled_rule"), false, "旧负清单表不应存在");
        assert.equal(await indexExists(conn, "idx_skill_disabled_scope"), false, "冗余索引不应存在");

        await conn.close();
    });

    it("v6 撞车库升级：boot version 升到当前值且终态无注册表", async () => {
        const conn = await openMemory();
        // v6 版本号曾在两条分支各自使用：被 main v1.4.29 迁移过的库 user_version=6。
        await conn.execute("PRAGMA user_version = 6");

        freshCore(conn); // di 测试改道：bootstrap 种内置技能经 CoreContainer 取当代条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);

        const versionRows = await conn.query<{ user_version: number }>(
            "PRAGMA user_version"
        );
        assert.equal(
            Number(versionRows[0]!.user_version),
            SCHEMA_BOOT_VERSION,
            "boot version 应升到当前 SCHEMA_BOOT_VERSION",
        );
        assert.equal(await tableExists(conn, "skill_register"), false, "升级路径建了又删，终态无表");

        await conn.close();
    });

    it("存量库（boot version 5）升级：幂等升版，重复 bootstrap 安全且表不复活", async () => {
        const conn = await openMemory();
        await conn.execute("PRAGMA user_version = 5");

        freshCore(conn); // di 测试改道：bootstrap 种内置技能经 CoreContainer 取当代条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);

        const versionRows = await conn.query<{ user_version: number }>(
            "PRAGMA user_version"
        );
        assert.equal(
            Number(versionRows[0]!.user_version),
            SCHEMA_BOOT_VERSION,
            "boot version 应升到当前 SCHEMA_BOOT_VERSION",
        );

        // 再跑一遍 bootstrap（幂等）：不报错、表不复活
        freshCore(conn); // di 测试改道：bootstrap 种内置技能经 CoreContainer 取当代条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        assert.equal(await tableExists(conn, "skill_register"), false, "重复 bootstrap 后仍无注册表");

        await conn.close();
    });
});