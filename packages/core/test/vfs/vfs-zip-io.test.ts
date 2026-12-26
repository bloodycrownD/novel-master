import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
// 容器行抛出的错误是包侧血缘（harness 装配），身份断言必须用同血缘的 AppErrorOps，同 mcp-manager 修复。
import { AppErrorOps } from "@novel-master/core/common";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unzipSync, zipSync  } from "fflate";
import { type VfsService } from "@novel-master/core/service/vfs";
import {  ZipBuild  } from "../../src/api/common/zip/zip-build.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  buildGbkFilenameZip  } from "./helpers/gbk-zip-fixture.js";
import { Encoding } from "@novel-master/core/common";
import {  SESSION_KKV_DOMAIN_FILE_CACHE  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

async function listFilePaths(vfs: VfsService, dir: string): Promise<string[]> {
    const entries = unwrap(await vfs.tree(dir));
    return entries
        .filter((entry) => entry.kind === "file")
        .map((entry) => entry.path)
        .sort();
}

/** 文件树导入导出服务行（vfsIoService）：zip 导入、zip 导出都走它。 */
const io = () => getInternalRow("vfsIoService");


/** 统一路径模型：zip 导入导出全部以六合法根内的绝对路径为目标（变更点 17 / §3.6）。 */
const GLOBAL_ROOT = "/workplace";

novelMasterTestFixture();

describe("VfsIoService（zip 导入导出）", () => {
    it("T-IO1: ZIP 导出仍为明文文件内容（不出现 null 伪串）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/plain.md`, "中文正文-zip-io1");
        await vfs.write(`${root}/empty.md`, "");

        const zipSvc = io();
        const bytes = unwrap(await zipSvc.exportZip({ baseDirectory: root, paths: [root] }));
        const entries = unzipSync(bytes);
        assert.equal(new TextDecoder().decode(entries["plain.md"]!), "中文正文-zip-io1");
        assert.equal(new TextDecoder().decode(entries["empty.md"]!), "");
        assert.notEqual(new TextDecoder().decode(entries["plain.md"]!), "null");
    });

    it("Z2: workplace export has no projects/ prefix", async () => {
        const ctx = getNovelMasterTestContext();
        await ctx.globalVfs().write(`${GLOBAL_ROOT}/x.md`, "X");
        const zipSvc = io();
        const bytes = unwrap(await zipSvc.exportZip({ baseDirectory: GLOBAL_ROOT, paths: [GLOBAL_ROOT] }));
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

        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: ZipBuild.build(new Map([["new.md", "new"]])), targetPath: root, overwriteConfirmed: true }));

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
    it("markdown front matter passes UTF-8 zip validation", () => {
        const content = "---\ntitle: x\n---\n# Hi\n";
        const bytes = new TextEncoder().encode(content);
        const decoded = Encoding.decodeUtf8Text(bytes);
        assert.notEqual(decoded, null);
        assert.equal(decoded, content);
    });

    it("Z4: invalid UTF-8 rejects import without changing domain", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/keep.md`, "keep");

        const zipSvc = io();
        const invalidUtf8Zip = zipSync({
            "bad.md": new Uint8Array([0xff, 0xfe, 0x80]),
        });
        await rejectsErr(
            () => zipSvc.importZip({ bytes: invalidUtf8Zip, targetPath: root, overwriteConfirmed: true }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_UTF8"),
        );

        const still = unwrap(await vfs.read(`${root}/keep.md`));
        assert.equal(still.content, "keep");
    });

    it("Z6: 目标下已有文件且未确认覆盖时返回 needs-confirm，不改文件树", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/stay.md`, "stay");

        const zipSvc = io();
        const zipBytes = ZipBuild.build(new Map([["other.md", "x"]]));
        const outcome = unwrap(await zipSvc.importZip({ bytes: zipBytes, targetPath: root }));
        assert.equal(outcome.status, "needs-confirm");
        assert.deepEqual(outcome.conflicts, [`${root}/stay.md`]);
        const read = unwrap(await vfs.read(`${root}/stay.md`));
        assert.equal(read.content, "stay");
        await rejectsErr(() => vfs.read(`${root}/other.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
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
            (unwrap(await vfs.ls(root))).some((e) => e.kind === "directory" && e.path === `${root}/test`),
            "mkdir should create test directory row"
        );

        const zipSvc = io();
        const exported = unwrap(await zipSvc.exportZip({ baseDirectory: root, paths: [root] }));
        const names = Object.keys(unzipSync(exported));
        assert.ok(names.includes("test/"), `expected test/ dir marker, got ${names.join(",")}`);

        await vfs.write(`${root}/note.md`, "mutated");
        unwrap(await vfs.rm(`${root}/test`, { recursive: true }));

        unwrap(await zipSvc.importZip({ bytes: exported, targetPath: root, overwriteConfirmed: true }));

        const entries = unwrap(await vfs.ls(root));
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

        const zipSvc = io();
        const exported = unwrap(await zipSvc.exportZip({ baseDirectory: root, paths: [root] }));
        unwrap(await zipSvc.importZip({ bytes: exported, targetPath: root, overwriteConfirmed: true }));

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
        const zipBytes = ZipBuild.build(
            new Map([
                ["alpha.md", "alpha"],
                ["dir/beta.md", "beta"],
            ])
        );
        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: zipBytes, targetPath: rootA, overwriteConfirmed: true }));
        unwrap(await zipSvc.importZip({ bytes: zipBytes, targetPath: rootB, overwriteConfirmed: true }));

        const shape = async (root: string) => (await listFilePaths(ctx.sessionVfs(project.id, root.includes(sessionA.id) ? sessionA.id : sessionB.id), root)).map((p) => p.slice(root.length));
        assert.deepEqual(await shape(rootA), await shape(rootB));
        assert.deepEqual(await shape(rootA), ["/alpha.md", "/dir/beta.md"]);
    });

    it("project scope export round-trips template tree", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P2-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${root}/t.md`, "T");

        const zipSvc = io();
        const bytes = unwrap(await zipSvc.exportZip({ baseDirectory: root, paths: [root] }));
        const names = Object.keys(unzipSync(bytes));
        assert.ok(names.includes("t.md"));

        unwrap(await zipSvc.importZip({ bytes: ZipBuild.build(new Map([["t.md", "T2"]])), targetPath: root, overwriteConfirmed: true }));
        const read = unwrap(await pvfs.read(`${root}/t.md`));
        assert.equal(read.content, "T2");
    });

    it("skips __MACOSX and .DS_Store junk entries on import", async () => {
        const ctx = getNovelMasterTestContext();
        const zip = ZipBuild.build(
            new Map([
                ["readme.md", "ok"],
                ["__MACOSX/._readme.md", ""],
                [".DS_Store", ""],
            ])
        );
        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: zip, targetPath: GLOBAL_ROOT, overwriteConfirmed: true }));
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

        const zipSvc = io();
        const zipBytes = unwrap(await zipSvc.exportZip({ baseDirectory: sessionRoot, paths: [sessionRoot] }));

        unwrap(await zipSvc.importZip({ bytes: zipBytes, targetPath: projectRoot, overwriteConfirmed: true }));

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

        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: zipBytes, targetPath: root, overwriteConfirmed: true }));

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
        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: zipBytes, targetPath: root, overwriteConfirmed: true }));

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

        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: ZipBuild.build(new Map([["new.md", "new"]])), targetPath: root, overwriteConfirmed: true }));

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

        const zipSvc = io();
        const bytes = unwrap(await zipSvc.exportZip({ baseDirectory: `${root}/a`, paths: [`${root}/a`] }));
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

        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: ZipBuild.build(new Map([["fresh.txt", "fresh"]])), targetPath: `${root}/a`, overwriteConfirmed: true }));

        await rejectsErr(() => vfs.read(`${root}/a/old.txt`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read(`${root}/a/fresh.txt`))).content, "fresh");
        assert.equal((unwrap(await vfs.read(`${root}/b/keep.txt`))).content, "keep");
    });

    it("T-Z4: 未确认覆盖 / 非法 UTF-8 → 子树与兄弟均不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz4-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/a/stay.txt`, "stay-a");
        await vfs.write(`${root}/b/stay.txt`, "stay-b");

        const zipSvc = io();
        const needsConfirm = unwrap(await zipSvc.importZip({ bytes: ZipBuild.build(new Map([["x.txt", "x"]])), targetPath: `${root}/a` }));
        assert.equal(needsConfirm.status, "needs-confirm");

        const invalidUtf8Zip = zipSync({
            "bad.md": new Uint8Array([0xff, 0xfe, 0x80]),
        });
        await rejectsErr(
            zipSvc.importZip({ bytes: invalidUtf8Zip, targetPath: `${root}/a`, overwriteConfirmed: true }),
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
        const zipSvc = io();
        const zipWithParent = zipSync({
            "../escape.md": new TextEncoder().encode("x"),
        });
        await rejectsErr(
            () =>
                zipSvc.importZip({ bytes: zipWithParent, targetPath: `${root}/a`, overwriteConfirmed: true }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH"),
        );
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
        const zipSvc = io();
        unwrap(await zipSvc.importZip({
            bytes: ZipBuild.build(
                new Map([
                    ["a/foo.txt", "foo"],
                    ["a/bar.md", "bar"],
                ])
            ),
            targetPath: `${root}/a`, overwriteConfirmed: true,
        }));
        // 校验通过 ⇒ 整子树替换照常执行：targetDir 下原内容被替换
        await rejectsErr(() => vfs.read(`${root}/a/keep.txt`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read(`${root}/a/a/foo.txt`))).content, "foo");
        assert.equal((unwrap(await vfs.read(`${root}/a/a/bar.md`))).content, "bar");
    });
    it("targetPath / baseDirectory 指向 file：导入报 NOT_A_DIRECTORY、导出报 INVALID_PATH", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-file-path-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/note.md`, "note");

        const zipSvc = io();
        await rejectsErr(
            () => zipSvc.exportZip({ baseDirectory: `${root}/note.md`, paths: [`${root}/note.md`] }),
            (e: unknown) => AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH"),
        );
        await rejectsErr(
            () => zipSvc.importZip({ bytes: ZipBuild.build(new Map([["x.txt", "x"]])), targetPath: `${root}/note.md`, overwriteConfirmed: true }),
            (e: unknown) => AppErrorOps.is(e, "VFS_NOT_A_DIRECTORY"),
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

        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: ZipBuild.build(new Map()), targetPath: `${root}/a`, overwriteConfirmed: true }));

        const rootEntries = unwrap(await vfs.ls(root));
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

        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: ZipBuild.build(new Map([["foo.txt", "foo"]])), targetPath: `${root}/a`, overwriteConfirmed: true }));

        assert.equal((unwrap(await vfs.read(`${root}/a/foo.txt`))).content, "foo");
        await rejectsErr(() => vfs.read(`${root}/a/old.txt`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        assert.equal((unwrap(await vfs.read(`${root}/b/sib.txt`))).content, "sib");
    });

    it("T-IC3: 导入后不自动清缓存——session KKV 与 token cache 均不动（清缓存由应用层调 clearPromptCaches）", async () => {
        const ctx = getNovelMasterTestContext();
        const sessionApiPromptTokenCache = getInternalRow("sessionApiPromptTokenCache");
        const project = unwrap(await ctx.projects.create(`P-tic3z-${testIsolationSuffix()}`));
        // session 仅用来埋脏数据；导入走全局 workplace（非会话目标，三件套不触发）
        const session = unwrap(await ctx.sessions.create(project.id));

        unwrap(await ctx.sessionKkv.set(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md", "a"));
        sessionApiPromptTokenCache.set(session.id, {
            promptTokens: 12,
            updatedAt: Date.now(),
        });

        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: ZipBuild.build(new Map([["readme.md", "global-r"]])), targetPath: GLOBAL_ROOT, overwriteConfirmed: true }));

        assert.equal(unwrap(await ctx.globalVfs().read(`${GLOBAL_ROOT}/readme.md`)).content, "global-r");
        assert.equal(unwrap(await ctx.sessionKkv.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md")), "a");
        assert.ok(sessionApiPromptTokenCache.get(session.id) != null);
    });

    it("T-I2: ZIP 导入后前缀下全部目录（显式 directories 与隐式父链、深嵌套）带默认目录规则并参与裁剪", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        const zipSvc = io();
        // 显式 directories（"设定集/"）+ 文件路径隐式父链（世界书/章节/深层）
        unwrap(await zipSvc.importZip({
            bytes: ZipBuild.build(
                new Map([
                    ["设定集/显式目录条目.md", "显式"],
                    ["世界书/章节/深层/设定.md", "深层设定"],
                ]),
                ["设定集/"]
            ),
            targetPath: `${root}/角色`, overwriteConfirmed: true,
        }));

        const metas = unwrap(await vfs.tree(root));
        for (const dir of [`${root}/角色/设定集`, `${root}/角色/世界书`, `${root}/角色/世界书/章节`, `${root}/角色/世界书/章节/深层`]) {
            const meta = metas.find((entry) => entry.path === dir);
            assert.ok(meta != null, `${dir} 应有目录行`);
            assert.equal(meta.kind, "directory");
            assert.equal(meta.rule.kind, "directory", `${dir} 应带目录规则`);
            if (meta.rule.kind !== "directory") {
                return;
            }
            assert.equal(meta.rule.enabled, true, `${dir} 应默认启用`);
            assert.equal(meta.rule.headCount, 0);
            assert.equal(meta.rule.tailCount, 1000);
            assert.equal(meta.rule.fillPolicy, "header");
        }

        // 经工作区服务确认导入目录参与裁剪
        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        const view = unwrap(await wt.materializeLiveView(root));
        assert.ok(view.filetreeDisplay.includes("设定.md"));
        assert.ok(view.filetreeDisplay.includes("显式目录条目.md"));
        assert.equal((unwrap(await vfs.read(`${root}/角色/世界书/章节/深层/设定.md`))).content, "深层设定");
    });
    it("T-I3: ZIP 导入后已有规则（停用的子目录与自定义 headCount）不被覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        // 预置：目标目录自定义 headCount:7；子目录停用
        unwrap(await vfs.mkdir(`${root}/角色`));
        unwrap(await vfs.mkdir(`${root}/角色/世界书`));
        const vfsMetaService = getInternalRow("vfsMetaService");
        unwrap(await vfsMetaService.update(`${root}/角色`, { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 7, tailCount: 1, fillPolicy: "filename" }));
        unwrap(await vfsMetaService.update(`${root}/角色/世界书`, { kind: "directory", enabled: false, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 1000, fillPolicy: "header" }));

        const zipSvc = io();
        unwrap(await zipSvc.importZip({ bytes: ZipBuild.build(new Map([["世界书/设定.md", "设定"]])), targetPath: `${root}/角色`, overwriteConfirmed: true }));

        const metas = unwrap(await vfs.tree(root));
        const after = metas.find((entry) => entry.path === `${root}/角色`)?.rule;
        assert.ok(after != null && after.kind === "directory");
        assert.equal(after.headCount, 7);
        assert.equal(after.fillPolicy, "filename");
        const worldbook = metas.find((entry) => entry.path === `${root}/角色/世界书`)?.rule;
        assert.ok(worldbook != null && worldbook.kind === "directory");
        assert.equal(worldbook.enabled, false);
    });
    it("T-Z8: 导入到 workplace 根——前缀下子目录带默认启用的目录规则", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tz8-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        const zipSvc = io();
        unwrap(await zipSvc.importZip({
            bytes: ZipBuild.build(
                new Map([
                    ["设定集/显式目录条目.md", "显式"],
                    ["世界书/章节/深层/设定.md", "深层设定"],
                ]),
                ["设定集/"]
            ),
            targetPath: root, overwriteConfirmed: true,
        }));

        const metas = unwrap(await vfs.tree(root));
        for (const dir of [`${root}/设定集`, `${root}/世界书`, `${root}/世界书/章节`, `${root}/世界书/章节/深层`]) {
            const meta = metas.find((entry) => entry.path === dir);
            assert.ok(meta != null, `${dir} 应有目录行`);
            assert.equal(meta.kind, "directory");
            assert.equal(meta.rule.kind, "directory", `${dir} 应带目录规则`);
            if (meta.rule.kind !== "directory") {
                return;
            }
            assert.equal(meta.rule.enabled, true, `${dir} 应默认启用`);
            assert.equal(meta.rule.headCount, 0);
            assert.equal(meta.rule.tailCount, 1000);
            assert.equal(meta.rule.fillPolicy, "header");
        }
        assert.equal((unwrap(await vfs.read(`${root}/世界书/章节/深层/设定.md`))).content, "深层设定");
    });
});
