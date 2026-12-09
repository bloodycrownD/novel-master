import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Path  } from "@/api/common/path.js";
import {  WorkplaceServiceFactory  } from "@novel-master/core/factory";
import { VfsRoots } from "@novel-master/core/model/vfs";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("WorkplaceService.listDir", () => {
    it("T-C1：listDir(root) 顺序与 buildListRows 的 DFS 直接子项序一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        // 根下混排：文件在前、目录居中（目录内再嵌一层验证 DFS 不串层）、空目录与文件在后
        await svfs.write(`${root}/a.md`, "A", { versionCheck: false });
        await svfs.write(`${root}/b/x.md`, "X", { versionCheck: false });
        await svfs.write(`${root}/b/sub/y.md`, "Y", { versionCheck: false });
        unwrap(await svfs.mkdir(`${root}/empty`));
        await svfs.write(`${root}/c.md`, "C", { versionCheck: false });

        const wt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: root});
        const rows = unwrap(await wt.buildListRows());
        const expected = rows.filter((r) => unwrap(Path.dirname(r.path)) === root).map((r) => r.path);
        const entries = unwrap(await wt.listDir(root));
        assert.deepEqual(
            entries.map((e) => e.path),
            expected,
            "listDir 应保序过滤出 DFS 的根直接子项",
        );
        assert.ok(expected.some((p) => p === `${root}/b`));
        assert.ok(expected.some((p) => p === `${root}/a.md`));
        // 子文件与孙子不出现在根列表
        assert.ok(!expected.some((p) => p === `${root}/b/x.md` || p === `${root}/b/sub/y.md`));
    });

    it("T-C2：目录行返回 fileCount=直子文件数；无规则行 rule 为 undefined", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await svfs.write(`${root}/b/x.md`, "X", { versionCheck: false });
        await svfs.write(`${root}/b/y.md`, "Y", { versionCheck: false });
        await svfs.write(`${root}/b/sub/z.md`, "Z", { versionCheck: false });
        await svfs.write(`${root}/root.md`, "R", { versionCheck: false });
        unwrap(await svfs.mkdir(`${root}/ruled`));

        const wt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: root});
        await wt.setDirRule({ dirPath: `${root}/ruled`, ruleEnabled: true, headCount: 3, tailCount: 7 });

        const entries = unwrap(await wt.listDir(root));
        const dirB = entries.find((e): e is Extract<typeof e, { kind: "dir" }> => e.kind === "dir" && e.path === `${root}/b`);
        assert.ok(dirB, "b 应出现在根列表");
        assert.equal(dirB.fileCount, 2, "fileCount 只数直子文件，不含子目录内的");
        assert.equal(dirB.rule, undefined, "无规则行的目录 rule 为 undefined");
        const ruled = entries.find((e): e is Extract<typeof e, { kind: "dir" }> => e.kind === "dir" && e.path === `${root}/ruled`);
        assert.ok(ruled, "有目录行的规则目录应出现在列表");
        assert.ok(ruled.rule != null);
        assert.equal(ruled.rule.headCount, 3);
        assert.equal(ruled.rule.tailCount, 7);
    });

    it("T-C3：幽灵目录、隐含目录、幽灵文件规则都不产生行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        // 有 live 文件但即将删掉目录行的隐含目录
        await svfs.write(`${root}/隐含/a.md`, "a", { versionCheck: false });

        const wt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: root});
        // 幽灵目录规则：只有规则行，VFS 无目录行也无文件
        await wt.setDirRule({ dirPath: `${root}/幽灵`, ruleEnabled: true });
        // 幽灵文件规则：只有规则行，文件不存在
        await wt.setFileRule({ path: `${root}/幽灵.md`, inclusionMode: "show" });

        // repo.delete 对非空目录抛 DIRECTORY_NOT_EMPTY，改用 SQL 直删目录行（不动文件）
        await ctx.conn.execute(
            "DELETE FROM vfs_entry WHERE path = ?",
            [`${root}/隐含`],
        );

        const entries = unwrap(await wt.listDir(root));
        const paths = entries.map((e) => e.path);
        assert.ok(!paths.includes(`${root}/幽灵`), "只有规则没有目录行的幽灵目录不产行");
        assert.ok(!paths.includes(`${root}/幽灵.md`), "只有规则没有文件的幽灵文件规则不产行");
        assert.ok(!paths.includes(`${root}/隐含`), "无目录行的隐含目录不产行");
        assert.ok(
            entries.some((e) => e.kind === "file" && e.path === `${root}/隐含/a.md`) === false,
            "隐含目录的文件不是根的直接子项，不在根列表",
        );
        // 隐含目录放行（对齐 vfs.list：有 live 子项不算不存在），其文件照常返回
        const implicit = unwrap(await wt.listDir(`${root}/隐含`));
        assert.ok(
            implicit.some((e) => e.kind === "file" && e.path === `${root}/隐含/a.md`),
            "隐含目录下的 live 文件照常返回",
        );
        // 幽灵规则路径两侧都不沾 → NOT_FOUND
        const ghost = unwrapErr(await wt.listDir(`${root}/幽灵`));
        assert.equal(ghost.key, "VFS_NOT_FOUND");
    });

    it("T-C4：规则变更与文件新增后 listDir 反映新状态（缓存签名失效）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await svfs.write(`${root}/a.md`, "A", { versionCheck: false });

        const wt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: root});
        const first = unwrap(await wt.listDir(root));
        const before = first.find((e) => e.kind === "file" && e.path === `${root}/a.md`);
        assert.ok(before);
        assert.equal(before.inclusionMode, "auto", "未设规则时纳入状态为 auto（缓存填充）");

        await wt.setFileRule({ path: `${root}/a.md`, inclusionMode: "hide" });
        const afterRule = unwrap(await wt.listDir(root));
        const ruled = afterRule.find((e) => e.kind === "file" && e.path === `${root}/a.md`);
        assert.ok(ruled);
        assert.equal(ruled.inclusionMode, "hide", "规则变更后缓存应失效并反映新纳入状态");

        await svfs.write(`${root}/late.md`, "L", { versionCheck: false });
        const afterWrite = unwrap(await wt.listDir(root));
        assert.ok(
            afterWrite.some((e) => e.kind === "file" && e.path === `${root}/late.md`),
            "文件新增后缓存应失效并返回新文件行",
        );
    });

    it("T-C13：不存在的目录返回 VFS_NOT_FOUND，文件路径返回 VFS_NOT_A_DIRECTORY，根合法", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await svfs.write(`${root}/plain.md`, "P", { versionCheck: false });

        const wt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: root});

        const missing = unwrapErr(await wt.listDir(`${root}/不存在`));
        assert.equal(missing.key, "VFS_NOT_FOUND");

        const notDir = unwrapErr(await wt.listDir(`${root}/plain.md`));
        assert.equal(notDir.key, "VFS_NOT_A_DIRECTORY");

        const rootListing = unwrap(await wt.listDir(root));
        assert.ok(rootListing.length >= 1);
    });

    it("T-C14：条目携带必填 relativePath（列根相对 rootPath，列子目录带中间段）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await svfs.write(`${root}/a.md`, "A", { versionCheck: false });
        await svfs.write(`${root}/b/x.md`, "X", { versionCheck: false });

        const wt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: root});
        const rootEntries = unwrap(await wt.listDir(root));
        const fileA = rootEntries.find((e) => e.kind === "file" && e.path === `${root}/a.md`);
        assert.ok(fileA);
        assert.equal(fileA.relativePath, "a.md");
        const dirB = rootEntries.find((e) => e.kind === "dir" && e.path === `${root}/b`);
        assert.ok(dirB);
        assert.equal(dirB.relativePath, "b");

        const subEntries = unwrap(await wt.listDir(`${root}/b`));
        const fileX = subEntries.find((e) => e.kind === "file" && e.path === `${root}/b/x.md`);
        assert.ok(fileX);
        assert.equal(fileX.relativePath, "b/x.md");
    });

    it("T-C15：listDir 拒绝 rootPath 子树外的目录（含祖先）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const wt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: root});
        const ancestor = unwrapErr(await wt.listDir("/projects"));
        assert.equal(ancestor.key, "VFS_INVALID_PATH");
        const sibling = unwrapErr(await wt.listDir(`/projects/${project.id}/meta`));
        assert.equal(sibling.key, "VFS_INVALID_PATH");
    });

    it("T-C16：rootPath === \"/\" 时 listDir(\"/\") 不把根行列成自己的子项", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write(`${VfsRoots.sessionWorkplace(project.id, session.id)}/a.md`, "A", { versionCheck: false });

        const wt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: "/"});
        const entries = unwrap(await wt.listDir("/"));
        assert.ok(
            entries.every((e) => e.path !== "/"),
            "根行不能出现在自己的列表里",
        );
        assert.ok(
            entries.every((e) => !e.relativePath.startsWith("/") && e.relativePath.length > 0),
            "相对 `/` 的 relativePath 无 leading `/` 且非空",
        );
    });

    it("T-C17：relativePath 方法——子路径换算、自身空串、越界报路径错误", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const wt = WorkplaceServiceFactory.create({conn: ctx.conn, rootPath: root});
        assert.equal(unwrap(wt.relativePath(`${root}/b/x.md`)), "b/x.md");
        assert.equal(unwrap(wt.relativePath(root)), "", "rootPath 自身返回空串");
        const outside = unwrapErr(wt.relativePath(`/projects/${project.id}/meta`));
        assert.equal(outside.key, "VFS_INVALID_PATH");
    });
});
