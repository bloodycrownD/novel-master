/**
 * clearSessionPromptCaches 单测：三件套（file_cache 域清空、
 * prompt token cache 失效、工具调用数缓存失效写哨兵）、pending 域保留、
 * 故障注入吞错。
 *
 * 用内存 SessionKkv（createMemorySessionKkv）做故障注入，
 * 不依赖真实 DB（DB 集成路径由 character-card-import / vfs-zip-io 测试覆盖）。
 */
import assert from "node:assert/strict";
import {  afterEach, describe, it  } from "node:test";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USAGE_STATS, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USAGE_STATS_TOOL_USE_COUNT_KEY  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
const sessionApiPromptTokenCache = getInternalRow("sessionApiPromptTokenCache");
import {  SessionPromptCaches  } from "../../src/internal/domain/manager/chat/clear-session-prompt-caches.manager.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  ensureCoreContainerBound, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
// 日志捕获必须与 src 侧管理器同血缘（LogFactory 的 sink 注册在各自模块实例上），pkg 侧抓不到 src 的 warn。
import { LogFactory } from "../../src/api/common/log/log-factory.js";
import type { LogRecord } from "@novel-master/core/common";
import { unwrap } from "../helpers/result-unwrap.js";

// 纯单测不装代：把登记表实例补绑给 src 侧 CoreContainer 取件口（幂等），clear 管理器取 sessionKkv 才不会抛未绑定。
ensureCoreContainerBound();

/** 内存 KKV 的裸值读法（本文件断言直接比值）：Result 在测试边界解包。 */
async function rawSet(kkv: ReturnType<typeof createMemorySessionKkv>, sessionId: string, domain: string, key: string, value: string): Promise<void> {
    unwrap(await kkv.set(sessionId, domain, key, value));
}

async function rawListKeys(kkv: ReturnType<typeof createMemorySessionKkv>, sessionId: string, domain: string): Promise<string[]> {
    return unwrap(await kkv.listKeys(sessionId, domain));
}

async function rawGet(kkv: ReturnType<typeof createMemorySessionKkv>, sessionId: string, domain: string, key: string): Promise<string | null> {
    return unwrap(await kkv.get(sessionId, domain, key));
}

afterEach(() => {
    sessionApiPromptTokenCache.clearAll();
});

describe("clearSessionPromptCaches", () => {
    it("清空 file_cache 并 invalidate token cache，保留 user_vfs_pending", async () => {
        const kkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：clear 的 kkv 参数退役（生产经 CoreContainer 取内部行 sessionKkv），内存假件登记进登记表。
        const sessionId = "s-clear-ok";
        await rawSet(kkv, sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", "a");
        await rawSet(kkv, 
            sessionId,
            SESSION_KKV_DOMAIN_USER_VFS_PENDING,
            "queue",
            "[]",
        );
        sessionApiPromptTokenCache.set(sessionId, {
            promptTokens: 42,
            updatedAt: Date.now(),
        });
        assert.ok(sessionApiPromptTokenCache.get(sessionId) != null);

        registerInternalRow("sessionKkv", kkv);
        await SessionPromptCaches.clear(sessionId);

        assert.deepEqual(
            await rawListKeys(kkv, sessionId, SESSION_KKV_DOMAIN_FILE_CACHE),
            [],
        );
        assert.equal(
            await rawGet(kkv, sessionId, SESSION_KKV_DOMAIN_USER_VFS_PENDING, "queue"),
            "[]",
        );
        assert.equal(sessionApiPromptTokenCache.get(sessionId), undefined);
    });

    it("第四件：工具调用数缓存失效写哨兵空串（cr-fix-spec-r2 s3/C-3）", async () => {
        const kkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：clear 的 kkv 参数退役（生产经 CoreContainer 取内部行 sessionKkv），内存假件登记进登记表。
        const sessionId = "s-clear-tool-use";
        await rawSet(kkv, 
            sessionId,
            SESSION_KKV_DOMAIN_USAGE_STATS,
            USAGE_STATS_TOOL_USE_COUNT_KEY,
            "12",
        );

        registerInternalRow("sessionKkv", kkv);
        await SessionPromptCaches.clear(sessionId);

        // 哨兵语义（s3/B-1）：键在、值非数字（parseInt("")=NaN 当 miss）——
        // 与 delete 不同，读口靠它复核「原值仍等于 miss 时所见」防陈旧回写。
        const value = await rawGet(kkv, 
            sessionId,
            SESSION_KKV_DOMAIN_USAGE_STATS,
            USAGE_STATS_TOOL_USE_COUNT_KEY,
        );
        assert.equal(value, "");
        assert.ok(Number.isNaN(Number.parseInt(value ?? "", 10)));
    });

    it("clearDomain 抛错时吞错 + warn 日志，且短路后续步骤不抛出", async () => {
        const boom = createMemorySessionKkv();
        Object.assign(boom, {
            clearDomain: async (): Promise<never> => {
                throw new Error("kkv-boom");
            },
        });
        const sessionId = "s-clear-boom";
        await rawSet(boom, sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", "a");
        sessionApiPromptTokenCache.set(sessionId, {
            promptTokens: 7,
            updatedAt: Date.now(),
        });

        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        try {
            registerInternalRow("sessionKkv", boom);
            await assert.doesNotReject(() => SessionPromptCaches.clear(sessionId));
        } finally {
            LogFactory.restoreDefaultSink();
        }

        const warns = records.filter((record) => record.level === "warn");
        assert.equal(warns.length, 1);
        assert.equal(warns[0]!.scope, "vfs.clear-session-prompt-caches");
        assert.match(warns[0]!.message, /清空提示词缓存失败/);
        // 首步抛错后整体短路：file_cache 未被清、token cache 未被 invalidate
        assert.deepEqual(
            await rawListKeys(boom, sessionId, SESSION_KKV_DOMAIN_FILE_CACHE),
            ["full:/a.md"],
        );
        assert.ok(sessionApiPromptTokenCache.get(sessionId) != null);
    });
});
