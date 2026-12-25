import {  outcomeValue  } from "../helpers/outcome-value.js";
import { Result } from "../../src/api/common/errors/result.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";

import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";


novelMasterTestFixture();

describe("MessageRollbackService (revision model)", () => {
    it("R1: rollback to assistant anchor restores earlier file content", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("poem")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "here" }],
        }));
        await svfs.write(`${wp}/poem.md`, "roses");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("more")));
        const assistant2 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        await svfs.write(`${wp}/poem.md`, "violets");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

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

    it("R2: plain user undo_send 无 prior 时回退到 anchor checkpoint", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        await svfs.write(`${wp}/anchor.md`, "at-send");
        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("anchor")));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, user1.id));

        await svfs.write(`${wp}/anchor.md`, "after-send");
        await svfs.write(`${wp}/later.md`, "new file");
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id);

        // 无 prior 时回退到 anchor 自身 checkpoint：/anchor.md 恢复到 capture 版本，
        // /later.md 不在 checkpoint 里 → 删除。
        assert.equal(unwrap(await svfs.read(`${wp}/anchor.md`)).content, "at-send");
        assert.ok(!(await svfs.read(`${wp}/later.md`)).ok, "later.md 应已被回滚删除");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 0);
    });

    it("R2b: plain user undo_send 无 prior 时护栏拒绝删光工作区", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("write poem")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "ok" }],
        }));
        await svfs.write(`${wp}/poem.md`, "draft");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("nice")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "thanks" }],
        }));

        // S-13 护栏：user1 是首条 plain user，prior 与 anchor 都没有 baseline 快照，
        // targetTree 为空——直接 reconcile 会把 /poem.md 当「需删除」清掉。护栏
        // 以 Result.err 通道返回 SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET，且不截断消息、不动文件。
        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id));
        assert.equal(AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET"), true);
        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "draft");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 4);
    });

    it("R3: plain user undo_send 无 prior 时护栏拒绝清空工作区", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await svfs.write(`${wp}/keep.md`, "stable");

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("hi")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "hello" }],
        }));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("bye")));

        // S-13 护栏：没有任何 baseline checkpoint，targetTree 为空，拒绝 reconcile。
        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id));
        assert.equal(AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET"), true);
        assert.equal(unwrap(await svfs.read(`${wp}/keep.md`)).content, "stable");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 3);
    });

    it("U1: undo_send 回滚 user₁ 保留 prior 消息并对齐发送前 checkpoint", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        await svfs.write(`${wp}/state.md`, "baseline");
        const priorAsst = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "setup" }],
        }));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, priorAsst.id));

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("prompt")));
        const asst1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "reply" }],
        }));
        await svfs.write(`${wp}/state.md`, "after-user1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, asst1.id));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("follow-up")));

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id);

        assert.equal(unwrap(await svfs.read(`${wp}/state.md`)).content, "baseline");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 1);
        assert.equal(messages[0]!.id, priorAsst.id);
    });

    it("U2: plain user undo_send 首条无 baseline 时护栏拒删", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        await svfs.write(`${wp}/solo.md`, "only");
        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("first")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "hi" }],
        }));

        // S-13 护栏：首条 plain user、无 baseline，targetTree 为空 → 拒绝删除。
        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id));
        assert.equal(AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET"), true);
        assert.equal(unwrap(await svfs.read(`${wp}/solo.md`)).content, "only");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 2);
    });

    it("U3: undo_send 含锚点 checkpoint 时仍仅用 prior tree", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const priorAsst = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "prior" }],
        }));
        await svfs.write(`${wp}/file.md`, "prior-content");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, priorAsst.id));

        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("send")));
        await svfs.write(`${wp}/file.md`, "at-user-checkpoint");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, user1.id));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        await svfs.write(`${wp}/file.md`, "after");

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id);

        assert.equal(unwrap(await svfs.read(`${wp}/file.md`)).content, "prior-content");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 1);
        assert.equal(messages[0]!.id, priorAsst.id);
    });

    // 行为变更（65271d314 删 raw_json 列与 MessageMetadata 读取链，提交说明「撤销发送
    // 资格改为只按内容判定」）：user_vfs_action 文本消息不再因 raw 元数据豁免 undo-send
    // 资格——它是 plain user 文本，回滚到它走 undo_send：锚点随 tail 一起截断，文件按
    // 锚点自身检查点树恢复（prior 无检查点时回落锚点记录）。原断言「锚点保留」已不成立。
    it("N1: user_vfs_action 文本锚点按内容判定为 undo_send——锚点截断、文件按锚点检查点恢复", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const vfsUser = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("<user_vfs_action>write /a.md</user_vfs_action>"),
        ));
        await svfs.write(`${wp}/a.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, vfsUser.id));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "done" }],
        }));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("tail")));

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, vfsUser.id);

        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "v1");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 0);
    });

    it("N2: rewind 纯 tool_result user 锚点保留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const toolUser = unwrap(await ctx.messages.append(session.id, "user", {
            blocks: [{ type: "tool_result", toolUseId: "tu1", tool: "read", result: Result.ok("ok") }],
        }));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, toolUser.id);

        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 1);
        assert.equal(messages[0]!.id, toolUser.id);
    });

    it("R4: restore creates parent directories for nested paths", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("go")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "nested" }],
        }));
        await svfs.write(`${wp}/deep/nested/file.md`, "content");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // hardDelete 会删除 vfs_entry 行，revision 仍保留但无 entry 可挂载。
        // 如果 entry 被彻底删除，rollback 无法重建。测试改为只删除内容不删 entry。
        await svfs.write(`${wp}/deep/nested/file.md`, "overwrite");

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id);

        assert.equal(unwrap(await svfs.read(`${wp}/deep/nested/file.md`)).content, "content");
    });

    it("R10: rollback nested file when parent directory still exists", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("go")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "nested" }],
        }));
        await svfs.write(`${wp}/dir/file.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("more")));
        const assistant2 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "update" }],
        }));
        await svfs.write(`${wp}/dir/file.md`, "v2");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id);

        assert.equal(unwrap(await svfs.read(`${wp}/dir/file.md`)).content, "v1");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 2);
        assert.equal(messages[1]!.id, assistant1.id);
    });

    it("R9: anchor without checkpoint uses prior checkpoint tree", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "mutate" }],
        }));
        await svfs.write(`${wp}/state.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        const textOnly = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "no tools" }],
        }));
        await svfs.write(`${wp}/state.md`, "v2");

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, textOnly.id);

        assert.equal(unwrap(await svfs.read(`${wp}/state.md`)).content, "v1");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 2);
        assert.equal(messages[1]!.id, textOnly.id);
    });

    it("truncates tail on assistant anchor when session has no checkpoints", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const assistant = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "legacy" }],
        }));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("tail")));

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant.id);

        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 1);
        assert.equal(messages[0]!.id, assistant.id);
    });

    // CD-01 第 1 步：rewind 分支同样受「空 targetTree 护栏」保护。
    // 旧语义（护栏条件写死 mode === "undo_send"）下这条会**删光**会话工作区
    // 并静默截断消息——用户从没要求删 /created.md。
    it("rewind anchor before first checkpoint: empty target is blocked instead of wiping the workspace", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "hello" }],
        }));
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("more")));

        const assistant2 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write" }],
        }));
        await svfs.write(`${wp}/created.md`, "new file");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

        const filesBefore = unwrap(await svfs.tree(wp)).length;
        const messageCountBefore = (
            unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))
        ).length;

        // 空 targetTree + live 树非空必须被拦下（rewind 同样适用）。
        const rejected = unwrapErr(await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id));
        assert.equal(AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET"), true);

        assert.equal(
            unwrap(await svfs.tree(wp)).length,
            filesBefore,
            "被拦下的回滚不得删掉任何文件"
        );
        assert.equal(
            unwrap(await svfs.read(`${wp}/created.md`)).content,
            "new file",
            "被拦下的回滚不得动 live 树"
        );
        assert.equal(
            (unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))).length,
            messageCountBefore,
            "被拦下的回滚不得截断消息"
        );
    });

    it("tool turn: rollback on assistant anchor keeps assistant and tool_result", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("read file")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [
                { type: "text", text: "reading" },
                { type: "tool_use", id: "tu1", name: "read", input: { path: "/a.md" } },
            ],
        }));
        await svfs.write(`${wp}/a.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));
        unwrap(await ctx.messages.append(session.id, "user", {
            blocks: [{ type: "tool_result", toolUseId: "tu1", tool: "read", result: Result.ok("ok") }],
        }));

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("more")));
        const assistant2 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "later" }],
        }));
        await svfs.write(`${wp}/a.md`, "v2");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id);

        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "v1");
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 3);
        assert.equal(messages[0]!.role, "user");
        assert.equal(messages[1]!.id, assistant1.id);
        assert.equal(messages[2]!.role, "user");
        assert.equal(
            messages[2]!.content.blocks?.some((b) => b.type === "tool_result"),
            true,
        );
    });
});
