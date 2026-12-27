/**
 * loadOrFillFileCache 读取侧降级单测（huge-card-import-crash）。
 *
 * 覆盖：超限文件（版本管理器 stat 报的字符数超单文件闸门）返回占位、不触发 vfs.read
 * 全文、不写 file_cache；探测失败 / 探测无大小 / cache 命中 / filename 档 / read 失败
 * 的回退与短路行为。
 *
 * 体积探测现在走 vfsVersionManager.stat（size = 正文长度、current.mtimeMs = 当前版本时间），
 * 不再有 findContentSize 的 inlineChars / blobCompressedBytes 两形态，按 4× 折算的压缩 blob
 * 闸门用例随之删除。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  FileCache, type VfsReadSlice  } from "../../src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";
import {  createMemorySessionKkv, fileCacheRepositoryOverSessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  ensureCoreContainerBound, registerInternalRow  } from "../helpers/fresh-core.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import {  CHARACTER_CARD_MAX_SINGLE_FILE_BYTES  } from "../../src/api/model/vfs/character-card-limits.js";

// 纯单测不装代：把登记表实例补绑给 src 侧 CoreContainer 取件口（幂等），管理器取 fileCacheRepository / vfsVersionManager 才不会抛未绑定。
ensureCoreContainerBound();

/** 只实现 read 的读口 fake；read 调用即记数。 */
function fakeReadVfs(content = "hello"): VfsReadSlice & { readCalls: () => number } {
    let readCalls = 0;
    const vfs = {
        async read() {
            readCalls++;
            return Result.ok({
                path: "/note.md",
                content,
                version: 1,
                mtimeMs: 123,
            });
        },
    };
    return Object.assign(vfs, { readCalls: () => readCalls }) as unknown as VfsReadSlice & { readCalls: () => number };
}

/** 登记版本管理器的假件：stat 按给定形态返回体积探测结果。 */
function registerFakeStat(options: { readonly size: number | null; readonly mtimeMs: number } | "throw"): void {
    const stat = async () => {
        if (options === "throw") {
            return Result.err(new Error("probe unsupported"));
        }
        return Result.ok({
            path: "/note.md",
            kind: "file" as const,
            size: options.size,
            current: { version: 1, mtimeMs: options.mtimeMs, source: "user" as const, deleted: false, contentHash: "h" },
            versions: [],
            rule: { kind: "file" as const, inclusionMode: "auto" as const },
            live: true,
        });
    };
    registerInternalRow("vfsVersionManager", { stat } as never);
}

const BASE = {
    sessionId: "s1",
    path: "/note.md",
    status: "full" as const,
};

describe("loadOrFillFileCache 读取侧降级", () => {
    it("字符数超限：返回占位、不 read 全文、不写 file_cache", async () => {
        const sessionKkv = createMemorySessionKkv();
        const vfs = fakeReadVfs();
        registerFakeStat({ size: CHARACTER_CARD_MAX_SINGLE_FILE_BYTES + 1, mtimeMs: 1751718000000 });

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
        const result = await FileCache.loadOrFill({ ...BASE, vfs });

        assert.match(result.body, /^（文件过大，已跳过，约 \d+ 字符）$/);
        assert.equal(result.body.includes(`${CHARACTER_CARD_MAX_SINGLE_FILE_BYTES + 1}`), true);
        // 占位块携带真实 mtime（CR-1：渲染层会用它生成时间属性，不得是 0/1970）
        assert.equal(result.mtimeMs, 1751718000000);
        assert.equal(vfs.readCalls(), 0, "不得触发 vfs.read 全文");
        assert.equal(
            unwrap(await sessionKkv.get("s1", "file_cache", FileCacheCodec.fileCacheKey("full", "/note.md"))),
            null,
            "占位结果不得写入 file_cache"
        );
    });

    it("未超限：走原 read 路径并写 cache", async () => {
        const sessionKkv = createMemorySessionKkv();
        const vfs = fakeReadVfs("正常正文");
        registerFakeStat({ size: 1024, mtimeMs: 1751718000000 });

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
        const result = await FileCache.loadOrFill({ ...BASE, vfs });

        assert.equal(result.body, "正常正文");
        assert.equal(vfs.readCalls(), 1);
        assert.notEqual(
            unwrap(await sessionKkv.get("s1", "file_cache", FileCacheCodec.fileCacheKey("full", "/note.md"))),
            null
        );
    });

    it("探测报错：保守回退原 read 路径（不阻断组装）", async () => {
        const sessionKkv = createMemorySessionKkv();
        const vfs = fakeReadVfs("回退正文");
        registerFakeStat("throw");

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
        const result = await FileCache.loadOrFill({ ...BASE, vfs });

        assert.equal(result.body, "回退正文");
        assert.equal(vfs.readCalls(), 1);
    });

    it("探测没有大小（路径不存在/目录行）：走原 read 路径", async () => {
        const sessionKkv = createMemorySessionKkv();
        const vfs = fakeReadVfs("兜底正文");
        registerFakeStat({ size: null, mtimeMs: 0 });

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
        const result = await FileCache.loadOrFill({ ...BASE, vfs });

        assert.equal(result.body, "兜底正文");
        assert.equal(vfs.readCalls(), 1);
    });

    it("cache 命中：不探测不读，直接返回缓存", async () => {
        const sessionKkv = createMemorySessionKkv();
        unwrap(await sessionKkv.set(
            "s1",
            "file_cache",
            FileCacheCodec.fileCacheKey("full", "/note.md"),
            JSON.stringify({ body: "缓存正文", mtimeMs: 42 })
        ));
        const vfs = fakeReadVfs();
        registerFakeStat({ size: CHARACTER_CARD_MAX_SINGLE_FILE_BYTES + 1, mtimeMs: 1 });

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
        const result = await FileCache.loadOrFill({ ...BASE, vfs });

        assert.equal(result.body, "缓存正文");
        assert.equal(result.mtimeMs, 42);
        assert.equal(vfs.readCalls(), 0);
    });

    it("filename 档：探测拿真实 mtimeMs 写入 cache（不再返回 1970）", async () => {
        const sessionKkv = createMemorySessionKkv();
        const vfs = fakeReadVfs();
        registerFakeStat({ size: 1024, mtimeMs: 1751718000000 });

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
        const result = await FileCache.loadOrFill({
            ...BASE,
            vfs,
            status: "filename",
        });

        assert.equal(result.body, "");
        assert.equal(result.mtimeMs, 1751718000000, "filename 档必须带回真实 mtime");
        assert.equal(vfs.readCalls(), 0, "仍然不得读正文");
        assert.notEqual(
            unwrap(await sessionKkv.get(
                "s1",
                "file_cache",
                FileCacheCodec.fileCacheKey("filename", "/note.md")
            )),
            null
        );
    });

    it("探测失败时 filename 档仍返回 body \"\"、mtime 0（不阻断组装）", async () => {
        const forThrow = createMemorySessionKkv();
        const vfsThrow = fakeReadVfs();
        registerFakeStat("throw");
        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(forThrow));
        const r1 = await FileCache.loadOrFill({
            ...BASE,
            vfs: vfsThrow,
            status: "filename",
        });
        assert.equal(r1.body, "");
        assert.equal(r1.mtimeMs, 0);
        assert.equal(vfsThrow.readCalls(), 0);

        const forNull = createMemorySessionKkv();
        const vfsNull = fakeReadVfs();
        registerFakeStat({ size: null, mtimeMs: 0 });
        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(forNull));
        const r2 = await FileCache.loadOrFill({
            ...BASE,
            vfs: vfsNull,
            status: "filename",
        });
        assert.equal(r2.body, "");
        assert.equal(r2.mtimeMs, 0);
        assert.equal(vfsNull.readCalls(), 0);
    });

    it("read 失败降级：返回 (missing) 但不写 file_cache", async () => {
        // file_cache 命中无条件返回、无 mtime 校验 ⇒ 把 `(missing)` 粘进缓存会让该 path
        // 在本会话余下所有轮次都渲染成 missing 且永不自愈。
        const sessionKkv = createMemorySessionKkv();
        const vfs = fakeReadVfs();
        (vfs as unknown as { read: () => Promise<unknown> }).read = async () =>
            Result.err(new Error("EIO"));
        registerFakeStat({ size: 10, mtimeMs: 5 });

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
        const result = await FileCache.loadOrFill({ ...BASE, vfs });

        assert.equal(result.body, "(missing)");
        assert.equal(
            unwrap(await sessionKkv.get(
                "s1",
                "file_cache",
                FileCacheCodec.fileCacheKey("full", "/note.md")
            )),
            null,
            "降级来源的 payload 不得写入 file_cache"
        );
    });

    it("降级判据是显式标记而非正文匹配：正文真含 (missing) 仍照常落 cache", async () => {
        const sessionKkv = createMemorySessionKkv();
        const vfs = fakeReadVfs("上一轮提示词里写着 (missing) 占位符");
        registerFakeStat({ size: 10, mtimeMs: 5 });

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
        const result = await FileCache.loadOrFill({ ...BASE, vfs });

        assert.equal(result.body, "上一轮提示词里写着 (missing) 占位符");
        assert.notEqual(
            unwrap(await sessionKkv.get(
                "s1",
                "file_cache",
                FileCacheCodec.fileCacheKey("full", "/note.md")
            )),
            null,
            "正常读取的正文即便含 (missing) 也必须落 cache"
        );
    });

    it("T-WP1③: 统一路径键形——绝对路径 file_cache 以 full:{绝对路径} 命中，miss 回填落同键", async () => {
        const absPath = "/projects/p1/sessions/s1/workplace/大纲.md";
        const sessionKkv = createMemorySessionKkv();
        // 预写新键形缓存行（规则条目 path 即绝对路径，file_cache 键随之）
        unwrap(await sessionKkv.set(
            "s1",
            "file_cache",
            FileCacheCodec.fileCacheKey("full", absPath),
            JSON.stringify({ body: "缓存正文", mtimeMs: 42 })
        ));
        const hitVfs = fakeReadVfs();
        registerFakeStat({ size: CHARACTER_CARD_MAX_SINGLE_FILE_BYTES + 1, mtimeMs: 1 });

        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(sessionKkv));
        const hit = await FileCache.loadOrFill({ sessionId: "s1", vfs: hitVfs, path: absPath, status: "full" });
        assert.equal(hit.body, "缓存正文");
        assert.equal(hit.mtimeMs, 42);
        assert.equal(hitVfs.readCalls(), 0, "命中不探测不读盘");

        // miss 回填：写回键恰为 full:{绝对路径}（相对路径旧键 full:/大纲.md 不得出现）
        const missSessionKkv = createMemorySessionKkv();
        const missVfs = fakeReadVfs("回填正文");
        registerFakeStat({ size: 10, mtimeMs: 7 });
        registerInternalRow("fileCacheRepository", fileCacheRepositoryOverSessionKkv(missSessionKkv));
        const miss = await FileCache.loadOrFill({ sessionId: "s1", vfs: missVfs, path: absPath, status: "full" });
        assert.equal(miss.body, "回填正文");
        assert.notEqual(
            unwrap(await missSessionKkv.get("s1", "file_cache", FileCacheCodec.fileCacheKey("full", absPath))),
            null,
            "回填应落在新键形 full:{绝对路径} 下"
        );
        assert.equal(
            unwrap(await missSessionKkv.get("s1", "file_cache", FileCacheCodec.fileCacheKey("full", "/大纲.md"))),
            null,
            "不得回落域内相对路径旧键"
        );
    });
});
