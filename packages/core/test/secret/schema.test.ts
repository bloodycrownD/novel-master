import {  describe, it  } from "node:test";
import assert from "node:assert/strict";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";


novelMasterTestFixture();

describe("secret schema", () => {
    it("creates secret table on bootstrap and drops legacy sksp_secrets", async () => {
        const ctx = getNovelMasterTestContext();
        const rows = await ctx.conn.query<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'secret'",
        );
        assert.equal(rows.length, 1);
        const legacy = await ctx.conn.query<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sksp_secrets'",
        );
        assert.equal(legacy.length, 0);
    });
});
