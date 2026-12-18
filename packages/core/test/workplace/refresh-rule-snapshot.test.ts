/**
 * T-CR2: clearPromptCaches 清空会话的 file_cache 域（清三样提示词缓存的对外方法，恒返回成功）。
 *
 * 规则快照（rule_snapshot 域与 refreshRuleSnapshot）已随「规则只存在条目上」退役，
 * 不再有 canon 快照可写；测试文件名保留历史路径，内容只锁清缓存这一条现存行为。
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("clearPromptCaches(T-CR2)", () => {
    it("T-CR2/T-C8: 清空该会话的 file_cache 域（只动这个会话）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const otherSession = unwrap(await ctx.sessions.create(project.id));
        const sk = getInternalRow("sessionKkv");
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const notePath = `${root}/note.md`;

        // 预填 file_cache，确认 clearPromptCaches 会清空（另一个会话的不动）
        unwrap(await sk.set(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, FileCacheCodec.fileCacheKey("full", notePath), FileCacheCodec.serializeFileCachePayload({ body: "stale", mtimeMs: 1 })));
        unwrap(await sk.set(otherSession.id, SESSION_KKV_DOMAIN_FILE_CACHE, FileCacheCodec.fileCacheKey("full", notePath), FileCacheCodec.serializeFileCachePayload({ body: "keep", mtimeMs: 1 })));

        unwrap(await getInternalRow("sessionCacheService").clearPromptCaches(session.id));

        const cacheKey = FileCacheCodec.fileCacheKey("full", notePath);
        assert.equal(unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, cacheKey)), null);
        assert.notEqual(unwrap(await sk.get(otherSession.id, SESSION_KKV_DOMAIN_FILE_CACHE, cacheKey)), null);
    });
});
