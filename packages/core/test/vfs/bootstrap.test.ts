import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  NovelMasterBootstrap  } from "@novel-master/core";
import {  SCHEMA_BOOT_VERSION  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";

import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("bootstrapNovelMaster", () => {
    it("is idempotent on empty database", async () => {
        const ctx = getNovelMasterTestContext();
        const conn = ctx.conn;
        await NovelMasterBootstrap.bootstrap(conn);
        await NovelMasterBootstrap.bootstrap(conn);
        const rows = await conn.query<{ name: string }>(
            `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'vfs_entry'`,
        );
        assert.equal(rows.length, 1);
    });

    it("writes SCHEMA_BOOT_VERSION and second boot stays at that version", async () => {
        const ctx = getNovelMasterTestContext();
        const conn = ctx.conn;
        await NovelMasterBootstrap.bootstrap(conn);
        const afterFirst = await conn.query<{ user_version: number }>(
            "PRAGMA user_version",
        );
        assert.equal(Number(afterFirst[0]?.user_version), SCHEMA_BOOT_VERSION);

        await NovelMasterBootstrap.bootstrap(conn);
        const afterSecond = await conn.query<{ user_version: number }>(
            "PRAGMA user_version",
        );
        assert.equal(Number(afterSecond[0]?.user_version), SCHEMA_BOOT_VERSION);
    });

    // 历史注记：T-V5（发号器修复失败输出 warn）随 EntrySequenceRepair 退役
    //（变更点 9 / M1-35：全局发号下 per-entry 撞号动机消失，spec §3.5 任务表），
    // 旧 warn 行为的载体已删除，该用例一并退役。
});
