/**
 * loadOrFillFileCache 读取侧降级单测（huge-card-import-crash）。
 *
 * 覆盖：超限文件（内联字符数 / 压缩 blob 字节）返回占位、不触发 vfs.read
 * 全文、不写 file_cache；查询失败 / 探测 null / cache 命中 / filename 档
 * 的回退与短路行为。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  FileCache  } from "../../src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  registerInternalRow  } from "../helpers/fresh-core.js";
import type { VfsService } from "../../src/internal/domain/model/vfs/vfs-service.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  RuleSnapshotCodec  } from "../../src/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import {  CHARACTER_CARD_BLOB_COMPRESSED_GATE_BYTES, CHARACTER_CARD_MAX_SINGLE_FILE_BYTES  } from "../../src/api/model/vfs/character-card-limits.js";

/** 只实现 read / findContentSize 的探测专用 fake；read 调用即记数。 */
function fakeVfs(options: {
    readonly contentSize:
        | { kind: "inlineChars"; size: number; mtimeMs: number }
        | { kind: "blobCompressedBytes"; size: number; mtimeMs: number }
        | null
        | "throw";
    readonly content?: string;
}): VfsService & { readCalls: () => number } {
    let readCalls = 0;
    const vfs = {
        async read() {
            readCalls++;
            return Result.ok({
                path: "/note.md",
                content: options.content ?? "hello",
                version: 1,
                mtimeMs: 123,
            });
        },
        async findContentSize() {
            if (options.contentSize === "throw") {
                // 错误通道迁移四期：探测失败走 Result.err（不再 throw）
                return Result.err(new Error("probe unsupported"));
            }
            return Result.ok(options.contentSize);
        },
    };
    return Object.assign(vfs, { readCalls: () => readCalls }) as unknown as VfsService &
        { readCalls: () => number };
}

const BASE = {
    sessionId: "s1",
    path: "/note.md",
    status: "full" as const,
};

describe("loadOrFillFileCache 读取侧降级", () => {
    it("内联行字符数超限：返回占位、不 read 全文、不写 file_cache", async () => {
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        const vfs = fakeVfs({
            contentSize: {
                kind: "inlineChars",
                size: CHARACTER_CARD_MAX_SINGLE_FILE_BYTES + 1,
                mtimeMs: 1751718000000,
            },
        });

        registerInternalRow("sessionKkv", sessionKkv);
        const result = await FileCache.loadOrFill({ ...BASE, sessionKkv, vfs });

        assert.match(result.body, /^（文件过大，已跳过，约 \d+ 字符）$/);
        assert.equal(result.body.includes(`${CHARACTER_CARD_MAX_SINGLE_FILE_BYTES + 1}`), true);
        // 占位块携带真实 mtime（CR-1：渲染层会用它生成时间属性，不得是 0/1970）
        assert.equal(result.mtimeMs, 1751718000000);
        assert.equal(vfs.readCalls(), 0, "不得触发 vfs.read 全文");
        assert.equal(
            await sessionKkv.get("s1", SESSION_KKV_DOMAIN_FILE_CACHE, RuleSnapshotCodec.fileCacheKey("full", "/note.md")),
            null,
            "占位结果不得写入 file_cache"
        );
    });

    it("压缩 blob 字节超限（按 4× 折算闸门）：返回占位、不 read、不写 cache", async () => {
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        const vfs = fakeVfs({
            contentSize: {
                kind: "blobCompressedBytes",
                size: CHARACTER_CARD_BLOB_COMPRESSED_GATE_BYTES + 1,
                mtimeMs: 1751718000000,
            },
        });

        registerInternalRow("sessionKkv", sessionKkv);
        const result = await FileCache.loadOrFill({ ...BASE, sessionKkv, vfs });

        assert.match(result.body, /^（文件过大，已跳过，约 \d+ 字符）$/);
        assert.equal(result.mtimeMs, 1751718000000, "blob 占位同样携带真实 mtime");
        assert.equal(vfs.readCalls(), 0);
        assert.equal(
            await sessionKkv.get("s1", SESSION_KKV_DOMAIN_FILE_CACHE, RuleSnapshotCodec.fileCacheKey("full", "/note.md")),
            null
        );
    });

    it("blob 未超压缩闸门：走原 read 路径并写 cache", async () => {
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        const vfs = fakeVfs({
            contentSize: { kind: "blobCompressedBytes", size: 1024 },
            content: "正常正文",
        });

        registerInternalRow("sessionKkv", sessionKkv);
        const result = await FileCache.loadOrFill({ ...BASE, sessionKkv, vfs });

        assert.equal(result.body, "正常正文");
        assert.equal(vfs.readCalls(), 1);
        assert.notEqual(
            await sessionKkv.get("s1", SESSION_KKV_DOMAIN_FILE_CACHE, RuleSnapshotCodec.fileCacheKey("full", "/note.md")),
            null
        );
    });

    it("探测抛错：保守回退原 read 路径（不阻断组装）", async () => {
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        const vfs = fakeVfs({ contentSize: "throw", content: "回退正文" });

        registerInternalRow("sessionKkv", sessionKkv);
        const result = await FileCache.loadOrFill({ ...BASE, sessionKkv, vfs });

        assert.equal(result.body, "回退正文");
        assert.equal(vfs.readCalls(), 1);
    });

    it("探测返回 null（路径不存在/目录行）：走原 read 路径", async () => {
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        const vfs = fakeVfs({ contentSize: null, content: "兜底正文" });

        registerInternalRow("sessionKkv", sessionKkv);
        const result = await FileCache.loadOrFill({ ...BASE, sessionKkv, vfs });

        assert.equal(result.body, "兜底正文");
        assert.equal(vfs.readCalls(), 1);
    });

    it("cache 命中：不探测不读，直接返回缓存", async () => {
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        await sessionKkv.set(
            "s1",
            SESSION_KKV_DOMAIN_FILE_CACHE,
            RuleSnapshotCodec.fileCacheKey("full", "/note.md"),
            JSON.stringify({ body: "缓存正文", mtimeMs: 42 })
        );
        const vfs = fakeVfs({
            contentSize: { kind: "inlineChars", size: CHARACTER_CARD_MAX_SINGLE_FILE_BYTES + 1 },
        });

        registerInternalRow("sessionKkv", sessionKkv);
        const result = await FileCache.loadOrFill({ ...BASE, sessionKkv, vfs });

        assert.equal(result.body, "缓存正文");
        assert.equal(result.mtimeMs, 42);
        assert.equal(vfs.readCalls(), 0);
    });

    it("filename 档：探测拿真实 mtimeMs 写入 cache（不再返回 1970）", async () => {
        // 原用例锁的是「filename 档完全不探测、mtimeMs 恒 0」，那正是本条要改的行为：
        // 组装侧会把它渲染成 createdAt="1970-01-01 …" 送进常驻提示词。
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        const vfs = fakeVfs({
            contentSize: { kind: "inlineChars", size: 1024, mtimeMs: 1751718000000 },
        });

        registerInternalRow("sessionKkv", sessionKkv);
        const result = await FileCache.loadOrFill({
            ...BASE,
            sessionKkv,
            vfs,
            status: "filename",
        });

        assert.equal(result.body, "");
        assert.equal(result.mtimeMs, 1751718000000, "filename 档必须带回真实 mtime");
        assert.equal(vfs.readCalls(), 0, "仍然不得读正文");
        assert.notEqual(
            await sessionKkv.get(
                "s1",
                SESSION_KKV_DOMAIN_FILE_CACHE,
                RuleSnapshotCodec.fileCacheKey("filename", "/note.md")
            ),
            null
        );
    });

    it("探测失败时 filename 档仍返回 body \"\"（不阻断组装）", async () => {
        // 探测抛错 / 返回 null 两种形态都退 0，但组装必须继续走下去。
        const forThrow = createMemorySessionKkv();
        const vfsThrow = fakeVfs({ contentSize: "throw" });
        registerInternalRow("sessionKkv", forThrow);
        const r1 = await FileCache.loadOrFill({
            ...BASE,
            sessionKkv: forThrow,
            vfs: vfsThrow,
            status: "filename",
        });
        assert.equal(r1.body, "");
        assert.equal(r1.mtimeMs, 0);
        assert.equal(vfsThrow.readCalls(), 0);

        const forNull = createMemorySessionKkv();
        const vfsNull = fakeVfs({ contentSize: null });
        registerInternalRow("sessionKkv", forNull);
        const r2 = await FileCache.loadOrFill({
            ...BASE,
            sessionKkv: forNull,
            vfs: vfsNull,
            status: "filename",
        });
        assert.equal(r2.body, "");
        assert.equal(r2.mtimeMs, 0);
        assert.equal(vfsNull.readCalls(), 0);
    });

    it("read 抛错降级：返回 (missing) 但不写 file_cache", async () => {
        // file_cache 命中无条件返回、无 mtime 校验 ⇒ 把 `(missing)` 粘进缓存会让该 path
        // 在本会话余下所有轮次都渲染成 missing 且永不自愈。
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        const vfs = fakeVfs({ contentSize: { kind: "inlineChars", size: 10, mtimeMs: 5 } });
        (vfs as unknown as { read: () => Promise<unknown> }).read = async () =>
            Result.err(new Error("EIO"));

        registerInternalRow("sessionKkv", sessionKkv);
        const result = await FileCache.loadOrFill({ ...BASE, sessionKkv, vfs });

        assert.equal(result.body, "(missing)");
        assert.equal(
            await sessionKkv.get(
                "s1",
                SESSION_KKV_DOMAIN_FILE_CACHE,
                RuleSnapshotCodec.fileCacheKey("full", "/note.md")
            ),
            null,
            "降级来源的 payload 不得写入 file_cache"
        );
    });

    it("降级判据是显式标记而非正文匹配：正文真含 (missing) 仍照常落 cache", async () => {
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        const vfs = fakeVfs({
            contentSize: { kind: "inlineChars", size: 10, mtimeMs: 5 },
            content: "上一轮提示词里写着 (missing) 占位符",
        });

        registerInternalRow("sessionKkv", sessionKkv);
        const result = await FileCache.loadOrFill({ ...BASE, sessionKkv, vfs });

        assert.equal(result.body, "上一轮提示词里写着 (missing) 占位符");
        assert.notEqual(
            await sessionKkv.get(
                "s1",
                SESSION_KKV_DOMAIN_FILE_CACHE,
                RuleSnapshotCodec.fileCacheKey("full", "/note.md")
            ),
            null,
            "正常读取的正文即便含 (missing) 也必须落 cache"
        );
    });

    it("T-WP1③: 统一路径键形——绝对路径 file_cache 以 full:{绝对路径} 命中，miss 回填落同键", async () => {
        const absPath = "/projects/p1/sessions/s1/workplace/大纲.md";
        const sessionKkv = createMemorySessionKkv();
        // di 测试改道（对象装配方案「测试」节）：loadOrFill 的 deps.sessionKkv 改生产内部经 CoreInternal 取内部行，内存假件登记进登记表（deps 字段保留为数据形态）。
        // 预写新键形缓存行（规则快照条目 path 即绝对路径，file_cache 键随之）
        await sessionKkv.set(
            "s1",
            SESSION_KKV_DOMAIN_FILE_CACHE,
            RuleSnapshotCodec.fileCacheKey("full", absPath),
            JSON.stringify({ body: "缓存正文", mtimeMs: 42 })
        );
        const hitVfs = fakeVfs({
            contentSize: { kind: "inlineChars", size: CHARACTER_CARD_MAX_SINGLE_FILE_BYTES + 1 },
        });

        registerInternalRow("sessionKkv", sessionKkv);
        const hit = await FileCache.loadOrFill({ sessionId: "s1", sessionKkv, vfs: hitVfs, path: absPath, status: "full" });
        assert.equal(hit.body, "缓存正文");
        assert.equal(hit.mtimeMs, 42);
        assert.equal(hitVfs.readCalls(), 0, "命中不探测不读盘");

        // miss 回填：写回键恰为 full:{绝对路径}（相对路径旧键 full:/大纲.md 不得出现）
        const missSessionKkv = createMemorySessionKkv();
        const missVfs = fakeVfs({
            contentSize: { kind: "inlineChars", size: 10, mtimeMs: 7 },
            content: "回填正文",
        });
        registerInternalRow("sessionKkv", missSessionKkv);
        const miss = await FileCache.loadOrFill({ sessionId: "s1", sessionKkv: missSessionKkv, vfs: missVfs, path: absPath, status: "full" });
        assert.equal(miss.body, "回填正文");
        assert.notEqual(
            await missSessionKkv.get("s1", SESSION_KKV_DOMAIN_FILE_CACHE, RuleSnapshotCodec.fileCacheKey("full", absPath)),
            null,
            "回填应落在新键形 full:{绝对路径} 下"
        );
        assert.equal(
            await missSessionKkv.get("s1", SESSION_KKV_DOMAIN_FILE_CACHE, RuleSnapshotCodec.fileCacheKey("full", "/大纲.md")),
            null,
            "不得回落域内相对路径旧键"
        );
    });
});
