/**
 * 文件树移动（VfsManager.mv）单测：单个条目按全树绝对路径改名 / 搬到别处；
 * 目标已存在报 VFS_ALREADY_EXISTS 且源不动；源不存在报 VFS_NOT_FOUND。
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
// 容器行抛出的错误是包侧血缘（harness 装配），身份断言必须用同血缘的 AppErrorOps，同 mcp-manager 修复。
import { AppErrorOps } from "@novel-master/core/common";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

/** 新建一个会话，返回它 workplace 下相对路径拼绝对路径的函数与文件树管理器。 */
async function newWorkplace() {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
    return { root, vfs: freshCore(ctx.conn).get("vfsManager") };
}

describe("VfsManager.mv（单条目移动）", () => {
    it("moves a file and preserves content", async () => {
        const { root, vfs } = await newWorkplace();

        unwrap(await vfs.write(`${root}/old.md`, "content"));
        unwrap(await vfs.mv(`${root}/old.md`, `${root}/new.md`));

        const read = unwrap(await vfs.read(`${root}/new.md`));
        assert.equal(read.content, "content");
        await rejectsErr(() => vfs.read(`${root}/old.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("moves a directory tree", async () => {
        const { root, vfs } = await newWorkplace();

        unwrap(await vfs.mkdir(`${root}/src`));
        unwrap(await vfs.mkdir(`${root}/src/sub`));
        unwrap(await vfs.write(`${root}/src/a.md`, "a"));
        unwrap(await vfs.write(`${root}/src/sub/b.md`, "b"));

        unwrap(await vfs.mv(`${root}/src`, `${root}/dst`));

        assert.equal(unwrap(await vfs.read(`${root}/dst/a.md`)).content, "a");
        assert.equal(unwrap(await vfs.read(`${root}/dst/sub/b.md`)).content, "b");
        await rejectsErr(() => vfs.read(`${root}/src/a.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("renames an empty directory right after mkdir", async () => {
        const { root, vfs } = await newWorkplace();

        unwrap(await vfs.mkdir(`${root}/empty-dir`));

        // 空目录（有 directory 行、零子项）也必须允许 rename，不能误报 NOT_FOUND。
        unwrap(await vfs.mv(`${root}/empty-dir`, `${root}/renamed-dir`));

        // directory 行的 path 已更新：新路径是空目录（列目录成功且为空），旧路径不存在。
        assert.deepEqual(unwrap(await vfs.ls(`${root}/renamed-dir`)), []);
        await rejectsErr(() => vfs.ls(`${root}/empty-dir`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });

        // rename 后新目录仍可正常写入子项。
        unwrap(await vfs.write(`${root}/renamed-dir/note.md`, "hi"));
        assert.equal(unwrap(await vfs.read(`${root}/renamed-dir/note.md`)).content, "hi");
    });

    it("moves a directory whose name contains % and _ (LIKE wildcard chars)", async () => {
        const { root, vfs } = await newWorkplace();
        const suffix = testIsolationSuffix();

        // %/_ 是 LIKE 通配字符，目录名含它们时根行与子项都要完整迁移、旧路径无残留。
        const oldDir = `${root}/源_目%录-${suffix}`;
        const newDir = `${root}/目_标%d-${suffix}`;

        unwrap(await vfs.mkdir(oldDir));
        unwrap(await vfs.write(`${oldDir}/child.md`, "child"));

        unwrap(await vfs.mv(oldDir, newDir));

        assert.equal(unwrap(await vfs.read(`${newDir}/child.md`)).content, "child");
        const children = unwrap(await vfs.ls(newDir));
        assert.equal(children.some((e) => e.path === `${newDir}/child.md`), true);
        await rejectsErr(() => vfs.read(`${oldDir}/child.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        await rejectsErr(() => vfs.ls(oldDir), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("fails when target file already exists and keeps source", async () => {
        const { root, vfs } = await newWorkplace();

        unwrap(await vfs.write(`${root}/a.md`, "original-a"));
        unwrap(await vfs.write(`${root}/b.md`, "original-b"));

        await rejectsErr(() => vfs.mv(`${root}/b.md`, `${root}/a.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_ALREADY_EXISTS"));
        });
        assert.equal(unwrap(await vfs.read(`${root}/a.md`)).content, "original-a");
        assert.equal(unwrap(await vfs.read(`${root}/b.md`)).content, "original-b");
    });

    it("fails when target directory already exists", async () => {
        const { root, vfs } = await newWorkplace();

        unwrap(await vfs.mkdir(`${root}/dirA`));
        unwrap(await vfs.write(`${root}/other.md`, "stay"));

        await rejectsErr(() => vfs.mv(`${root}/other.md`, `${root}/dirA`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_ALREADY_EXISTS"));
        });
        assert.equal(unwrap(await vfs.read(`${root}/other.md`)).content, "stay");
        unwrap(await vfs.ls(`${root}/dirA`));
    });

    it("rejects moving a path onto itself (VFS_INVALID_PATH) and keeps content", async () => {
        const { root, vfs } = await newWorkplace();

        unwrap(await vfs.write(`${root}/same.md`, "content"));
        await rejectsErr(() => vfs.mv(`${root}/same.md`, `${root}/same.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_INVALID_PATH"));
        });
        assert.equal(unwrap(await vfs.read(`${root}/same.md`)).content, "content");
    });

    it("fails with NOT_FOUND for missing path", async () => {
        const { root, vfs } = await newWorkplace();

        await rejectsErr(() => vfs.mv(`${root}/missing`, `${root}/elsewhere`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });
});
