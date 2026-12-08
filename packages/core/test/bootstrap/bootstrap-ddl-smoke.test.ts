import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";

describe("bootstrap DDL smoke (T-B1)", () => {
    it("空库 bootstrap 后关键表存在", async () => {
        BetterSqlite3Register.register();
        const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", {
            driver: BETTER_SQLITE3_DRIVER_NAME,
            filename: ":memory:",
        });
        await NovelMasterBootstrap.init(conn);

        for (const tableName of [
            "chat_session",
            "vfs_entry",
        ] as const) {
            const rows = await conn.query<{ name: string }>(
                `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${tableName}'`
            );
            assert.equal(rows.length, 1, `表 ${tableName} 应存在`);
        }
        // 变更点 31：agent_definition 表随智能体定义文件化退役。
        const agentRows = await conn.query<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'agent_definition'"
        );
        assert.equal(agentRows.length, 0, "agent_definition 表应已退役");

        await conn.close();
    });
});
