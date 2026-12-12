/**
 * 临时验证用例（收口修复轮 · 事务写法定稿回归）：带文件恢复/删除的回滚在
 * 事务回调内必须完整跑通——restore/revive/delete 链走 InTransaction 形态后，
 * 不再触发驱动的 NESTED_TRANSACTION。验证后删除，不进全量测试面。
 *
 * @module test/message-checkpoint/verify-rollback-tx
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId, type CheckpointDb  } from "../helpers/checkpoint-db.js";
import {  SessionFiles  } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import {  unwrap  } from "../helpers/result-unwrap.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});

after(async () => {
    await db.conn.close();
});

describe("rollback 文件恢复链（事务回调内 InTransaction 形态）", () => {
    it("undo_send 回滚：锚点文件拨回 head + 锚点外文件删除，全程无 NESTED_TRANSACTION", async () => {
        const projectId = checkpointTestId("vtx-p");
        const sessionId = checkpointTestId("vtx-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);

        // 锚点前的工作区状态（回滚目标树）。
        await db.writeWorkplaceFile(projectId, sessionId, "doc.md", "anchor-content");

        const user1 = await db.appendMessage(sessionId, "user", "hi");
        const assistant1 = await db.appendMessage(sessionId, "assistant", "hello");
        unwrap(await db.messageCheckpoint.capture(sessionId, projectId, assistant1.id));

        // 锚点后：覆盖 doc.md（制造 restore 需求）+ 新增 extra.md（targetTree 外 live 文件，制造墓碑删除需求）。
        await db.writeWorkplaceFile(projectId, sessionId, "doc.md", "tail-content");
        await db.writeWorkplaceFile(projectId, sessionId, "extra.md", "extra");
        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "doc.md"))).content, "tail-content");

        // 回滚到 assistant1 的锚点（capture 挂在它上）：此前该链在事务回调内调事务外
        // 形态会抛 NESTED_TRANSACTION，整链失败。
        await db.sessionFs.rollbackFilesToMessage(sessionId, projectId, assistant1.id);

        // doc.md 拨回锚点正文；extra.md 被删除；全程无 NESTED_TRANSACTION 冒泡。
        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "doc.md"))).content, "anchor-content");
        const extraRead = await db.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "extra.md"));
        assert.equal(extraRead.ok, false, "锚点外新增文件应被墓碑删除");
        if (extraRead.ok) return;
        assert.equal(extraRead.error.key, "VFS_NOT_FOUND");
    });
});
