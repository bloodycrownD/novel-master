/**
 * RestorePath.restoreToRevision 的父目录占位回归（U1）。
 *
 * 统一路径 + 全局发号形态下 entry 缺失走**按路径复活**（ReviveDeletedEntryOps.revive），
 * 不再返回 restore-missing；父级被文件占位符占用的失败在 revive 内的
 * DirectoryChain.ensure 阶段生效，错误码为 VFS_NOT_A_DIRECTORY。
 *
 * @module test/message-checkpoint/restore-path
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId, type CheckpointDb  } from "../helpers/checkpoint-db.js";
import { CoreInternal } from "../../src/api/registry/core-internal.js";
import {  RevisionAwareVfsService  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import {  SqliteVfsContentStore  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import {  RestorePathOps  } from "../../src/internal/domain/manager/message-checkpoint/restore-path.manager.js";
import {  SessionFiles  } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});

after(async () => {
    await db.conn.close();
});

describe("RestorePath.restoreToRevision", () => {
    it("U1: 父目录被文件占位符占用时复活链报 VFS_NOT_A_DIRECTORY", async () => {
        const pid = checkpointTestId("rp-u1-p");
        const sid = checkpointTestId("rp-u1-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        await db.writeWorkplaceFile(pid, sid, "dir/child.md", "child-content");
        const childPath = SessionFiles.workplacePath(pid, sid, "dir/child.md");
        const read = await db.vfs.read(childPath);
        if (!read.ok) throw read.error;

        // 删掉 child 与 dir，再把 dir 写成文件占位符
        const delChild = await db.vfs.delete(childPath);
        if (!delChild.ok) throw delChild.error;
        const delDir = await db.vfs.delete(SessionFiles.workplacePath(pid, sid, "dir"));
        if (!delDir.ok) throw delDir.error;
        const placeholder = await db.vfs.write(SessionFiles.workplacePath(pid, sid, "dir"), "file-placeholder");
        if (!placeholder.ok) throw placeholder.error;

        // entry 缺失走按路径复活；父级被文件占用时 DirectoryChain.ensure 报 VFS_NOT_A_DIRECTORY。
        // 事务写法定稿：restore 链在事务回调内跑，deps 一律回调取件口现造（外连接实例在
        // 回调内排队连接 mutex，死锁）——err 分支写 failed Outcome 原样交还（整体回滚）。
        const outcome = await CoreInternal.get("repos").execute(async (tx) => {
            const txVfs = new RevisionAwareVfsService(new VfsManager(tx.get(SqliteVfsEntryRepository)));
            const r = await new RestorePathOps().restoreToRevision(tx, { vfs: txVfs, revisionRepo: tx.get(SqliteVfsRevisionRepository), entryRepo: tx.get(SqliteVfsEntryRepository), contentStore: tx.get(SqliteVfsContentStore) }, { logicalPath: childPath, version: read.value.version });
            return r.ok ? { kind: "completed" as const, value: r.value } : { kind: "failed" as const, error: r.error };
        });
        assert.equal(outcome.kind, "failed");
        if (outcome.kind !== "failed") return;
        assert.equal(outcome.error.key, "VFS_NOT_A_DIRECTORY");
    });
});
