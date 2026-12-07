import {  DefaultVfsZipIoService  } from "../../src/api/service/vfs/impl/vfs-zip-io.service.js";
import {  DefaultCharacterCardImportService  } from "../../src/api/service/vfs/impl/character-card-import.service.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/internal/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unzipSync, zipSync  } from "fflate";
import {  type VfsService  } from "@novel-master/core/vfs";
import {  CharacterCardToMdTree  } from "../../src/internal/domain/component/character-card/character-card-to-md-tree.js";
import {  VfsZipBuild  } from "../../src/internal/domain/component/zip/vfs-zip-build.js";
import {  SqliteVfsContentStore  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import {  WorkplaceServiceFactory  } from "@novel-master/core/workplace";
import {  SqliteWorkplaceRepository  } from "../../src/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import type { WorkplaceDirRule } from "../../src/internal/domain/model/workplace/workplace-types.js";
import type { WorkplaceRepository } from "../../src/internal/domain/repo/workplace/port/workplace.port.js";
import {  VfsZipValidate  } from "../../src/internal/domain/component/zip/vfs-zip-validate.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT  } from "../../src/internal/domain/model/session-kkv/session-kkv-domains.js";
import {  sessionApiPromptTokenCache  } from "../../src/internal/domain/repo/tokenizer/session-api-prompt-token-cache.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  buildGbkFilenameZip  } from "./helpers/gbk-zip-fixture.js";
import {  LogFactory  } from "@novel-master/core/log";
import type { LogRecord } from "@novel-master/core/log";

async function listFilePaths(vfs: VfsService, dir: string): Promise<string[]> {
    const entries = unwrap(await vfs.list(dir, { recursive: true }));
    return entries
        .filter((entry) => entry.kind === "file")
        .map((entry) => entry.path)
        .sort();
}

/** 统一路径模型：zip 导入导出全部以六合法根内的绝对路径为目标（变更点 17 / §3.6）。 */
const GLOBAL_ROOT = "/workplace";

novelMasterTestFixture();

describe("VfsZipIoService", () => {
    it("T-IO1: ZIP 导出仍为明文文件内容（不出现 null 伪串）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/plain.md`, "中文正文-zip-io1");
        await vfs.write(`${root}/empty.md`, "");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const bytes = unwrap(await zipSvc.export({ directoryPath: root }));
        const entries = unzipSync(bytes);
        assert.equal(new TextDecoder().decode(entries["plain.md"]!), "中文正文-zip-io1");
        assert.equal(new TextDecoder().decode(entries["empty.md"]!), "");
        assert.notEqual(new TextDecoder().decode(entries["plain.md"]!), "null");
    });

    it("Z2: workplace export has no projects/ prefix", async () => {
        const ctx = getNovelMasterTestContext();
        await ctx.globalVfs().write(`${GLOBAL_ROOT}/x.md`, "X");
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const bytes = unwrap(await zipSvc.export({ directoryPath: GLOBAL_ROOT }));
        const names = Object.keys(unzipSync(bytes));
        assert.ok(names.includes("x.md"));
        assert.ok(!names.some((n) => n.startsWith("template/")));
        assert.ok(!names.some((n) => n.startsWith("projects/")));
    });

    it("Z3: import replaces domain file tree", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/old.md`, "old");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["new.md", "new"]])), { confirmed: true, directoryPath: root }));

        await rejectsErr(() => vfs.read(`${root}/old.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        const read = unwrap(await vfs.read(`${root}/new.md`));
        assert.equal(read.content, "new");
    });

    /**
   * L1-1 / core1-C-2（OQ3 乙案）blob 口径牙齿：导入替换链跑完后，**被替换掉的
   * 独有内容**不得留下 `ref_count <= 0` 的 `vfs_content_blob` 行。
   *
   * 内容取「本次唯一」（带 isolation suffix）⇒ 不会被别的 entry/revision 共享，
   * 所以残留若有必然是这条链自己留下的，不会被别处的引用掩盖。
   */
    it("T-ZIP-GC-RESIDUE: 导入替换后无 ref_count<=0 的 blob 残留行", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        // 独有内容：只被这一个文件引用，删掉它不会有别处引用兜底
        const oldBody = `zip-gc-residue-old-${suffix}`;
        await vfs.write(`${root}/old.md`, oldBody);
        // put 幂等（已有行直接返回 hash），不产生副作用
        const oldHash = await new SqliteVfsContentStore(ctx.conn).put(oldBody);

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["new.md", `zip-gc-residue-new-${suffix}`]])), { confirmed: true, directoryPath: root }));

        const residue = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_content_blob
    WHERE content_hash = ? AND ref_count <= 0`,
            [oldHash]
        );
        assert.equal(Number(residue[0]!.n), 0, "zip 导入替换后不应残留 ref_count<=0 的 blob 行（blob-gc 由导入链提交后安排）");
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
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/keep.md`, "keep");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const invalidUtf8Zip = zipSync({
            "bad.md": new Uint8Array([0xff, 0xfe, 0x80]),
        });
        await rejectsErr(
            () => zipSvc.import(invalidUtf8Zip, { confirmed: true, directoryPath: root }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_UTF8"),
        );

        const still = unwrap(await vfs.read(`${root}/keep.md`));
        assert.equal(still.content, "keep");
    });

    // CS-05 分片提交后语义变更：失败片回滚 + **补偿删除半棵新树**，但**不恢复旧
    // 内容**（旧内容早在段 B0 就被删）。用例名里的「整事务回滚」按新口径改写，
    // 否则后来者会按名字误判语义。
    it("Z5: 片失败 → 原始 Error 抛出、半棵新树被补偿删除、旧内容不恢复", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/before.md`, "before");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: { throwOnInsertLogical: `${root}/new.md` },
        });
        const zipBytes = VfsZipBuild.build(
            new Map([
                ["before.md", "mutated"],
                ["new.md", "new"],
            ])
        );

        // 测试钩子直抛分支绕过了 IMPORT_FAILED 包装 ⇒ 抛出的是原始 Error。
        await assert.rejects(
            () => zipSvc.import(zipBytes, { confirmed: true, directoryPath: root }),
            (e: unknown) => e instanceof Error && e.message === "test import failure"
        );

        await rejectsErr(() => vfs.read(`${root}/new.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        // 补偿把目标前缀清空（含目录行自身）⇒ 旧内容不再存在。
        await rejectsErr(() => vfs.read(`${root}/before.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("Z6: import without confirmed does not change domain", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/stay.md`, "stay");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const zipBytes = VfsZipBuild.build(new Map([["other.md", "x"]]));
        await rejectsErr(
            zipSvc.import(zipBytes, { confirmed: false, directoryPath: root }),
            (e: unknown) => assert.ok(AppErrorOps.is(e, "VFS_ZIP_NOT_CONFIRMED"))
        );
        const read = unwrap(await vfs.read(`${root}/stay.md`));
        assert.equal(read.content, "stay");
    });

    it("export/import preserves explicit empty directory", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-empty-dir-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.mkdir(`${root}/test`));
        await vfs.write(`${root}/note.md`, "x");
        assert.ok(
            (unwrap(await vfs.list(root))).some((e) => e.kind === "directory" && e.path === `${root}/test`),
            "mkdir should create test directory row"
        );

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const exported = unwrap(await zipSvc.export({ directoryPath: root }));
        const names = Object.keys(unzipSync(exported));
        assert.ok(names.includes("test/"), `expected test/ dir marker, got ${names.join(",")}`);

        await vfs.write(`${root}/note.md`, "mutated", { versionCheck: false });
        unwrap(await vfs.delete(`${root}/test`, { recursive: true }));

        unwrap(await zipSvc.import(exported, { confirmed: true, directoryPath: root }));

        const entries = unwrap(await vfs.list(root, { recursive: false }));
        assert.ok(
            entries.some((e) => e.kind === "directory" && e.path === `${root}/test`),
            "empty test directory should exist after import"
        );
        assert.equal((unwrap(await vfs.read(`${root}/note.md`))).content, "x");
    });

    it("session export bytes round-trip import with UTF-8 text", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rt-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/ddd/love_message.txt`, "你好\nline2");
        await vfs.write(`${root}/note.md`, "ascii");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const exported = unwrap(await zipSvc.export({ directoryPath: root }));
        unwrap(await zipSvc.import(exported, { confirmed: true, directoryPath: root }));

        assert.deepEqual(await listFilePaths(vfs, root), [`${root}/ddd/love_message.txt`, `${root}/note.md`]);
        assert.equal((unwrap(await vfs.read(`${root}/ddd/love_message.txt`))).content, "你好\nline2");
        assert.equal((unwrap(await vfs.read(`${root}/note.md`))).content, "ascii");
    });

    it("Z7: same ZIP bytes yield identical relative file paths in two session subtrees", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-z7-${testIsolationSuffix()}`));
        const sessionA = unwrap(await ctx.sessions.create(project.id));
        const sessionB = unwrap(await ctx.sessions.create(project.id));
        const rootA = `/projects/${project.id}/sessions/${sessionA.id}/workplace`;
        const rootB = `/projects/${project.id}/sessions/${sessionB.id}/workplace`;
        const zipBytes = VfsZipBuild.build(
            new Map([
                ["alpha.md", "alpha"],
                ["dir/beta.md", "beta"],
            ])
        );
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(zipBytes, { confirmed: true, directoryPath: rootA }));
        unwrap(await zipSvc.import(zipBytes, { confirmed: true, directoryPath: rootB }));

        const shape = async (root: string) => (await listFilePaths(ctx.sessionVfs(project.id, root.includes(sessionA.id) ? sessionA.id : sessionB.id), root)).map((p) => p.slice(root.length));
        assert.deepEqual(await shape(rootA), await shape(rootB));
        assert.deepEqual(await shape(rootA), ["/alpha.md", "/dir/beta.md"]);
    });

    it("phase A invalid UTF-8 does not reach deleteVfsPrefix", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-val-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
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
            () => zipSvc.import(invalidUtf8Zip, { confirmed: true, directoryPath: root }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_UTF8"),
        );
        assert.equal(deleteReached, false);
    });

    it("phase A parent-segment path does not reach deleteVfsPrefix", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-path-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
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
            () => zipSvc.import(zipWithParent, { confirmed: true, directoryPath: root }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH"),
        );
        assert.equal(deleteReached, false);
    });

    it("project scope export round-trips template tree", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P2-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${root}/t.md`, "T");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const bytes = unwrap(await zipSvc.export({ directoryPath: root }));
        const names = Object.keys(unzipSync(bytes));
        assert.ok(names.includes("t.md"));

        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["t.md", "T2"]])), { confirmed: true, directoryPath: root }));
        const read = unwrap(await pvfs.read(`${root}/t.md`));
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
        unwrap(await zipSvc.import(zip, { confirmed: true, directoryPath: GLOBAL_ROOT }));
        const paths = await listFilePaths(ctx.globalVfs(), GLOBAL_ROOT);
        assert.deepEqual(paths, [`${GLOBAL_ROOT}/readme.md`]);
    });

    it("session ZIP imports into project workplace", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-zip-cross-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const projectRoot = `/projects/${project.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        const content = "你好";
        await svfs.write(`${sessionRoot}/ddd/love_message.txt`, content);

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const zipBytes = unwrap(await zipSvc.export({ directoryPath: sessionRoot }));

        unwrap(await zipSvc.import(zipBytes, { confirmed: true, directoryPath: projectRoot }));

        const pvfs = ctx.projectVfs(project.id);
        const read = unwrap(await pvfs.read(`${projectRoot}/ddd/love_message.txt`));
        assert.equal(read.content, content);
    });

    it("Z8: GBK 中文路径 ZIP 导入后列表路径正确", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-z8-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        const logicalPath = "笔记/第一章.md";
        const zipBytes = buildGbkFilenameZip([{ logicalPath, content: "GBK 正文" }]);

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(zipBytes, { confirmed: true, directoryPath: root }));

        const paths = await listFilePaths(vfs, root);
        assert.deepEqual(paths, [`${root}/${logicalPath}`]);
        assert.equal((unwrap(await vfs.read(`${root}/${logicalPath}`))).content, "GBK 正文");
    });

    it("Z9: GBK ZIP 全量覆盖后无旧文件残留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-z9-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/old.md`, "旧内容");

        const zipBytes = buildGbkFilenameZip([{ logicalPath: "new.md", content: "新内容" }]);
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(zipBytes, { confirmed: true, directoryPath: root }));

        const paths = await listFilePaths(vfs, root);
        assert.deepEqual(paths, [`${root}/new.md`]);
        await rejectsErr(() => vfs.read(`${root}/old.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read(`${root}/new.md`))).content, "新内容");
    });

    it("T-Z1: 导入整个会话 workplace 子树整替换", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/old.md`, "old");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["new.md", "new"]])), {
            confirmed: true,
            directoryPath: root,
        }));

        await rejectsErr(() => vfs.read(`${root}/old.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read(`${root}/new.md`))).content, "new");
    });

    it("T-Z2: 导出 /a 时 ZIP 无 /b 内容", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz2-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/a/foo.txt`, "A");
        await vfs.write(`${root}/b/bar.txt`, "B");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const bytes = unwrap(await zipSvc.export({ directoryPath: `${root}/a` }));
        const names = Object.keys(unzipSync(bytes));
        assert.ok(names.includes("foo.txt"), `got ${names.join(",")}`);
        assert.ok(!names.includes("bar.txt"));
        assert.ok(!names.some((n) => n.includes("b/")));
    });

    it("T-Z3: 导入 /a 后 /b 不变且 /a 与 ZIP 一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz3-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/a/old.txt`, "old");
        await vfs.write(`${root}/b/keep.txt`, "keep");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["fresh.txt", "fresh"]])), {
            confirmed: true,
            directoryPath: `${root}/a`,
        }));

        await rejectsErr(() => vfs.read(`${root}/a/old.txt`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read(`${root}/a/fresh.txt`))).content, "fresh");
        assert.equal((unwrap(await vfs.read(`${root}/b/keep.txt`))).content, "keep");
    });

    it("T-Z4: confirmed:false / 非法 UTF-8 → 子树与兄弟均不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz4-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/a/stay.txt`, "stay-a");
        await vfs.write(`${root}/b/stay.txt`, "stay-b");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        await rejectsErr(
            zipSvc.import(VfsZipBuild.build(new Map([["x.txt", "x"]])), {
                confirmed: false,
                directoryPath: `${root}/a`,
            }),
            (e: unknown) => assert.ok(AppErrorOps.is(e, "VFS_ZIP_NOT_CONFIRMED"))
        );

        const invalidUtf8Zip = zipSync({
            "bad.md": new Uint8Array([0xff, 0xfe, 0x80]),
        });
        await rejectsErr(
            zipSvc.import(invalidUtf8Zip, {
                confirmed: true,
                directoryPath: `${root}/a`,
            }),
            (e: unknown) => assert.ok(AppErrorOps.is(e, "VFS_ZIP_INVALID_UTF8")),
        );

        assert.equal((unwrap(await vfs.read(`${root}/a/stay.txt`))).content, "stay-a");
        assert.equal((unwrap(await vfs.read(`${root}/b/stay.txt`))).content, "stay-b");
    });

    it("T-Z5: 恶意 ../ entry → 失败不删子树", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz5-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/a/keep.txt`, "keep");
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
                zipSvc.import(zipWithParent, {
                    confirmed: true,
                    directoryPath: `${root}/a`,
                }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH"),
        );
        assert.equal(deleteReached, false);
        assert.equal((unwrap(await vfs.read(`${root}/a/keep.txt`))).content, "keep");
    });

    it("T-Z6: entries 含首段同名段 → 按防嵌套新语义落 targetDir 下的同名子目录（不再报 INVALID_PATH）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz6-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/a/keep.txt`, "keep");
        // 变更点 17 / §3.6：防误嵌套校验重述为「条目不得逃出 targetDir」——
        // 首段与 targetDir 末段同名不再报错，条目按相对路径落 targetDir 下。
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(
            VfsZipBuild.build(
                new Map([
                    ["a/foo.txt", "foo"],
                    ["a/bar.md", "bar"],
                ])
            ),
            { confirmed: true, directoryPath: `${root}/a` }
        ));
        // 校验通过 ⇒ 整子树替换照常执行：targetDir 下原内容被替换
        await rejectsErr(() => vfs.read(`${root}/a/keep.txt`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read(`${root}/a/a/foo.txt`))).content, "foo");
        assert.equal((unwrap(await vfs.read(`${root}/a/a/bar.md`))).content, "bar");
    });

    it("directoryPath 指向 file 时 export/import 均 INVALID_PATH", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-file-path-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/note.md`, "note");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        // export / import 两分支都直抛 AppError，按 key 断言。
        const assertInvalidPath = (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH");

        await rejectsErr(() => zipSvc.export({ directoryPath: `${root}/note.md` }), assertInvalidPath);
        await rejectsErr(
            () =>
                zipSvc.import(VfsZipBuild.build(new Map([["x.txt", "x"]])), {
                    confirmed: true,
                    directoryPath: `${root}/note.md`,
                }),
            assertInvalidPath,
        );
        assert.equal((unwrap(await vfs.read(`${root}/note.md`))).content, "note");
    });

    it("空 ZIP 导入非根子树仍保留目标目录行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-empty-sub-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.mkdir(`${root}/a`));
        await vfs.write(`${root}/a/old.txt`, "old");
        await vfs.write(`${root}/b/sib.txt`, "sib");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map()), {
            confirmed: true,
            directoryPath: `${root}/a`,
        }));

        const rootEntries = unwrap(await vfs.list(root, { recursive: false }));
        assert.ok(
            rootEntries.some((e) => e.kind === "directory" && e.path === `${root}/a`),
            "empty ZIP import should retain a directory row"
        );
        await rejectsErr(() => vfs.read(`${root}/a/old.txt`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read(`${root}/b/sib.txt`))).content, "sib");
    });

    it("T-Z7: directoryPath=/a 且 entries 为 foo.txt（首段 ≠ a）→ 导入成功", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz7-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/a/old.txt`, "old");
        await vfs.write(`${root}/b/sib.txt`, "sib");

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["foo.txt", "foo"]])), {
            confirmed: true,
            directoryPath: `${root}/a`,
        }));

        assert.equal((unwrap(await vfs.read(`${root}/a/foo.txt`))).content, "foo");
        await rejectsErr(() => vfs.read(`${root}/a/old.txt`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read(`${root}/b/sib.txt`))).content, "sib");
    });

    it("T-IC2: 会话 workplace ZIP 导入后清空 rule_snapshot/file_cache 并失效 token cache", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tic2-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, "canon", "snap");
        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", "a");
        sessionApiPromptTokenCache.set(session.id, {
            promptTokens: 88,
            updatedAt: Date.now(),
        });

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["a.md", "zip-a"]])), {
            confirmed: true,
            directoryPath: root,
        }));

        assert.equal((unwrap(await vfs.read(`${root}/a.md`))).content, "zip-a");
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT), []);
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE), []);
        assert.equal(sessionApiPromptTokenCache.get(session.id), undefined);
    });

    it("T-IC3: workplace 导入后 session KKV 与 token cache 均不动", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tic3z-${testIsolationSuffix()}`));
        // session 仅用来埋脏数据；导入走全局 workplace（非会话目标，三件套不触发）
        const session = unwrap(await ctx.sessions.create(project.id));

        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, "canon", "snap");
        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", "a");
        sessionApiPromptTokenCache.set(session.id, {
            promptTokens: 12,
            updatedAt: Date.now(),
        });

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["readme.md", "global-r"]])), { confirmed: true, directoryPath: GLOBAL_ROOT }));

        assert.equal(unwrap(await ctx.globalVfs().read(`${GLOBAL_ROOT}/readme.md`)).content, "global-r");
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT), ["canon"]);
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE), ["full:/a.md"]);
        assert.ok(sessionApiPromptTokenCache.get(session.id) != null);
    });

    it("T-IC5: 两服务可构造且 sessionKkv 注入后导入对齐生效", async () => {
        const ctx = getNovelMasterTestContext();
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const cardSvc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        assert.equal(typeof zipSvc.import, "function");
        assert.equal(typeof cardSvc.import, "function");

        // 内部装配行为验证：注入 sessionKkv 的服务导入后三件套对齐生效
        const project = unwrap(await ctx.projects.create(`P-tic5-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, "canon", "snap");
        sessionApiPromptTokenCache.set(session.id, {
            promptTokens: 5,
            updatedAt: Date.now(),
        });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["b.md", "b"]])), {
            confirmed: true,
            directoryPath: root,
        }));
        assert.deepEqual(await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT), []);
        assert.equal(sessionApiPromptTokenCache.get(session.id), undefined);

        const session2 = unwrap(await ctx.sessions.create(project.id));
        const root2 = `/projects/${project.id}/sessions/${session2.id}/workplace`;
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
        await cardSvc.import(parsedCard.value, { confirmed: true, directoryPath: `${root2}/角色` });
        assert.deepEqual(await ctx.sessionKkv.listKeys(session2.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT), []);
    });

    it("T-I2: ZIP 导入后前缀下全部目录（显式 directories 与隐式父链、深嵌套）默认启用并参与裁剪", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        // 显式 directories（"设定集/"）+ 文件路径隐式父链（世界书/章节/深层）
        unwrap(await zipSvc.import(
            VfsZipBuild.build(
                new Map([
                    ["设定集/显式目录条目.md", "显式"],
                    ["世界书/章节/深层/设定.md", "深层设定"],
                ]),
                ["设定集/"]
            ),
            { confirmed: true, directoryPath: `${root}/角色` }
        ));

        const wt = WorkplaceServiceFactory.create(ctx.conn, root);
        for (const dir of [`${root}/角色`, `${root}/角色/设定集`, `${root}/角色/世界书`, `${root}/角色/世界书/章节`, `${root}/角色/世界书/章节/深层`]) {
            const rule = unwrap(await wt.getDirRule(dir));
            assert.ok(rule, `${dir} 应有默认规则行`);
            assert.equal(rule.ruleEnabled, true, `${dir} 应默认启用`);
            assert.equal(rule.headCount, 0);
            assert.equal(rule.tailCount, 1000);
            assert.equal(rule.fillPolicy, "header");
        }

        // 经文件树视图确认导入目录参与裁剪
        const view = unwrap(await wt.materializeLiveView());
        assert.ok(view.filetreeDisplay.includes("设定.md"));
        assert.ok(view.filetreeDisplay.includes("显式目录条目.md"));
        assert.equal((unwrap(await vfs.read(`${root}/角色/世界书/章节/深层/设定.md`))).content, "深层设定");
    });

    it("T-I3: ZIP 导入后已有规则行（rule_off 与自定义 headCount）不被覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;

        // 预置：目标目录自定义 headCount:7；子目录 rule_off
        const wt = WorkplaceServiceFactory.create(ctx.conn, root);
        unwrap(await wt.setDirRule({
            dirPath: `${root}/角色`,
            sortField: "name",
            sortOrder: "asc",
            headCount: 7,
            tailCount: 1,
            fillPolicy: "filename",
        }));
        unwrap(await wt.setDirRule({ dirPath: `${root}/角色/世界书`, ruleEnabled: false }));

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["世界书/设定.md", "设定"]])), { confirmed: true, directoryPath: `${root}/角色` }));

        const after = unwrap(await wt.getDirRule(`${root}/角色`));
        assert.ok(after);
        assert.equal(after.headCount, 7);
        assert.equal(after.fillPolicy, "filename");
        const worldbook = unwrap(await wt.getDirRule(`${root}/角色/世界书`));
        assert.ok(worldbook);
        assert.equal(worldbook.ruleEnabled, false);
    });

    it("T-Z8: 导入到 workplace 根——前缀下子目录补默认启用行、根自身无规则行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz8-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        unwrap(await zipSvc.import(
            VfsZipBuild.build(
                new Map([
                    ["设定集/显式目录条目.md", "显式"],
                    ["世界书/章节/深层/设定.md", "深层设定"],
                ]),
                ["设定集/"]
            ),
            { confirmed: true, directoryPath: root }
        ));

        const wt = WorkplaceServiceFactory.create(ctx.conn, root);
        for (const dir of [root, `${root}/设定集`, `${root}/世界书`, `${root}/世界书/章节`, `${root}/世界书/章节/深层`]) {
            const rule = unwrap(await wt.getDirRule(dir));
            assert.ok(rule, `${dir} 应有默认规则行`);
            assert.equal(rule.ruleEnabled, true, `${dir} 应默认启用`);
            assert.equal(rule.headCount, 0);
            assert.equal(rule.tailCount, 1000);
            assert.equal(rule.fillPolicy, "header");
        }
        assert.equal((unwrap(await vfs.read(`${root}/世界书/章节/深层/设定.md`))).content, "深层设定");
    });

    it("T-Z9: 补规则行中途失败——已补目录保留、失败之后的目录仍补、导入整体成功", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz9-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        // 故障注入：仅 /角色/世界书 这一条补行抛错（目录全集按 path 排序，
        // 它之前是 /角色，之后是 章节链），验证逐目录容错不阻断剩余补行
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                createWorkplaceRepo: (tx) =>
                    ({
                        listDirRulesUnderPrefix: (rootPath: string) => new SqliteWorkplaceRepository(tx).listDirRulesUnderPrefix(rootPath),
                        upsertDirRule: async (rule: WorkplaceDirRule) => {
                            if (rule.dirPath === `${root}/角色/世界书`) {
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
            const ruleImport = unwrap(await zipSvc.import(VfsZipBuild.build(new Map([["世界书/章节/深层/设定.md", "深层设定"]])), { confirmed: true, directoryPath: `${root}/角色` }));
            void ruleImport;
        } finally {
            LogFactory.restoreDefaultSink();
        }

        // 仅失败目录触发一次 warn，导入整体成功
        const warns = records.filter((record) => record.level === "warn");
        assert.equal(warns.length, 1);
        assert.equal(warns[0]!.scope, "vfs.import-dir-rules");
        assert.match(warns[0]!.message, new RegExp(`directory=${`${root}/角色/世界书`.replaceAll("/", "\\/")}`));
        assert.equal((unwrap(await vfs.read(`${root}/角色/世界书/章节/深层/设定.md`))).content, "深层设定");

        // 失败之前的 /角色 与之后的章节链都有默认启用行，失败目录自身无行
        const wt = WorkplaceServiceFactory.create(ctx.conn, root);
        for (const dir of [`${root}/角色`, `${root}/角色/世界书/章节`, `${root}/角色/世界书/章节/深层`]) {
            const rule = unwrap(await wt.getDirRule(dir));
            assert.ok(rule, `${dir} 应有默认规则行`);
            assert.equal(rule.ruleEnabled, true, `${dir} 应默认启用`);
        }
        assert.equal(unwrap(await wt.getDirRule(`${root}/角色/世界书`)), undefined);
    });

    it("T-Z10: 补规则行语句真失败时不影响导入整体成功，ZIP 导入仍成功且文件完整", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz10-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        // 故障注入（同构角色卡侧 T-I5）：upsertDirRule 执行一条必失败的 SQL
        // （表不存在），验证语句级失败不自动 ROLLBACK，导入事务照常提交
        const zipSvc = new DefaultVfsZipIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                createWorkplaceRepo: (tx) =>
                    ({
                        listDirRulesUnderPrefix: (rootPath: string) => new SqliteWorkplaceRepository(tx).listDirRulesUnderPrefix(rootPath),
                        upsertDirRule: async () => {
                            await tx.execute("INSERT INTO no_such_table_boom (id) VALUES (1)");
                        },
                    } as unknown as WorkplaceRepository),
            },
        });
        const ruleImport = unwrap(await zipSvc.import(
                VfsZipBuild.build(
                    new Map([
                        ["a.md", "甲"],
                        ["世界书/章节/深层/设定.md", "深层设定"],
                    ])
                ),
                { confirmed: true, directoryPath: `${root}/角色` }
            )
        );
        void ruleImport;

        // 已写文件完整保留
        assert.equal((unwrap(await vfs.read(`${root}/角色/a.md`))).content, "甲");
        assert.equal((unwrap(await vfs.read(`${root}/角色/世界书/章节/深层/设定.md`))).content, "深层设定");
        // 补行失败后 workplace 表无残留行（best-effort，不阻断也不留脏数据）
        const repo = new SqliteWorkplaceRepository(ctx.conn);
        assert.deepEqual(await repo.listDirRulesUnderPrefix(root), []);
    });
});
