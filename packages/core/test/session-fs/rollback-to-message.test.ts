import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";
import {  isSessionFsError  } from "../../src/internal/domain/component/common/error-domain-guards.js";
import {  MessageRepository  } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";


novelMasterTestFixture();

describe("rollbackToMessage", () => {
    it("T-RB1: message rollback 可升 live head；同文 write 吃短路", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        // capture/回滚只覆盖会话 workplace 子树（变更点 20/23），文件写进子树坐标
        const file = `/projects/${project.id}/sessions/${session.id}/workplace/rb1.md`;

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("poem")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "here" }],
        }));
        unwrap(await svfs.write(file, "anchor-body"));
        const v1 = unwrap(await svfs.read(file)).version;
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("more")));
        const assistant2 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        unwrap(await svfs.write(file, "later-body"));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

        unwrap(await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        ));

        const after = unwrap(await svfs.read(file));
        assert.equal(after.content, "anchor-body");
        // 产品允许 live ≠ 锚点 version（可升 live head）
        assert.ok(after.version >= v1);

        // 同文再 write：写口不再返回版本号，用读口核对版本没变、内容不变（同文短路，不 bump）
        unwrap(await svfs.write(file, "anchor-body"));
        assert.equal(unwrap(await svfs.read(file)).version, after.version);
        assert.equal(unwrap(await svfs.read(file)).content, "anchor-body");
    });

    it("assistant anchor keeps that round write and rolls back later checkpoints", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const file = `/projects/${project.id}/sessions/${session.id}/workplace/poem.md`;

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("poem")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "here" }],
        }));
        unwrap(await svfs.write(file, "roses"));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("more")));
        const assistant2 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        unwrap(await svfs.write(file, "violets"));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

        unwrap(await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        ));

        assert.equal(unwrap(await svfs.read(file)).content, "roses");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });

    it("plain user undo_send 无 baseline 时护栏拒绝删光工作区", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const file = `/projects/${project.id}/sessions/${session.id}/workplace/poem.md`;

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("write poem")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "ok" }],
        }));
        unwrap(await svfs.write(file, "draft"));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("nice")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "thanks" }],
        }));

        // S-13 护栏：user1 首条 plain user，prior 与 anchor 均无 baseline 快照，
        // targetTree 为空 → 拒绝 reconcile，保留 /poem.md 与现有消息。
        await rejectsErr(
            () => ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id),
            (error: unknown) =>
                isSessionFsError(error) && (error as { key?: string }).key === "ROLLBACK_UNDO_SEND_EMPTY_TARGET",
        );
        assert.equal(unwrap(await svfs.read(file)).content, "draft");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 4);
    });

    it("plain user undo_send 无 prior 时护栏拒绝清空工作区", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const file = `/projects/${project.id}/sessions/${session.id}/workplace/keep.md`;
        unwrap(await svfs.write(file, "stable"));

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("hi")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "hello" }],
        }));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("bye")));

        // S-13 护栏：没有任何 baseline checkpoint，targetTree 为空，拒绝删除。
        await rejectsErr(
            () => ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id),
            (error: unknown) =>
                isSessionFsError(error) && (error as { key?: string }).key === "ROLLBACK_UNDO_SEND_EMPTY_TARGET",
        );
        assert.equal(unwrap(await svfs.read(file)).content, "stable");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 3);
    });

    it("deleteByParams(afterSeq) 只删更高 seq", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("1")));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("2")));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("3")));

        const repo = new MessageRepository(new TdbcTemplate(ctx.conn));
        unwrap(await repo.deleteByParams({ sessionId: session.id, afterSeq: m1.seq }));

        const left = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(left.length, 1);
        assert.equal(left[0]!.id, m1.id);
    });

    it("rollback 默认路径首条 plain user（无文件会话）放行仅截断", async () => {
        // 与下一条 skipVfsReconcile 用例呼应：无文件会话（纯聊天 / 仅 $skill 引用，
        // capture 不写空快照）空 targetTree 无破坏力，S-13 护栏放行，回滚表现为纯截断；
        // 有文件无基线才拦（见上用例），上层走「仅截断」降级弹窗。
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const rollback = freshCore(ctx.conn).get("messageRollbackManager");

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("hi")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "bye" }],
        }));

        unwrap(await rollback.rollbackToMessage(session.id, project.id, user1.id));
        // undo_send 语义：锚点 user 消息一并删除（还原为草稿），后续 assistant 同截
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 0);
    });

    it("skipVfsReconcile 截断消息", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const rollback = freshCore(ctx.conn).get("messageRollbackManager");

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("hi")));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("tail")));

        unwrap(await rollback.rollbackToMessage(session.id, project.id, user1.id, {
            skipVfsReconcile: true,
        }));
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 0);
    });

    it("sessionFs facade rollback：assistant rewind 截断尾部，保留锚点", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("hi")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "bye" }],
        }));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("tail")));

        unwrap(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        const left = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(left.length, 2);
        assert.equal(left[0]!.id, user1.id);
        assert.equal(left[1]!.id, assistant1.id);
    });
});
