import { RollbackErrorGuards } from "@/internal/domain/component/message-checkpoint/rollback-error-guards.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AppError, AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import { TextBlocks } from "@novel-master/core/model/chat";
import {  isSessionFsError  } from "../../src/internal/domain/component/common/error-domain-guards.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** R1 场景：双 checkpoint，回滚到第一个 assistant anchor。 */
async function setupR1Scenario() {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const svfs = ctx.sessionVfs(project.id, session.id);
    const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

    const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("poem")));
    const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
        blocks: [{ type: "text", text: "here" }],
    }));
    await svfs.write(`${wp}/poem.md`, "roses", { versionCheck: false });
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

    unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
    const assistant2 = unwrap(await ctx.messages.append(session.id, "assistant", {
        blocks: [{ type: "text", text: "later" }],
    }));
    await svfs.write(`${wp}/poem.md`, "violets", { versionCheck: false });
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

    return { ctx, project, session, svfs, wp, user1, assistant1, assistant2 };
}

/** 删某路径最早（anchor）的 revision 行，模拟「目标 revision 行真缺」。 */
async function deleteAnchorRevisionForPath(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    path: string,
) {
    const entries = new SqliteVfsEntryRepository(ctx.conn);
    const entry = unwrap(await entries.findByPath(path));
    if (entry == null) throw new Error(`entry not found for ${path}`);
    const revisions = await ctx.conn.query<{ version: number }>(
        "SELECT version FROM vfs_revision WHERE path = ? ORDER BY version ASC",
        [path],
    );
    const anchorVersion = revisions[0]!.version;
    await ctx.conn.execute(
        "DELETE FROM vfs_revision WHERE path = ? AND version = ?",
        [path, anchorVersion],
    );
    return anchorVersion;
}

describe("MessageRollbackService (degraded fallback)", () => {
    it("DF1: revision 缺失时完整回滚以 ROLLBACK_REVISION_BACKFILL_REQUIRED 失败，消息与 VFS 不变", async () => {
        const { ctx, project, session, svfs, wp, assistant1 } = await setupR1Scenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/poem.md`);

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isRevisionBackfillRequired(rejected), true);
        assert.equal(RollbackErrorGuards.isVfsDegradable(rejected), false);
        assert.equal(
            isSessionFsError(rejected) &&
                AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_REVISION_BACKFILL_REQUIRED"),
            true,
        );
        assert.equal((rejected as {messageKey?: string}).messageKey, "error.session_fs.rollback_revision_backfill_required");

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 4);
    });

    it("DF1b: revision 缺失时 revisionHeadBackfill 回滚成功，缺失 path 保持现状", async () => {
        const { ctx, project, session, svfs, wp, user1, assistant1 } =
            await setupR1Scenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/poem.md`);

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
            { revisionHeadBackfill: true },
        );

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });

    it("DF2: DF1 场景后 skipVfsReconcile 仅截断 tail，VFS 不变", async () => {
        const { ctx, project, session, svfs, wp, user1, assistant1 } =
            await setupR1Scenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/poem.md`);

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isRevisionBackfillRequired(rejected), true, "前置：完整回滚因 revision 缺失失败");

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
            { skipVfsReconcile: true },
        );

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });

    it("DF3: 完整回滚成功回归（R1 场景）", async () => {
        const { ctx, project, session, svfs, wp, user1, assistant1 } =
            await setupR1Scenario();

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "roses");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });

    it("DF4: R9 无 checkpoint anchor 完整回滚成功，不以 degradable 失败", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "mutate" }],
        }));
        await svfs.write(`${wp}/state.md`, "v1", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        const textOnly = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "no tools" }],
        }));
        await svfs.write(`${wp}/state.md`, "v2", { versionCheck: false });

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, textOnly.id);

        assert.equal(unwrap(await svfs.read(`${wp}/state.md`)).content, "v1");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[1]!.id, textOnly.id);
    });

    it("DF5: ROLLBACK_MESSAGE_NOT_FOUND 不包装为 degradable", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            "missing-message-id",
        ));
        assert.equal(
            isSessionFsError(rejected) &&
                AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND"),
            true,
        );
        assert.equal(RollbackErrorGuards.isVfsDegradable(rejected), false);
    });

    it("DF6: RollbackErrorGuards.isVfsDegradable 边界", () => {
        assert.equal(
            RollbackErrorGuards.isVfsDegradable(
                new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", "工作区无法恢复：测试"),
            ),
            true,
        );
        // undo_send 无 baseline（live 树非空）：同样可降级为仅截断消息
        assert.equal(
            RollbackErrorGuards.isVfsDegradable(
                new AppError("SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET", "undo send empty target"),
            ),
            true,
        );
        assert.equal(
            RollbackErrorGuards.isVfsDegradable(
                new AppError("SESSION_FS_RESTORE_REVISION_MISSING", "revision missing"),
            ),
            false,
        );
        assert.equal(
            RollbackErrorGuards.isVfsDegradable(
                new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", "rollback message not found: msg-1"),
            ),
            false,
        );
        assert.equal(RollbackErrorGuards.isVfsDegradable(new Error("generic")), false);
        assert.equal(RollbackErrorGuards.isVfsDegradable(null), false);
        assert.equal(RollbackErrorGuards.isVfsDegradable(undefined), false);
    });

    it("DF-U1: undo_send + skipVfsReconcile 删除锚点且 VFS 不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        await svfs.write(`${wp}/keep.md`, "stable", { versionCheck: false });
        const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("anchor")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "reply" }],
        }));
        await svfs.write(`${wp}/keep.md`, "mutated", { versionCheck: false });

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id, {
            skipVfsReconcile: true,
        });

        assert.equal(unwrap(await svfs.read(`${wp}/keep.md`)).content, "mutated");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 0);
    });

    it("DF-U2: undo_send + revisionHeadBackfill 成功含锚点删除并对齐 prior VFS", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        await svfs.write(`${wp}/state.md`, "baseline", { versionCheck: false });
        const priorAsst = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "setup" }],
        }));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, priorAsst.id));

        const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("prompt")));
        const asst1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "reply" }],
        }));
        await svfs.write(`${wp}/state.md`, "after-user1", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, asst1.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("tail")));

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id, {
            revisionHeadBackfill: true,
        });

        assert.equal(unwrap(await svfs.read(`${wp}/state.md`)).content, "baseline");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 1);
        assert.equal(messages[0]!.id, priorAsst.id);
    });

    it("DF-U3: rewind + skipVfsReconcile 保留 assistant 锚点（非回归）", async () => {
        const { ctx, project, session, svfs, wp, user1, assistant1 } =
            await setupR1Scenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/poem.md`);

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isRevisionBackfillRequired(rejected), true, "前置：完整回滚因 revision 缺失失败");

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
            { skipVfsReconcile: true },
        );

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });
});
