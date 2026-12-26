import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
// 容器行抛出的错误是包侧血缘（harness 装配），身份断言必须用同血缘的 AppErrorOps，同 mcp-manager 修复。
import { AppErrorOps } from "@novel-master/core/common";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";

novelMasterTestFixture();

function assertOk(result: { readonly ok: boolean }): void {
    assert.ok(result.ok);
}

describe("copyVfsPath", () => {
    it("copies a file without deleting the source", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = freshCore(ctx.conn).get("vfsManager");

        unwrap(await vfs.write(`${root}/a.txt`, "hello"));
        assertOk(await getInternalRow("fsCommandManager").execute({ kind: "cp", from: `${root}/a.txt`, to: `${root}/b.txt`, recursive: false }, undefined));

        assert.equal(unwrap(await vfs.read(`${root}/a.txt`)).content, "hello");
        assert.equal(unwrap(await vfs.read(`${root}/b.txt`)).content, "hello");
    });

    it("copies a directory tree when recursive is true", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = freshCore(ctx.conn).get("vfsManager");

        unwrap(await vfs.mkdir(`${root}/src`));
        unwrap(await vfs.write(`${root}/src/x.md`, "x"));

        assertOk(await getInternalRow("fsCommandManager").execute({ kind: "cp", from: `${root}/src`, to: `${root}/dst`, recursive: true }, undefined));

        assert.equal(unwrap(await vfs.read(`${root}/src/x.md`)).content, "x");
        assert.equal(unwrap(await vfs.read(`${root}/dst/x.md`)).content, "x");
    });

    it("fails to copy a directory without recursive", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = freshCore(ctx.conn).get("vfsManager");

        unwrap(await vfs.mkdir(`${root}/src`));
        unwrap(await vfs.write(`${root}/src/x.md`, "x"));

        const result = await getInternalRow("fsCommandManager").execute({ kind: "cp", from: `${root}/src`, to: `${root}/dst`, recursive: false }, undefined);
        assert.equal(result.ok, false);
        if (!result.ok) assert.equal(result.error.key, "VFS_IS_DIRECTORY");
        assert.equal(unwrap(await vfs.read(`${root}/src/x.md`)).content, "x");
        await rejectsErr(() => vfs.read(`${root}/dst/x.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });
});
