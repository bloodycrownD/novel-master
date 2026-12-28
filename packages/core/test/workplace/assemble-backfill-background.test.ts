import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
/**
 * workplace 冷 miss 回填写回时序（2026-09-30 冷路径优化）。
 *
 * 病根：冷态 assemble 4780ms 里 77% 花在「压缩 + 落库 file_cache」上
 * （纯读只占 23%），而缓存只是加速层——读侧要的正文已经在手里。本文件
 * 钉死改后契约：
 *
 * - T-BF1 冷 miss：组装结果立即含正文，不等缓存写完（写侧被闸门挂住也返回）
 * - T-BF2 后台写最终落定，缓存可查（回填没被丢掉）
 * - T-BF3 已有缓存行且 hash 一致时不再压缩（昨天的「先 hash 比对」优化
 *   没被改丢）——用 spy 数 FileCacheBlobCodec.compressBodyForBlob 调用次数
 * - T-BF4 后台写失败静默：无 unhandled rejection，组装照常返回
 * - T-BF5 hydrate 语义不变：loadOrFillFileCache 默认仍同步落库
 *
 * T-BF1/T-BF4 需要「写侧被挂住仍能返回」，用内存 kkv 的 set 闸门表达。
 */
import {  Result  } from "../../src/api/common/errors/result.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { SessionKkvPort } from "../../src/api/model/session-kkv/session-kkv.js";
import {  FileCache, type VfsReadSlice  } from "../../src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import { Hash } from "../../src/api/common/util/hash.js";
import type { AgentPromptLayout } from "../../src/api/model/prompt/agent-prompt-layout.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  fileCacheRepositoryOverSessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import type { FileCacheRepository } from "../../src/internal/domain/repository/session-kkv/impl/file-cache.repository.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  WorkplaceDisplayAssembler  } from "../../src/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

novelMasterTestFixture();

/** 改文件规则：整份覆盖写到文件条目上（文件条目必须已存在）。 */
async function setFileRule(path: string, inclusionMode: "show"): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(path, { kind: "file", inclusionMode }));
}

const LAYOUT: Pick<AgentPromptLayout, "workplace"> = { workplace: "【done】" };

/** 轻量 vfs 读口 fake：只实现回填要的 read（体积探测走真 vfsVersionManager.stat）。 */
function fakeVfs(content: string): VfsReadSlice {
    return {
        async read() {
            return Result.ok({
                path: "/note.md",
                content,
                version: 1,
                mtimeMs: 1_700_000_000_000,
            });
        },
    };
}

/**
 * 在真实 file_cache 仓储外面套一层 set 闸门：set 先挂住不 resolve，用于表达
 * 「写侧还在跑，读侧已经能返回」。file_cache 域的读写清已收进仓储，闸门跟着
 * 挪到 fileCacheRepository 行上。
 */
function gatedFileCache(inner: FileCacheRepository): { repo: FileCacheRepository; releaseSets: () => void; setCalls: () => number } {
    const gates: (() => void)[] = [];
    let setCount = 0;
    const repo = {
        get: (sessionId: string, key: string) => inner.get(sessionId, key),
        getByKeys: (sessionId: string, keys: readonly string[]) => inner.getByKeys(sessionId, keys),
        set: async (sessionId: string, key: string, value: string) => {
            setCount++;
            await new Promise<void>((resolve) => gates.push(resolve));
            return inner.set(sessionId, key, value);
        },
        clear: (sessionId: string) => inner.clear(sessionId),
    } as unknown as FileCacheRepository;
    return {
        repo,
        releaseSets: () => {
            while (gates.length > 0) {
                gates.shift()!();
            }
        },
        setCalls: () => setCount,
    };
}

/** 让出足够多的宏任务，等后台回填（推迟一个宏任务）真正被调度起来。 */
async function flushMacrotasks(times = 4): Promise<void> {
    for (let i = 0; i < times; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}


/** Outcome 收窄：本文件用例只关心 completed 分支（中止语义在 abort-fingerprint 套件）。 */
async function assembleDisplay(...args: Parameters<typeof WorkplaceDisplayAssembler.assemble>) {
    return outcomeValue(await WorkplaceDisplayAssembler.assemble(...args));
}

describe("workplace 冷 miss 回填后台化", () => {
    it("T-BF1 冷 miss：组装结果立即含正文，缓存写侧被闸门挂住也照样返回", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const inner = testSessionKkv(ctx.conn);
        const realFileCache = getInternalRow("fileCacheRepository");
        const { repo: gated, releaseSets, setCalls } = gatedFileCache(realFileCache);
        const vfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await vfs.write(`${root}/cold.md`, "冷态正文ABC");
        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        await setFileRule(`${root}/cold.md`, "show");

        registerInternalRow("fileCacheRepository", gated);
        try {
            // 写侧被闸门挂死：file_cache 的仓储 set 永不 resolve。改后 assemble
            // 既不 await 它、也不等它被调度，所以这一行必须返回；若实现仍同步
            // await set，本用例会挂在闸门上（event loop 空转 → cancelled）而红。
            const out = await assembleDisplay(session.id, { workplace: wt, workplaceRootPath: root, vfs, layout: LAYOUT });

            assert.match(out.workplaceDisplay, /冷态正文ABC/);
            assert.deepEqual(out.prefixPaths, [`${root}/cold.md`]);
            assert.equal(unwrap(await inner.get(session.id, "file_cache", FileCacheCodec.fileCacheKey("full", `${root}/cold.md`))), null, "assemble 返回时缓存写还没落库——正文不靠缓存交到读者手里");

            // 让一个宏任务过去：后台回填此时才被调度起来（写侧推迟到宏任务是
            // 为了不跟同轮 vfs.read 抢 JS 线程），随后被闸门挂住不落库。
            await flushMacrotasks();
            assert.equal(setCalls(), 1, "后台回填确实被发起了（只是没等它）");
            assert.equal(unwrap(await inner.get(session.id, "file_cache", FileCacheCodec.fileCacheKey("full", `${root}/cold.md`))), null, "写侧挂起期间缓存仍查不到");
        } finally {
            // 收尾必须无条件执行：闸门不放行的话 pending 集合里的 promise 永不
            // 落定，后续用例的 settlePendingFileCacheBackfills 会一起挂死。
            releaseSets();
            await FileCache.settlePendingBackfills();
        }
    });

    it("T-BF2 缓存最终被回填：后台写落定后 kkv 可查到同一份正文", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const vfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await vfs.write(`${root}/fill.md`, "后台回填正文XYZ");
        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        await setFileRule(`${root}/fill.md`, "show");

        const out = await assembleDisplay(session.id, { workplace: wt, workplaceRootPath: root, vfs, layout: LAYOUT });
        assert.match(out.workplaceDisplay, /后台回填正文XYZ/);

        // 后台写的可观测闸门：settle 后缓存必须已经落库。
        // 若实现把回填直接丢掉（只返回不写），这里必然 null → 红。
        await FileCache.settlePendingBackfills();
        const raw = unwrap(await sk.get(session.id, "file_cache", FileCacheCodec.fileCacheKey("full", `${root}/fill.md`)));
        assert.notEqual(raw, null, "后台回填必须最终落库");
        const payload = FileCacheCodec.parseFileCachePayload(raw!);
        assert.ok(payload.ok);
        assert.equal(payload.value.body, "后台回填正文XYZ");
    });

    it("T-BF3 已有缓存行且 blob 同 hash：不再压缩（昨天的免重压缩优化未被改丢）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sk = testSessionKkv(ctx.conn);
        const vfs = ctx.sessionVfs(project.id, session.id);
        const body = `同内容不回填-${testIsolationSuffix()}`;
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await vfs.write(`${root}/same.md`, body);
        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        await setFileRule(`${root}/same.md`, "show");
        const scope = session.id;
        const deps = { workplace: wt, workplaceRootPath: root, vfs, layout: LAYOUT };
        // body 带 testIsolationSuffix 唯一 → 按 hash 计数与「本用例只落 1 行」等价
        // （夹具内存库由本文件所有用例共享，全表 COUNT(*) 不可用）
        const blobCountFor = async (): Promise<number> => {
            const rows = await ctx.conn.query<{ n: number }>("SELECT COUNT(*) AS n FROM session_file_cache_blob WHERE content_hash = ?", [Hash.sha256Hex(body)]);
            return Number(rows[0]!.n);
        };

        // 第一次：blob 尚不存在，必然真压缩一次，压缩后 blob 落库。
        await assembleDisplay(scope, deps);
        await FileCache.settlePendingBackfills();
        assert.equal(await blobCountFor(), 1, "首次回填落 1 行 blob");

        // 清 file_cache 引用行（blob 保留）模拟「置位/压缩后清域、内容未变」：
        // 下一次 assemble 仍会 miss → 读 VFS → 回填，但 blob 已存在。
        // 契约：set 侧的「先 hash 比对、命中即免压缩」必须仍然生效。
        unwrap(await sk.clearDomain(session.id, "file_cache"));
        const out = await assembleDisplay(scope, deps);
        assert.ok(out.workplaceDisplay.includes(body), "二次组装仍出正文（自愈重读）");
        await FileCache.settlePendingBackfills();

        assert.equal(await blobCountFor(), 1, "同内容二次回填未产生新 blob 行（免重压缩在 DB 层的可观测形态）");
        // 注：DB 层区分不了「压缩被跳过」与「压缩后被 INSERT OR IGNORE 丢弃」，
        // 钉死调用次数的强判据在 assemble-backfill-no-recompress.test.ts
        // （mock.module spy）。
    });

    it("T-BF3b 免重压缩（spy 级）见独立文件 assemble-backfill-no-recompress.test.ts", () => {
        // mock.module 必须在被测模块 import 之前注册，而本文件已静态 import
        // 了 create-session-kkv-service（→ sqlite repository → blob codec），
        // 同文件内再 mock 已经太晚。故独立成文件。
        assert.ok(true);
    });

    it("T-BF4 后台写失败静默：仓储 set 抛错不冒泡、无 unhandled rejection", async () => {
        const boom = new Error("模拟后台写失败");
        const vfs = fakeVfs("失败静默正文");
        const failingFileCache = {
            get: (sessionId: string, key: string) => Promise.resolve(Result.ok(null)),
            getByKeys: (sessionId: string, keys: readonly string[]) => Promise.resolve(Result.ok(new Map<string, string>())),
            set: (): Promise<never> => Promise.reject(boom),
            clear: (sessionId: string) => Promise.resolve(Result.ok(undefined)),
        } as unknown as FileCacheRepository;
        const deps = {
            sessionId: "bf4",
            vfs,
            path: "/note.md",
            status: "full" as const,
        };

        registerInternalRow("fileCacheRepository", failingFileCache);
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => {
            unhandled.push(reason);
        };
        process.on("unhandledRejection", onUnhandled);
        try {
            // deferBackfillWrite: set 必抛——返回仍须是正文，不能冒泡
            const { FileCache: FileCacheMod } = await import("../../src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js");
            const payload = await FileCacheMod.fillFromVfs(deps, { deferBackfillWrite: true });
            assert.equal(payload.body, "失败静默正文");
            await FileCache.settlePendingBackfills();
            // 让 unhandledRejection 的检测窗口过去（Node 默认在微任务轮后派发）
            await new Promise((r) => setTimeout(r, 20));
        } finally {
            process.off("unhandledRejection", onUnhandled);
        }
        assert.deepEqual(
            unhandled.filter((r) => r === boom),
            [],
            "后台写 rejection 必须被吞掉，不留 unhandledRejection"
        );
    });

    it("T-BF6 回填推迟到宏任务：assemble 返回那一刻写侧还没被调度", async () => {
        // fflate 的 zlibSync 是同步 CPU 工作，直接 void write() 虽不 await，
        // 仍会跟同轮 vfs.read 抢 JS 线程（实测 375ms vs 推迟后 128ms）。
        // 本用例钉死「推迟一个宏任务」这个时序：assemble resolve 的同一轮
        // 微任务里，write 一次都没被调用过。
        const inner = createMemoryLikeKkv();
        let setCalls = 0;
        const counted = fileCacheRepositoryOverSessionKkv(inner);
        const kkv = {
            get: (sessionId: string, key: string) => counted.get(sessionId, key),
            getByKeys: (sessionId: string, keys: readonly string[]) => counted.getByKeys(sessionId, keys),
            set: async (sessionId: string, key: string, value: string) => {
                setCalls++;
                return counted.set(sessionId, key, value);
            },
            clear: (sessionId: string) => counted.clear(sessionId),
        } as unknown as FileCacheRepository;
        const { FileCache: FileCacheMod } = await import("../../src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js");
        registerInternalRow("fileCacheRepository", kkv);
        const payload = await FileCacheMod.fillFromVfs(
            {
                sessionId: "bf6",
                vfs: fakeVfs("宏任务推迟正文"),
                path: "/note.md",
                status: "full",
            },
            { deferBackfillWrite: true }
        );

        assert.equal(payload.body, "宏任务推迟正文", "读侧结果不受调度时机影响");
        assert.equal(setCalls, 0, "assemble/fill 返回的同一轮里后台写尚未被调度（必须推迟到宏任务）");

        await FileCache.settlePendingBackfills();
        assert.equal(setCalls, 1, "宏任务过后后台写被调度一次");
        const deferred = FileCacheCodec.parseFileCachePayload((unwrap(await inner.get("bf6", "file_cache", "full:/note.md")))!);
        assert.ok(deferred.ok);
        assert.equal(deferred.value.body, "宏任务推迟正文");
    });

    it("T-BF5 hydrate 语义不变：loadOrFillFileCache 默认同步落库（返回即可查）", async () => {
        const inner = createMemoryLikeKkv();
        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(inner));
        const payload = await FileCache.loadOrFill({
            sessionId: "bf5",
            vfs: fakeVfs("同步落库正文"),
            path: "/note.md",
            status: "full",
        });
        assert.equal(payload.body, "同步落库正文");
        // 未加 defer 选项：await 返回时缓存必须已经在（不改 hydrate 语义）
        const raw = unwrap(await inner.get("bf5", "file_cache", "full:/note.md"));
        assert.notEqual(raw, null, "默认路径仍同步写回 file_cache");
        const stored = FileCacheCodec.parseFileCachePayload(raw!);
        assert.ok(stored.ok);
        assert.equal(stored.value.body, "同步落库正文");
    });
});

/** 内存 kkv（自带计数不必要，与门控 kkv 配套使用）。 */
function createMemoryLikeKkv(): SessionKkvPort {
    const map = new Map<string, string>();
    const slot = (s: string, d: string, k: string) => `${s}\0${d}\0${k}`;
    return {
        async get(s, d, k) {
            return Result.ok(map.get(slot(s, d, k)) ?? null);
        },
        async getByKeys(s, d, ks) {
            const out = new Map<string, string>();
            for (const k of ks) {
                const v = map.get(slot(s, d, k));
                if (v != null) {
                    out.set(k, v);
                }
            }
            return Result.ok(out);
        },
        async set(s, d, k, v) {
            map.set(slot(s, d, k), v);
            return Result.ok(undefined);
        },
        async delete(s, d, k) {
            map.delete(slot(s, d, k));
            return Result.ok(undefined);
        },
        async clearDomain(s, d) {
            for (const key of [...map.keys()]) {
                if (key.startsWith(`${s}\0${d}\0`)) {
                    map.delete(key);
                }
            }
            return Result.ok(undefined);
        },
    };
}
