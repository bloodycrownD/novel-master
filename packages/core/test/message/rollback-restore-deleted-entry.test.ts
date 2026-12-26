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
 *  4. diverged（删除后同路径重建）且锚点版本行在：无选项回滚直接复现旧内容、
 *     不误报缺失（rsrr/B-1、rsrr/G-1）；
 *  5. diverged + 目标 revision 真缺：无选项回滚报 VFS_RESTORE_FAILED 且可降级；
 *  6. 纯删除 + revision 真缺：不带选项回滚默认报 VFS_RESTORE_FAILED（可降级为
 *     只截断消息）。
 *
 * @module test/message/rollback-restore-deleted-entry.test
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "@novel-master/core/common";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { RollbackErrorGuards } from "../../src/internal/domain/component/message/rollback-error-guards.js";

import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("rollback-restore-deleted-entry", () => {
    it("删除后同路径重建：回滚旧内容回来、tail 期新文件被回退、entry_id 不撞号", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const entries = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "write" }]).build()));
        // anchor：/dup.md = "old-content"（entryA）
        await svfs.write(`${wp}/dup.md`, "old-content");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        const entryA = unwrap(await entries.queryByPath(`${wp}/dup.md`));
        assert.ok(entryA != null);

        // tail：删除 → 同路径重建（entryB 新内容）
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "later" }]).build()));
        unwrap(await svfs.rm(`${wp}/dup.md`));
        await svfs.write(`${wp}/dup.md`, "new-content");
        const entryB = unwrap(await entries.queryByPath(`${wp}/dup.md`));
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
        const revived = unwrap(await entries.queryByPath(`${wp}/dup.md`));
        assert.ok(revived != null);
        assert.notEqual(revived.entryId, entryA.entryId, "复活是重建行，不复用旧 entryId");
        assert.equal(revived.version, entryA.version);

        // 回滚是强制回退：anchor 版本之后的版本行（删除墓碑、tail 期重建的那版）一并清掉。
        const laterRows = await ctx.conn.query<{ version: number }>(
            "SELECT version FROM vfs_revision WHERE path = ? AND version > ?",
            [`${wp}/dup.md`, entryA.version],
        );
        assert.equal(laterRows.length, 0, "anchor 版本之后不应残留版本行");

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
        await svfs.write(`${wp}/fresh.md`, "fresh");
        const freshEntry = unwrap(await entries.queryByPath(`${wp}/fresh.md`));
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

        const user1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("go")).build()));
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "write" }]).build()));
        await svfs.write(`${wp}/docs/a.md`, "alpha");
        await svfs.write(`${wp}/docs/b.md`, "beta");
        await svfs.write(`${wp}/docs/sub/c.md`, "gamma");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "later" }]).build()));
        // 递归删除整棵 docs 子树（entry 行被物理删除）。
        unwrap(await svfs.rm(`${wp}/docs`, { recursive: true }));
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
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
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

        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "write" }]).build()));
        // anchor 时点文件在 /origin.md。
        await svfs.write(`${wp}/origin.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // tail 期 rename（旧路径历史保留在旧 path 下、新路径发 rename 版本行）。
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
        unwrap(await svfs.mv(`${wp}/origin.md`, `${wp}/renamed.md`));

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

    it("锚点版本行在：删除后同路径重建，无选项回滚直接复现旧内容、不报缺失", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde4-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const entries = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "write" }]).build()));
        // anchor：/dup2.md 写两次 → capture 记下当前这一版。
        await svfs.write(`${wp}/dup2.md`, "old-v1");
        await svfs.write(`${wp}/dup2.md`, "old-v2");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // tail：删除 → 同路径重建一次（checkpoint 仍指 anchor 那一版）。
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "later" }]).build()));
        unwrap(await svfs.rm(`${wp}/dup2.md`));
        await svfs.write(`${wp}/dup2.md`, "new-content");
        const entryB = unwrap(await entries.queryByPath(`${wp}/dup2.md`));
        assert.ok(entryB != null);

        // 目标版本行在 → 不算缺失，restore 直接按路径拨回 anchor 版本。
        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );

        assert.equal(unwrap(await svfs.read(`${wp}/dup2.md`)).content, "old-v2");
        const revived = unwrap(await entries.queryByPath(`${wp}/dup2.md`));
        assert.ok(revived != null);
    });

    it("diverged + 目标 revision 真缺：无选项回滚报 VFS_RESTORE_FAILED 且可降级", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde5-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "write" }]).build()));
        // anchor 写两次：capture 记 (路径, anchorVersion)。
        await svfs.write(`${wp}/dup2.md`, "old-v1");
        await svfs.write(`${wp}/dup2.md`, "old-v2");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));
        const anchorVersion = unwrap(await svfs.read(`${wp}/dup2.md`)).version;

        // tail：删除 → 同路径重建也写两次（live head 越过 anchor）。
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "later" }]).build()));
        unwrap(await svfs.rm(`${wp}/dup2.md`));
        await svfs.write(`${wp}/dup2.md`, "new-v1");
        await svfs.write(`${wp}/dup2.md`, "new-v2");

        // 手工删 (路径, anchorVersion)：anchor revision 真缺。
        await ctx.conn.execute(
            "DELETE FROM vfs_revision WHERE path = ? AND version = ?",
            [`${wp}/dup2.md`, anchorVersion],
        );

        // 默认不带选项：检查点指向的版本已不在，按「文件回滚做不了」报
        // SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED，两端据此走「只截断消息、不动文件」。
        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED"), true);
        assert.equal(RollbackErrorGuards.isVfsDegradable(rejected), true);
    });

    it("纯删除 + revision 真缺：不带选项回滚默认走 VFS_RESTORE_FAILED（可降级为只截断消息）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-rde7-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "write" }]).build()));
        await svfs.write(`${wp}/gone3.md`, "anchor-gone");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));
        const anchorVersion = unwrap(await svfs.read(`${wp}/gone3.md`)).version;

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("more")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "later" }]).build()));
        // 常规删除（entry 行物理删除）+ 手工删 anchor revision 行：entry 与
        // revision 都真缺。
        unwrap(await svfs.rm(`${wp}/gone3.md`));
        await ctx.conn.execute(
            "DELETE FROM vfs_revision WHERE path = ? AND version = ?",
            [`${wp}/gone3.md`, anchorVersion],
        );

        // 检查点指向的版本已不在：报 SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED，可降级为只截断消息。
        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED"), true);
        assert.equal(RollbackErrorGuards.isVfsDegradable(rejected), true);
    });
});
