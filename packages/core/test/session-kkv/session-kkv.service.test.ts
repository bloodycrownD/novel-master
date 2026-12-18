import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY  } from "@/api/model/session-kkv/session-kkv-domains.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, purgeSoftDeleted, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

describe("SessionKkvService", () => {
    it("get/set/listKeys/delete 按 session+domain 隔离", async () => {
        const ctx = getNovelMasterTestContext();
        const sk = testSessionKkv(ctx.conn);
        const s1 = `s1-${testIsolationSuffix()}`;
        const s2 = `s2-${testIsolationSuffix()}`;

        unwrap(await sk.set(s1, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY, "[]"));
        unwrap(await sk.set(s1, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", '{"body":"x","mtimeMs":1}'));
        unwrap(await sk.set(s2, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", '{"body":"y","mtimeMs":2}'));

        assert.equal(
            unwrap(await sk.get(s1, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY)),
            "[]",
        );
        assert.equal(
            unwrap(await sk.get(s1, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md")),
            '{"body":"x","mtimeMs":1}',
        );
        assert.equal(
            unwrap(await sk.get(s2, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md")),
            '{"body":"y","mtimeMs":2}',
        );

        const keys = unwrap(await sk.listKeys(s1, SESSION_KKV_DOMAIN_FILE_CACHE));
        assert.deepEqual(keys, ["full:/a.md"]);

        unwrap(await sk.delete(s1, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md"));
        assert.equal(
            unwrap(await sk.get(s1, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md")),
            null,
        );
    });

    it("clearDomain 仅删该 domain", async () => {
        const ctx = getNovelMasterTestContext();
        const sk = testSessionKkv(ctx.conn);
        const sid = `dom-${testIsolationSuffix()}`;
        unwrap(await sk.set(sid, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY, "[]"));
        unwrap(await sk.set(sid, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/z.md", '{"body":"z","mtimeMs":1}'));
        unwrap(await sk.clearDomain(sid, SESSION_KKV_DOMAIN_FILE_CACHE));
        assert.equal(
            unwrap(await sk.get(sid, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/z.md")),
            null,
        );
        assert.equal(
            unwrap(await sk.get(sid, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY)),
            "[]",
        );
    });

    it("clearSession 删除该会话全部 domain", async () => {
        const ctx = getNovelMasterTestContext();
        const sk = testSessionKkv(ctx.conn);
        const sid = `clr-${testIsolationSuffix()}`;
        unwrap(await sk.set(sid, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY, "[]"));
        unwrap(await sk.set(sid, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/z.md", '{"body":"z","mtimeMs":1}'));
        unwrap(await sk.clearSession(sid));
        assert.equal(
            unwrap(await sk.get(sid, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY)),
            null,
        );
        assert.equal(
            unwrap(await sk.get(sid, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/z.md")),
            null,
        );
    });

    it("sessions.delete 级联 clearSession", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        unwrap(await sk.set(
            session.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            "full:/a.md",
            '{"body":"kept-until-delete","mtimeMs":1}',
        ));
        // delete 标记软删，session_kkv 的级联整表清发生在显式跑的清理体
        unwrap(await ctx.sessions.delete([session.id]));
        await purgeSoftDeleted();
        assert.equal(
            unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md")),
            null,
        );
    });
});
