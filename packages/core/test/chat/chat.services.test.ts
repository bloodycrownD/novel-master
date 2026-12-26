import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, rejectsErr, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { type Row, type TdbcConnection } from "@novel-master/core/driver/tdbc";

import { type MessageContent } from "@novel-master/core/model/message";
import { TextBlocks } from "@novel-master/core/model/message";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import {  SessionRepository  } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repository/message/impl/sqlite-message-checkpoint.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import type {  MessageManager  } from "../../src/internal/domain/manager/message/message.manager.js";
import type {  SessionManager  } from "../../src/internal/domain/manager/session/session.manager.js";
import {  SqliteProjectRepository  } from "../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import type {  NovelMasterTestContext  } from "../helpers/novel-master.js";
import {  deleteAndPurge, getNovelMasterTestContext, novelMasterTestFixture, purgeSoftDeleted, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  MessageRepository  } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import {  SqliteSessionRunStateRepository  } from "../../src/internal/domain/repository/session-run-state/impl/sqlite-session-run-state.repository.js";
import {  createFailureInjector  } from "../helpers/failure-injection.js";
import type {  NovelMasterChatMessage  } from "../../src/api/model/message/message.js";
import {  EVENT_PROJECT_DELETE, type ProjectDeletePayload  } from "../../src/api/model/events/event-types.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/result.js";

function firstTextBlock(content: MessageContent): string {
    const block = content[0];
    assert.equal(block?.type, "text");
    return block!.type === "text" ? block.text : "";
}

/** 检查点锚点是否存在：旧 hasCheckpoint 读口已随仓储收成并入条件查询（queryByParams）。 */
async function hasCheckpoint(
    repo: SqliteMessageCheckpointRepository,
    sessionId: string,
    messageId: string,
): Promise<boolean> {
    return unwrap(await repo.queryByParams({ sessionId, messageIds: [messageId] })).length > 0;
}

/**
 * 等服务层 copy 的自动后台搬运结束：轮询占位离开 copying（null=转正、failed=失败）。
 * sessionCopyOps.run 在 copy() 里是 fire-and-forget，测试拿不到它的 promise，
 * 用行状态轮询同步。
 */
async function waitCopySettled(ctx: NovelMasterTestContext, sessionId: string, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const row = unwrap(await ctx.sessions.queryById(sessionId));
        assert.ok(row != null, "占位行消失");
        if (row.copyStatus !== "copying") return;
        assert.ok(Date.now() < deadline, `waitCopySettled 超时（${timeoutMs}ms）：${sessionId}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}

/** 统一路径坐标：项目/会话 workplace 根（fixture 的 ctx 五 vfs 方法都是同一棵单树，入参即绝对路径）。 */
function projectWorkplaceRoot(projectId: string): string {
    return `/projects/${projectId}/workplace`;
}
function sessionWorkplaceRoot(projectId: string, sessionId: string): string {
    return `/projects/${projectId}/sessions/${sessionId}/workplace`;
}

/** 会话文件面残留 = 锚点行未清（紧凑记录形态下指针表已退役，锚点即唯一残留源）。 */
async function assertNoSessionFsData(
    conn: TdbcConnection,
    sessionId: string,
): Promise<void> {
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [sessionId]), 0);
}


novelMasterTestFixture();

/** 沉没后管理器独有读口/截断（truncateAfter 等）不经 api 门面：经登记表取 messageManager 行。 */
function messageManagerFor(_ctx: NovelMasterTestContext): MessageManager {
    return getInternalRow("messageManager");
}

/** createSubSession 仅管理器有（门面已删）：经登记表取 sessionManager 行。 */
function sessionManagerFor(_ctx: NovelMasterTestContext): SessionManager {
    return getInternalRow("sessionManager");
}

describe("Chat services", () => {
    it("session create copies project template to session vfs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${projectWorkplaceRoot(project.id)}/a.md`, "A");
        await pvfs.write(`${projectWorkplaceRoot(project.id)}/sub/b.md`, "B");

        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = sessionWorkplaceRoot(project.id, session.id);
        const paths = unwrap(await svfs.tree(root))
            .filter((e) => e.kind === "file")
            .map((e) => e.path);
        assert.deepEqual(paths.sort(), [`${root}/a.md`, `${root}/sub/b.md`]);
        assert.equal(unwrap(await svfs.read(`${root}/a.md`)).content, "A");
    });

    it("project template changes after session create do not affect session vfs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${projectWorkplaceRoot(project.id)}/a.md`, "A");
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const root = sessionWorkplaceRoot(project.id, session.id);

        await pvfs.write(`${projectWorkplaceRoot(project.id)}/a.md`, "CHANGED");
        await pvfs.write(`${projectWorkplaceRoot(project.id)}/new.md`, "NEW");

        assert.equal(unwrap(await svfs.read(`${root}/a.md`)).content, "A");
        const paths = unwrap(await svfs.tree(root))
            .filter((e) => e.kind === "file")
            .map((e) => e.path);
        assert.deepEqual(paths.sort(), [`${root}/a.md`]);
    });

    it("empty template yields empty session vfs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create("Empty"));
        const session = unwrap(await ctx.sessions.create(project.id));
        const paths = unwrap(await ctx.sessionVfs(project.id, session.id).ls(sessionWorkplaceRoot(project.id, session.id)));
        assert.deepEqual(paths, []);
    });

    it("project rename updates name and updatedAtMs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create("Old Name"));
        const renamed = unwrap(await ctx.projects.rename(project.id, "New Name"));
        assert.equal(renamed.name, "New Name");
        assert.ok(renamed.updatedAtMs >= project.updatedAtMs);
        const loaded = unwrap(await ctx.projects.getById(project.id));
        assert.equal(loaded.name, "New Name");
    });

    it("project rename rejects empty name", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        await rejectsErr(
            () => ctx.projects.rename(project.id, "   "),
            (err: unknown) =>
                err instanceof Error && err.message.includes("must not be empty"),
        );
    });

    it("project create rejects empty name", async () => {
        const ctx = getNovelMasterTestContext();
        await rejectsErr(
            () => ctx.projects.create("  "),
            (err: unknown) =>
                err instanceof Error && err.message.includes("must not be empty"),
        );
    });

    it("project create 落三级同构目录行：文件浏览器列 /projects 即可见，purge 后不残留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const projectPath = `/projects/${project.id}`;

        // 只建项目不建会话：列 /projects 就能看到它（目录行随创建事务建出，
        // 不再等首个会话的 SessionWorkspaceInit）
        const roots = unwrap(await ctx.projectVfs(project.id).ls("/projects"));
        assert.ok(
            roots.some((e) => e.path === projectPath && e.kind === "directory"),
            `列 /projects 应含新项目目录行: ${roots.map((e) => e.path).join(",")}`,
        );
        // 逐级可导航 + 项目层三子层齐（prd.md:83-95 三级同构：meta / workplace / sessions）
        const children = unwrap(await ctx.projectVfs(project.id).ls(projectPath));
        assert.deepEqual(
            children.filter((e) => e.kind === "directory").map((e) => e.path).sort(),
            [`${projectPath}/meta`, `${projectPath}/sessions`, `${projectPath}/workplace`],
        );

        // 删项目并 purge 后不残留（浏览器面 + 行面双断言；行面含根自身）
        await deleteAndPurge(project.id);
        const afterPurge = unwrap(await ctx.projectVfs(project.id).ls("/projects"));
        assert.ok(!afterPurge.some((e) => e.path === projectPath), "purge 后列 /projects 不应再含该项目");
        assert.equal(
            await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE path = ? OR path LIKE ?", [projectPath, `${projectPath}/%`]),
            0,
            "purge 后 VFS 项目子树（含根自身）无残留行",
        );
    });

    it("message delete removes row", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("hi")));
        unwrap(await ctx.messages.delete(m.id));
        const list = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(list.length, 0);
    });

    it("message truncateAfter(anchor) 删掉 anchor 之后的全部消息但保留 anchor", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const u1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("go")));
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.fromText("partial")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("tool_results")));

        unwrap(await messageManagerFor(ctx).truncateAfter(session.id, u1.id));
        const list = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(list.length, 1, "仅保留 anchor");
        assert.equal(list[0]!.id, u1.id);
    });

    it("message truncateAfter(null) 清空整个 session 的消息", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("a")));
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.fromText("b")));

        unwrap(await messageManagerFor(ctx).truncateAfter(session.id, null));
        const list = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(list.length, 0, "session 被清空");
    });

    it("message truncateAfter 同步清掉被删消息的 checkpoint 指针", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const u1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("go")));
        const a1 = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.fromText("partial")));

        const checkpointRepo = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));
        await checkpointRepo.insert({
            sessionId: session.id,
            messageId: a1.id,
            createdAtMs: Date.now(),
            record: { recordHash: "empty-tree", payload: "" },
        });
        assert.equal(await hasCheckpoint(checkpointRepo, session.id, a1.id), true);

        unwrap(await messageManagerFor(ctx).truncateAfter(session.id, u1.id));
        assert.equal(
            await hasCheckpoint(checkpointRepo, session.id, a1.id),
            false,
            "被删 assistant 的 checkpoint 指针应同步清掉",
        );
        const list = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(list.length, 1);
    });

    it("message updateContent replaces text", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("hi")));
        const updated = unwrap(await ctx.messages.updateContent(
            m.id,
            TextBlocks.fromText("edited"),
        ));
        assert.equal(firstTextBlock(updated.content), "edited");
        const loaded = unwrap(await ctx.messages.queryById(m.id));
        assert.equal(firstTextBlock(loaded.content), "edited");
    });

    it("message append preserves seq order", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("hi")));
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.fromText("hey")));
        const list = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(list.length, 2);
        assert.equal(list[0]!.seq, 1);
        assert.equal(list[1]!.seq, 2);
    });

    it("message tail/page ordering stays consistent with full list", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        for (let i = 1; i <= 8; i += 1) {
            unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText(`m${i}`)));
        }
        const all = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        // 旧 listBySessionTail / listBySessionPage 读口已并入条件查询：取「最靠近
        // 边界的 limit 条」用 descending + limit（调用方自行 reverse 回升序），翻页用
        // beforeSeq + descending + limit——升序 limit 取到的是最旧端，语义不同。
        const tail = [...unwrap(await ctx.messages.queryByParams({ sessionId: session.id, limit: 3, descending: true }))].reverse();
        assert.deepEqual(
            tail.map(m => firstTextBlock(m.content)),
            ["m6", "m7", "m8"],
        );
        const older = [...unwrap(await ctx.messages.queryByParams({ sessionId: session.id, limit: 3, beforeSeq: tail[0]!.seq, descending: true }))].reverse();
        assert.deepEqual(
            older.map(m => firstTextBlock(m.content)),
            ["m3", "m4", "m5"],
        );
        const oldest = [...unwrap(await ctx.messages.queryByParams({ sessionId: session.id, limit: 3, beforeSeq: older[0]!.seq, descending: true }))].reverse();
        const rebuilt = [...oldest, ...older, ...tail].map(m => m.id);
        assert.deepEqual(rebuilt, all.map(m => m.id));
    });

    it("message fork copies vfs and messages up to id", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const notePath = `${sessionWorkplaceRoot(project.id, session.id)}/note.md`;
        await svfs.write(notePath, "edited");
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));
        const m2 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("2")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("3")));

        const forked = unwrap(await ctx.messages.fork(session.id, m2.id));
        assert.equal(forked.title, "会话_分叉_1");
        const forkedMsgs = unwrap(await ctx.messages.queryByParams({ sessionId: forked.id }));
        assert.equal(forkedMsgs.length, 2);
        assert.equal(firstTextBlock(forkedMsgs[0]!.content), "1");
        assert.equal(firstTextBlock(forkedMsgs[1]!.content), "2");
        assert.equal(
            unwrap(await ctx.sessionVfs(project.id, forked.id).read(`${sessionWorkplaceRoot(project.id, forked.id)}/note.md`)).content,
            "edited",
        );
        assert.equal((unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))).length, 3);
    });

    it("message fork titles session as sourceName_分叉_n", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "新会话1"}));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));

        const first = unwrap(await ctx.messages.fork(session.id, m1.id));
        assert.equal(first.title, "新会话1_分叉_1");

        const second = unwrap(await ctx.messages.fork(session.id, m1.id));
        assert.equal(second.title, "新会话1_分叉_2");
    });

    it("message fork 继承源会话的 agent 配置", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));
        // 先设一个非默认配置（agentId + modelId 都改掉），再 fork 验证继承。
        // setSessionAgentConfig 已并入 updateByParams（agentConfig 整体覆盖）。
        unwrap(await ctx.sessions.updateByParams({ id: session.id, agentConfig: { agentId: "agent-fk-src", modelId: "model-fk-x" } }));

        const forked = unwrap(await ctx.messages.fork(session.id, m1.id));
        // getSessionAgentConfig 已并入 queryById：agentConfig 是会话行的解析字段。
        assert.deepEqual(
            unwrap(await ctx.sessions.queryById(forked.id))?.agentConfig,
            { agentId: "agent-fk-src", modelId: "model-fk-x" },
        );
    });

    it("message fork 源会话 agent 配置为 NULL 时不抛错且新会话保持 NULL", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));
        // service 层 updateByParams 的 agentConfig 传 null 视同未指定（无法置空），
        // 这里走 repo 层直接把源会话 agent_config_json 清成 NULL。
        const sessionRepo = new SessionRepository(new TdbcTemplate(ctx.conn));
        assert.equal(unwrap(await sessionRepo.updateById(session.id, { agentConfigJson: null, updatedAtMs: Date.now() })), true);
        assert.equal(unwrap(await sessionRepo.queryById(session.id))?.agentConfig ?? null, null);

        const forked = unwrap(await ctx.messages.fork(session.id, m1.id));
        // 断言走 repo 层读原始 JSON 列。
        assert.equal(unwrap(await sessionRepo.queryById(forked.id))?.agentConfig ?? null, null);
    });

    it("message fork then append on forked session does not affect source", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));
        const m2 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("2")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("3")));

        const forked = unwrap(await ctx.messages.fork(session.id, m2.id));
        unwrap(await ctx.messages.append(forked.id, "user", TextBlocks.fromText("fork-only")));

        const sourceMsgs = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(sourceMsgs.length, 3);
        assert.equal(firstTextBlock(sourceMsgs[2]!.content), "3");

        const forkedMsgs = unwrap(await ctx.messages.queryByParams({ sessionId: forked.id }));
        assert.equal(forkedMsgs.length, 3);
        assert.equal(firstTextBlock(forkedMsgs[0]!.content), "1");
        assert.equal(firstTextBlock(forkedMsgs[1]!.content), "2");
        assert.equal(firstTextBlock(forkedMsgs[2]!.content), "fork-only");
        assert.notEqual(forkedMsgs[0]!.id, m1.id);
    });

    it("session copy 异步复制：占位先行，后台搬运完成后内容与来源一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const notePath = `${sessionWorkplaceRoot(project.id, session.id)}/note.md`;
        await svfs.write(notePath, "body");
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("hi")));
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.fromText("hey")));

        const copy = unwrap(await ctx.sessions.copy(session.id));
        assert.equal(copy.copyStatus, "copying", "占位落库即 copying");
        assert.equal(copy.copySourceSessionId, session.id);
        // 「占位先无消息」的瞬时态不在这里断言：服务层 copy 在生产里自动触发后台搬运，
        // 瞬时态与后台链竞态。占位形态（目标无消息）由 T-C1 在管理器层确定性断言。

        await waitCopySettled(ctx, copy.id);
        const done = unwrap(await ctx.sessions.queryById(copy.id));
        assert.equal(done.copyStatus, null, "复制完成清复制态");
        const copyVfs = ctx.sessionVfs(project.id, copy.id);
        assert.equal(unwrap(await copyVfs.read(`${sessionWorkplaceRoot(project.id, copy.id)}/note.md`)).content, "body");
        const copyMsgs = unwrap(await ctx.messages.queryByParams({ sessionId: copy.id }));
        assert.equal(copyMsgs.length, 2);
        assert.equal(firstTextBlock(copyMsgs[0]!.content), "hi");
        assert.equal(firstTextBlock(copyMsgs[1]!.content), "hey");
        assert.notEqual(copyMsgs[0]!.id, (unwrap(await ctx.messages.queryByParams({ sessionId: session.id })))[0]!.id);

        await svfs.write(notePath, "mutated");
        assert.equal(unwrap(await copyVfs.read(`${sessionWorkplaceRoot(project.id, copy.id)}/note.md`)).content, "body");
    });

    // 项目删除方案 §4/§10：删除不再自动安排清理（触发点全撤），数据留到显式跑
    // purgeDeletedSoft（手动「数据清理」链）才真删。
    it("session/project delete 后数据仍在，显式跑清理后才没（不再自动安排清理）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const assistant = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.fromText("checkpoint")));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const checkpointRepo = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));

        unwrap(await ctx.sessions.deleteByParams({ ids: [session.id] }));
        assert.equal(await hasCheckpoint(checkpointRepo, session.id, assistant.id), true, "会话删除后数据仍在（不再自动安排清理）");
        await purgeSoftDeleted();
        assert.equal(await hasCheckpoint(checkpointRepo, session.id, assistant.id), false, "显式跑清理后 checkpoint 清掉");
        await assertNoSessionFsData(ctx.conn, session.id);

        // 项目删除同样：数据留到显式跑清理才级联清掉。
        // capture 空树不建点——先给会话写一个文件，锚点行才真实存在，「数据仍在」才有断言对象。
        const project2 = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session2 = unwrap(await ctx.sessions.create(project2.id));
        const msg2 = unwrap(await ctx.messages.append(session2.id, "assistant", TextBlocks.fromText("checkpoint")));
        await ctx.sessionVfs(project2.id, session2.id).write(`${sessionWorkplaceRoot(project2.id, session2.id)}/cp.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session2.id, project2.id, msg2.id));
        unwrap(await ctx.projects.deleteByIds([project2.id]));
        assert.equal(await hasCheckpoint(checkpointRepo, session2.id, msg2.id), true, "项目删除后数据仍在");
        await purgeSoftDeleted();
        assert.equal(await hasCheckpoint(checkpointRepo, session2.id, msg2.id), false, "显式跑清理后级联清掉 checkpoint");
    });

    it("session delete 标记后数据保留，purgeDeleted 清掉 checkpoint", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const assistant = unwrap(await ctx.messages.append(
            session.id,
            "assistant",
            TextBlocks.fromText("checkpoint"),
        ));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const checkpointRepo = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));
        assert.equal(
            await hasCheckpoint(checkpointRepo, session.id, assistant.id),
            true,
        );
        assert.ok(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [session.id]) > 0, "capture 落锚点行");

        unwrap(await ctx.sessions.deleteByParams({ ids: [session.id] }));
        assert.equal(
            await hasCheckpoint(checkpointRepo, session.id, assistant.id),
            true,
            "标记阶段不清数据",
        );
        await purgeSoftDeleted();
        assert.equal(
            await hasCheckpoint(checkpointRepo, session.id, assistant.id),
            false,
            "purge 后 checkpoint 清掉",
        );
        await assertNoSessionFsData(ctx.conn, session.id);
    });

    it("project delete purges message checkpoints for all sessions", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const s1 = unwrap(await ctx.sessions.create(project.id));
        const s2 = unwrap(await ctx.sessions.create(project.id));
        for (const session of [s1, s2]) {
            const assistant = unwrap(await ctx.messages.append(
                session.id,
                "assistant",
                TextBlocks.fromText("checkpoint"),
            ));
            await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
            unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        }

        await deleteAndPurge(project.id);
        await assertNoSessionFsData(ctx.conn, s1.id);
        await assertNoSessionFsData(ctx.conn, s2.id);
    });

    it("session rename updates title", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "旧名"}));
        // rename 已并入 updateByParams（title 给了就改）。
        const renamed = unwrap(await ctx.sessions.updateByParams({ id: session.id, title: "新名" }));
        assert.equal(renamed.title, "新名");
        const loaded = unwrap(await ctx.sessions.queryById(session.id));
        assert.equal(loaded.title, "新名");
    });

    it("project copy copies template only", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        await ctx.projectVfs(project.id).write(`${projectWorkplaceRoot(project.id)}/foo.md`, "FOO");
        unwrap(await ctx.sessions.create(project.id));

        const copy = unwrap(await ctx.projects.copy(project.id));
        assert.equal(
            unwrap(await ctx.projectVfs(copy.id).read(`${projectWorkplaceRoot(copy.id)}/foo.md`)).content,
            "FOO",
        );
        assert.equal((unwrap(await ctx.sessions.queryByParams({ projectId: copy.id }))).length, 0);
        // 副本同样当场可见：目录行随复制事务建出（含空项目复制场景）
        const copiedRoots = unwrap(await ctx.projectVfs(copy.id).ls("/projects"));
        assert.ok(
            copiedRoots.some((e) => e.path === `/projects/${copy.id}` && e.kind === "directory"),
            `列 /projects 应含副本项目目录行: ${copiedRoots.map((e) => e.path).join(",")}`,
        );
    });

    it("project copy 带走 agent_config_json（带走且独立：改副本不动源）", async () => {
        const ctx = getNovelMasterTestContext();
        const projects = new SqliteProjectRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        // 非规范化 JSON（键间空格）：深拷贝链 parse+stringify 重序列化，副本存的不再是原串。
        const sourceJson = `{"mode":"follow", "definition":{"schemaVersion":1,"name":"项目专属","prompts":{"persist":{},"dynamic":{}}}}`;
        unwrap(await projects.updateById(project.id, { agentConfigJson: sourceJson, updatedAtMs: Date.now() }));

        const copy = unwrap(await ctx.projects.copy(project.id));

        // 模型上不带原始 JSON 列，直查 chat_project.agent_config_json。
        const readAgentConfigJson = async (id: string): Promise<string | null> => String((await ctx.conn.query<{ agent_config_json: string | null }>("SELECT agent_config_json FROM chat_project WHERE id = ?", [id]))[0]!.agent_config_json);
        const copiedJson = await readAgentConfigJson(copy.id);
        assert.ok(copiedJson != null, "副本应带走源项目的 agent_config_json");
        assert.deepEqual(JSON.parse(copiedJson), JSON.parse(sourceJson), "副本配置与源等价");
        // 副本配置独立：改副本的 agent config 不影响源项目
        unwrap(await projects.updateById(copy.id, { agentConfigJson: JSON.stringify({ mode: "follow" }), updatedAtMs: Date.now() }));
        assert.equal(await readAgentConfigJson(project.id), sourceJson);
    });
});

async function countRows(conn: TdbcConnection, sql: string, parameters: readonly unknown[]): Promise<number> {
    const rows = await conn.query<{ n: number }>(sql, parameters);
    return Number(rows[0]!.n);
}

function runState(sessionId: string, projectId: string, status: "starting" | "running" | "settled") {
    return { sessionId, projectId, runId: `run-${sessionId}`, status, startedAtMs: 1, textChars: 0, thinkingChars: 0, completionTokens: 0, tokenSource: "heuristic" as const, partialText: null, partialThinking: null, pendingChildrenJson: null, updatedAtMs: 1 };
}

/** 造一个「各域都有数据」的项目：模板 + meta 文件、会话消息、检查点、会话文件、会话 kkv、run_state。 */
async function seedFullProject(ctx: ReturnType<typeof getNovelMasterTestContext>, suffix: string): Promise<{ project: { id: string; name: string }; session: { id: string } }> {
    const project = unwrap(await ctx.projects.create(`P-SD-${suffix}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    await ctx.projectVfs(project.id).write(`${projectWorkplaceRoot(project.id)}/tpl.md`, "T");
    await ctx.projectVfs(project.id).write(`/projects/${project.id}/meta/skill.md`, "S");
    const assistant = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.fromText("hello")));
    await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
    await ctx.sessionKkv.set(session.id, "test", "k", "v");
    await freshCore(ctx.conn).get("sessionRunStateService").upsert(runState(session.id, project.id, "settled"));
    // 技能负清单域已随技能注册表退役移除（fe457ec38 删注册表、skill-register-drop-v1 drop 表，
    // 技能状态改写 SKILL.md front matter），不再有种技能行的步骤。
    // 规则行以 dir_path / path（绝对路径）为主键——目录规则落在两级 workplace 根上。
    // 规则是条目元信息（vfs_entry.rule_json），随上面的文件写入落在条目行上。
    return { project, session };
}

/** 逐域断言该项目清理后无残留；`sessionIds` 是它名下全部会话（含子会话）。 */
async function assertProjectPurged(ctx: ReturnType<typeof getNovelMasterTestContext>, projectId: string, sessionIds: readonly string[]): Promise<void> {
    const conn = ctx.conn;
    const placeholders = sessionIds.map(() => "?").join(", ");
    assert.equal(await conn.query("SELECT id FROM chat_project WHERE id = ?", [projectId]).then((r) => r.length), 0, "项目行");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM chat_session WHERE project_id = ?", [projectId]), 0, "会话行");
    assert.equal(await countRows(conn, `SELECT COUNT(*) AS n FROM chat_message WHERE session_id IN (${placeholders})`, sessionIds), 0, "消息");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id IN (" + placeholders + ")", sessionIds), 0, "检查点");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_file_cache_entry WHERE session_id IN (" + placeholders + ")", sessionIds), 0, "文件缓存引用");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_kkv_entry WHERE session_id IN (" + placeholders + ")", sessionIds), 0, "会话 kkv");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE path LIKE ?", [`/projects/${projectId}/%`]), 0, "VFS 项目子树（workplace/meta/sessions）的 entry");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_run_state WHERE project_id = ?", [projectId]), 0, "run_state");
    // 技能注册表行断言已退役：skill_register 表随 skill-register-drop-v1 迁移 drop
    // （fe457ec38 移除技能注册表，状态改写 SKILL.md front matter），purge 无表可清。
    // 条目规则是 vfs_entry 行上的元信息，随上面「VFS 项目子树的 entry」一并清掉。
}

describe("project soft delete", () => {
    it("T-C1: 删除只标记——list/get/rename 立刻看不到，数据到 purgeDeleted 才清", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedFullProject(ctx, testIsolationSuffix());

        unwrap(await ctx.projects.deleteByIds([project.id]));

        assert.equal(unwrap(await ctx.projects.list()).some((p) => p.id === project.id), false);
        assert.equal(unwrapErr(await ctx.projects.getById(project.id)).key, "CHAT_NOT_FOUND");
        assert.equal(unwrapErr(await ctx.projects.rename(project.id, "x")).key, "CHAT_NOT_FOUND");
        // 标记与清理之间：会话行与其数据都还在，等后台清理。
        assert.equal((unwrap(await ctx.sessions.queryByParams({ projectId: project.id }))).length, 1);
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id]), 1);

        await purgeSoftDeleted();
        await assertProjectPurged(ctx, project.id, [session.id]);
        // 复跑幂等：没有待清理项目时无活可干。
        await purgeSoftDeleted();
    });

    it("T-C1: 批量里含已标记或不存在的 id 时整体回滚，另一个项目原样保留", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const a = unwrap(await ctx.projects.create(`A-${suffix}`));
        const b = unwrap(await ctx.projects.create(`B-${suffix}`));
        const sessionB = unwrap(await ctx.sessions.create(b.id));
        unwrap(await ctx.messages.append(sessionB.id, "assistant", TextBlocks.fromText("keep")));

        unwrap(await ctx.projects.deleteByIds([a.id]));
        const stale = unwrapErr(await ctx.projects.deleteByIds([b.id, a.id]));
        assert.equal(stale.key, "CHAT_NOT_FOUND");
        assert.equal(unwrapErr(await ctx.projects.deleteByIds([b.id, "no-such-project"])).key, "CHAT_NOT_FOUND");

        assert.deepEqual(unwrap(await ctx.projects.getById(b.id)).name, `B-${suffix}`);
        assert.equal(unwrap(await ctx.projects.list()).some((p) => p.id === b.id), true);
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [sessionB.id]), 1);
        await purgeSoftDeleted();
        assert.equal(unwrap(await ctx.projects.getById(b.id)).name, `B-${suffix}`, "purgeDeleted 不碰未标记的项目");
    });

    it("T-C1: 有会话 starting/running 时返回 PROJECT_BUSY，项目与运行状态都不变", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedFullProject(ctx, testIsolationSuffix());
        const runStates = freshCore(ctx.conn).get("sessionRunStateService");
        await runStates.upsert(runState(session.id, project.id, "running"));

        const busy = unwrapErr(await ctx.projects.deleteByIds([project.id]));
        assert.equal(busy.key, "PROJECT_BUSY");
        assert.ok((await ctx.projects.getById(project.id)).ok);
        assert.equal(unwrap(await ctx.projects.list()).some((p) => p.id === project.id), true);
        assert.notEqual(unwrap(await new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn)).get(session.id)), null, "运行状态行未被删");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id]), 1);

        await runStates.upsert(runState(session.id, project.id, "starting"));
        assert.equal(unwrapErr(await ctx.projects.deleteByIds([project.id])).key, "PROJECT_BUSY");

        await runStates.upsert(runState(session.id, project.id, "settled"));
        unwrap(await ctx.projects.deleteByIds([project.id]));
        assert.equal(unwrap(await new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn)).get(session.id)), null, "标记时删掉 run_state 行，避免重启水合出幽灵单元");
        await purgeSoftDeleted();
    });

    it("T-C1: 删除提交成功后才发 EVENT_PROJECT_DELETE，负载含项目与全部会话（含子会话）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`Evt-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id));
        unwrap(await ctx.messages.append(parent.id, "user", TextBlocks.fromText("hi")));

        const eventBus = getInternalRow("eventBus");
        const published: { payload: ProjectDeletePayload; markedAtFire: boolean }[] = [];
        const subscription = eventBus.subscribe(EVENT_PROJECT_DELETE, (payload) => {
            // 读查询在事件发布时点发起（与写事务共用连接互斥锁）：发布若被挪到事务开始
            // 之前，这条读先于事务拿到未标记的行，markedAtFire 为 false；提交后才发则必为 true。
            void ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_project WHERE id = ?", [payload.projectIds[0]!]).then((rows) => {
                published.push({ payload, markedAtFire: rows[0] != null && rows[0]!.deleted_at_ms != null });
            });
        });
        try {
            unwrap(await ctx.projects.deleteByIds([project.id]));
        } finally {
            subscription.unsubscribe();
        }
        // 订阅里的异步读要落账后再断言。
        await new Promise((resolve) => setTimeout(resolve, 50));

        assert.equal(published.length, 1, "删除成功恰好发一条事件");
        assert.deepEqual([...published[0]!.payload.projectIds], [project.id]);
        assert.deepEqual([...published[0]!.payload.sessionIds].sort(), [parent.id, child.id].sort(), "负载含项目下全部会话（含子会话）");
        assert.ok(published[0]!.markedAtFire, "事件发出时软删标记已提交（提交后才发）");
    });

    it("T-C1: 删除事务失败（PROJECT_BUSY）不发 EVENT_PROJECT_DELETE", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`EvtBusy-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await freshCore(ctx.conn).get("sessionRunStateService").upsert(runState(session.id, project.id, "running"));

        const eventBus = getInternalRow("eventBus");
        const published: ProjectDeletePayload[] = [];
        const subscription = eventBus.subscribe(EVENT_PROJECT_DELETE, (payload) => { published.push(payload); });
        try {
            assert.equal(unwrapErr(await ctx.projects.deleteByIds([project.id])).key, "PROJECT_BUSY");
            assert.equal(published.length, 0, "事务失败不发事件");
        } finally {
            subscription.unsubscribe();
        }
    });

    // T-C2 的 purgeDeleted 行为锁（计数 / 打断续清 / 单飞 / 中途新标记 / 末尾复查）
    // 已随 purgeDeleted 端口收编进 maintenance 的清理体退役（项目删除方案 §4 再退役为
    // 显式跑的 purgeDeletedSoft）——同语义由 test/maintenance/purge-deleted.test.ts
    // （失败续清 / 返回计数）与 maintenance-registry.test.ts（in-flight 去重）承接。

    it("T-C3: 连续复制两次得到「原名_1」与「原名_2」，源项目与当前项目指针不变", async () => {
        const ctx = getNovelMasterTestContext();
        const source = unwrap(await ctx.projects.create(`Dedupe-${testIsolationSuffix()}`));
        unwrap(await ctx.state.setCurrentProjectId(source.id));
        const before = unwrap(await ctx.projects.list());

        const first = unwrap(await ctx.projects.copy(source.id));
        const second = unwrap(await ctx.projects.copy(source.id));

        assert.equal(first.name, `${source.name}_1`);
        assert.equal(second.name, `${source.name}_2`);
        assert.notEqual(first.id, source.id);
        assert.equal(unwrap(await ctx.projects.getById(source.id)).name, source.name);
        assert.deepEqual(unwrap(await ctx.projects.list()).find((p) => p.id === source.id), before.find((p) => p.id === source.id));
        assert.equal(unwrap(await ctx.state.getCurrentProjectId()), source.id);
    });

    it("T-C3: 复制在途再复制返回 PROJECT_BUSY_COPYING；复制事务失败后锁解除", async () => {
        const ctx = getNovelMasterTestContext();
        const source = unwrap(await ctx.projects.create(`Busy-${testIsolationSuffix()}`));

        // 放慢复制事务：第一份复制占住 copyingIds 期间，第二份撞防重锁。
        const slow = freshCore(delayedTransaction(ctx.conn, 80));
        const inFlight = slow.get("projectService").copy(source.id);
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.equal(unwrapErr(await slow.get("projectService").copy(source.id)).key, "PROJECT_BUSY_COPYING");
        assert.ok((await inFlight).ok, "在途复制正常完成");
        assert.equal(unwrap(await slow.get("projectService").copy(source.id)).name, `${source.name}_2`, "成功后锁解除，下一次复制走通");

        // 失败后锁解除：复制事务注入失败整体回滚，同一管理器实例的下一次复制仍走通。
        const failing = freshCore(interruptAtTransaction(ctx.conn, 1));
        const failed = await failing.get("projectService").copy(source.id);
        assert.equal(failed.ok, false);
        assert.equal(failed.ok ? "" : failed.error.key, "INFRA_UNEXPECTED_ERROR", "注入的基础设施失败经 execute 收口");
        assert.equal(unwrap(await failing.get("projectService").copy(source.id)).name, `${source.name}_3`, "失败后锁解除，同一管理器实例的下一次复制走通");
        // 收尾把登记表绑回真连接（同文件后续用例不再踩在注入包装上）。
        freshCore(ctx.conn);
    });

    it("T-C3: queryByParams(parentSessionId) 只返回直接子会话，父会话不存在时回空数组", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`Sub-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id));
        const grandchild = unwrap(await sessionManagerFor(ctx).createSubSession(child.id, project.id));

        assert.deepEqual(unwrap(await ctx.sessions.queryByParams({ parentSessionId: parent.id })).map((s) => s.id), [child.id]);
        assert.deepEqual(unwrap(await ctx.sessions.queryByParams({ parentSessionId: child.id })).map((s) => s.id), [grandchild.id]);
        assert.deepEqual(unwrap(await ctx.sessions.queryByParams({ parentSessionId: grandchild.id })), []);
        // queryByParams 不校验父会话存在性：不存在回空数组（旧 listByParentSession 会抛 CHAT_NOT_FOUND）。
        assert.deepEqual(unwrap(await ctx.sessions.queryByParams({ parentSessionId: "no-such-session" })), []);
    });
});

/** 包一层连接：第 `transactionNo` 个事务一开始就失败（模拟清理中途被杀）。 */
function interruptAtTransaction(conn: TdbcConnection, transactionNo: number): TdbcConnection {
    const injector = createFailureInjector({ failAt: transactionNo });
    let seen = 0;
    return {
        execute: (sql, parameters) => conn.execute(sql, parameters),
        query: <T extends Row = Row>(sql: string, parameters?: readonly unknown[]) => conn.query<T>(sql, parameters),
        batch: (sql, parametersList) => conn.batch(sql, parametersList),
        transaction: <T>(fn: (tx: TdbcConnection) => Promise<T>) => {
            seen += 1;
            const step = injector.step(`tx-${seen}`);
            return conn.transaction(async (tx) => {
                await step.execute();
                return fn(tx);
            });
        },
        close: () => conn.close(),
    };
}

/** 包一层连接：每个事务开始前先等 delayMs（拉长复制事务，制造 copyingIds 在途窗口）。 */
function delayedTransaction(conn: TdbcConnection, delayMs: number): TdbcConnection {
    return {
        execute: (sql, parameters) => conn.execute(sql, parameters),
        query: <T extends Row = Row>(sql: string, parameters?: readonly unknown[]) => conn.query<T>(sql, parameters),
        batch: (sql, parametersList) => conn.batch(sql, parametersList),
        transaction: <T>(fn: (tx: TdbcConnection) => Promise<T>) => conn.transaction(async (tx) => {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            return fn(tx);
        }),
        close: () => conn.close(),
    };
}

describe("session soft delete / async copy", () => {
    /** 造一个「各域都有数据」的会话（复用项目夹具的域清单，但不删项目）。 */
    async function seedSessionWithData(ctx: ReturnType<typeof getNovelMasterTestContext>, suffix: string): Promise<{ project: { id: string }; session: { id: string } }> {
        const project = unwrap(await ctx.projects.create(`P-SSD-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const assistant = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.fromText("hello")));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        await ctx.sessionKkv.set(session.id, "test", "k", "v");
        await freshCore(ctx.conn).get("sessionRunStateService").upsert(runState(session.id, project.id, "settled"));
        return { project, session };
    }

    /** 逐域断言该会话清理后无残留。 */
    async function assertSessionPurged(ctx: ReturnType<typeof getNovelMasterTestContext>, projectId: string, sessionId: string): Promise<void> {
        const conn = ctx.conn;
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM chat_session WHERE id = ?", [sessionId]), 0, "会话行");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [sessionId]), 0, "消息");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [sessionId]), 0, "检查点");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_file_cache_entry WHERE session_id = ?", [sessionId]), 0, "文件缓存引用");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_kkv_entry WHERE session_id = ?", [sessionId]), 0, "会话 kkv");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE path LIKE ?", [`/projects/${projectId}/sessions/${sessionId}/%`]), 0, "VFS 会话子树的 entry");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_run_state WHERE session_id = ?", [sessionId]), 0, "run_state");
        // 条目规则是 vfs_entry 行上的元信息，随上面「VFS 会话子树的 entry」一并清掉。
    }

    it("T-S1: session delete([id]) 只标记——listByProject/get 立刻看不到，行与数据等 purgeDeleted", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedSessionWithData(ctx, testIsolationSuffix());

        unwrap(await ctx.sessions.deleteByParams({ ids: [session.id] }));

        assert.equal((unwrap(await ctx.sessions.queryByParams({ projectId: project.id }))).some((s) => s.id === session.id), false);
        // queryById 现行语义：已标记删除 / 不存在的行回 null（Result.ok(null)），不再报错。
        assert.equal(unwrap(await ctx.sessions.queryById(session.id)), null);
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
        assert.equal(rows.length, 1, "行仍在");
        assert.notEqual(rows[0]!.deleted_at_ms, null, "deleted_at_ms 已标记");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id]), 1, "消息数据等后台清理");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM session_run_state WHERE session_id = ?", [session.id]), 0, "标记时同步删 run_state 行");

        await purgeSoftDeleted();
        await assertSessionPurged(ctx, project.id, session.id);
    });

    it("T-S2: 树内有 starting/running run_state 时 delete 返回 SESSION_BUSY（带忙碌会话 id）且未标记", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(session.id, project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("keep")));
        const runStates = freshCore(ctx.conn).get("sessionRunStateService");
        await runStates.upsert(runState(session.id, project.id, "running"));

        const busy = unwrapErr(await ctx.sessions.deleteByParams({ ids: [session.id] }));
        assert.equal(busy.key, "SESSION_BUSY");
        assert.equal((busy.details as { id: string }).id, session.id, "params 带第一个忙碌的会话 id");
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
        assert.equal(rows[0]!.deleted_at_ms, null, "未标记");
        assert.notEqual(unwrap(await new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn)).get(session.id)), null, "运行状态行未被删");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id]), 1, "消息未动");

        await runStates.upsert(runState(session.id, project.id, "starting"));
        assert.equal(unwrapErr(await ctx.sessions.deleteByParams({ ids: [session.id] })).key, "SESSION_BUSY");

        // 父会话已 settled、子会话 starting：整树守卫仍拦，忙碌 id 指向子会话。
        await runStates.upsert(runState(session.id, project.id, "settled"));
        await runStates.upsert(runState(child.id, project.id, "starting"));
        const childBusy = unwrapErr(await ctx.sessions.deleteByParams({ ids: [session.id] }));
        assert.equal(childBusy.key, "SESSION_BUSY");
        assert.equal((childBusy.details as { id: string }).id, child.id);

        await runStates.upsert(runState(child.id, project.id, "settled"));
        unwrap(await ctx.sessions.deleteByParams({ ids: [session.id] }));
        await purgeSoftDeleted();
    });

    it("T-S3: delete([a, busyB, c]) 整批失败，a/c 均未标记", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const a = unwrap(await ctx.sessions.create(project.id, {title: "A"}));
        const b = unwrap(await ctx.sessions.create(project.id, {title: "B"}));
        const c = unwrap(await ctx.sessions.create(project.id, {title: "C"}));
        await freshCore(ctx.conn).get("sessionRunStateService").upsert(runState(b.id, project.id, "running"));

        assert.equal(unwrapErr(await ctx.sessions.deleteByParams({ ids: [a.id, b.id, c.id] })).key, "SESSION_BUSY");
        for (const session of [a, b, c]) {
            const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
            assert.equal(rows[0]!.deleted_at_ms, null, `${session.title ?? session.id} 未标记`);
        }
    });

    it("T-S4: 删除带子会话的父会话，子孙行全部被标记；listByParentSession 不再返回", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, {title: "parent"}));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id));
        const grandchild = unwrap(await sessionManagerFor(ctx).createSubSession(child.id, project.id));

        unwrap(await ctx.sessions.deleteByParams({ ids: [parent.id] }));

        for (const session of [parent, child, grandchild]) {
            const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
            assert.equal(rows.length, 1);
            assert.notEqual(rows[0]!.deleted_at_ms, null, "子孙行全部被标记");
        }
        assert.deepEqual(unwrap(await ctx.sessions.queryByParams({ parentSessionId: parent.id })).map((s) => s.id), []);
        assert.equal((unwrap(await ctx.sessions.queryByParams({ projectId: project.id }))).some((s) => s.id === parent.id), false);

        await purgeSoftDeleted();
        await assertSessionPurged(ctx, project.id, parent.id);
        await assertSessionPurged(ctx, project.id, child.id);
        await assertSessionPurged(ctx, project.id, grandchild.id);
    });

    // T-S5 / T-S9 / T-S6 / T-S7 的 purgeDeleted 行为锁（各域无残留计数 / 持续抛错
    // 返回 err / 中途新标记 / 单飞 / 项目连带清已软删会话的计数）已随 purgeDeleted
    // 端口收编进 maintenance 的清理体退役（项目删除方案 §4 再退役为显式跑的
    // purgeDeletedSoft）——同语义由 test/maintenance/purge-deleted.test.ts
    // （失败续清 / 清理体全貌 / 返回计数）承接。

    it("T-A1: append 后所属会话 updatedAtMs 前进（普通分支与带用量分支各一次）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        // 把活动时间拨回固定旧值再断言前进——依赖 Date.now() 的毫秒差会让断言空转。
        await ctx.conn.execute("UPDATE chat_session SET updated_at_ms = 1000 WHERE id = ?", [session.id]);
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("plain")));
        assert.ok((unwrap(await ctx.sessions.queryById(session.id))).updatedAtMs > 1000, "普通分支触碰活动时间");

        await ctx.conn.execute("UPDATE chat_session SET updated_at_ms = 1000 WHERE id = ?", [session.id]);
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.fromText("with usage"), { usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } }));
        assert.ok((unwrap(await ctx.sessions.queryById(session.id))).updatedAtMs > 1000, "带用量分支触碰活动时间");
    });

    it("T-A1: 对子会话追加时父会话活动时间不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id));
        await ctx.conn.execute("UPDATE chat_session SET updated_at_ms = 1000 WHERE id = ?", [parent.id]);
        await ctx.conn.execute("UPDATE chat_session SET updated_at_ms = 1000 WHERE id = ?", [child.id]);

        unwrap(await ctx.messages.append(child.id, "user", TextBlocks.fromText("to child")));

        assert.equal((unwrap(await ctx.sessions.queryById(parent.id))).updatedAtMs, 1000, "子会话消息不冒泡到父会话");
        assert.ok((unwrap(await ctx.sessions.queryById(child.id))).updatedAtMs > 1000);
    });

    it("T-A1: fork 标题编号不受「已标记未 purge」会话影响", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "编号源"}));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));
        const deleted = unwrap(await ctx.sessions.create(project.id, {title: "编号源_分叉_7"}));
        unwrap(await ctx.sessions.deleteByParams({ ids: [deleted.id] }));

        const forked = unwrap(await ctx.messages.fork(session.id, m1.id));

        assert.equal(forked.title, "编号源_分叉_1", "已删行不参与编号");
        await purgeSoftDeleted();
    });

    it("T-C1: copy 返回 copying 占位——目标无消息、listByProject 含它、行记来源与边界", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("a")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("b")));

        // 管理器层落占位：服务层 copy 在生产里自动触发后台搬运，「目标无消息」的瞬时态
        // 与后台链竞态；manager.copy 只落占位不触发搬运，瞬时态可确定性断言。
        const copy = unwrap(await sessionManagerFor(ctx).copy(session.id));

        assert.equal(copy.copyStatus, "copying");
        assert.equal(copy.copySourceSessionId, session.id);
        assert.equal(copy.copySourceSeq, 2, "边界 = 来源当前 MAX(seq)");
        assert.equal((unwrap(await ctx.messages.queryByParams({ sessionId: copy.id }))).length, 0, "目标无消息");
        assert.equal((unwrap(await ctx.sessions.queryByParams({ projectId: project.id }))).some((s) => s.id === copy.id), true, "占位出现在列表里");
    });

    it("T-C2: 后台搬运后占位转正——消息数/边界一致、checkpoint 按文件有无、VFS 前缀与 workplace scope 存在", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        // 来源 A：带 VFS 文件；来源 B：无文件。
        const withFile = unwrap(await ctx.projects.create(`P-CPF-${suffix}`));
        const srcA = unwrap(await ctx.sessions.create(withFile.id, {title: "srcA"}));
        await ctx.sessionVfs(withFile.id, srcA.id).write(`${sessionWorkplaceRoot(withFile.id, srcA.id)}/cp.md`, "v1");
        // 来源文件带一条非默认的条目规则（规则是条目元信息，应随树复制到副本）。
        const srcFile = `${sessionWorkplaceRoot(withFile.id, srcA.id)}/cp.md`;
        unwrap(await freshCore(ctx.conn).get("vfsMetaService").update(srcFile, { kind: "file", inclusionMode: "hide" }));
        for (const text of ["1", "2", "3"]) {
            unwrap(await ctx.messages.append(srcA.id, "user", TextBlocks.fromText(text)));
        }
        const noFile = unwrap(await ctx.projects.create(`P-CNF-${suffix}`));
        const srcB = unwrap(await ctx.sessions.create(noFile.id, {title: "srcB"}));
        unwrap(await ctx.messages.append(srcB.id, "user", TextBlocks.fromText("only")));

        const copyA = unwrap(await ctx.sessions.copy(srcA.id));
        const copyB = unwrap(await ctx.sessions.copy(srcB.id));
        await waitCopySettled(ctx, copyA.id);
        await waitCopySettled(ctx, copyB.id);

        assert.equal((unwrap(await ctx.sessions.queryById(copyA.id))).copyStatus, null);
        assert.equal((unwrap(await ctx.sessions.queryById(copyB.id))).copyStatus, null);
        const msgsA = unwrap(await ctx.messages.queryByParams({ sessionId: copyA.id }));
        assert.equal(msgsA.length, 3, "消息数 = 来源 seq <= 边界的条数");
        assert.deepEqual(msgsA.map((m) => m.seq), [1, 2, 3], "保留来源 seq");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [copyA.id]), 3, "有文件时每条消息都有 checkpoint");
        assert.ok(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE path LIKE ?", [`/projects/${withFile.id}/sessions/${copyA.id}/%`]) > 0, "VFS 前缀复制");
        const copiedEntry = unwrap(await ctx.sessionVfs(withFile.id, copyA.id).ls(sessionWorkplaceRoot(withFile.id, copyA.id))).find((e) => e.path === `${sessionWorkplaceRoot(withFile.id, copyA.id)}/cp.md`)!;
        assert.equal(copiedEntry.rule.kind === "file" ? copiedEntry.rule.inclusionMode : null, "hide", "条目规则随树复制到副本");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [copyB.id]), 0, "无文件时 checkpoint 恒为 0");
        const msgsB = unwrap(await ctx.messages.queryByParams({ sessionId: copyB.id }));
        assert.equal(msgsB.length, 1);
        assert.equal(firstTextBlock(msgsB[0]!.content), "only");
    });

    it("T-C3: copy 后来源追加的新消息不进占位", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("2")));

        const copy = unwrap(await ctx.sessions.copy(session.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("3-late")));
        // 边界 copySourceSeq 在 copy 时已同步落库（=2），后台搬运按 toSeq=2 读，「3-late」不会带走。
        await waitCopySettled(ctx, copy.id);

        const msgs = unwrap(await ctx.messages.queryByParams({ sessionId: copy.id }));
        assert.equal(msgs.length, 2, "边界之后的新消息不带走");
        assert.equal(firstTextBlock(msgs[1]!.content), "2");
    });

    it("T-C4: copy 后删除来源并 purge，run 取消占位（标记删除、无残留数据）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.sessionVfs(project.id, session.id).write("/cp.md", "v1");
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));

        // 管理器层落占位（不触发自动搬运），确定性构造「来源先删并 purge、搬运后到」的时序。
        const copy = unwrap(await sessionManagerFor(ctx).copy(session.id));
        unwrap(await ctx.sessions.deleteByParams({ ids: [session.id] }));
        await purgeSoftDeleted();

        unwrap(await getInternalRow("sessionCopyOps").run(copy.id));
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [copy.id]);
        assert.equal(rows.length, 1, "占位行仍在（标记删除，等下一轮 purge）");
        assert.notEqual(rows[0]!.deleted_at_ms, null, "占位被标记删除");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [copy.id]), 0, "无残留消息");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE path LIKE ?", [`/projects/${project.id}/sessions/${copy.id}/%`]), 0, "无残留 VFS");
        await purgeSoftDeleted();
        await assertSessionPurged(ctx, project.id, copy.id);
    });

    it("T-C5: 第 2 批抛错 → 占位 failed；run 不自动重试 failed；failed 占位可删可清", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        // 250 条 > 一批 200：直插保证第 2 批存在（append 250 次太慢）。
        const bulk: NovelMasterChatMessage[] = Array.from({ length: 250 }, (_, i) => ({
            id: `bulk-${testIsolationSuffix()}-${i}`,
            sessionId: session.id,
            seq: i + 1,
            role: "user",
            content: TextBlocks.fromText(`m${i}`),
            provider: null,
            modelName: null,
            providerId: null,
            raw: null,
            createdAtMs: 1,
            hidden: false,
        }));
        await new MessageRepository(new TdbcTemplate(ctx.conn)).insertBatch(bulk);
        // 管理器层落占位（不触发自动搬运），才能用 wrapper 连接在指定批注入失败。
        const copy = unwrap(await sessionManagerFor(ctx).copy(session.id));

        // run 的事务序：清残留(1) → prepare(2) → 批1(3) → 批2(4)。批 2 注入失败。
        const wrapper = interruptAtTransaction(ctx.conn, 4);
        const core = freshCore(wrapper);
        assert.equal((await core.get("sessionCopyOps").run(copy.id)).ok, false, "批 2 失败整体返回 err");
        assert.equal((unwrap(await ctx.sessions.queryById(copy.id))).copyStatus, "failed", "占位标 failed");

        assert.equal((await getInternalRow("sessionCopyOps").run(copy.id)).ok, true, "failed 不自动重试（run 对非 copying 是空操作）");
        assert.equal((unwrap(await ctx.sessions.queryById(copy.id))).copyStatus, "failed");

        unwrap(await ctx.sessions.deleteByParams({ ids: [copy.id] }));
        assert.notEqual(await ctx.conn.query("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [copy.id]).then((r) => r[0]!.deleted_at_ms), null);
        await purgeSoftDeleted();
        await assertSessionPurged(ctx, project.id, copy.id);
    });

    it("T-C9: 来源项目被标记删除并 purge（占位被连带硬删）后 run 不抛错、无孤儿行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));

        // 管理器层落占位（不触发自动搬运），确定性构造「项目先 purge、搬运后到」的时序。
        const copy = unwrap(await sessionManagerFor(ctx).copy(session.id));
        unwrap(await ctx.projects.deleteByIds([project.id]));
        await purgeSoftDeleted();
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_session WHERE id = ?", [copy.id]), 0, "项目 purge 连带硬删占位行");

        // 占位行已被 purge 硬删：run 对不存在的占位是空操作，不抛错。
        assert.equal((await getInternalRow("sessionCopyOps").run(copy.id)).ok, true, "不抛错");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id IN (?, ?)", [session.id, copy.id]), 0, "不留指向已消失会话的消息");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE (path LIKE ? OR path LIKE ?)", [`/projects/${project.id}/sessions/${session.id}/%`, `/projects/${project.id}/sessions/${copy.id}/%`]), 0, "不留孤儿 VFS 行");
    });

    it("T-C6: 中断残留（半批消息）被清后重做：run 清残留全量重搬，无重复消息", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        for (const text of ["1", "2", "3"]) {
            unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText(text)));
        }
        // 管理器层落占位（不触发自动搬运），直构「中断残留」：手工插半批消息。
        // 现行 run 无断点续做——步骤 2 的 purgeSessionData 会全量清残留后重搬
        // （VFS 树与版本头由 run 自己准备，不再手工搭）。
        const copy = unwrap(await sessionManagerFor(ctx).copy(session.id));
        const all = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        await new MessageRepository(new TdbcTemplate(ctx.conn)).insertBatch(all.slice(0, 2).map((m) => ({ ...m, id: `half-${m.seq}`, sessionId: copy.id })));
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [copy.id]), 2, "前置：中断态已有半批消息");

        unwrap(await getInternalRow("sessionCopyOps").run(copy.id));

        assert.equal((unwrap(await ctx.sessions.queryById(copy.id))).copyStatus, null);
        const msgs = unwrap(await ctx.messages.queryByParams({ sessionId: copy.id }));
        assert.deepEqual(msgs.map((m) => m.seq), [1, 2, 3], "与 T-C2 一致：3 条消息");
        assert.equal(new Set(msgs.map((m) => m.seq)).size, 3, "无重复 seq");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [copy.id]), 3, "checkpoint 与消息数一致（来源有文件）");
    });

    it("T-C8: 对 copying 的会话再次 copy 返回 SESSION_COPYING", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));
        // 管理器层落占位：服务层 copy 会自动触发后台搬运，再 copy 时可能已完成
        // （copyStatus 已清），拦截就不确定了。
        const copying = unwrap(await sessionManagerFor(ctx).copy(session.id));
        assert.equal(unwrapErr(await ctx.sessions.copy(copying.id)).key, "SESSION_COPYING", "对 copying 的会话再 copy 被拦");
    });

    it("T-C7: copying/failed 占位不可写入、不可作 fork/copy 来源；fork 出的新会话 copyStatus 为 null", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText("1")));
        // 管理器层落占位（不触发自动搬运），copying 态稳定保持，写拦截可确定性断言。
        const copying = unwrap(await sessionManagerFor(ctx).copy(session.id));

        assert.equal(unwrapErr(await ctx.messages.append(copying.id, "user", TextBlocks.fromText("x"))).key, "SESSION_COPYING", "append 到 copying 占位被拦");
        assert.equal(unwrapErr(await ctx.messages.fork(copying.id, m1.id)).key, "SESSION_COPYING", "copying 占位不能作 fork 来源");
        assert.equal(unwrapErr(await ctx.sessions.copy(copying.id)).key, "SESSION_COPYING");

        // failed 的半成品占位：可进入（get 正常）、可删除，但同样不能写入 / 作来源。
        const sessionRepo = new SessionRepository(new TdbcTemplate(ctx.conn));
        assert.equal(unwrap(await sessionRepo.updateById(copying.id, { copyStatus: "failed", updatedAtMs: Date.now() })), true);
        assert.ok((await ctx.sessions.queryById(copying.id)).ok, "failed 占位可以 get");
        assert.equal(unwrapErr(await ctx.messages.append(copying.id, "user", TextBlocks.fromText("x"))).key, "SESSION_COPYING");
        assert.equal(unwrapErr(await ctx.messages.fork(copying.id, m1.id)).key, "SESSION_COPYING");
        assert.equal(unwrapErr(await ctx.sessions.copy(copying.id)).key, "SESSION_COPYING");
        unwrap(await ctx.sessions.deleteByParams({ ids: [copying.id] }));

        // 正常 fork 的新会话 copyStatus 为 null（内容断言在主 describe 的 fork 用例）。
        const forked = unwrap(await ctx.messages.fork(session.id, m1.id));
        assert.equal(forked.copyStatus, null);
        await purgeSoftDeleted();
    });
});
