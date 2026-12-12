import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat";
import { RollbackErrorGuards } from "@/internal/domain/component/message-checkpoint/rollback-error-guards.js";

import {  BackfillMissingRevision  } from "../../src/internal/domain/manager/message-checkpoint/backfill-missing-revision.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 双 checkpoint 场景：回滚到第一个 assistant anchor。 */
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

/** 删某路径最早（anchor）的 revision 行，模拟目标 revision 真缺。 */
async function deleteAnchorRevisionForPath(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    path: string,
) {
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

/** 双文件 anchor + tail 修改，/b.md 锚点 revision 可被删除。 */
async function setupMultiFilePartialScenario() {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const svfs = ctx.sessionVfs(project.id, session.id);
    const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

    const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("go")));
    const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
        blocks: [{ type: "text", text: "write" }],
    }));
    await svfs.write(`${wp}/a.md`, "anchor-a", { versionCheck: false });
    await svfs.write(`${wp}/b.md`, "anchor-b", { versionCheck: false });
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

    unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
    const assistant2 = unwrap(await ctx.messages.append(session.id, "assistant", {
        blocks: [{ type: "text", text: "later" }],
    }));
    await svfs.write(`${wp}/a.md`, "tail-a", { versionCheck: false });
    await svfs.write(`${wp}/b.md`, "tail-b", { versionCheck: false });
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

    return { ctx, project, session, svfs, wp, user1, assistant1, assistant2 };
}

describe("MessageRollbackService (revision head backfill)", () => {
    it("RB1: 多文件 revision 缺失且未确认 — BACKFILL_REQUIRED（missing 面含被删路径），消息与 VFS 不变", async () => {
        const { ctx, project, session, svfs, wp, assistant1 } =
            await setupMultiFilePartialScenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/b.md`);

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isRevisionBackfillRequired(rejected), true);
        const err = rejected as { details?: { missingLogicalPaths?: readonly string[] } };
        assert.deepEqual(err.details?.missingLogicalPaths, [`${wp}/b.md`], "missing 面按锚点会话绝对路径报出");

        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "tail-a");
        assert.equal(unwrap(await svfs.read(`${wp}/b.md`)).content, "tail-b");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 4);
    });

    it("RB2: 多文件 partial reconcile — A 精确恢复，B 保持现状", async () => {
        const { ctx, project, session, svfs, wp, user1, assistant1 } =
            await setupMultiFilePartialScenario();

        await deleteAnchorRevisionForPath(ctx, `${wp}/b.md`);

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
            { revisionHeadBackfill: true },
        );

        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "anchor-a");
        assert.equal(unwrap(await svfs.read(`${wp}/b.md`)).content, "tail-b");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });

    it("RB4: backfill 时 entry 不存在 — 回补 deleted 墓碑占位行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const revisions = new SqliteVfsRevisionRepository(ctx.conn);
        const entries = new SqliteVfsEntryRepository(ctx.conn);
        const ghostPath = `/projects/${project.id}/sessions/${session.id}/workplace/ghost.md`;

        // entry 不存在（路径从未落过 entry 行）=「当时无文件」语义（S-4 同构）：
        // 回补 deleted 墓碑占位，restore 链据此走 deleteIfLive。目标版本按全局发号续号。
        const targetVersion = (await revisions.selectMaxVersion()) + 1;
        const backfilled = unwrap(await new BackfillMissingRevision().backfillIfNeeded({ revisionRepo: revisions, entryRepo: entries, logicalPath: ghostPath, targetVersion }));

        assert.equal(backfilled, true);
        const rows = await ctx.conn.query<{ status: string }>(
            "SELECT status FROM vfs_revision WHERE path = ? AND version = ?",
            [ghostPath, targetVersion],
        );
        assert.deepEqual(rows.map((r) => r.status), ["deleted"], "无 entry 的回补行必须是 deleted 墓碑");
    });

    it("RB4b(纯删除): entry 已删但 revision 在 — 回滚后文件复现 anchor 内容", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("go")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        await svfs.write(`${wp}/gone.md`, "anchor-gone", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" },
            ],
        }));
        // 常规删除：发墓碑 revision 后物理删除 entry 行。
        unwrap(await svfs.delete(`${wp}/gone.md`));

        // 不手工删 revision 行——checkpoint 的 (路径, version) 应让回滚按路径复活文件。
        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
            { revisionHeadBackfill: true },
        );

        assert.equal(unwrap(await svfs.read(`${wp}/gone.md`)).content, "anchor-gone");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });

    it("RB4b(纯删除·无 backfill 选项): 不走 BACKFILL_REQUIRED，直接复现", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("go")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        await svfs.write(`${wp}/gone2.md`, "anchor-content", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        unwrap(await svfs.delete(`${wp}/gone2.md`));

        // entry 已删但 anchor revision 行在 → 不算 missing，无需确认也不走 BACKFILL_REQUIRED。
        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );

        assert.equal(unwrap(await svfs.read(`${wp}/gone2.md`)).content, "anchor-content");
    });

    it("RB4b(手工删 anchor 行): 目标 revision 真缺 — 确认后降级不复现", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("go")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        await svfs.write(`${wp}/gone.md`, "anchor-gone", { versionCheck: false });
        const anchorVersion = unwrap(await svfs.read(`${wp}/gone.md`)).version;
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        unwrap(await svfs.delete(`${wp}/gone.md`));

        // 手动删除 anchor revision 行（revision 真缺，非 entry 缺）——
        // backfill 用 live 墓碑 hash 回补占位，回滚走删除降级，不复现。
        await ctx.conn.execute(
            "DELETE FROM vfs_revision WHERE path = ? AND version = ?",
            [`${wp}/gone.md`, anchorVersion],
        );

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
            { revisionHeadBackfill: true },
        );

        {
            const r = await svfs.read(`${wp}/gone.md`);
            assert.ok(!r.ok && AppErrorOps.is(r.error, "VFS_NOT_FOUND"), "降级路径读取应走 Err 且为 VFS_NOT_FOUND");
        }
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });

    it("单文件 anchor revision 缺失 — revisionHeadBackfill 成功，内容不变", async () => {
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

    it("RB3: 所有 revision 完好 — 与 R1 一致精确恢复", async () => {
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

    it("RB5: revision 已存在时不重复 append", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const revisions = new SqliteVfsRevisionRepository(ctx.conn);
        const entries = new SqliteVfsEntryRepository(ctx.conn);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        await svfs.write(`${wp}/exists.md`, "content", { versionCheck: false });
        const headVersion = unwrap(await svfs.read(`${wp}/exists.md`)).version;
        const before = await ctx.conn.query<{ version: number }>(
            "SELECT version FROM vfs_revision WHERE path = ?",
            [`${wp}/exists.md`],
        );

        const backfilled = unwrap(await new BackfillMissingRevision().backfillIfNeeded({ revisionRepo: revisions, entryRepo: entries, logicalPath: `${wp}/exists.md`, targetVersion: headVersion }));

        assert.equal(backfilled, false);
        const after = await ctx.conn.query<{ version: number }>(
            "SELECT version FROM vfs_revision WHERE path = ?",
            [`${wp}/exists.md`],
        );
        assert.equal(after.length, before.length);
    });

    it("skipVfsReconcile 与 revisionHeadBackfill 同时指定时拒绝", async () => {
        const { ctx, project, session, assistant1 } = await setupR1Scenario();

        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
            { skipVfsReconcile: true, revisionHeadBackfill: true },
        ));
        assert.equal((rejected as {messageKey?: string}).messageKey, "error.session_fs.invalid_rollback_options");
    });

});
