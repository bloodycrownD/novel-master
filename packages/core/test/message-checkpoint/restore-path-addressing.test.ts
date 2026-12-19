/**
 * RestorePath.restoreToRevision 的 (path, version) 寻址定向测试。
 *
 * checkpoint 域的 revision 寻址按 `(path, version)`（统一路径 + 全局发号）：meta 点查以
 * logicalPath 为键。恢复是回滚强制回退（VfsVersionManager.reset）：条目指针拨回目标版本并
 * 真删之后的版本行；目标版本是删除记录按删除处理；条目缺失按路径重建（父目录链先补齐）。
 *
 * 版本是检查点快照：写入本身不记版本，夹具每次写后经登记行 vfsVersionManager 记一版。
 * 「hash 短路 skipped_same_content_hash」与独立的 ReviveDeletedEntryOps 已不存在
 * （恢复不再比较内容哈希，缺失条目由 reset 按路径重建），对应用例删除或改走 restoreToRevision。
 *
 * @module test/message-checkpoint/restore-path-addressing
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  openCheckpointDb, type CheckpointDb  } from "../helpers/checkpoint-db.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { Result } from "../../src/api/common/errors/result.js";
import type { RestorePathOutcome, RestorePathParams } from "../../src/internal/domain/manager/message-checkpoint/restore-path-model.manager.js";

/** 写入并记一版，返回记下的版本号。 */
async function writeVersion(db: CheckpointDb, path: string, content: string): Promise<number> {
    unwrap(await db.vfs.write(path, content));
    return unwrap(await getInternalRow("vfsVersionManager").record([path], "user", "valid"))[0]!;
}

const restore = (params: RestorePathParams): Promise<Result<RestorePathOutcome, AppError>> => getInternalRow("restorePathOps").restoreToRevision(params);

describe("RestorePath 的 (path, version) 寻址", () => {
    it("restoreToRevision：meta 点查后按 (path, version) 取正文，条目指针拨回目标版本", async () => {
        const db = await openCheckpointDb();
        try {
            const v1 = await writeVersion(db, "/a.md", "one");
            const v2 = await writeVersion(db, "/a.md", "two");
            assert.ok(v2 > v1);

            assert.equal(unwrap(await restore({ logicalPath: "/a.md", version: v1 })), "restored");
            const read = unwrap(await db.vfs.read("/a.md"));
            assert.equal(read.content, "one");
            assert.equal(read.version, v1);
        } finally {
            await db.conn.close();
        }
    });

    it("目标版本是删除记录 → deleted 结局（文件被删）", async () => {
        const db = await openCheckpointDb();
        try {
            await writeVersion(db, "/d.md", "body");
            // 删除文件记一条删除记录（status=deleted），挂在同 path 的下一全局号上。
            unwrap(await db.vfs.rm("/d.md"));
            const history = unwrap(await db.revisionRepo.queryByParams({ path: "/d.md" }));
            const tombstone = history.at(-1)!;
            assert.equal(tombstone.status, "deleted");

            assert.equal(unwrap(await restore({ logicalPath: "/d.md", version: tombstone.version })), "deleted");
            assert.equal(unwrapErr(await db.vfs.read("/d.md")).key, "VFS_NOT_FOUND");
        } finally {
            await db.conn.close();
        }
    });

    it("目标 revision 行真缺 → SESSION_FS_RESTORE_REVISION_MISSING", async () => {
        const db = await openCheckpointDb();
        try {
            const v1 = await writeVersion(db, "/m.md", "body");
            // head 挪到 v2 后 v1 成为历史版本；造「历史版本被清理收走」的真实形态再断言行缺。
            await writeVersion(db, "/m.md", "body-2");
            unwrap(await db.revisionRepo.deleteByParams({ versions: [v1] }));

            const failed = unwrapErr(await restore({ logicalPath: "/m.md", version: v1 }));
            assert.equal(failed.key, "SESSION_FS_RESTORE_REVISION_MISSING");
        } finally {
            await db.conn.close();
        }
    });

    it("条目行已删时按 (path, version) 取正文并按路径重建条目", async () => {
        const db = await openCheckpointDb();
        try {
            const v1 = await writeVersion(db, "/r.md", "revive-me");
            // 这里断言 entry 行在删前确实存在（重建的就是这条路径的条目）。
            assert.ok(unwrap(await db.entryRepo.queryByPath("/r.md")));
            // 夹具造「条目行已删、版本行仍在」状态：直删条目行，不经 rm（那会再记一条删除记录）。
            unwrap(await db.entryRepo.deleteByParams({ paths: ["/r.md"] }));
            assert.equal(unwrap(await db.revisionRepo.queryByParams({ path: "/r.md" })).length, 1);

            assert.equal(unwrap(await restore({ logicalPath: "/r.md", version: v1 })), "restored");
            const read = unwrap(await db.vfs.read("/r.md"));
            assert.equal(read.content, "revive-me");
            assert.equal(read.version, v1);
        } finally {
            await db.conn.close();
        }
    });
});
