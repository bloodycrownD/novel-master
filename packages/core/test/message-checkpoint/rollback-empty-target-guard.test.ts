/**
 * S-13 空目标护栏回归（T-RB2 第二条护栏，T-DS2 系列）。
 *
 * undo_send 解析出的 targetTree 经过 prior + anchor 两轮兜底后仍为空时，
 * reconcileVfsPaths 会把 live 树里所有路径都判定为「需删除」，从而把整个会话
 * 工作区删光。这里验证护栏在该场景下抛 ROLLBACK_UNDO_SEND_EMPTY_TARGET，且
 * 文件数不减少、消息也不被截断。
 *
 * @module test/message-checkpoint/rollback-empty-target-guard
 */

import { outcomeValue } from "../helpers/outcome-value.js";
import { unwrap, rejectsErr } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { isSessionFsError } from "../../src/internal/domain/component/common/error-domain-guards.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

describe("MessageRollbackService S-13 empty-target guardrail (T-DS2)", () => {
    it("T-DS2a: 首条 plain user 无任何 baseline 时 undo_send 报错且文件不减少", async () => {
        const projectId = checkpointTestId("tds2a-p");
        const sessionId = checkpointTestId("tds2a-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const wp = (rel: string) => SessionFiles.workplacePath(projectId, sessionId, rel);

        // 会话开始就有文件，模拟角色卡导入前用户手写的内容。
        await db.writeWorkplaceFile(projectId, sessionId, "keep-a.md", "a");
        await db.writeWorkplaceFile(projectId, sessionId, "keep-b.md", "b");

        const user1 = await db.appendMessage(sessionId, "user", "hi");
        await db.appendMessage(sessionId, "assistant", "hello");
        // assistant 又写了新文件，扩大「会被误删」的面。
        await db.writeWorkplaceFile(projectId, sessionId, "later.md", "later");

        const filesBefore = unwrap(await db.entryRepo.queryByPrefix({ pathPrefix: SessionFiles.workplaceRoot(projectId, sessionId), entryKind: "file" })).length;

        await rejectsErr(
            () => db.sessionFs.rollbackFilesToMessage(sessionId, projectId, user1.id),
            (error: unknown) => {
                assert.equal(
                    isSessionFsError(error) && (error as { key?: string }).key === "SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET",
                    true,
                    "应报 SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET（错误码族重命名前的旧名 ROLLBACK_UNDO_SEND_EMPTY_TARGET）",
                );
                assert.equal(
                    (error as {messageKey?: string}).messageKey,
                    "error.session_fs.rollback_undo_send_empty_target.undo_send",
                );
                return true;
            },
        );

        // 文件一个不少；消息也没被截断。
        const filesAfter = unwrap(await db.entryRepo.queryByPrefix({ pathPrefix: SessionFiles.workplaceRoot(projectId, sessionId), entryKind: "file" })).length;
        assert.equal(filesAfter, filesBefore);
        assert.equal(unwrap(await db.vfs.read(wp("keep-a.md"))).content, "a");
        assert.equal(unwrap(await db.vfs.read(wp("keep-b.md"))).content, "b");
        assert.equal(unwrap(await db.vfs.read(wp("later.md"))).content, "later");
        const messages = outcomeValue(await db.messages.listBySession(sessionId));
        assert.equal(messages.length, 2);
    });

    it("T-DS2b: skipVfsReconcile 时不触发护栏，仅截断消息", async () => {
        // skipVfsReconcile 不进入 reconcileVfsPaths，空 targetTree 不会造成删除，
        // 护栏应放行——这是「仅截断消息」的降级回滚路径（DF-U1 同语义）。
        const projectId = checkpointTestId("tds2b-p");
        const sessionId = checkpointTestId("tds2b-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);

        await db.writeWorkplaceFile(projectId, sessionId, "keep.md", "stable");
        const user1 = await db.appendMessage(sessionId, "user", "hi");
        await db.appendMessage(sessionId, "assistant", "hello");

        await db.sessionFs.rollbackFilesToMessage(sessionId, projectId, user1.id, {
            skipVfsReconcile: true,
        });

        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "keep.md"))).content, "stable");
        const messages = outcomeValue(await db.messages.listBySession(sessionId));
        assert.equal(messages.length, 0);
    });

    it("T-DS2c: anchor 自身有 baseline checkpoint 时不触发护栏", async () => {
        // anchor 处有 capture（非空 targetTree）时即便 prior 为空也走正常回滚，
        // 护栏只在「prior + anchor 都为空」时才拦。
        const projectId = checkpointTestId("tds2c-p");
        const sessionId = checkpointTestId("tds2c-s");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);

        await db.writeWorkplaceFile(projectId, sessionId, "anchor.md", "at-send");
        const user1 = await db.appendMessage(sessionId, "user", "anchor");
        await db.messageCheckpoint.capture(sessionId, projectId, user1.id);

        await db.writeWorkplaceFile(projectId, sessionId, "anchor.md", "after-send");
        await db.writeWorkplaceFile(projectId, sessionId, "later.md", "new file");
        await db.appendMessage(sessionId, "assistant", "later");

        // anchor checkpoint 存在 → targetTree 非空 → 正常回滚，不抛护栏错误。
        await db.sessionFs.rollbackFilesToMessage(sessionId, projectId, user1.id);

        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "anchor.md"))).content, "at-send");
        const later = await db.vfs.read(SessionFiles.workplacePath(projectId, sessionId, "later.md"));
        assert.ok(!later.ok, "later.md 应已被回滚删除");
    });
});
