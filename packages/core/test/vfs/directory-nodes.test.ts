import {  AppErrorOps, type AppError  } from "../../src/api/common/errors/app-error.js";
import type { Result } from "../../src/api/common/errors/result.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * VFS 目录节点行为定向测试（VfsManager，统一路径形态）。
 *
 * 不经 novel-master-fixture（import 链拉进 agent 域暂红文件，G-34）：自建内存库 +
 * canonical DDL。workplace 视图（buildListRows）断言不在此文件——规则域键形改造
 * 排 Step 12，该主题随其测试翻修（Step 19）落位。
 */

/** 事务回调内的域失败走「抛错回滚」通道：沿 cause 解出 AppError 供 key 断言。 */
function vfsAppError(e: unknown): AppError {
    if (AppErrorOps.is(e)) return e;
    const cause = (e as {cause?: unknown}).cause;
    assert.ok(AppErrorOps.is(cause), `预期 VFS 域 AppError（直接或经 cause 包装），实际 ${String(e)}`);
    return cause;
}

async function openVfs(): Promise<{ conn: TdbcConnection; vfs: VfsManager }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    // 默认装配与生产同构（freshCore 装代绑 conn）。
    freshCore(conn);
    return { conn, vfs: new VfsManager() };
}

describe("VFS directory nodes", () => {
    it("mkdir creates empty directory visible in list", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.mkdir(drafts));
            const listed = unwrap(await vfs.ls(root));
            assert.deepEqual(listed.map((e) => ({ path: e.path, kind: e.kind, version: e.version })), [
                { path: drafts, kind: "directory", version: null },
            ]);
            assert.deepEqual(unwrap(await vfs.ls(drafts)), []);
            const paths = unwrap(await vfs.glob("**/.keep", { cwd: root }));
            assert.equal(paths.length, 0);
        } finally {
            await conn.close();
        }
    });

    it("delete empty directory and reject non-empty without recursive", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-del";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.mkdir(drafts));
            unwrap(await vfs.rm(drafts));
            assert.deepEqual(unwrap(await vfs.ls(root)), []);

            unwrap(await vfs.mkdir(drafts));
            unwrap(await vfs.write(`${drafts}/a.md`, "x"));
            // 判空在事务回调内靠抛错回滚；delete 方法边界把域失败收进 Err（四期签名
            // Result 承诺），这里按 Err 消费并断 key。
            await rejectsErr(() => vfs.rm(drafts), (e: unknown) => {
                assert.equal(vfsAppError(e).key, "VFS_DIRECTORY_NOT_EMPTY");
                return true;
            });
            unwrap(await vfs.rm(drafts, { recursive: true }));
            assert.deepEqual(unwrap(await vfs.ls(root)), []);
        } finally {
            await conn.close();
        }
    });

    it("read/write/replace fail on directory paths", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-io";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.mkdir(drafts));
            const calls: Array<() => Promise<Result<unknown, AppError>>> = [
                () => vfs.read(drafts),
                () => vfs.write(drafts, "x"),
                () => vfs.edit(drafts, "a", "b"),
            ];
            for (const fn of calls) {
                await rejectsErr(fn, (e: unknown) => {
                    assert.ok(AppErrorOps.is(e, "VFS_IS_DIRECTORY"));
                });
            }
        } finally {
            await conn.close();
        }
    });

    it("write ensures parent directory chain", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-parent";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.write(`${drafts}/a.md`, "hi"));
            const listed = unwrap(await vfs.ls(root));
            assert.ok(listed.some((e) => e.path === drafts && e.kind === "directory"));
        } finally {
            await conn.close();
        }
    });

    it("update write does not recreate deleted parent directory rows", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-norecreate";
            unwrap(await vfs.mkdir(root));
            const drafts = `${root}/drafts`;
            unwrap(await vfs.write(`${drafts}/a.md`, "hi"));
            // 更新 write 后按 path 直删目录行（统一路径模型：无 scope 维度）
            await conn.execute(
                `DELETE FROM vfs_entry WHERE path = ? AND entry_kind = 'directory'`,
                [drafts],
            );
            unwrap(await vfs.write(`${drafts}/a.md`, "updated"));
            const listed = unwrap(await vfs.ls(root));
            assert.ok(!listed.some((e) => e.path === drafts && e.kind === "directory"));
            assert.equal(unwrap(await vfs.read(`${drafts}/a.md`)).content, "updated");
        } finally {
            await conn.close();
        }
    });

    it("recursive delete succeeds for virtual directory without directory row", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-virtual";
            unwrap(await vfs.mkdir(root));
            const dir = `${root}/55`;
            unwrap(await vfs.write(`${dir}/诗歌.txt`, "poem"));
            await conn.execute(
                `DELETE FROM vfs_entry WHERE path = ? AND entry_kind = 'directory'`,
                [dir],
            );

            unwrap(await vfs.rm(dir, { recursive: true }));

            await rejectsErr(() => vfs.read(`${dir}/诗歌.txt`), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });

    it("recursive delete of a non-existent path reports NOT_FOUND", async () => {
        const { conn, vfs } = await openVfs();
        try {
            await rejectsErr(() => vfs.rm("/dir-nodes-ghost/ghost", { recursive: true }), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });

    it("mkdir fails when parent path is a file row", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const parentFile = "/dir-nodes-mkdirfile/parent-file";
            unwrap(await vfs.mkdir("/dir-nodes-mkdirfile"));
            unwrap(await vfs.write(parentFile, "content"));
            await rejectsErr(() => vfs.mkdir(`${parentFile}/child`), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_A_DIRECTORY"));
            });
        } finally {
            await conn.close();
        }
    });

    it("mkdir requires existing parent", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const nested = "/dir-nodes-nested/nested/leaf";
            unwrap(await vfs.mkdir("/dir-nodes-nested"));
            await rejectsErr(() => vfs.mkdir(nested), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_PARENT_NOT_FOUND"));
            });
        } finally {
            await conn.close();
        }
    });

    it("grep skips directory rows; glob skips directory paths", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const root = "/dir-nodes-grep";
            unwrap(await vfs.mkdir(root));
            const dir = `${root}/dir`;
            unwrap(await vfs.mkdir(dir));
            unwrap(await vfs.write(`${dir}/.keep`, "placeholder"));
            const hits = unwrap(await vfs.grep("placeholder", { pathPrefix: root }));
            assert.equal(hits.length, 1);
            assert.equal(hits[0]!.path, `${dir}/.keep`);
            const paths = unwrap(await vfs.glob("**/*", { cwd: root }));
            assert.ok(!paths.includes(dir));
            assert.ok(paths.includes(`${dir}/.keep`));
        } finally {
            await conn.close();
        }
    });
});
