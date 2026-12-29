import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import type { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";

novelMasterTestFixture();

const TIMEOUT = { timeout: 10_000 };

/** 建一个项目 + 会话，返回它的 workplace 根路径和 VFS 管理器。 */
async function newRoot(): Promise<{ vfs: VfsManager; root: string }> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    return { vfs: freshCore(ctx.conn).get("vfsManager"), root: `/projects/${project.id}/sessions/${session.id}/workplace` };
}

describe("vfsManager.edit 的并发锁", () => {
    it("同一个文件的并发编辑各自落地，不会互相覆盖", TIMEOUT, async () => {
        const { vfs, root } = await newRoot();
        const file = `${root}/same.txt`;
        unwrap(await vfs.write(file, "alpha\nbeta\n"));

        const [first, second] = await Promise.all([vfs.edit(file, "alpha", "ALPHA"), vfs.edit(file, "beta", "BETA")]);

        assert.equal(unwrap(first).replacements, 1);
        assert.equal(unwrap(second).replacements, 1);
        assert.equal(unwrap(await vfs.read(file)).content, "ALPHA\nBETA\n");
    });

    it("同一个文件大量并发编辑全部落地", TIMEOUT, async () => {
        const { vfs, root } = await newRoot();
        const file = `${root}/many.txt`;
        const count = 40;
        unwrap(await vfs.write(file, Array.from({ length: count }, (_, index) => `line-${index}\n`).join("")));

        const results = await Promise.all(Array.from({ length: count }, (_, index) => vfs.edit(file, `line-${index}`, `edited-${index}`)));

        for (const result of results) {
            assert.equal(unwrap(result).replacements, 1);
        }
        assert.equal(unwrap(await vfs.read(file)).content, Array.from({ length: count }, (_, index) => `edited-${index}\n`).join(""));
    });

    it("一次编辑失败不会把锁留在手里，后面的编辑照常成功", TIMEOUT, async () => {
        const { vfs, root } = await newRoot();
        const file = `${root}/after-fail.txt`;
        unwrap(await vfs.write(file, "keep\n"));

        const [failed, next] = await Promise.all([vfs.edit(file, "missing", "x"), vfs.edit(file, "keep", "kept")]);

        assert.equal(failed.ok, false);
        if (!failed.ok) {
            assert.equal(failed.error.key, "VFS_REPLACE_NOT_FOUND");
        }
        assert.equal(unwrap(next).replacements, 1);
        assert.equal(unwrap(await vfs.read(file)).content, "kept\n");
    });

    it("不同文件的并发编辑互不阻塞，全部落地", TIMEOUT, async () => {
        const { vfs, root } = await newRoot();
        const files = Array.from({ length: 12 }, (_, index) => `${root}/file-${index}.txt`);
        for (const file of files) {
            unwrap(await vfs.write(file, "before\n"));
        }

        const results = await Promise.all(files.map((file) => vfs.edit(file, "before", "after")));

        for (const result of results) {
            assert.equal(unwrap(result).replacements, 1);
        }
        for (const file of files) {
            assert.equal(unwrap(await vfs.read(file)).content, "after\n");
        }
    });

    it("同一个文件用不同写法（重复分隔符）指过来，仍然走同一把锁", TIMEOUT, async () => {
        const { vfs, root } = await newRoot();
        const file = `${root}/dup.txt`;
        unwrap(await vfs.write(file, "one\ntwo\n"));

        const [first, second] = await Promise.all([vfs.edit(file, "one", "ONE"), vfs.edit(`${root}//dup.txt`, "two", "TWO")]);

        assert.equal(unwrap(first).replacements, 1);
        assert.equal(unwrap(second).replacements, 1);
        assert.equal(unwrap(await vfs.read(file)).content, "ONE\nTWO\n");
    });

    it("锁被占着的时候别的文件不受影响：慢的那个没做完，快的那个已经能读写", TIMEOUT, async () => {
        const { vfs, root } = await newRoot();
        const slowFile = `${root}/slow.txt`;
        const fastFile = `${root}/fast.txt`;
        unwrap(await vfs.write(slowFile, "slow\n"));
        unwrap(await vfs.write(fastFile, "fast\n"));

        const slow = vfs.edit(slowFile, "slow", "SLOW");
        const fast = vfs.edit(fastFile, "fast", "FAST");
        assert.equal(unwrap(await fast).replacements, 1);
        assert.equal(unwrap(await slow).replacements, 1);
        assert.equal(unwrap(await vfs.read(slowFile)).content, "SLOW\n");
        assert.equal(unwrap(await vfs.read(fastFile)).content, "FAST\n");
    });
});
