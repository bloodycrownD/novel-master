/**
 * restore-mutating-path-heads 单测：捕获 / 恢复配对，路径是全树绝对路径（会话 workplace 下）。
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  MutatingPathHeads  } from "../../src/internal/domain/manager/chat/mutating-path-heads.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import type { VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";

novelMasterTestFixture();

/** 新建一个会话，返回它的 workplace 根（全树绝对路径）和文件树管理器。 */
async function newSessionWorkplace(): Promise<{ root: string; vfs: VfsManager }> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
    return { root, vfs: freshCore(ctx.conn).get("vfsManager") };
}

describe("MutatingPathHeads.restore", () => {
    it("present 路径写回旧 content；absent 路径 delete 新建文件", async () => {
        const { root, vfs } = await newSessionWorkplace();
        const base = `${root}/base.md`;
        const added = `${root}/new.md`;

        unwrap(await vfs.write(base, "before"));

        const snapshots = unwrap(await MutatingPathHeads.captureSnapshots(vfs, [base, added]));

        unwrap(await vfs.write(base, "mutated"));
        unwrap(await vfs.write(added, "created"));

        unwrap(await MutatingPathHeads.restore(vfs, snapshots, [base, added]));

        assert.equal((unwrap(await vfs.read(base))).content, "before");
        await rejectsErr(() => vfs.read(added), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("captures directory paths without IS_DIRECTORY and restores tree on rollback", async () => {
        const { root, vfs } = await newSessionWorkplace();
        const dir = `${root}/dir`;

        unwrap(await vfs.mkdir(dir));
        unwrap(await vfs.write(`${dir}/a.md`, "A"));
        unwrap(await vfs.write(`${dir}/sub/b.md`, "B"));

        const snapshots = unwrap(await MutatingPathHeads.captureSnapshots(vfs, [dir]));
        const snapshot = snapshots.get(dir);
        assert.equal(snapshot?.kind, "directory");
        if (snapshot?.kind !== "directory") {
            return;
        }
        assert.equal(snapshot.files.length, 2);

        // 改写文件后再恢复，不走 delete+resetHead（entry 删后新 API 无法重建 entry）
        unwrap(await vfs.write(`${dir}/a.md`, "A-mutated"));
        unwrap(await vfs.write(`${dir}/sub/b.md`, "B-mutated"));
        // 回滚要多出来的文件一并收走。
        unwrap(await vfs.write(`${dir}/extra.md`, "extra"));

        unwrap(await MutatingPathHeads.restore(vfs, snapshots, [dir]));

        assert.deepEqual(
            unwrap(await vfs.tree(dir))
                .filter((entry) => entry.kind === "file")
                .map((entry) => entry.path)
                .sort(),
            [`${dir}/a.md`, `${dir}/sub/b.md`],
        );
        assert.equal((unwrap(await vfs.read(`${dir}/a.md`))).content, "A");
        assert.equal((unwrap(await vfs.read(`${dir}/sub/b.md`))).content, "B");
    });

    it("captures empty directory paths", async () => {
        const { root, vfs } = await newSessionWorkplace();
        const empty = `${root}/empty`;
        unwrap(await vfs.mkdir(empty));
        const snapshots = unwrap(await MutatingPathHeads.captureSnapshots(vfs, [empty]));
        const snapshot = snapshots.get(empty);
        assert.equal(snapshot?.kind, "directory");
        if (snapshot?.kind !== "directory") {
            return;
        }
        assert.equal(snapshot.files.length, 0);

        unwrap(await vfs.rm(empty));
        unwrap(await MutatingPathHeads.restore(vfs, snapshots, [empty]));
        assert.deepEqual(unwrap(await vfs.ls(empty)), []);
    });

    it("captures virtual directory paths without explicit directory row", async () => {
        const { root, vfs } = await newSessionWorkplace();
        const ctx = getNovelMasterTestContext();
        const dir = `${root}/55`;

        unwrap(await vfs.write(`${dir}/诗歌.txt`, "poem"));
        await ctx.conn.execute(
            `DELETE FROM vfs_entry WHERE path = ? AND entry_kind = 'directory'`,
            [dir],
        );

        const snapshots = unwrap(await MutatingPathHeads.captureSnapshots(vfs, [dir]));
        const snapshot = snapshots.get(dir);
        assert.equal(snapshot?.kind, "directory");
        if (snapshot?.kind !== "directory") {
            return;
        }
        assert.equal(snapshot.files.length, 1);
        assert.equal(snapshot.files[0]!.path, `${dir}/诗歌.txt`);
    });
});
