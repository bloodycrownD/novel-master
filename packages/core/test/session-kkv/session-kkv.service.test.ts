import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  getNovelMasterTestContext, novelMasterTestFixture, purgeSoftDeleted, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

describe("SessionKkvService", () => {
    it("get/set/delete 按 session+domain 隔离", async () => {
        const ctx = getNovelMasterTestContext();
        const sk = testSessionKkv(ctx.conn);
        const s1 = `s1-${testIsolationSuffix()}`;
        const s2 = `s2-${testIsolationSuffix()}`;

        unwrap(await sk.set(s1, "unrelated", "unrelated", "[]"));
        unwrap(await sk.set(s1, "file_cache", "full:/a.md", '{"body":"x","mtimeMs":1}'));
        unwrap(await sk.set(s2, "file_cache", "full:/a.md", '{"body":"y","mtimeMs":2}'));

        assert.equal(
            unwrap(await sk.get(s1, "unrelated", "unrelated")),
            "[]",
        );
        assert.equal(
            unwrap(await sk.get(s1, "file_cache", "full:/a.md")),
            '{"body":"x","mtimeMs":1}',
        );
        assert.equal(
            unwrap(await sk.get(s2, "file_cache", "full:/a.md")),
            '{"body":"y","mtimeMs":2}',
        );


        unwrap(await sk.delete(s1, "file_cache", "full:/a.md"));
        assert.equal(
            unwrap(await sk.get(s1, "file_cache", "full:/a.md")),
            null,
        );
    });

    it("clearDomain 仅删该 domain", async () => {
        const ctx = getNovelMasterTestContext();
        const sk = testSessionKkv(ctx.conn);
        const sid = `dom-${testIsolationSuffix()}`;
        unwrap(await sk.set(sid, "unrelated", "unrelated", "[]"));
        unwrap(await sk.set(sid, "file_cache", "full:/z.md", '{"body":"z","mtimeMs":1}'));
        unwrap(await sk.clearDomain(sid, "file_cache"));
        assert.equal(
            unwrap(await sk.get(sid, "file_cache", "full:/z.md")),
            null,
        );
        assert.equal(
            unwrap(await sk.get(sid, "unrelated", "unrelated")),
            "[]",
        );
    });

    it("sessions.delete 级联 clearSession", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        unwrap(await sk.set(
            session.id,
            "file_cache",
            "full:/a.md",
            '{"body":"kept-until-delete","mtimeMs":1}',
        ));
        // delete 标记软删，session_kkv 的级联整表清发生在显式跑的清理体
        unwrap(await ctx.sessions.deleteByParams({ ids: [session.id] }));
        await purgeSoftDeleted();
        assert.equal(
            unwrap(await sk.get(session.id, "file_cache", "full:/a.md")),
            null,
        );
    });
});
