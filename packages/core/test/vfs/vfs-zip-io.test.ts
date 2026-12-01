import {  DefaultVfsZipIoService  } from "../../src/service/vfs/impl/vfs-zip-io.service.js";
import {  DefaultCharacterCardImportService  } from "../../src/service/vfs/impl/character-card-import.service.js";
import {  SqliteVfsEntryRepository  } from "../../src/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unzipSync, zipSync  } from "fflate";
import {  type VfsService  } from "@novel-master/core/vfs";
import {  CharacterCardToMdTree  } from "../../src/domain/character-card/logic/character-card-to-md-tree.js";
import {  VfsZipBuild  } from "../../src/domain/vfs/logic/vfs-zip-build.js";
import {  SqliteVfsContentStore  } from "../../src/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import {  WorkplaceServiceFactory  } from "@novel-master/core/workplace";
import {  SqliteWorkplaceRepository  } from "../../src/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import type { WorkplaceDirRule } from "../../src/domain/workplace/model/workplace-types.js";
import type { WorkplaceRepository } from "../../src/domain/workplace/repositories/workplace.port.js";
import {  VfsZipValidate  } from "../../src/domain/vfs/logic/vfs-zip-validate.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT  } from "../../src/domain/session-kkv/model/session-kkv-domains.js";
import {  sessionApiPromptTokenCache  } from "../../src/infra/tokenizer/logic/session-api-prompt-token-cache.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  buildGbkFilenameZip  } from "./helpers/gbk-zip-fixture.js";
import {  LogFactory  } from "@novel-master/core/log";
import type { LogRecord } from "@novel-master/core/log";
import {  tCore  } from "../helpers/core-i18n.js";

async function listFilePaths(vfs: VfsService, dir = "/"): Promise<string[]> {
    const entries = unwrap(await vfs.list(dir, { recursive: true }));
    return entries
        .filter((entry) => entry.kind === "file")
        .map((entry) => entry.path)
        .sort();
}

novelMasterTestFixture();

describe("VfsZipIoService", () => {
    it("T-IO1: ZIP 导出仍为明文文件内容（不出现 null 伪串）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write("/plain.md", "中文正文-zip-io1");
        await vfs.write("/empty.md", "");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const bytes = unwrap(await zipSvc.export({
            kind: "session",
            projectId: project.id,
            sessionId: session.id,
        }));
        const entries = unzipSync(bytes);
        assert.equal(new TextDecoder().decode(entries["plain.md"]!), "中文正文-zip-io1");
        assert.equal(new TextDecoder().decode(entries["empty.md"]!), "");
        assert.notEqual(new TextDecoder().decode(entries["plain.md"]!), "null");
    });

    it("Z2: global export has no projects/ prefix", async () => {
        const ctx = getNovelMasterTestContext();
        await ctx.globalVfs().write("/x.md", "X");
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const bytes = unwrap(await zipSvc.export({ kind: "global" }));
        const names = Object.keys(unzipSync(bytes));
        assert.ok(names.includes("x.md"));
        assert.ok(!names.some((n) => n.startsWith("template/")));
        assert.ok(!names.some((n) => n.startsWith("projects/")));
    });

    it("Z3: import replaces domain file tree", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write("/old.md", "old");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import({ kind: "session", projectId: project.id, sessionId: session.id }, VfsZipBuild.build(new Map([["new.md", "new"]])), { confirmed: true }));

        await rejectsErr(() => vfs.read("/old.md"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        const read = unwrap(await vfs.read("/new.md"));
        assert.equal(read.content, "new");
    });

    /**
   * L1-1 / core1-C-2（OQ3 乙案）blob 口径牙齿：导入替换链跑完后，**被替换掉的
   * 独有内容**不得留下 `ref_count <= 0` 的 `vfs_content_blob` 行。
   *
   * 机理（见 `vfs-tree-copy.ts` `sweepRevisionsUnderScope` 的 @remarks）：
   * Wave C 的 CS-06/CS-07 把 blob DELETE 触发器换成带 `vfs_entry` 守卫的 v2，
   * 所以 sweep 三步跑完时旧 blob 计数落到 0、**行留着**；而 `vfs_entry` 上零
   * 触发器，紧随的 `deleteVfsPrefix` 不会回头收它。收残留只能靠
   * `DeferredBlobGc.run` —— 本链（zip 导入）**从不调**它（另 5 处调用点里没有
   * `vfs-zip-io.service.ts`）。本用例钉住这个口径：**红了就是该升方案甲（补 gc）**。
   *
   * 内容取「本次唯一」（带 isolation suffix）⇒ 不会被别的 entry/revision 共享，
   * 所以残留若有必然是这条链自己留下的，不会被别处的引用掩盖。
   */
    it("T-ZIP-GC-RESIDUE: 导入替换后无 ref_count<=0 的 blob 残留行", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);

        // 独有内容：只被这一个文件引用，删掉它不会有别处引用兜底
        const oldBody = `zip-gc-residue-old-${suffix}`;
        await vfs.write("/old.md", oldBody);
        // put 幂等（已有行直接返回 hash），不产生副作用
        const oldHash = await new SqliteVfsContentStore(ctx.conn).put(oldBody);

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import({ kind: "session", projectId: project.id, sessionId: session.id }, VfsZipBuild.build(new Map([["new.md", `zip-gc-residue-new-${suffix}`]])), { confirmed: true }));

        const residue = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_content_blob
    WHERE content_hash = ? AND ref_count <= 0`,
            [oldHash]
        );
        assert.equal(Number(residue[0]!.n), 0, "zip 导入替换后不应残留 ref_count<=0 的 blob 行（本链不调 DeferredBlobGc.run）");
    });

    it("markdown front matter passes UTF-8 zip validation", () => {
        const content = "---\ntitle: x\n---\n# Hi\n";
        const bytes = new TextEncoder().encode(content);
        const decoded = VfsZipValidate.decodeUtf8Entry(bytes, "xxx.md");
        assert.ok(decoded.ok);
        assert.equal(decoded.value, content);
    });

    it("Z4: invalid UTF-8 rejects import without changing domain", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write("/keep.md", "keep");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const invalidUtf8Zip = zipSync({
            "bad.md": new Uint8Array([0xff, 0xfe, 0x80]),
        });
        await rejectsErr(
            () => zipSvc.import({ kind: "session", projectId: project.id, sessionId: session.id }, invalidUtf8Zip, { confirmed: true }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_UTF8"),
        );

        const still = unwrap(await vfs.read("/keep.md"));
        assert.equal(still.content, "keep");
    });

    // CS-05 分片提交后语义变更：失败片回滚 + **补偿删除半棵新树**，但**不恢复旧
    // 内容**（旧内容早在段 B0 就被删）。用例名里的「整事务回滚」按新口径改写，
    // 否则后来者会按名字误判语义。
    it("Z5: 片失败 → 原始 Error 抛出、半棵新树被补偿删除、旧内容不恢复", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write("/before.md", "before");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: { throwOnInsertLogical: "/new.md" },
        });
        const zipBytes = VfsZipBuild.build(
            new Map([
                ["before.md", "mutated"],
                ["new.md", "new"],
            ])
        );

        // 测试钩子直抛分支绕过了 IMPORT_FAILED 包装 ⇒ 抛出的是原始 Error。
        await assert.rejects(
            () => zipSvc.import({ kind: "session", projectId: project.id, sessionId: session.id }, zipBytes, { confirmed: true }),
            (e: unknown) => e instanceof Error && e.message === "test import failure"
        );

        await rejectsErr(() => vfs.read("/new.md"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        // 补偿把目标前缀清空（releaseAndDeleteVfsPrefix）⇒ 旧内容不再存在。
        await rejectsErr(() => vfs.read("/before.md"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("Z6: import without confirmed does not change domain", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write("/stay.md", "stay");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const zipBytes = VfsZipBuild.build(new Map([["other.md", "x"]]));
        await rejectsErr(
            zipSvc.import({ kind: "session", projectId: project.id, sessionId: session.id }, zipBytes, { confirmed: false }),
            (e: unknown) => assert.ok(AppErrorOps.is(e, "VFS_ZIP_NOT_CONFIRMED"))
        );
        const read = unwrap(await vfs.read("/stay.md"));
        assert.equal(read.content, "stay");
    });

    it("export/import preserves explicit empty directory", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-empty-dir-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.mkdir("/test"));
        await vfs.write("/note.md", "x");
        assert.ok(
            (unwrap(await vfs.list("/"))).some((e) => e.kind === "directory" && e.path === "/test"),
            "mkdir should create /test directory row"
        );

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const exported = unwrap(await zipSvc.export(scope));
        const names = Object.keys(unzipSync(exported));
        assert.ok(names.includes("test/"), `expected test/ dir marker, got ${names.join(",")}`);

        await vfs.write("/note.md", "mutated", { versionCheck: false });
        unwrap(await vfs.delete("/test", { recursive: true }));

        unwrap(await zipSvc.import(scope, exported, { confirmed: true }));

        const entries = unwrap(await vfs.list("/", { recursive: false }));
        assert.ok(
            entries.some((e) => e.kind === "directory" && e.path === "/test"),
            "empty directory /test should exist after import"
        );
        assert.equal((unwrap(await vfs.read("/note.md"))).content, "x");
    });

    it("session export bytes round-trip import with UTF-8 text", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rt-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/ddd/love_message.txt", "你好\nline2");
        await vfs.write("/note.md", "ascii");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const exported = unwrap(await zipSvc.export(scope));
        unwrap(await zipSvc.import(scope, exported, { confirmed: true }));

        assert.deepEqual(await listFilePaths(vfs), ["/ddd/love_message.txt", "/note.md"]);
        assert.equal((unwrap(await vfs.read("/ddd/love_message.txt"))).content, "你好\nline2");
        assert.equal((unwrap(await vfs.read("/note.md"))).content, "ascii");
    });

    it("Z7: same ZIP bytes yield identical file paths in two session scopes", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-z7-${testIsolationSuffix()}`));
        const sessionA = unwrap(await ctx.sessions.create(project.id));
        const sessionB = unwrap(await ctx.sessions.create(project.id));
        const zipBytes = VfsZipBuild.build(
            new Map([
                ["alpha.md", "alpha"],
                ["dir/beta.md", "beta"],
            ])
        );
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const scopeA = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: sessionA.id,
        };
        const scopeB = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: sessionB.id,
        };
        unwrap(await zipSvc.import(scopeA, zipBytes, { confirmed: true }));
        unwrap(await zipSvc.import(scopeB, zipBytes, { confirmed: true }));

        const pathsA = await listFilePaths(ctx.sessionVfs(project.id, sessionA.id));
        const pathsB = await listFilePaths(ctx.sessionVfs(project.id, sessionB.id));
        assert.deepEqual(pathsA, pathsB);
        assert.deepEqual(pathsA, ["/alpha.md", "/dir/beta.md"]);
    });

    it("phase A invalid UTF-8 does not reach deleteVfsPrefix", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-val-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        let deleteReached = false;
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                onBeforeDeletePrefix: () => {
                    deleteReached = true;
                },
            },
        });
        const invalidUtf8Zip = zipSync({
            "bad.md": new Uint8Array([0xff, 0xfe, 0x80]),
        });
        await rejectsErr(
            () => zipSvc.import({ kind: "session", projectId: project.id, sessionId: session.id }, invalidUtf8Zip, { confirmed: true }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_UTF8"),
        );
        assert.equal(deleteReached, false);
    });

    it("phase A parent-segment path does not reach deleteVfsPrefix", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-path-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        let deleteReached = false;
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                onBeforeDeletePrefix: () => {
                    deleteReached = true;
                },
            },
        });
        const zipWithParent = zipSync({
            "../escape.md": new TextEncoder().encode("x"),
        });
        await rejectsErr(
            () => zipSvc.import({ kind: "session", projectId: project.id, sessionId: session.id }, zipWithParent, { confirmed: true }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH"),
        );
        assert.equal(deleteReached, false);
    });

    it("project scope export round-trips template tree", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P2-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write("/t.md", "T");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const bytes = unwrap(await zipSvc.export({ kind: "project", projectId: project.id }));
        const names = Object.keys(unzipSync(bytes));
        assert.ok(names.includes("t.md"));

        unwrap(await zipSvc.import({ kind: "project", projectId: project.id }, VfsZipBuild.build(new Map([["t.md", "T2"]])), { confirmed: true }));
        const read = unwrap(await pvfs.read("/t.md"));
        assert.equal(read.content, "T2");
    });

    it("skips __MACOSX and .DS_Store junk entries on import", async () => {
        const ctx = getNovelMasterTestContext();
        const zip = VfsZipBuild.build(
            new Map([
                ["readme.md", "ok"],
                ["__MACOSX/._readme.md", ""],
                [".DS_Store", ""],
            ])
        );
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import({ kind: "global" }, zip, { confirmed: true }));
        const paths = await listFilePaths(ctx.globalVfs());
        assert.deepEqual(paths, ["/readme.md"]);
    });

    it("session ZIP imports into project template scope", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-zip-cross-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const content = "你好";
        await svfs.write("/ddd/love_message.txt", content);

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const zipBytes = unwrap(await zipSvc.export({
            kind: "session",
            projectId: project.id,
            sessionId: session.id,
        }));

        unwrap(await zipSvc.import({ kind: "project", projectId: project.id }, zipBytes, { confirmed: true }));

        const pvfs = ctx.projectVfs(project.id);
        const read = unwrap(await pvfs.read("/ddd/love_message.txt"));
        assert.equal(read.content, content);
    });

    it("Z8: GBK 中文路径 ZIP 导入后列表路径正确", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-z8-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        const logicalPath = "笔记/第一章.md";
        const zipBytes = buildGbkFilenameZip([{ logicalPath, content: "GBK 正文" }]);

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(scope, zipBytes, { confirmed: true }));

        const paths = await listFilePaths(vfs);
        assert.deepEqual(paths, [`/${logicalPath}`]);
        assert.equal((unwrap(await vfs.read(`/${logicalPath}`))).content, "GBK 正文");
    });

    it("Z9: GBK ZIP 全量覆盖后无旧文件残留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-z9-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/old.md", "旧内容");

        const zipBytes = buildGbkFilenameZip([{ logicalPath: "new.md", content: "新内容" }]);
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(scope, zipBytes, { confirmed: true }));

        const paths = await listFilePaths(vfs);
        assert.deepEqual(paths, ["/new.md"]);
        await rejectsErr(() => vfs.read("/old.md"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read("/new.md"))).content, "新内容");
    });

    it("T-Z1: directoryPath 缺省 ≡ /，行为同旧整域替换", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/old.md", "old");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(scope, VfsZipBuild.build(new Map([["new.md", "new"]])), {
            confirmed: true,
        }));

        await rejectsErr(() => vfs.read("/old.md"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read("/new.md"))).content, "new");
    });

    it("T-Z2: 导出 /a 时 ZIP 无 /b 内容", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz2-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/a/foo.txt", "A");
        await vfs.write("/b/bar.txt", "B");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const bytes = unwrap(await zipSvc.export(scope, { directoryPath: "/a" }));
        const names = Object.keys(unzipSync(bytes));
        assert.ok(names.includes("foo.txt"), `got ${names.join(",")}`);
        assert.ok(!names.includes("bar.txt"));
        assert.ok(!names.some((n) => n.includes("b/")));
    });

    it("T-Z3: 导入 /a 后 /b 不变且 /a 与 ZIP 一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz3-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/a/old.txt", "old");
        await vfs.write("/b/keep.txt", "keep");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(scope, VfsZipBuild.build(new Map([["fresh.txt", "fresh"]])), {
            confirmed: true,
            directoryPath: "/a",
        }));

        await rejectsErr(() => vfs.read("/a/old.txt"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read("/a/fresh.txt"))).content, "fresh");
        assert.equal((unwrap(await vfs.read("/b/keep.txt"))).content, "keep");
    });

    it("T-Z4: confirmed:false / 非法 UTF-8 → 子树与兄弟均不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz4-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/a/stay.txt", "stay-a");
        await vfs.write("/b/stay.txt", "stay-b");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        await rejectsErr(
            zipSvc.import(scope, VfsZipBuild.build(new Map([["x.txt", "x"]])), {
                confirmed: false,
                directoryPath: "/a",
            }),
            (e: unknown) => assert.ok(AppErrorOps.is(e, "VFS_ZIP_NOT_CONFIRMED"))
        );

        const invalidUtf8Zip = zipSync({
            "bad.md": new Uint8Array([0xff, 0xfe, 0x80]),
        });
        await rejectsErr(
            zipSvc.import(scope, invalidUtf8Zip, {
                confirmed: true,
                directoryPath: "/a",
            }),
            (e: unknown) => assert.ok(AppErrorOps.is(e, "VFS_ZIP_INVALID_UTF8")),
        );

        assert.equal((unwrap(await vfs.read("/a/stay.txt"))).content, "stay-a");
        assert.equal((unwrap(await vfs.read("/b/stay.txt"))).content, "stay-b");
    });

    it("T-Z5: 恶意 ../ entry → 失败不删子树", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz5-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/a/keep.txt", "keep");
        let deleteReached = false;
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                onBeforeDeletePrefix: () => {
                    deleteReached = true;
                },
            },
        });
        const zipWithParent = zipSync({
            "../escape.md": new TextEncoder().encode("x"),
        });
        await rejectsErr(
            () =>
                zipSvc.import(scope, zipWithParent, {
                    confirmed: true,
                    directoryPath: "/a",
                }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH"),
        );
        assert.equal(deleteReached, false);
        assert.equal((unwrap(await vfs.read("/a/keep.txt"))).content, "keep");
    });

    it("T-Z6: directoryPath=/a 且 entries 全为首段 a/... → INVALID_PATH，子树不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz6-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/a/keep.txt", "keep");
        let deleteReached = false;
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                onBeforeDeletePrefix: () => {
                    deleteReached = true;
                },
            },
        });
        await rejectsErr(
            () =>
                zipSvc.import(
                    scope,
                    VfsZipBuild.build(
                        new Map([
                            ["a/foo.txt", "foo"],
                            ["a/bar.md", "bar"],
                        ])
                    ),
                    { confirmed: true, directoryPath: "/a" }
                ),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH"),
        );
        assert.equal(deleteReached, false);
        assert.equal((unwrap(await vfs.read("/a/keep.txt"))).content, "keep");
        await rejectsErr(() => vfs.read("/a/a/foo.txt"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("directoryPath 指向 file 时 export/import 均 INVALID_PATH", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-file-path-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/note.md", "note");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        // export / import 两分支都直抛 AppError，按 key 断言。
        const assertInvalidPath = (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH");

        await rejectsErr(() => zipSvc.export(scope, { directoryPath: "/note.md" }), assertInvalidPath);
        await rejectsErr(
            () =>
                zipSvc.import(scope, VfsZipBuild.build(new Map([["x.txt", "x"]])), {
                    confirmed: true,
                    directoryPath: "/note.md",
                }),
            assertInvalidPath,
        );
        assert.equal((unwrap(await vfs.read("/note.md"))).content, "note");
    });

    it("空 ZIP 导入非根子树仍保留目标目录行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-empty-sub-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.mkdir("/a"));
        await vfs.write("/a/old.txt", "old");
        await vfs.write("/b/sib.txt", "sib");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(scope, VfsZipBuild.build(new Map()), {
            confirmed: true,
            directoryPath: "/a",
        }));

        const rootEntries = unwrap(await vfs.list("/", { recursive: false }));
        assert.ok(
            rootEntries.some((e) => e.kind === "directory" && e.path === "/a"),
            "empty ZIP import should retain /a directory row"
        );
        await rejectsErr(() => vfs.read("/a/old.txt"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read("/b/sib.txt"))).content, "sib");
    });

    it("T-Z7: directoryPath=/a 且 entries 为 foo.txt（首段 ≠ a）→ 导入成功", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz7-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await vfs.write("/a/old.txt", "old");
        await vfs.write("/b/sib.txt", "sib");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(scope, VfsZipBuild.build(new Map([["foo.txt", "foo"]])), {
            confirmed: true,
            directoryPath: "/a",
        }));

        assert.equal((unwrap(await vfs.read("/a/foo.txt"))).content, "foo");
        await rejectsErr(() => vfs.read("/a/old.txt"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read("/b/sib.txt"))).content, "sib");
    });

    it("T-IC2: session scope ZIP 导入后清空 rule_snapshot/file_cache 并失效 token cache", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tic2-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, "canon", "snap");
        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", "a");
        sessionApiPromptTokenCache.set(session.id, {
            promptTokens: 88,
            updatedAt: Date.now(),
        });

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(scope, VfsZipBuild.build(new Map([["a.md", "zip-a"]])), {
            confirmed: true,
        }));

        assert.equal((unwrap(await vfs.read("/a.md"))).content, "zip-a");
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT), []);
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE), []);
        assert.equal(sessionApiPromptTokenCache.get(session.id), undefined);
    });

    it("T-IC3: global scope ZIP 导入后 session KKV 与 token cache 均不动", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tic3z-${testIsolationSuffix()}`));
        // session 仅用来埋脏数据；导入走 global scope（非 session kind，三件套不触发）
        const session = unwrap(await ctx.sessions.create(project.id));

        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, "canon", "snap");
        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", "a");
        sessionApiPromptTokenCache.set(session.id, {
            promptTokens: 12,
            updatedAt: Date.now(),
        });

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import({ kind: "global" }, VfsZipBuild.build(new Map([["readme.md", "global-r"]])), { confirmed: true }));

        assert.equal(unwrap(await ctx.globalVfs().read("/readme.md")).content, "global-r");
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT), ["canon"]);
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE), ["full:/a.md"]);
        assert.ok(sessionApiPromptTokenCache.get(session.id) != null);
    });

    it("T-IC5: 两个工厂单参可构造且 sessionKkv 已内部装配（对外签名回归钉死）", async () => {
        const ctx = getNovelMasterTestContext();
        // 单参构造不抛（mobile 测试钉死 calls[0]?.[1] === undefined 的签名契约）
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const cardSvc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        assert.equal(typeof zipSvc.import, "function");
        assert.equal(typeof cardSvc.import, "function");

        // 内部装配行为验证：单参工厂创建的服务导入后三件套对齐生效
        const project = unwrap(await ctx.projects.create(`P-tic5-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, "canon", "snap");
        sessionApiPromptTokenCache.set(session.id, {
            promptTokens: 5,
            updatedAt: Date.now(),
        });
        unwrap(await zipSvc.import(scope, VfsZipBuild.build(new Map([["b.md", "b"]])), {
            confirmed: true,
        }));
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT), []);
        assert.equal(sessionApiPromptTokenCache.get(session.id), undefined);

        const session2 = unwrap(await ctx.sessions.create(project.id));
        const scope2 = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session2.id,
        };
        await ctx.sessionKkv.set(session2.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, "canon", "snap");
        const parsedCard = CharacterCardToMdTree.parse(
            JSON.stringify({
                spec: "chara_card_v2",
                data: { description: "d" },
            })
        );
        assert.equal(parsedCard.ok, true);
        if (!parsedCard.ok) {
            return;
        }
        await cardSvc.import(scope2, parsedCard.value, { confirmed: true, directoryPath: "/角色" });
        assert.deepEqual(await ctx.sessionKkv.listKeys(session2.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT), []);
    });

    it("T-I2: ZIP 导入后前缀下全部目录（显式 directories 与隐式父链、深嵌套）默认启用并参与裁剪", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        // 显式 directories（"设定集/"）+ 文件路径隐式父链（世界书/章节/深层）
        unwrap(await zipSvc.import(
            scope,
            VfsZipBuild.build(
                new Map([
                    ["设定集/显式目录条目.md", "显式"],
                    ["世界书/章节/深层/设定.md", "深层设定"],
                ]),
                ["设定集/"]
            ),
            { confirmed: true, directoryPath: "/角色" }
        ));

        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        for (const dir of ["/角色", "/角色/设定集", "/角色/世界书", "/角色/世界书/章节", "/角色/世界书/章节/深层"]) {
            const rule = unwrap(await wt.getDirRule(dir));
            assert.ok(rule, `${dir} 应有默认规则行`);
            assert.equal(rule.ruleEnabled, true, `${dir} 应默认启用`);
            assert.equal(rule.headCount, 0);
            assert.equal(rule.tailCount, 1000);
            assert.equal(rule.fillPolicy, "header");
            // T-I4 同口径：补入行落在 workplace 键空间
            assert.equal(rule.scopeKey, `session:${session.id}`);
        }

        // 经文件树视图确认导入目录参与裁剪
        const view = unwrap(await wt.materializeLiveView());
        assert.ok(view.filetreeDisplay.includes("设定.md"));
        assert.ok(view.filetreeDisplay.includes("显式目录条目.md"));
        assert.equal((unwrap(await vfs.read("/角色/世界书/章节/深层/设定.md"))).content, "深层设定");
    });

    it("T-I3: ZIP 导入后已有规则行（rule_off 与自定义 headCount）不被覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        // 预置：目标目录自定义 headCount:7；子目录 rule_off
        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        unwrap(await wt.setDirRule({
            logicalPath: "/角色",
            sortField: "name",
            sortOrder: "asc",
            headCount: 7,
            tailCount: 1,
            fillPolicy: "filename",
        }));
        unwrap(await wt.setDirRule({ logicalPath: "/角色/世界书", ruleEnabled: false }));

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(scope, VfsZipBuild.build(new Map([["世界书/设定.md", "设定"]])), { confirmed: true, directoryPath: "/角色" }));

        const after = unwrap(await wt.getDirRule("/角色"));
        assert.ok(after);
        assert.equal(after.headCount, 7);
        assert.equal(after.fillPolicy, "filename");
        const worldbook = unwrap(await wt.getDirRule("/角色/世界书"));
        assert.ok(worldbook);
        assert.equal(worldbook.ruleEnabled, false);
    });

    it("T-Z8: 导入到根——前缀下子目录补默认启用行、根自身 / 无规则行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz8-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        // directoryPath 缺省即根（CLI import-zip 不带 --path 的主场景）
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(
            scope,
            VfsZipBuild.build(
                new Map([
                    ["设定集/显式目录条目.md", "显式"],
                    ["世界书/章节/深层/设定.md", "深层设定"],
                ]),
                ["设定集/"]
            ),
            { confirmed: true, directoryPath: "/" }
        ));

        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        for (const dir of ["/设定集", "/世界书", "/世界书/章节", "/世界书/章节/深层"]) {
            const rule = unwrap(await wt.getDirRule(dir));
            assert.ok(rule, `${dir} 应有默认规则行`);
            assert.equal(rule.ruleEnabled, true, `${dir} 应默认启用`);
            assert.equal(rule.headCount, 0);
            assert.equal(rule.tailCount, 1000);
            assert.equal(rule.fillPolicy, "header");
            assert.equal(rule.scopeKey, `session:${session.id}`);
        }
        // 根自身 / 不补规则行
        assert.equal(unwrap(await wt.getDirRule("/")), undefined);
        assert.equal((unwrap(await vfs.read("/世界书/章节/深层/设定.md"))).content, "深层设定");
    });

    it("T-Z9: 补规则行中途失败——已补目录保留、失败之后的目录仍补、导入整体成功", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz9-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        // 故障注入：仅 /角色/世界书 这一条补行抛错（目录全集按 path 排序，
        // 它之前是 /角色，之后是 章节链），验证逐目录容错不阻断剩余补行
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                createWorkplaceRepo: (tx) =>
                    ({
                        listDirRules: (scopeKey: string) => new SqliteWorkplaceRepository(tx).listDirRules(scopeKey),
                        upsertDirRule: async (rule: WorkplaceDirRule) => {
                            if (rule.logicalPath === "/角色/世界书") {
                                throw new Error("boom-on-worldbook");
                            }
                            await new SqliteWorkplaceRepository(tx).upsertDirRule(rule);
                        },
                    } as unknown as WorkplaceRepository),
            },
        });
        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        try {
            const ruleImport = unwrap(await zipSvc.import(scope, VfsZipBuild.build(new Map([["世界书/章节/深层/设定.md", "深层设定"]])), { confirmed: true, directoryPath: "/角色" }));
            void ruleImport;
        } finally {
            LogFactory.restoreDefaultSink();
        }

        // 仅失败目录触发一次 warn，导入整体成功
        const warns = records.filter((record) => record.level === "warn");
        assert.equal(warns.length, 1);
        assert.equal(warns[0]!.scope, "vfs.import-dir-rules");
        assert.match(warns[0]!.message, /directory=\/角色\/世界书/);
        assert.equal((unwrap(await vfs.read("/角色/世界书/章节/深层/设定.md"))).content, "深层设定");

        // 失败之前的 /角色 与之后的章节链都有默认启用行，失败目录自身无行
        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        for (const dir of ["/角色", "/角色/世界书/章节", "/角色/世界书/章节/深层"]) {
            const rule = unwrap(await wt.getDirRule(dir));
            assert.ok(rule, `${dir} 应有默认规则行`);
            assert.equal(rule.ruleEnabled, true, `${dir} 应默认启用`);
        }
        assert.equal(unwrap(await wt.getDirRule("/角色/世界书")), undefined);
    });

    it("T-Z10: 补规则行语句真失败时不影响导入整体成功，ZIP 导入仍成功且文件完整", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz10-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        // 故障注入（同构角色卡侧 T-I5）：upsertDirRule 执行一条必失败的 SQL
        // （表不存在），验证语句级失败不自动 ROLLBACK，导入事务照常提交
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                createWorkplaceRepo: (tx) =>
                    ({
                        listDirRules: (scopeKey: string) => new SqliteWorkplaceRepository(tx).listDirRules(scopeKey),
                        upsertDirRule: async () => {
                            await tx.execute("INSERT INTO no_such_table_boom (id) VALUES (1)");
                        },
                    } as unknown as WorkplaceRepository),
            },
        });
        const ruleImport = unwrap(await zipSvc.import(
                scope,
                VfsZipBuild.build(
                    new Map([
                        ["a.md", "甲"],
                        ["世界书/章节/深层/设定.md", "深层设定"],
                    ])
                ),
                { confirmed: true, directoryPath: "/角色" }
            )
        );
        void ruleImport;

        // 已写文件完整保留
        assert.equal((unwrap(await vfs.read("/角色/a.md"))).content, "甲");
        assert.equal((unwrap(await vfs.read("/角色/世界书/章节/深层/设定.md"))).content, "深层设定");
        // 补行失败后 workplace 表无残留行（best-effort，不阻断也不留脏数据）
        const repo = new SqliteWorkplaceRepository(ctx.conn);
        assert.deepEqual(await repo.listDirRules(`session:${session.id}`), []);
    });
});

/** 错误用户可见文案：带 messageKey 时经 tCore 渲染（G1-G3 descriptor 契约），否则回退 message。 */
function renderError(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>};
    return textOf(error);
}

/** 含 cause 链（ToolError 包装 AppError 时 messageKey 在 cause 上）。 */
function textOf(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>; cause?: unknown};
    if (e.messageKey != null) return tCore({key: e.messageKey as never, params: e.messageParams as never});
    if (e.cause != null && typeof e.cause === "object") return textOf(e.cause);
    return e.message;
}
