/**
 * RestorePath.restoreToRevision 的父目录占位回归（U1）。
 *
 * 统一路径 + 全局发号形态下条目缺失走**按路径重建**（VfsVersionManager.reset），父级被文件
 * 占位符占用的失败在 DirectoryChain.ensure 阶段生效，错误码为 VFS_NOT_A_DIRECTORY。
 *
 * 版本是检查点快照：写入本身不记版本，夹具写后经登记行 vfsVersionManager 记一版。
 *
 * @module test/message/restore-path
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId  } from "../helpers/checkpoint-db.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  SessionFilesManager  } from "../../src/internal/domain/manager/message/session-files.manager.js";

describe("RestorePath.restoreToRevision", () => {
    it("U1: 父目录被文件占位符占用时重建链报 VFS_NOT_A_DIRECTORY", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("rp-u1-p");
            const sid = checkpointTestId("rp-u1-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            await db.writeWorkplaceFile(pid, sid, "dir/child.md", "child-content");
            const childPath = SessionFilesManager.workplacePath(pid, sid, "dir/child.md");
            const childVersion = unwrap(await getInternalRow("vfsVersionManager").record([childPath], "user", "valid"))[0]!;

            // 删掉 child 与 dir，再把 dir 写成文件占位符
            unwrap(await db.vfs.rm(childPath));
            unwrap(await db.vfs.rm(SessionFilesManager.workplacePath(pid, sid, "dir")));
            unwrap(await db.vfs.write(SessionFilesManager.workplacePath(pid, sid, "dir"), "file-placeholder"));

            // 条目缺失走按路径重建；父级被文件占用时 DirectoryChain.ensure 报 VFS_NOT_A_DIRECTORY。
            const failed = unwrapErr(await getInternalRow("restorePathOps").restoreToRevision({ logicalPath: childPath, version: childVersion }));
            assert.equal(failed.key, "VFS_NOT_A_DIRECTORY");
        } finally {
            await db.conn.close();
        }
    });
});
