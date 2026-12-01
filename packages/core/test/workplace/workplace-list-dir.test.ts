import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  ParentDir  } from "@/domain/vfs/logic/parent-dir.js";
import {  SqliteVfsEntryRepository  } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import {  SqliteWorkplaceRepository  } from "@/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import {  DefaultWorkplaceService  } from "@/service/workplace/impl/workplace.service.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

/** 单 session 域的 workplace service（手工组装模式，与 workplace-live-view.test.ts 同款）。 */
function makeSessionWorkplace(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    projectId: string,
    sessionId: string,
) {
    return new DefaultWorkplaceService({
        conn: ctx.conn,
        scope: { kind: "session", projectId, sessionId },
        vfs: new SqliteVfsEntryRepository(ctx.conn),
        workplace: new SqliteWorkplaceRepository(ctx.conn),
    });
}

novelMasterTestFixture();

describe("WorkplaceService.listDir", () => {
    it("T-C1：listDir('/') 顺序与 buildListRows 的 DFS 直接子项序一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        // 根下混排：文件在前、目录居中（目录内再嵌一层验证 DFS 不串层）、空目录与文件在后
        await svfs.write("/a.md", "A", { versionCheck: false });
        await svfs.write("/b/x.md", "X", { versionCheck: false });
        await svfs.write("/b/sub/y.md", "Y", { versionCheck: false });
        unwrap(await svfs.mkdir("/empty"));
        await svfs.write("/c.md", "C", { versionCheck: false });

        const wt = makeSessionWorkplace(ctx, project.id, session.id);
        const rows = unwrap(await wt.buildListRows());
        const expected = rows.filter((r) => ParentDir.orNull(r.path) === "/").map((r) => r.path);
        const entries = unwrap(await wt.listDir("/"));
        assert.deepEqual(
            entries.map((e) => e.path),
            expected,
            "listDir 应保序过滤出 DFS 的根直接子项",
        );
        assert.ok(expected.some((p) => p === "/b"));
        assert.ok(expected.some((p) => p === "/a.md"));
        // 子文件与孙子不出现在根列表
        assert.ok(!expected.some((p) => p === "/b/x.md" || p === "/b/sub/y.md"));
    });

    it("T-C2：目录行返回 fileCount=直子文件数；无规则行 rule 为 undefined", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write("/b/x.md", "X", { versionCheck: false });
        await svfs.write("/b/y.md", "Y", { versionCheck: false });
        await svfs.write("/b/sub/z.md", "Z", { versionCheck: false });
        await svfs.write("/root.md", "R", { versionCheck: false });
        unwrap(await svfs.mkdir("/ruled"));

        const wt = makeSessionWorkplace(ctx, project.id, session.id);
        await wt.setDirRule({ logicalPath: "/ruled", ruleEnabled: true, headCount: 3, tailCount: 7 });

        const entries = unwrap(await wt.listDir("/"));
        const dirB = entries.find((e): e is Extract<typeof e, { kind: "dir" }> => e.kind === "dir" && e.path === "/b");
        assert.ok(dirB, "/b 应出现在根列表");
        assert.equal(dirB.fileCount, 2, "fileCount 只数直子文件，不含子目录内的");
        assert.equal(dirB.rule, undefined, "无规则行的目录 rule 为 undefined");
        const ruled = entries.find((e): e is Extract<typeof e, { kind: "dir" }> => e.kind === "dir" && e.path === "/ruled");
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
        // 有 live 文件但即将删掉目录行的隐含目录
        await svfs.write("/隐含/a.md", "a", { versionCheck: false });

        const wt = makeSessionWorkplace(ctx, project.id, session.id);
        // 幽灵目录规则：只有规则行，VFS 无目录行也无文件
        await wt.setDirRule({ logicalPath: "/幽灵", ruleEnabled: true });
        // 幽灵文件规则：只有规则行，文件不存在
        await wt.setFileRule({ logicalPath: "/幽灵.md", inclusionMode: "show" });

        // repo.delete 对非空目录抛 DIRECTORY_NOT_EMPTY，改用 SQL 直删目录行（不动文件）
        await ctx.conn.execute(
            "DELETE FROM vfs_entry WHERE scope_key = ? AND path = ?",
            [`session:${project.id}:${session.id}`, "/隐含"]
        );

        const entries = unwrap(await wt.listDir("/"));
        const paths = entries.map((e) => e.path);
        assert.ok(!paths.includes("/幽灵"), "只有规则没有目录行的幽灵目录不产行");
        assert.ok(!paths.includes("/幽灵.md"), "只有规则没有文件的幽灵文件规则不产行");
        assert.ok(!paths.includes("/隐含"), "无目录行的隐含目录不产行");
        assert.ok(
            entries.some((e) => e.kind === "file" && e.path === "/隐含/a.md") === false,
            "隐含目录的文件不是根的直接子项，不在根列表",
        );
        // 隐含目录放行（对齐 vfs.list：有 live 子项不算不存在），其文件照常返回
        const implicit = unwrap(await wt.listDir("/隐含"));
        assert.ok(
            implicit.some((e) => e.kind === "file" && e.path === "/隐含/a.md"),
            "隐含目录下的 live 文件照常返回",
        );
        // 幽灵规则路径两侧都不沾 → NOT_FOUND
        const ghost = unwrapErr(await wt.listDir("/幽灵"));
        assert.equal(ghost.key, "VFS_NOT_FOUND");
    });

    it("T-C4：规则变更与文件新增后 listDir 反映新状态（缓存签名失效）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write("/a.md", "A", { versionCheck: false });

        const wt = makeSessionWorkplace(ctx, project.id, session.id);
        const first = unwrap(await wt.listDir("/"));
        const before = first.find((e) => e.kind === "file" && e.path === "/a.md");
        assert.ok(before);
        assert.equal(before.inclusionMode, "auto", "未设规则时纳入状态为 auto（缓存填充）");

        unwrap(await wt.setFileRule({ logicalPath: "/a.md", inclusionMode: "hide" }));
        const afterRule = unwrap(await wt.listDir("/"));
        const ruled = afterRule.find((e) => e.kind === "file" && e.path === "/a.md");
        assert.ok(ruled);
        assert.equal(ruled.inclusionMode, "hide", "规则变更后缓存应失效并反映新纳入状态");

        await svfs.write("/late.md", "L", { versionCheck: false });
        const afterWrite = unwrap(await wt.listDir("/"));
        assert.ok(
            afterWrite.some((e) => e.kind === "file" && e.path === "/late.md"),
            "文件新增后缓存应失效并返回新文件行",
        );
    });

    it("T-C13：不存在的目录返回 VFS_NOT_FOUND，文件路径返回 VFS_NOT_A_DIRECTORY，根合法", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write("/plain.md", "P", { versionCheck: false });

        const wt = makeSessionWorkplace(ctx, project.id, session.id);

        const missing = unwrapErr(await wt.listDir("/不存在"));
        assert.equal(missing.key, "VFS_NOT_FOUND");

        const notDir = unwrapErr(await wt.listDir("/plain.md"));
        assert.equal(notDir.key, "VFS_NOT_A_DIRECTORY");

        const root = unwrap(await wt.listDir("/"));
        assert.ok(root.length >= 1);
    });
});
