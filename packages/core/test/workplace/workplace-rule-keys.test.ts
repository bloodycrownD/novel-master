/**
 * 规则住在条目元信息上（键 = 条目的绝对路径，和 vfs_entry 同一坐标系）：
 * 整份覆盖写、按路径读回、随条目改名 / 删除一起走；改规则的唯一入口是 vfsMetaService.update。
 *
 * @module test/workplace/workplace-rule-keys
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import type { VfsService } from "@novel-master/core/service/vfs";
import type { VfsEntryMeta, VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 造一个会话工作区根。 */
async function makeRoot(): Promise<{ vfs: VfsService; root: string }> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-wpk-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    return { vfs: ctx.sessionVfs(project.id, session.id), root: `/projects/${project.id}/sessions/${session.id}/workplace` };
}

/** 读一条条目的元信息（规则在上面）；条目不在返回 undefined。 */
async function metaOf(vfs: VfsService, root: string, path: string): Promise<VfsEntryMeta | undefined> {
    return unwrap(await vfs.tree(root)).find((entry) => entry.path === path);
}

/** 读一条条目的规则；条目不在即断言失败。 */
async function ruleOf(vfs: VfsService, root: string, path: string): Promise<VfsEntryRule> {
    const meta = await metaOf(vfs, root, path);
    assert.ok(meta != null, `${path} 应有条目`);
    return meta.rule;
}

const DIRECTORY_RULE = { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 2, tailCount: 5, fillPolicy: "header" } as const;

describe("规则以条目绝对路径为键（T-WP1① 条目元信息形态）", () => {
    it("目录规则整份覆盖：同一条目二次写覆盖不新增，读回按路径；条目不在报 VFS_NOT_FOUND", async () => {
        const { vfs, root } = await makeRoot();
        const vfsMetaService = getInternalRow("vfsMetaService");
        const dir = `${root}/目录A`;
        const other = `${root}/目录B`;
        unwrap(await vfs.mkdir(dir));
        unwrap(await vfs.mkdir(other));
        unwrap(await vfsMetaService.update(dir, { ...DIRECTORY_RULE, headCount: 2 }));

        // 同一条目二次写：整份覆盖（排序字段与 headCount 都变），表里仍是这一条
        unwrap(await vfsMetaService.update(dir, { kind: "directory", enabled: true, sortField: "updated", sortOrder: "desc", headCount: 9, tailCount: 5, fillPolicy: "header" }));

        const found = await ruleOf(vfs, root, dir);
        assert.deepEqual(found, { kind: "directory", enabled: true, sortField: "updated", sortOrder: "desc", headCount: 9, tailCount: 5, fillPolicy: "header" });
        assert.equal(unwrap(await vfs.tree(root)).filter((entry) => entry.path === dir).length, 1, "同键覆盖后条目仍恰一条");
        // 没写过的目录读出默认规则
        assert.deepEqual(await ruleOf(vfs, root, other), { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 1000, fillPolicy: "header" });
        // 规则跟着条目走：没有条目就没地方写
        assert.equal(unwrapErr(await vfsMetaService.update(`${root}/不存在`, { ...DIRECTORY_RULE })).key, "VFS_NOT_FOUND");
    });

    it("文件规则整份覆盖生效；规则种类要和条目种类对上", async () => {
        const { vfs, root } = await makeRoot();
        const vfsMetaService = getInternalRow("vfsMetaService");
        const file = `${root}/目录A/f.md`;
        await vfs.write(file, "f");
        unwrap(await vfsMetaService.update(file, { kind: "file", inclusionMode: "hide" }));
        unwrap(await vfsMetaService.update(file, { kind: "file", inclusionMode: "show" }));

        assert.deepEqual(await ruleOf(vfs, root, file), { kind: "file", inclusionMode: "show" });
        assert.equal(await metaOf(vfs, root, `${root}/目录A/g.md`), undefined);
        // 目录规则写到文件上 / 文件规则写到目录上：种类不符
        assert.equal(unwrapErr(await vfsMetaService.update(file, { ...DIRECTORY_RULE })).key, "VFS_NOT_A_DIRECTORY", "把目录规则写到文件上：这个路径不是目录");
        assert.equal(unwrapErr(await vfsMetaService.update(`${root}/目录A`, { kind: "file", inclusionMode: "hide" })).key, "VFS_IS_DIRECTORY", "把文件规则写到目录上：这个路径不是文件");
    });

    it("按前缀读只返回子树内的条目，兄弟前缀不串", async () => {
        const { vfs, root } = await makeRoot();
        const vfsMetaService = getInternalRow("vfsMetaService");
        const sub = `${root}/p2`;
        const sibling = `${root}/p22`;
        await vfs.write(`${sub}/子/a.md`, "a");
        await vfs.write(`${sibling}/b.md`, "b");
        unwrap(await vfsMetaService.update(sub, { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 1, tailCount: 5, fillPolicy: "header" }));
        unwrap(await vfsMetaService.update(sibling, { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 2, tailCount: 5, fillPolicy: "header" }));

        const metas = unwrap(await vfs.tree(sub));
        assert.deepEqual(metas.map((entry) => entry.path), [`${sub}/子`, `${sub}/子/a.md`], "兄弟前缀（p22）不得混入 p2 的子树读");
        const subRule = await ruleOf(vfs, root, sub);
        assert.ok(subRule.kind === "directory");
        assert.equal(subRule.headCount, 1);
    });

    it("目录改名后子树的规则随条目整体走到新路径（含前缀根自身）", async () => {
        const { vfs, root } = await makeRoot();
        const vfsMetaService = getInternalRow("vfsMetaService");
        const oldRoot = `${root}/旧目录`;
        const newRoot = `${root}/新目录`;
        unwrap(await vfs.mkdir(oldRoot));
        unwrap(await vfs.mkdir(`${oldRoot}/子`));
        await vfs.write(`${oldRoot}/子/f.md`, "f");
        unwrap(await vfsMetaService.update(oldRoot, { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 1, tailCount: 1, fillPolicy: "header" }));
        unwrap(await vfsMetaService.update(`${oldRoot}/子`, { kind: "directory", enabled: true, sortField: "smart", sortOrder: "desc", headCount: 3, tailCount: 4, fillPolicy: "full" }));
        unwrap(await vfsMetaService.update(`${oldRoot}/子/f.md`, { kind: "file", inclusionMode: "show" }));

        unwrap(await vfs.mv(oldRoot, newRoot));

        assert.equal(await metaOf(vfs, root, oldRoot), undefined, "旧前缀根应已改写");
        assert.equal(await metaOf(vfs, root, `${oldRoot}/子/f.md`), undefined, "旧前缀下的文件应已改写");
        const renamedDir = await ruleOf(vfs, root, newRoot);
        assert.deepEqual(renamedDir, { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 1, tailCount: 1, fillPolicy: "header" }, "根自身规则内容随改写保留");
        const renamedSub = await ruleOf(vfs, root, `${newRoot}/子`);
        assert.ok(renamedSub.kind === "directory" && renamedSub.sortField === "smart", "子行内容随改写保留");
        assert.deepEqual(await ruleOf(vfs, root, `${newRoot}/子/f.md`), { kind: "file", inclusionMode: "show" });
        assert.equal(await metaOf(vfs, root, `${oldRoot}/子`), undefined);
    });

    it("删掉子树（含根自身）后规则随条目消失，前缀外条目的规则保留", async () => {
        const { vfs, root } = await makeRoot();
        const vfsMetaService = getInternalRow("vfsMetaService");
        const target = `${root}/p4`;
        await vfs.write(`${target}/f.md`, "f");
        await vfs.write(`${root}/别处.md`, "x");
        unwrap(await vfsMetaService.update(target, { ...DIRECTORY_RULE }));
        unwrap(await vfsMetaService.update(`${target}/f.md`, { kind: "file", inclusionMode: "auto" }));
        unwrap(await vfsMetaService.update(`${root}/别处.md`, { kind: "file", inclusionMode: "auto" }));

        unwrap(await vfs.rm(target, { recursive: true }));

        assert.equal(await metaOf(vfs, root, target), undefined);
        assert.equal(await metaOf(vfs, root, `${target}/f.md`), undefined);
        assert.deepEqual(await ruleOf(vfs, root, `${root}/别处.md`), { kind: "file", inclusionMode: "auto" }, "前缀外规则不受影响");
    });
});
