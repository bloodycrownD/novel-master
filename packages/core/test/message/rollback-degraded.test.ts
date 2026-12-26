import { RollbackErrorGuards } from "@/internal/domain/component/message/rollback-error-guards.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AppError, AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  isSessionFsError  } from "../../src/internal/domain/component/common/error-domain-guards.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** R1 场景：双 checkpoint，回滚到第一个 assistant anchor。 */
async function setupR1Scenario() {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const svfs = ctx.sessionVfs(project.id, session.id);
    const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

    const user1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("poem")).build()));
    const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "here" }]).build()));
    await svfs.write(`${wp}/poem.md`, "roses");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

    unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
    const assistant2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "later" }]).build()));
    await svfs.write(`${wp}/poem.md`, "violets");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

    return { ctx, project, session, svfs, wp, user1, assistant1, assistant2 };
}

/** 删某路径最早（anchor）的 revision 行，模拟「目标 revision 行真缺」。 */
async function deleteAnchorRevisionForPath(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    path: string,
) {
    const entries = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
    const entry = unwrap(await entries.queryByPath(path));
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
    it("DF1: revision 缺失时完整回滚以 ROLLBACK_VFS_RESTORE_FAILED 失败且可降级，消息与 VFS 不变", async () => {
        const { ctx, project, session, svfs, wp, assistant1 } = await setupR1Scenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/poem.md`);

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isVfsDegradable(rejected), true);
        assert.equal(
            isSessionFsError(rejected) &&
                AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED"),
            true,
        );
        assert.equal((rejected as {messageKey?: string}).messageKey, "error.session_fs.vfs_restore_failed");

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 4);
    });

    it("DF2: DF1 场景后 skipVfsReconcile 仅截断 tail，VFS 不变", async () => {
        const { ctx, project, session, svfs, wp, user1, assistant1 } =
            await setupR1Scenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/poem.md`);

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isVfsDegradable(rejected), true, "前置：完整回滚因 revision 缺失失败且可降级");

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
            { skipVfsReconcile: true },
        );

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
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
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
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

        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "mutate" }]).build()));
        await svfs.write(`${wp}/state.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        const textOnly = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "no tools" }]).build()));
        await svfs.write(`${wp}/state.md`, "v2");

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, textOnly.id);

        assert.equal(unwrap(await svfs.read(`${wp}/state.md`)).content, "v1");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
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
                new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { detail: "工作区无法恢复：测试" }),
            ),
            true,
        );
        // undo_send 无 baseline（live 树非空）：同样可降级为仅截断消息
        assert.equal(
            RollbackErrorGuards.isVfsDegradable(
                new AppError("SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET", { detail: "undo send empty target" }),
            ),
            true,
        );
        assert.equal(
            RollbackErrorGuards.isVfsDegradable(
                new AppError("SESSION_FS_RESTORE_REVISION_MISSING", { logicalPath: "/a.md", revisionVersion: 1 }),
            ),
            false,
        );
        assert.equal(
            RollbackErrorGuards.isVfsDegradable(
                new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { messageId: "msg-1" }),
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

        await svfs.write(`${wp}/keep.md`, "stable");
        const user1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("anchor")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "reply" }]).build()));
        await svfs.write(`${wp}/keep.md`, "mutated");

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id, {
            skipVfsReconcile: true,
        });

        assert.equal(unwrap(await svfs.read(`${wp}/keep.md`)).content, "mutated");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 0);
    });

    it("DF-U3: rewind + skipVfsReconcile 保留 assistant 锚点（非回归）", async () => {
        const { ctx, project, session, svfs, wp, user1, assistant1 } =
            await setupR1Scenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/poem.md`);

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isVfsDegradable(rejected), true, "前置：完整回滚因 revision 缺失失败且可降级");

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
            { skipVfsReconcile: true },
        );

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });
});
