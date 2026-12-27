/**
 * clearSessionPromptCaches 单测：file_cache 域清空、别的域保留、故障注入吞错。
 *
 * 清场已改走 FileCacheRepository（域参数钉死在仓储里），测试用内存 SessionKkv
 * （createMemorySessionKkv）垫出一个同后端的 file_cache 仓储假件做断言与注入，
 * 不依赖真实 DB（DB 集成路径由 character-card-import / vfs-zip-io 测试覆盖）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SessionPromptCaches  } from "../../src/internal/domain/manager/chat/clear-session-prompt-caches.manager.js";
import {  createMemorySessionKkv, fileCacheRepositoryOverSessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  ensureCoreContainerBound, registerInternalRow  } from "../helpers/fresh-core.js";
// 日志捕获必须与 src 侧管理器同血缘（LogFactory 的 sink 注册在各自模块实例上），pkg 侧抓不到 src 的 warn。
import { LogFactory } from "../../src/api/common/log/log-factory.js";
import type { LogRecord } from "@novel-master/core/common";
import { unwrap } from "../helpers/result-unwrap.js";

// 纯单测不装代：把登记表实例补绑给 src 侧 CoreContainer 取件口（幂等），clear 管理器取 fileCacheRepository 才不会抛未绑定。
ensureCoreContainerBound();

type MemoryKkv = ReturnType<typeof createMemorySessionKkv>;

/** 内存 KKV 的裸值读法（本文件断言直接比值）：Result 在测试边界解包。 */
async function rawSet(kkv: MemoryKkv, sessionId: string, domain: string, key: string, value: string): Promise<void> {
    unwrap(await kkv.set(sessionId, domain, key, value));
}

async function rawListKeys(kkv: MemoryKkv, sessionId: string, domain: string): Promise<string[]> {
    return unwrap(await kkv.listKeys(sessionId, domain));
}

async function rawGet(kkv: MemoryKkv, sessionId: string, domain: string, key: string): Promise<string | null> {
    // 内存 kkv 的 get 回原始值（无信封）
    return unwrap(await kkv.get(sessionId, domain, key));
}

describe("clearSessionPromptCaches", () => {
    it("清空 file_cache，别的域（unrelated）保留", async () => {
        const kkv = createMemorySessionKkv();
        // di 测试改道：clear 走 fileCacheRepository 行，同后端假件登记进登记表。
        const sessionId = "s-clear-ok";
        await rawSet(kkv, sessionId, "file_cache", "full:/a.md", "a");
        await rawSet(kkv, sessionId, "unrelated", "queue", "[]");

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(kkv));
        await SessionPromptCaches.clear(sessionId);

        assert.deepEqual(await rawListKeys(kkv, sessionId, "file_cache"), []);
        assert.equal(await rawGet(kkv, sessionId, "unrelated", "queue"), "[]");
    });

    it("clear 抛错时吞错 + warn 日志（best-effort，不向导入链冒泡）", async () => {
        const kkv = createMemorySessionKkv();
        const boom = fileCacheRepositoryOverSessionKkv(kkv);
        Object.assign(boom, {
            clear: async (): Promise<never> => {
                throw new Error("kkv-boom");
            },
        });
        const sessionId = "s-clear-boom";
        await rawSet(kkv, sessionId, "file_cache", "full:/a.md", "a");

        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        try {
            registerInternalRow("fileCacheRepository", boom);
            await assert.doesNotReject(() => SessionPromptCaches.clear(sessionId));
        } finally {
            LogFactory.restoreDefaultSink();
        }

        const warns = records.filter((record) => record.level === "warn");
        assert.equal(warns.length, 1);
        assert.equal(warns[0]!.scope, "vfs.clear-session-prompt-caches");
        assert.match(warns[0]!.message, /清空提示词缓存失败/);
        // 吞错路径下域未被清。
        assert.deepEqual(await rawListKeys(kkv, sessionId, "file_cache"), ["full:/a.md"]);
    });

    it("clear 返回 Err 时同样吞错 + warn（仓储 Result 失败不冒泡）", async () => {
        const kkv = createMemorySessionKkv();
        const failing = fileCacheRepositoryOverSessionKkv(kkv);
        Object.assign(failing, {
            clear: (sessionId: string) => {
                void sessionId;
                return Promise.resolve({ ok: false as const, error: new Error("clear-file-cache refused") });
            },
        });
        const sessionId = "s-clear-err";
        await rawSet(kkv, sessionId, "file_cache", "full:/a.md", "a");

        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        try {
            registerInternalRow("fileCacheRepository", failing);
            await assert.doesNotReject(() => SessionPromptCaches.clear(sessionId));
        } finally {
            LogFactory.restoreDefaultSink();
        }

        const warns = records.filter((record) => record.level === "warn");
        assert.equal(warns.length, 1);
        assert.deepEqual(await rawListKeys(kkv, sessionId, "file_cache"), ["full:/a.md"]);
    });
});
