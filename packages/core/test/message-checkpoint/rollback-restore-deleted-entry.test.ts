/**
 * rollback-restore-deleted-entry 行为测试。
 *
 * 覆盖：
 *  1. 删除 → 同路径新建（新 entry 新内容）→ 回滚：旧内容回来、tail 期新建的
 *     同路径文件被回退（新 entry 被墓碑）——语义按「回滚后工作区正文 =
 *     目标检查点完成态」拍板；
 *  2. 复活走显式 entry_id 插入：sqlite_sequence 不回退，复活后再新建文件
 *     entry_id 不与被复活 entry 撞号；
 *  3. 目录下多文件删除 → 回滚：全部复现（父目录链重建）；
 *  4. diverged（删除后同路径重建）且锚点版本高于重建 entry（V=2 > 重建
 *     head v1）：missing 探测按 checkpoint 旧 entryId 同源寻址，不误报
 *     BACKFILL_REQUIRED、不漏检真缺失（rsrr/B-1、rsrr/G-1）；
 *  5. diverged + 确认重试（revisionHeadBackfill）：backfill 回补打在
 *     checkpoint 旧 entryId 上，不给 live 新 entry 伪造 revision 行（rsrr/B-2）；
 *  6. 纯删除 + revision 真缺：不带选项回滚默认抛 BACKFILL_REQUIRED 走
 *     双端 UI 确认流（既有 UX 设计的 no-option 行为锚定）。
 *
 * @module test/message-checkpoint/rollback-restore-deleted-entry.test
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat";
import { RollbackErrorGuards } from "@/internal/domain/component/message-checkpoint/rollback-error-guards.js";

import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("rollback-restore-deleted-entry", () => {
    it("删除后同路径重建：回滚旧内容回来、tail 期新文件被回退、entry_id 不撞号", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const entries = new SqliteVfsEntryRepository(ctx.conn);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("go")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        // anchor：/dup.md = "old-content"（entryA）
        await svfs.write(`${wp}/dup.md`, "old-content", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        const entryA = unwrap(await entries.findByPath(`${wp}/dup.md`));
        assert.ok(entryA != null);

        // tail：删除 → 同路径重建（entryB 新内容）
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        unwrap(await svfs.delete(`${wp}/dup.md`));
        await svfs.write(`${wp}/dup.md`, "new-content", { versionCheck: false });
        const entryB = unwrap(await entries.findByPath(`${wp}/dup.md`));
        assert.ok(entryB != null);
        assert.notEqual(entryB.entryId, entryA.entryId, "重建应为新 entry");

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );

        // 旧内容回来：按目标检查点完成态，anchor 时点 /dup.md = old-content。
        assert.equal(unwrap(await svfs.read(`${wp}/dup.md`)).content, "old-content");
        // 按路径复活是原位重建 entry 行（新 entryId），head 拨回 anchor 版本号。
        const revived = unwrap(await entries.findByPath(`${wp}/dup.md`));
        assert.ok(revived != null);
        assert.notEqual(revived.entryId, entryA.entryId, "复活是重建行，不复用旧 entryId");
        assert.equal(revived.headVersion, entryA.headVersion);

        // tail 期重建的 entryB 已被墓碑删除（墓碑行记新路径）。
        const tombstones = await ctx.conn.query<{ status: string }>(
            "SELECT status FROM vfs_revision WHERE path = ? AND status = 'deleted'",
            [`${wp}/dup.md`],
        );
        assert.ok(
            tombstones.length > 0,
            "entryB 应有墓碑 revision",
        );

        // sqlite_sequence 不回退：复活（显式插 entryA.entryId）后再新建文件，
        // 新 entry_id 必须越过已有最大值，不得与被复活 entry 撞号。
        const seqBefore = await ctx.conn.query<{ seq: number | null }>(
            "SELECT seq FROM sqlite_sequence WHERE name = 'vfs_entry'",
        );
        const maxId = Math.max(entryA.entryId, entryB.entryId);
        assert.ok(
            Number(seqBefore[0]?.seq ?? 0) >= maxId,
            "显式插入后 sqlite_sequence 不应低于历史最大 entry_id",
        );
        await svfs.write(`${wp}/fresh.md`, "fresh", { versionCheck: false });
        const freshEntry = unwrap(await entries.findByPath(`${wp}/fresh.md`));
        assert.ok(freshEntry != null);
        assert.ok(
            freshEntry.entryId > maxId,
            "复活后新建文件的 entry_id 应越过历史最大值",
        );
        assert.notEqual(freshEntry.entryId, entryA.entryId);
        assert.notEqual(freshEntry.entryId, entryB.entryId);
    });

    it("目录下多文件删除：回滚后全部复现", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde2-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("go")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        await svfs.write(`${wp}/docs/a.md`, "alpha", { versionCheck: false });
        await svfs.write(`${wp}/docs/b.md`, "beta", { versionCheck: false });
        await svfs.write(`${wp}/docs/sub/c.md`, "gamma", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        // 递归删除整棵 docs 子树（entry 行被物理删除）。
        unwrap(await svfs.delete(`${wp}/docs`, { recursive: true }));
        {
            const r = await svfs.read(`${wp}/docs/a.md`);
            assert.ok(!r.ok && AppErrorOps.is(r.error, "VFS_NOT_FOUND"), "删除后读取应走 Err 且为 VFS_NOT_FOUND");
        }

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );

        assert.equal(unwrap(await svfs.read(`${wp}/docs/a.md`)).content, "alpha");
        assert.equal(unwrap(await svfs.read(`${wp}/docs/b.md`)).content, "beta");
        assert.equal(unwrap(await svfs.read(`${wp}/docs/sub/c.md`)).content, "gamma");
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });

    it("rename 后回滚：历史 checkpoint 路径冻结 capture 时点（快照语义）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde3-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        // anchor 时点文件在 /origin.md。
        await svfs.write(`${wp}/origin.md`, "v1", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // tail 期 rename（旧路径历史保留在旧 path 下、新路径发 rename 版本行）。
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        await svfs.renamePath(`${wp}/origin.md`, `${wp}/renamed.md`);

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );

        // path 快照冻结 capture 时点路径：回滚后文件回到 /origin.md（anchor 完成态），
        // tail 期的现路径 /renamed.md 被清除——与旧行为（跟随现路径 /renamed.md）不同，
        // 属本修复引入的有意行为变更。
        assert.equal(unwrap(await svfs.read(`${wp}/origin.md`)).content, "v1");
        {
            const r = await svfs.read(`${wp}/renamed.md`);
            assert.ok(!r.ok && AppErrorOps.is(r.error, "VFS_NOT_FOUND"), "rename 后旧路径读取应走 Err 且为 VFS_NOT_FOUND");
        }
    });

    it("锚点版本高于重建后 head（V=2）：无选项回滚直接复现旧内容，不误报 BACKFILL_REQUIRED", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde4-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const entries = new SqliteVfsEntryRepository(ctx.conn);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        // anchor：/dup2.md 写两次 → checkpoint 记 (路径, v2)。
        await svfs.write(`${wp}/dup2.md`, "old-v1", { versionCheck: false });
        await svfs.write(`${wp}/dup2.md`, "old-v2", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // tail：删除 → 同路径重建一次（live head 到 v3，checkpoint 仍指 v2）。
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        unwrap(await svfs.delete(`${wp}/dup2.md`));
        await svfs.write(`${wp}/dup2.md`, "new-content", { versionCheck: false });
        const entryB = unwrap(await entries.findByPath(`${wp}/dup2.md`));
        assert.ok(entryB != null);

        // 不带 revisionHeadBackfill：目标 (路径, 2) 行在 → 不算 missing、
        // 不走 BACKFILL_REQUIRED，restore 直接按路径拨回 v2。
        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );

        assert.equal(unwrap(await svfs.read(`${wp}/dup2.md`)).content, "old-v2");
        const revived = unwrap(await entries.findByPath(`${wp}/dup2.md`));
        assert.ok(revived != null);
    });

    it("diverged + 目标 revision 真缺：无选项回滚走 BACKFILL_REQUIRED 而非 VFS_RESTORE_FAILED", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde5-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        // anchor 写两次：checkpoint 记 (路径, anchorVersion)。
        await svfs.write(`${wp}/dup2.md`, "old-v1", { versionCheck: false });
        await svfs.write(`${wp}/dup2.md`, "old-v2", { versionCheck: false });
        const anchorVersion = unwrap(await svfs.read(`${wp}/dup2.md`)).version;
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // tail：删除 → 同路径重建也写两次（live head 越过 anchor）。
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        unwrap(await svfs.delete(`${wp}/dup2.md`));
        await svfs.write(`${wp}/dup2.md`, "new-v1", { versionCheck: false });
        await svfs.write(`${wp}/dup2.md`, "new-v2", { versionCheck: false });

        // 手工删 (路径, anchorVersion)：anchor revision 真缺。
        await ctx.conn.execute(
            "DELETE FROM vfs_revision WHERE path = ? AND version = ?",
            [`${wp}/dup2.md`, anchorVersion],
        );

        // 默认不带选项：应走 BACKFILL_REQUIRED 确认流（双端 UI 确认后带
        // revisionHeadBackfill 重试降级），而非整体 VFS_RESTORE_FAILED。
        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isRevisionBackfillRequired(rejected), true);
    });

    it("diverged + 确认重试：backfill 回补目标 (路径, version) 占位行，restore 降级完成", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde6-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const entries = new SqliteVfsEntryRepository(ctx.conn);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        // anchor 写两次：checkpoint 记 (路径, anchorVersion)。
        await svfs.write(`${wp}/dup2.md`, "old-v1", { versionCheck: false });
        await svfs.write(`${wp}/dup2.md`, "old-v2", { versionCheck: false });
        const anchorVersion = unwrap(await svfs.read(`${wp}/dup2.md`)).version;
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // tail：删除 → 同路径重建一次（live 越过 anchor）→ 手工删 anchor 行。
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        unwrap(await svfs.delete(`${wp}/dup2.md`));
        await svfs.write(`${wp}/dup2.md`, "rebuilt-content", { versionCheck: false });

        await ctx.conn.execute(
            "DELETE FROM vfs_revision WHERE path = ? AND version = ?",
            [`${wp}/dup2.md`, anchorVersion],
        );

        // 先走默认确认流：BACKFILL_REQUIRED。
        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isRevisionBackfillRequired(rejected), true);

        // 双端 UI 确认后带 revisionHeadBackfill 重试：按 live hash 降级回补
        // (路径, 2) 占位行，restore 降级完成（正文保持 live 现状）。
        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id, {
            revisionHeadBackfill: true,
        });

        // 降级语义：锚点内容真缺，回滚后正文保持 live（重建）现状。
        assert.equal(unwrap(await svfs.read(`${wp}/dup2.md`)).content, "rebuilt-content");
        const revived = unwrap(await entries.findByPath(`${wp}/dup2.md`));
        assert.ok(revived != null);

        // 回补落 (路径, anchorVersion) 占位行（backfill 统一写入口）。
        const rows = await ctx.conn.query<{ status: string; source: string }>(
            "SELECT status, source FROM vfs_revision WHERE path = ? AND version = ?",
            [`${wp}/dup2.md`, anchorVersion],
        );
        assert.equal(rows.length, 1, "目标 (路径, version) 恰好一条回补行");
    });

    it("纯删除 + revision 真缺：不带选项回滚默认走 BACKFILL_REQUIRED（既有确认流）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde7-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        await svfs.write(`${wp}/gone3.md`, "anchor-gone", { versionCheck: false });
        const anchorVersion = unwrap(await svfs.read(`${wp}/gone3.md`)).version;
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("more")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        // 常规删除（entry 行物理删除）+ 手工删 anchor revision 行：entry 与
        // revision 都真缺。
        unwrap(await svfs.delete(`${wp}/gone3.md`));
        await ctx.conn.execute(
            "DELETE FROM vfs_revision WHERE path = ? AND version = ?",
            [`${wp}/gone3.md`, anchorVersion],
        );

        // 既有 UX 设计：默认不带选项必须走 BACKFILL_REQUIRED 阻断，由双端
        // UI 确认后带 revisionHeadBackfill:true 重试才降级完成回滚。
        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(RollbackErrorGuards.isRevisionBackfillRequired(rejected), true);
    });
});
