/**
 * clearSessionPromptCaches 单测：file_cache 域清空、pending 域保留、
 * 故障注入吞错。
 *
 * 用内存 SessionKkv（createMemorySessionKkv）做故障注入，
 * 不依赖真实 DB（DB 集成路径由 character-card-import / vfs-zip-io 测试覆盖）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  SessionPromptCaches  } from "../../src/internal/domain/manager/chat/clear-session-prompt-caches.manager.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  ensureCoreContainerBound, registerInternalRow  } from "../helpers/fresh-core.js";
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

describe("clearSessionPromptCaches", () => {
    it("清空 file_cache，保留 user_vfs_pending", async () => {
        const kkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：clear 的 kkv 参数退役（生产经 CoreContainer 取内部行 sessionKkv），内存假件登记进登记表。
        const sessionId = "s-clear-ok";
        await rawSet(kkv, sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", "a");
        await rawSet(kkv, sessionId, SESSION_KKV_DOMAIN_USER_VFS_PENDING, "queue", "[]");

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
    });

    it("clearDomain 抛错时吞错 + warn 日志（best-effort，不向导入链冒泡）", async () => {
        const boom = createMemorySessionKkv();
        Object.assign(boom, {
            clearDomain: async (): Promise<never> => {
                throw new Error("kkv-boom");
            },
        });
        const sessionId = "s-clear-boom";
        await rawSet(boom, sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", "a");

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
        // 吞错路径下域未被清。
        assert.deepEqual(
            await rawListKeys(boom, sessionId, SESSION_KKV_DOMAIN_FILE_CACHE),
            ["full:/a.md"],
        );
    });
});
