/**
 * llm_saved_model.enabled 列（模型启用开关）：新建库由 DDL 直接建出（含
 * CHECK (enabled IN (0, 1))）；老库（无该列、user_version 落后一代）bootstrap
 * 后由列对齐补上，存量行 DEFAULT 1 = 全部启用、无回填；重跑（重入）幂等。
 *
 * @module test/bootstrap/saved-model-enabled-schema
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { SCHEMA_BOOT_VERSION } from "../../src/internal/bootstrap/novel-master-bootstrap.js";

async function openInMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function columnType(conn: TdbcConnection, column: string): Promise<string | undefined> {
    const rows = await conn.query<{ name: string; type: string }>("SELECT name, type FROM pragma_table_info('llm_saved_model')");
    return rows.find((row) => row.name === column)?.type;
}

/** 建一个 provider 行 + 一个 saved_model 行（显式列清单，不带 enabled）。 */
async function seedProviderWithModel(conn: TdbcConnection): Promise<void> {
    await conn.execute("INSERT INTO llm_provider ( id, protocol, base_url, display_name, headers_json, is_builtin, created_at_ms, updated_at_ms ) VALUES ('prov-v24', 'openai', 'https://example.com/v1', 'V24 Provider', '{}', 0, 1, 1)");
    await conn.execute("INSERT INTO llm_saved_model ( id, provider_id, vendor_model_id, model_name, settings_json, created_at_ms, updated_at_ms ) VALUES ('model-v24', 'prov-v24', 'gpt-v24', 'GPT V24', '{}', 1, 1)");
}

describe("llm_saved_model.enabled schema 升级", () => {
    it("新建库 bootstrap 后有 enabled 列（DEFAULT 1）且 CHECK 拦非 0/1", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            assert.equal(await columnType(conn, "enabled"), "INTEGER");
            const rows = await conn.query<{ user_version: number }>("PRAGMA user_version");
            assert.equal(rows[0]!.user_version, SCHEMA_BOOT_VERSION);

            await seedProviderWithModel(conn);
            const stored = await conn.query<{ enabled: number }>("SELECT enabled FROM llm_saved_model WHERE id = 'model-v24'");
            assert.equal(stored[0]!.enabled, 1, "INSERT 不带 enabled → DEFAULT 1");
            await assert.rejects(() => conn.execute("UPDATE llm_saved_model SET enabled = 2 WHERE id = 'model-v24'"), /CHECK/, "CHECK (enabled IN (0, 1)) 必须拦住 2");
        } finally {
            await conn.close();
        }
    });

    it("老库（无该列、落后一代）bootstrap 后补列，存量行 enabled=1", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await seedProviderWithModel(conn);
            await conn.execute("ALTER TABLE llm_saved_model DROP COLUMN enabled");
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);
            assert.equal(await columnType(conn, "enabled"), undefined, "前置：老库没有该列");

            await NovelMasterBootstrap.init(conn);

            assert.equal(await columnType(conn, "enabled"), "INTEGER");
            const legacy = await conn.query<{ enabled: number }>("SELECT enabled FROM llm_saved_model WHERE id = 'model-v24'");
            assert.equal(legacy[0]!.enabled, 1, "存量行走 DEFAULT 1 = 全部启用");
        } finally {
            await conn.close();
        }
    });

    it("重入：第二次 bootstrap 不重复加列不出错", async () => {
        const conn = await openInMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            await NovelMasterBootstrap.init(conn);
            const list = await conn.query<{ name: string }>("SELECT name FROM pragma_table_info('llm_saved_model')");
            assert.equal(list.filter((row) => row.name === "enabled").length, 1);
            const rows = await conn.query<{ user_version: number }>("PRAGMA user_version");
            assert.equal(rows[0]!.user_version, SCHEMA_BOOT_VERSION);
        } finally {
            await conn.close();
        }
    });
});
