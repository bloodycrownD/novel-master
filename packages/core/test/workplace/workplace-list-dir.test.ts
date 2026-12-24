import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Path  } from "../../src/api/common/util/path.js";
import { VfsRoots } from "@novel-master/core/model/vfs";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import type { FillPolicy, InclusionMode, SortField, SortOrder, WorkplaceRuleRow } from "../../src/api/model/workplace/workplace.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "../../src/api/model/workplace/default-dir-rule.js";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import type { WorkplaceRuleView } from "../../src/api/model/workplace/workplace-rule-view.js";
import { WorkplaceEval } from "../../src/api/common/workplace/workplace-eval.js";

/** 改目录规则：按新形状整份覆盖写到目录条目上（目录条目必须已存在）；没给的字段取默认目录规则，没给 ruleEnabled 视为启用。 */
async function setDirRule(p: { dirPath: string; ruleEnabled?: boolean; sortField?: SortField; sortOrder?: SortOrder; headCount?: number; tailCount?: number; fillPolicy?: FillPolicy }): Promise<void> {
    const rule: VfsEntryRule = { kind: "directory", enabled: p.ruleEnabled ?? true, sortField: p.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: p.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: p.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: p.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: p.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy };
    unwrap(await getInternalRow("vfsMetaService").update(p.dirPath, rule));
}

/** 改文件规则：整份覆盖写到文件条目上（文件条目必须已存在）。 */
async function setFileRule(p: { path: string; inclusionMode: InclusionMode }): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(p.path, { kind: "file", inclusionMode: p.inclusionMode }));
}

/** 经工作区服务评估一次（读库 + 缓存），给纯计算函数用。 */
async function ruleView(rootPath: string): Promise<WorkplaceRuleView> {
    return unwrap(await getInternalRow("workplaceManager").evaluateRuleView(rootPath));
}

/** 平铺列表行：评估结果的 DFS 行。 */
async function listRows(rootPath: string): Promise<WorkplaceRuleRow[]> {
    return WorkplaceEval.buildListRows(await ruleView(rootPath));
}

novelMasterTestFixture();

describe("WorkplaceEval.listDir（评估结果推导目录直接子项）", () => {
    it("T-C1：listDir(root) 顺序与 buildListRows 的 DFS 直接子项序一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        // 根下混排：文件在前、目录居中（目录内再嵌一层验证 DFS 不串层）、空目录与文件在后
        await svfs.write(`${root}/a.md`, "A");
        await svfs.write(`${root}/b/x.md`, "X");
        await svfs.write(`${root}/b/sub/y.md`, "Y");
        unwrap(await svfs.mkdir(`${root}/empty`));
        await svfs.write(`${root}/c.md`, "C");


        const rows = await listRows(root);
        const expected = rows.filter((r) => unwrap(Path.dirname(r.path)) === root).map((r) => r.path);
        const entries = unwrap(WorkplaceEval.listDir(await ruleView(root), root));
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

    it("T-C2：目录行返回 fileCount=直子文件数；目录行的规则状态来自条目上的目录规则", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await svfs.write(`${root}/b/x.md`, "X");
        await svfs.write(`${root}/b/y.md`, "Y");
        await svfs.write(`${root}/b/sub/z.md`, "Z");
        await svfs.write(`${root}/root.md`, "R");
        unwrap(await svfs.mkdir(`${root}/ruled`));

        // 没设过规则的目录读出来是默认规则（启用）；设过的按写入的来
        await setDirRule({ dirPath: `${root}/ruled`, ruleEnabled: true, headCount: 3, tailCount: 7 });

        const entries = unwrap(WorkplaceEval.listDir(await ruleView(root), root));
        const dirB = entries.find((e): e is Extract<typeof e, { kind: "dir" }> => e.kind === "dir" && e.path === `${root}/b`);
        assert.ok(dirB, "b 应出现在根列表");
        assert.equal(dirB.fileCount, 2, "fileCount 只数直子文件，不含子目录内的");
        assert.equal(dirB.ruleState, "rule_on", "默认目录规则是启用的");
        const ruled = entries.find((e): e is Extract<typeof e, { kind: "dir" }> => e.kind === "dir" && e.path === `${root}/ruled`);
        assert.ok(ruled, "有目录行的规则目录应出现在列表");
        assert.equal(ruled.ruleState, "rule_on");
        const ruledMeta = unwrap(await svfs.ls(root)).find((e) => e.path === `${root}/ruled`);
        assert.ok(ruledMeta);
        assert.equal(ruledMeta.rule.kind, "directory");
        if (ruledMeta.rule.kind !== "directory") {
            assert.fail("ruled 应带目录规则");
        }
        assert.equal(ruledMeta.rule.headCount, 3);
        assert.equal(ruledMeta.rule.tailCount, 7);
    });
    it("T-C3：无目录行的隐含目录不产生行，其下 live 文件照常返回；从未存在的目录 NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        // 有 live 文件但即将删掉目录行的隐含目录
        await svfs.write(`${root}/隐含/a.md`, "a");

        // repo.delete 对非空目录抛 DIRECTORY_NOT_EMPTY，改用 SQL 直删目录行（不动文件）
        await ctx.conn.execute(
            "DELETE FROM vfs_entry WHERE path = ?",
            [`${root}/隐含`],
        );

        const entries = unwrap(WorkplaceEval.listDir(await ruleView(root), root));
        const paths = entries.map((e) => e.path);
        assert.ok(!paths.includes(`${root}/隐含`), "无目录行的隐含目录不产行");
        assert.ok(
            entries.some((e) => e.kind === "file" && e.path === `${root}/隐含/a.md`) === false,
            "隐含目录的文件不是根的直接子项，不在根列表",
        );
        // 隐含目录放行（对齐 vfs.list：有 live 子项不算不存在），其文件照常返回
        const implicit = unwrap(WorkplaceEval.listDir(await ruleView(root), `${root}/隐含`));
        assert.ok(
            implicit.some((e) => e.kind === "file" && e.path === `${root}/隐含/a.md`),
            "隐含目录下的 live 文件照常返回",
        );
        // 规则只存在条目上：没有条目就没有规则，不存在的目录两侧都不沾 → NOT_FOUND
        const ghost = unwrapErr(WorkplaceEval.listDir(await ruleView(root), `${root}/幽灵`));
        assert.equal(ghost.key, "VFS_NOT_FOUND");
    });
    it("T-C4：规则变更与文件新增后 listDir 反映新状态（缓存签名失效）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await svfs.write(`${root}/a.md`, "A");

        const first = unwrap(WorkplaceEval.listDir(await ruleView(root), root));
        const before = first.find((e) => e.path === `${root}/a.md`);
        if (before?.kind !== "file") {
            assert.fail("a.md 应是目录列表里的文件行");
        }
        assert.equal(before.inclusionMode, "auto", "未设规则时纳入状态为 auto（缓存填充）");

        await setFileRule({ path: `${root}/a.md`, inclusionMode: "hide" });
        const afterRule = unwrap(WorkplaceEval.listDir(await ruleView(root), root));
        const ruled = afterRule.find((e) => e.path === `${root}/a.md`);
        if (ruled?.kind !== "file") {
            assert.fail("a.md 应是目录列表里的文件行");
        }
        assert.equal(ruled.inclusionMode, "hide", "规则变更后缓存应失效并反映新纳入状态");

        await svfs.write(`${root}/late.md`, "L");
        const afterWrite = unwrap(WorkplaceEval.listDir(await ruleView(root), root));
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
        await svfs.write(`${root}/plain.md`, "P");



        const missing = unwrapErr(WorkplaceEval.listDir(await ruleView(root), `${root}/不存在`));
        assert.equal(missing.key, "VFS_NOT_FOUND");

        const notDir = unwrapErr(WorkplaceEval.listDir(await ruleView(root), `${root}/plain.md`));
        assert.equal(notDir.key, "VFS_NOT_A_DIRECTORY");

        const rootListing = unwrap(WorkplaceEval.listDir(await ruleView(root), root));
        assert.ok(rootListing.length >= 1);
    });

    it("T-C14：条目携带必填 relativePath（列根相对 rootPath，列子目录带中间段）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await svfs.write(`${root}/a.md`, "A");
        await svfs.write(`${root}/b/x.md`, "X");


        const rootEntries = unwrap(WorkplaceEval.listDir(await ruleView(root), root));
        const fileA = rootEntries.find((e) => e.kind === "file" && e.path === `${root}/a.md`);
        assert.ok(fileA);
        assert.equal(fileA.relativePath, "a.md");
        const dirB = rootEntries.find((e) => e.kind === "dir" && e.path === `${root}/b`);
        assert.ok(dirB);
        assert.equal(dirB.relativePath, "b");

        const subEntries = unwrap(WorkplaceEval.listDir(await ruleView(root), `${root}/b`));
        const fileX = subEntries.find((e) => e.kind === "file" && e.path === `${root}/b/x.md`);
        assert.ok(fileX);
        assert.equal(fileX.relativePath, "b/x.md");
    });

    it("T-C15：listDir 拒绝 rootPath 子树外的目录（含祖先）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;


        const ancestor = unwrapErr(WorkplaceEval.listDir(await ruleView(root), "/projects"));
        assert.equal(ancestor.key, "VFS_INVALID_PATH");
        const sibling = unwrapErr(WorkplaceEval.listDir(await ruleView(root), `/projects/${project.id}/meta`));
        assert.equal(sibling.key, "VFS_INVALID_PATH");
    });

    it("T-C16：rootPath === \"/\" 时 listDir(\"/\") 不把根行列成自己的子项", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write(`${VfsRoots.sessionWorkplace(project.id, session.id)}/a.md`, "A");


        const entries = unwrap(WorkplaceEval.listDir(await ruleView("/"), "/"));
        assert.ok(
            entries.every((e) => e.path !== "/"),
            "根行不能出现在自己的列表里",
        );
        assert.ok(
            entries.every((e) => !e.relativePath.startsWith("/") && e.relativePath.length > 0),
            "相对 `/` 的 relativePath 无 leading `/` 且非空",
        );
    });

    it("T-C17：Path.relative——子路径换算、自身空串、越界报路径错误", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;

        assert.equal(unwrap(Path.relative(root, `${root}/b/x.md`)), "b/x.md");
        assert.equal(unwrap(Path.relative(root, root)), "", "rootPath 自身返回空串");
        const outside = unwrapErr(Path.relative(root, `/projects/${project.id}/meta`));
        assert.equal(outside.key, "VFS_INVALID_PATH");
    });
});
