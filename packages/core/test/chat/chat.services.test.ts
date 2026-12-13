import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  outcomeOf, unwrap, rejectsErr, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { type Row, type TdbcConnection } from "@novel-master/core/driver/tdbc";

import { type MessageContent } from "@novel-master/core/model/chat";
import { TextBlocks } from "@novel-master/core/model/chat";
import { type SessionService } from "@novel-master/core/service/chat";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteSessionRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {  DefaultMessageManager  } from "../../src/internal/domain/manager/chat/message.manager.js";
import {  DefaultSessionManager  } from "../../src/internal/domain/manager/chat/session.manager.js";
import {  SqliteProjectRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type {  NovelMasterTestContext  } from "../helpers/novel-master.js";
import {  deleteAndPurge, getNovelMasterTestContext, novelMasterTestFixture, purgeSoftDeleted, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  SqliteMessageRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  SqliteSkillRegisterRepository  } from "../../src/internal/domain/repo/skills/impl/sqlite-skill-register.repository.js";
import {  type PersistentStateService  } from "../../src/api/service/persistent-state/port/persistent-state.port.js";
import {  type AgentRegistryService  } from "../../src/api/service/agent/port/agent-registry.port.js";
import {  SqliteSessionRunStateRepository  } from "../../src/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";
import {  createFailureInjector  } from "../helpers/failure-injection.js";
import {  ForkCopySeeder  } from "../../src/internal/domain/manager/chat/fork-copy-seeder.manager.js";
import {  VfsTreeCopy  } from "../../src/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import {  SqliteVfsContentStore  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import type {  ChatMessageData  } from "../../src/api/model/chat/message.js";
import {  EVENT_PROJECT_DELETED, type ProjectDeletedPayload  } from "../../src/api/model/events/event-types.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import type {  Outcome  } from "../../src/api/common/errors/outcome.js";

function firstTextBlock(content: MessageContent): string {
    const block = content.blocks[0];
    assert.equal(block?.type, "text");
    return block!.type === "text" ? block.text : "";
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

/** 沉没后管理器独有读口/截断（truncateAfter 等）不经 api 门面：直构 manager/chat 消息管理器。 */
function messageManagerFor(ctx: NovelMasterTestContext): DefaultMessageManager {
    return new DefaultMessageManager({
        conn: ctx.conn,
        sessions: new SqliteSessionRepository(ctx.conn),
        messages: new SqliteMessageRepository(ctx.conn),
        vfs: new SqliteVfsEntryRepository(ctx.conn),
        checkpoints: new SqliteMessageCheckpointRepository(ctx.conn),
    });
}

/** createSubSession 仅管理器有（门面已删）：直构 manager/chat 会话管理器。 */
function sessionManagerFor(ctx: NovelMasterTestContext): DefaultSessionManager {
    return new DefaultSessionManager({
        conn: ctx.conn,
        projects: new SqliteProjectRepository(ctx.conn),
        sessions: new SqliteSessionRepository(ctx.conn),
        messages: new SqliteMessageRepository(ctx.conn),
        vfs: new SqliteVfsEntryRepository(ctx.conn),
        state: ctx.state,
        agentRegistry: ctx.agentRegistry,
    });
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
        const paths = unwrap(await svfs.list(root, { recursive: true }))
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
        const paths = unwrap(await svfs.list(root, { recursive: true }))
            .filter((e) => e.kind === "file")
            .map((e) => e.path);
        assert.deepEqual(paths.sort(), [`${root}/a.md`]);
    });

    it("empty template yields empty session vfs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create("Empty"));
        const session = unwrap(await ctx.sessions.create(project.id));
        const paths = unwrap(await ctx.sessionVfs(project.id, session.id).list(sessionWorkplaceRoot(project.id, session.id)));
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
        const roots = unwrap(await ctx.projectVfs(project.id).list("/projects"));
        assert.ok(
            roots.some((e) => e.path === projectPath && e.kind === "directory"),
            `列 /projects 应含新项目目录行: ${roots.map((e) => e.path).join(",")}`,
        );
        // 逐级可导航 + 项目层三子层齐（prd.md:83-95 三级同构：meta / workplace / sessions）
        const children = unwrap(await ctx.projectVfs(project.id).list(projectPath));
        assert.deepEqual(
            children.filter((e) => e.kind === "directory").map((e) => e.path).sort(),
            [`${projectPath}/meta`, `${projectPath}/sessions`, `${projectPath}/workplace`],
        );

        // 删项目并 purge 后不残留（浏览器面 + 行面双断言；行面含根自身）
        await deleteAndPurge(project.id);
        const afterPurge = unwrap(await ctx.projectVfs(project.id).list("/projects"));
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
        const m = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("hi")));
        unwrap(await ctx.messages.delete(m.id));
        const list = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(list.length, 0);
    });

    it("message truncateAfter(anchor) 删掉 anchor 之后的全部消息但保留 anchor", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const u1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("go")));
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("partial")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("tool_results")));

        unwrap(await messageManagerFor(ctx).truncateAfter(session.id, u1.id));
        const list = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(list.length, 1, "仅保留 anchor");
        assert.equal(list[0]!.id, u1.id);
    });

    it("message truncateAfter(null) 清空整个 session 的消息", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("a")));
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("b")));

        unwrap(await messageManagerFor(ctx).truncateAfter(session.id, null));
        const list = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(list.length, 0, "session 被清空");
    });

    it("message truncateAfter 同步清掉被删消息的 checkpoint 指针", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const u1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("go")));
        const a1 = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("partial")));

        const checkpointRepo = new SqliteMessageCheckpointRepository(ctx.conn);
        await checkpointRepo.insertCheckpoint({
            sessionId: session.id,
            messageId: a1.id,
            createdAtMs: Date.now(),
            record: { recordHash: "empty-tree", payload: "" },
        });
        assert.equal(await checkpointRepo.hasCheckpoint(session.id, a1.id), true);

        unwrap(await messageManagerFor(ctx).truncateAfter(session.id, u1.id));
        assert.equal(
            await checkpointRepo.hasCheckpoint(session.id, a1.id),
            false,
            "被删 assistant 的 checkpoint 指针应同步清掉",
        );
        const list = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(list.length, 1);
    });

    it("message updateContent replaces text", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("hi")));
        const updated = unwrap(await ctx.messages.updateContent(
            m.id,
            TextBlocks.of("edited"),
        ));
        assert.equal(firstTextBlock(updated.content), "edited");
        const loaded = unwrap(await ctx.messages.get(m.id));
        assert.equal(firstTextBlock(loaded.content), "edited");
    });

    it("message append preserves seq order", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("hi")));
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("hey")));
        const list = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(list.length, 2);
        assert.equal(list[0]!.seq, 1);
        assert.equal(list[1]!.seq, 2);
    });

    it("message tail/page ordering stays consistent with full list", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        for (let i = 1; i <= 8; i += 1) {
            unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of(`m${i}`)));
        }
        const all = outcomeValue(await ctx.messages.listBySession(session.id));
        const tail = outcomeValue(await ctx.messages.listBySessionTail(session.id, { limit: 3 }));
        assert.deepEqual(
            tail.map(m => firstTextBlock(m.content)),
            ["m6", "m7", "m8"],
        );
        const older = outcomeValue(await ctx.messages.listBySessionPage(session.id, {
            limit: 3,
            beforeSeq: tail[0]!.seq,
        }));
        assert.deepEqual(
            older.map(m => firstTextBlock(m.content)),
            ["m3", "m4", "m5"],
        );
        const oldest = outcomeValue(await ctx.messages.listBySessionPage(session.id, {
            limit: 3,
            beforeSeq: older[0]!.seq,
        }));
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
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        const m2 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("2")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("3")));

        const forked = unwrap(await ctx.messages.fork(session.id, m2.id));
        assert.equal(forked.title, "会话_ckpt_1");
        const forkedMsgs = outcomeValue(await ctx.messages.listBySession(forked.id));
        assert.equal(forkedMsgs.length, 2);
        assert.equal(firstTextBlock(forkedMsgs[0]!.content), "1");
        assert.equal(firstTextBlock(forkedMsgs[1]!.content), "2");
        assert.equal(
            unwrap(await ctx.sessionVfs(project.id, forked.id).read(`${sessionWorkplaceRoot(project.id, forked.id)}/note.md`)).content,
            "edited",
        );
        assert.equal((outcomeValue(await ctx.messages.listBySession(session.id))).length, 3);
    });

    it("message fork titles session as sourceName_ckpt_n", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "新会话1"}));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));

        const first = unwrap(await ctx.messages.fork(session.id, m1.id));
        assert.equal(first.title, "新会话1_ckpt_1");

        const second = unwrap(await ctx.messages.fork(session.id, m1.id));
        assert.equal(second.title, "新会话1_ckpt_2");
    });

    it("message fork 继承源会话的 agent 配置", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        // 先设一个非默认配置（agentId + modelId 都改掉），再 fork 验证继承。
        unwrap(await ctx.sessions.updateSessionAgentConfig(session.id, {
            agentId: "agent-fk-src",
            modelId: "model-fk-x",
        }));

        const forked = unwrap(await ctx.messages.fork(session.id, m1.id));
        assert.deepEqual(
            unwrap(await ctx.sessions.getSessionAgentConfig(forked.id)),
            { agentId: "agent-fk-src", modelId: "model-fk-x" },
        );
    });

    it("message fork 源会话 agent 配置为 NULL 时不抛错且新会话保持 NULL", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        // service 层 updateSessionAgentConfig 不允许置空 agentId，
        // 这里走 repo 层直接把源会话 agent_config_json 清成 NULL。
        const sessionRepo = new SqliteSessionRepository(ctx.conn);
        assert.equal(
            await sessionRepo.setSessionAgentConfig(session.id, null, Date.now()),
            true,
        );
        assert.equal(unwrap(await sessionRepo.getSessionAgentConfig(session.id)), null);

        const forked = unwrap(await ctx.messages.fork(session.id, m1.id));
        // service 层 getSessionAgentConfig 对 NULL 会抛，断言走 repo 层。
        assert.equal(unwrap(await sessionRepo.getSessionAgentConfig(forked.id)), null);
    });

    it("message fork then append on forked session does not affect source", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        const m2 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("2")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("3")));

        const forked = unwrap(await ctx.messages.fork(session.id, m2.id));
        unwrap(await ctx.messages.append(forked.id, "user", TextBlocks.of("fork-only")));

        const sourceMsgs = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(sourceMsgs.length, 3);
        assert.equal(firstTextBlock(sourceMsgs[2]!.content), "3");

        const forkedMsgs = outcomeValue(await ctx.messages.listBySession(forked.id));
        assert.equal(forkedMsgs.length, 3);
        assert.equal(firstTextBlock(forkedMsgs[0]!.content), "1");
        assert.equal(firstTextBlock(forkedMsgs[1]!.content), "2");
        assert.equal(firstTextBlock(forkedMsgs[2]!.content), "fork-only");
        assert.notEqual(forkedMsgs[0]!.id, m1.id);
    });

    it("session copy 异步复制：占位先行，resumeCopies 后内容与来源一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const notePath = `${sessionWorkplaceRoot(project.id, session.id)}/note.md`;
        await svfs.write(notePath, "body");
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("hi")));
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("hey")));

        const copy = unwrap(await ctx.sessions.copy(session.id));
        assert.equal(copy.copyStatus, "copying", "占位落库即 copying");
        assert.equal(copy.copySourceSessionId, session.id);
        assert.equal((outcomeValue(await ctx.messages.listBySession(copy.id))).length, 0, "占位先无消息");

        unwrap(await distSessions(ctx.conn));
        const done = unwrap(await ctx.sessions.get(copy.id));
        assert.equal(done.copyStatus, null, "复制完成清复制态");
        const copyVfs = ctx.sessionVfs(project.id, copy.id);
        assert.equal(unwrap(await copyVfs.read(`${sessionWorkplaceRoot(project.id, copy.id)}/note.md`)).content, "body");
        const copyMsgs = outcomeValue(await ctx.messages.listBySession(copy.id));
        assert.equal(copyMsgs.length, 2);
        assert.equal(firstTextBlock(copyMsgs[0]!.content), "hi");
        assert.equal(firstTextBlock(copyMsgs[1]!.content), "hey");
        assert.notEqual(copyMsgs[0]!.id, (outcomeValue(await ctx.messages.listBySession(session.id)))[0]!.id);

        await svfs.write(notePath, "mutated");
        assert.equal(unwrap(await copyVfs.read(`${sessionWorkplaceRoot(project.id, copy.id)}/note.md`)).content, "body");
    });

    // 项目删除方案 §4/§10：删除不再自动安排清理（触发点全撤），数据留到显式跑
    // purgeDeletedSoft（手动「数据清理」链）才真删。
    it("session/project delete 后数据仍在，显式跑清理后才没（不再自动安排清理）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const assistant = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("checkpoint")));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const checkpointRepo = new SqliteMessageCheckpointRepository(ctx.conn);

        unwrap(await ctx.sessions.delete([session.id]));
        assert.equal(await checkpointRepo.hasCheckpoint(session.id, assistant.id), true, "会话删除后数据仍在（不再自动安排清理）");
        await purgeSoftDeleted();
        assert.equal(await checkpointRepo.hasCheckpoint(session.id, assistant.id), false, "显式跑清理后 checkpoint 清掉");
        await assertNoSessionFsData(ctx.conn, session.id);

        // 项目删除同样：数据留到显式跑清理才级联清掉。
        // capture 空树不建点——先给会话写一个文件，锚点行才真实存在，「数据仍在」才有断言对象。
        const project2 = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session2 = unwrap(await ctx.sessions.create(project2.id));
        const msg2 = unwrap(await ctx.messages.append(session2.id, "assistant", TextBlocks.of("checkpoint")));
        await ctx.sessionVfs(project2.id, session2.id).write(`${sessionWorkplaceRoot(project2.id, session2.id)}/cp.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session2.id, project2.id, msg2.id));
        unwrap(await ctx.projects.deleteByIds([project2.id]));
        assert.equal(await checkpointRepo.hasCheckpoint(session2.id, msg2.id), true, "项目删除后数据仍在");
        await purgeSoftDeleted();
        assert.equal(await checkpointRepo.hasCheckpoint(session2.id, msg2.id), false, "显式跑清理后级联清掉 checkpoint");
    });

    it("session delete 标记后数据保留，purgeDeleted 清掉 checkpoint", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        const assistant = unwrap(await ctx.messages.append(
            session.id,
            "assistant",
            TextBlocks.of("checkpoint"),
        ));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const checkpointRepo = new SqliteMessageCheckpointRepository(ctx.conn);
        assert.equal(
            await checkpointRepo.hasCheckpoint(session.id, assistant.id),
            true,
        );
        assert.ok(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [session.id]) > 0, "capture 落锚点行");

        unwrap(await ctx.sessions.delete([session.id]));
        assert.equal(
            await checkpointRepo.hasCheckpoint(session.id, assistant.id),
            true,
            "标记阶段不清数据",
        );
        await purgeSoftDeleted();
        assert.equal(
            await checkpointRepo.hasCheckpoint(session.id, assistant.id),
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
                TextBlocks.of("checkpoint"),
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
        const renamed = unwrap(await ctx.sessions.rename(session.id, "新名"));
        assert.equal(renamed.title, "新名");
        const loaded = unwrap(await ctx.sessions.get(session.id));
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
        assert.equal((unwrap(await ctx.sessions.listByProject(copy.id))).length, 0);
        // 副本同样当场可见：目录行随复制事务建出（含空项目复制场景）
        const copiedRoots = unwrap(await ctx.projectVfs(copy.id).list("/projects"));
        assert.ok(
            copiedRoots.some((e) => e.path === `/projects/${copy.id}` && e.kind === "directory"),
            `列 /projects 应含副本项目目录行: ${copiedRoots.map((e) => e.path).join(",")}`,
        );
    });

    it("project copy deep-copies agent_config_json（带走且独立：重序列化落副本，改副本不动源）", async () => {
        const ctx = getNovelMasterTestContext();
        const projects = new SqliteProjectRepository(ctx.conn);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        // 非规范化 JSON（键间空格）：深拷贝链 parse+stringify 重序列化，副本存的不再是原串。
        const sourceJson = `{"mode":"follow", "definition":{"schemaVersion":1,"name":"项目专属","prompts":{"persist":{},"dynamic":{}}}}`;
        await projects.updateAgentConfig(project.id, sourceJson, Date.now());

        const copy = unwrap(await ctx.projects.copy(project.id));

        const copiedJson = await projects.getAgentConfig(copy.id);
        assert.ok(copiedJson != null, "副本应带走源项目的 agent_config_json");
        assert.deepEqual(JSON.parse(copiedJson), JSON.parse(sourceJson), "副本配置与源等价");
        assert.notEqual(copiedJson, sourceJson, "副本配置应经 parse+stringify 深拷贝，不是原串直抄");
        // 副本配置独立：改副本的 agent config 不影响源项目
        await projects.updateAgentConfig(copy.id, JSON.stringify({ mode: "follow" }), Date.now());
        assert.equal(await projects.getAgentConfig(project.id), sourceJson);
    });
});

async function countRows(conn: TdbcConnection, sql: string, parameters: readonly unknown[]): Promise<number> {
    const rows = await conn.query<{ n: number }>(sql, parameters);
    return Number(rows[0]!.n);
}

function runState(sessionId: string, projectId: string, status: "starting" | "running" | "settled") {
    return { sessionId, projectId, runId: `run-${sessionId}`, status, startedAtMs: 1, textChars: 0, thinkingChars: 0, completionTokens: 0, tokenSource: "heuristic" as const, partialText: null, partialThinking: null, pendingChildrenJson: null, updatedAtMs: 1 };
}

/** 造一个「各域都有数据」的项目：模板 + meta 文件、会话消息、检查点、会话文件、会话 kkv、run_state、技能负清单、workplace 项目/会话规则。 */
async function seedFullProject(ctx: ReturnType<typeof getNovelMasterTestContext>, suffix: string): Promise<{ project: { id: string; name: string }; session: { id: string } }> {
    const project = unwrap(await ctx.projects.create(`P-SD-${suffix}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    await ctx.projectVfs(project.id).write(`${projectWorkplaceRoot(project.id)}/tpl.md`, "T");
    await ctx.projectVfs(project.id).write(`/projects/${project.id}/meta/skill.md`, "S");
    const assistant = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("hello")));
    await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
    await ctx.sessionKkv.set(session.id, "test", "k", "v");
    await freshCore(ctx.conn).get("sessionRunState").upsert(runState(session.id, project.id, "settled"));
    await new SqliteSkillRegisterRepository(ctx.conn).setEnabled(`project:${project.id}`, "some-skill", false);
    // 规则行以 dir_path / path（绝对路径）为主键——目录规则落在两级 workplace 根上。
    await ctx.conn.execute("INSERT INTO workplace_dir_rule (dir_path) VALUES (?), (?)", [projectWorkplaceRoot(project.id), sessionWorkplaceRoot(project.id, session.id)]);
    await ctx.conn.execute("INSERT INTO workplace_file_rule (path) VALUES (?), (?)", [`${projectWorkplaceRoot(project.id)}/a.md`, `${sessionWorkplaceRoot(project.id, session.id)}/b.md`]);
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
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM skill_register WHERE scope_key = ?", [`project:${projectId}`]), 0, "技能注册表行");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_dir_rule WHERE dir_path LIKE ?", [`/projects/${projectId}/%`]), 0, "workplace 项目子树目录规则");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_file_rule WHERE path LIKE ?", [`/projects/${projectId}/%`]), 0, "workplace 项目子树文件规则");
}

describe("project soft delete", () => {
    it("T-C1: 删除只标记——list/get/rename 立刻看不到，数据到 purgeDeleted 才清", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedFullProject(ctx, testIsolationSuffix());

        unwrap(await ctx.projects.deleteByIds([project.id]));

        assert.equal((await ctx.projects.list()).some((p) => p.id === project.id), false);
        assert.equal(unwrapErr(await ctx.projects.getById(project.id)).key, "CHAT_NOT_FOUND");
        assert.equal(unwrapErr(await ctx.projects.rename(project.id, "x")).key, "CHAT_NOT_FOUND");
        // 标记与清理之间：会话行与其数据都还在，等后台清理。
        assert.equal((unwrap(await ctx.sessions.listByProject(project.id))).length, 1);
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
        unwrap(await ctx.messages.append(sessionB.id, "assistant", TextBlocks.of("keep")));

        unwrap(await ctx.projects.deleteByIds([a.id]));
        const stale = unwrapErr(await ctx.projects.deleteByIds([b.id, a.id]));
        assert.equal(stale.key, "CHAT_NOT_FOUND");
        assert.equal(unwrapErr(await ctx.projects.deleteByIds([b.id, "no-such-project"])).key, "CHAT_NOT_FOUND");

        assert.deepEqual(unwrap(await ctx.projects.getById(b.id)).name, `B-${suffix}`);
        assert.equal((await ctx.projects.list()).some((p) => p.id === b.id), true);
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [sessionB.id]), 1);
        await purgeSoftDeleted();
        assert.equal(unwrap(await ctx.projects.getById(b.id)).name, `B-${suffix}`, "purgeDeleted 不碰未标记的项目");
    });

    it("T-C1: 有会话 starting/running 时返回 PROJECT_BUSY，项目与运行状态都不变", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedFullProject(ctx, testIsolationSuffix());
        const runStates = freshCore(ctx.conn).get("sessionRunState");
        await runStates.upsert(runState(session.id, project.id, "running"));

        const busy = unwrapErr(await ctx.projects.deleteByIds([project.id]));
        assert.equal(busy.key, "PROJECT_BUSY");
        assert.ok((await ctx.projects.getById(project.id)).ok);
        assert.equal((await ctx.projects.list()).some((p) => p.id === project.id), true);
        assert.notEqual(await new SqliteSessionRunStateRepository(ctx.conn).get(session.id), null, "运行状态行未被删");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id]), 1);

        await runStates.upsert(runState(session.id, project.id, "starting"));
        assert.equal(unwrapErr(await ctx.projects.deleteByIds([project.id])).key, "PROJECT_BUSY");

        await runStates.upsert(runState(session.id, project.id, "settled"));
        unwrap(await ctx.projects.deleteByIds([project.id]));
        assert.equal(await new SqliteSessionRunStateRepository(ctx.conn).get(session.id), null, "标记时删掉 run_state 行，避免重启水合出幽灵单元");
        await purgeSoftDeleted();
    });

    it("T-C1: 删除提交成功后才发 EVENT_PROJECT_DELETED，负载含项目与全部会话（含子会话）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`Evt-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id));
        unwrap(await ctx.messages.append(parent.id, "user", TextBlocks.of("hi")));

        const eventBus = getInternalRow("eventBus");
        const published: { payload: ProjectDeletedPayload; markedAtFire: boolean }[] = [];
        const subscription = eventBus.subscribe(EVENT_PROJECT_DELETED, (payload) => {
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

    it("T-C1: 删除事务失败（PROJECT_BUSY）不发 EVENT_PROJECT_DELETED", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`EvtBusy-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await freshCore(ctx.conn).get("sessionRunState").upsert(runState(session.id, project.id, "running"));

        const eventBus = getInternalRow("eventBus");
        const published: ProjectDeletedPayload[] = [];
        const subscription = eventBus.subscribe(EVENT_PROJECT_DELETED, (payload) => { published.push(payload); });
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

    it("T-C3: 连续复制两次得到「(copy)」与「(copy) 2」，源项目与当前项目指针不变", async () => {
        const ctx = getNovelMasterTestContext();
        const source = unwrap(await ctx.projects.create(`Dedupe-${testIsolationSuffix()}`));
        unwrap(await ctx.state.setCurrentProjectId(source.id));
        const before = await ctx.projects.list();

        const first = unwrap(await ctx.projects.copy(source.id));
        const second = unwrap(await ctx.projects.copy(source.id));

        assert.equal(first.name, `${source.name} (copy)`);
        assert.equal(second.name, `${source.name} (copy) 2`);
        assert.notEqual(first.id, source.id);
        assert.equal(unwrap(await ctx.projects.getById(source.id)).name, source.name);
        assert.deepEqual((await ctx.projects.list()).find((p) => p.id === source.id), before.find((p) => p.id === source.id));
        assert.equal(unwrap(await ctx.state.getCurrentProjectId()), source.id);
    });

    it("T-C3: 复制在途再复制返回 PROJECT_BUSY_COPYING；复制事务失败后锁解除", async () => {
        const ctx = getNovelMasterTestContext();
        const source = unwrap(await ctx.projects.create(`Busy-${testIsolationSuffix()}`));

        // 放慢复制事务：第一份复制占住 copyingIds 期间，第二份撞防重锁。
        const slow = freshCore(delayedTransaction(ctx.conn, 80));
        const inFlight = slow.get("projects").copy(source.id);
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.equal(unwrapErr(await slow.get("projects").copy(source.id)).key, "PROJECT_BUSY_COPYING");
        assert.ok((await inFlight).ok, "在途复制正常完成");
        assert.equal(unwrap(await slow.get("projects").copy(source.id)).name, `${source.name} (copy) 2`, "成功后锁解除，下一次复制走通");

        // 失败后锁解除：复制事务注入失败整体回滚，同一管理器实例的下一次复制仍走通。
        const failing = freshCore(interruptAtTransaction(ctx.conn, 1));
        const failed = await failing.get("projects").copy(source.id);
        assert.equal(failed.ok, false);
        assert.equal(failed.ok ? "" : failed.error.key, "INFRA_UNEXPECTED_ERROR", "注入的基础设施失败经 execute 收口");
        assert.equal(unwrap(await failing.get("projects").copy(source.id)).name, `${source.name} (copy) 3`, "失败后锁解除，同一管理器实例的下一次复制走通");
        // 收尾把登记表绑回真连接（同文件后续用例不再踩在注入包装上）。
        freshCore(ctx.conn);
    });

    it("T-C3: listByParentSession 只返回直接子会话，父会话不存在时 CHAT_NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`Sub-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id));
        const grandchild = unwrap(await sessionManagerFor(ctx).createSubSession(child.id, project.id));

        assert.deepEqual(unwrap(await ctx.sessions.listByParentSession(parent.id)).map((s) => s.id), [child.id]);
        assert.deepEqual(unwrap(await ctx.sessions.listByParentSession(child.id)).map((s) => s.id), [grandchild.id]);
        assert.deepEqual(unwrap(await ctx.sessions.listByParentSession(grandchild.id)), []);
        assert.equal(unwrapErr(await ctx.sessions.listByParentSession("no-such-session")).key, "CHAT_NOT_FOUND");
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

/**
 * resumeCopies 用 dist 产物链装配：驱动对嵌套事务的降级判定（TdbcError instanceof）
 * 在 tsx 混跑 src/dist 时跨产物失配——desktop / cli / mobile 的真实运行全部是同一
 * 产物链，只有测试里经 src 直构的 service 会踩；resumeCopies 的批量插入必须同产物。
 */
async function distSessions(conn: TdbcConnection): Promise<Result<void, AppError>> {
    const core = freshCore(conn);
    // 原sessionDeps窄桩改条目补登（di 方案 Step 4）：桩 as unknown as 到完整端口类型。
    core.register("state", { getCurrentAgentId: async () => Result.ok(undefined), getCurrentModelId: async () => Result.ok(undefined) } as unknown as PersistentStateService);
    core.register("agentRegistry", { listAgentIds: async () => [] } as unknown as AgentRegistryService);
    const service = core.get("sessions");
    // 桩只服务本次 resumeCopies：manager 已改为 CoreInternal 动态取件，桩留在登记表
    // 会泄漏进同文件后续用例（create 拿不到 agentId）。install 清条目与行缓存，把
    // state / agentRegistry 换回真件；收尾在调用完成之后，不影响注入连接的时序。
    try {
        return await service.resumeCopies();
    } finally {
        freshCore(conn);
    }
}

describe("session soft delete / async copy", () => {
    /** 造一个「各域都有数据」的会话（复用项目夹具的域清单，但不删项目）。 */
    async function seedSessionWithData(ctx: ReturnType<typeof getNovelMasterTestContext>, suffix: string): Promise<{ project: { id: string }; session: { id: string } }> {
        const project = unwrap(await ctx.projects.create(`P-SSD-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const assistant = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("hello")));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        await ctx.sessionKkv.set(session.id, "test", "k", "v");
        await freshCore(ctx.conn).get("sessionRunState").upsert(runState(session.id, project.id, "settled"));
        await ctx.conn.execute("INSERT INTO workplace_dir_rule (dir_path) VALUES (?)", [sessionWorkplaceRoot(project.id, session.id)]);
        await ctx.conn.execute("INSERT INTO workplace_file_rule (path) VALUES (?)", [`${sessionWorkplaceRoot(project.id, session.id)}/a.md`]);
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
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_dir_rule WHERE dir_path = ?", [sessionWorkplaceRoot(projectId, sessionId)]), 0, "workplace 会话目录规则");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_file_rule WHERE path LIKE ?", [`${sessionWorkplaceRoot(projectId, sessionId)}/%`]), 0, "workplace 会话文件规则");
    }

    it("T-S1: session delete([id]) 只标记——listByProject/get 立刻看不到，行与数据等 purgeDeleted", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedSessionWithData(ctx, testIsolationSuffix());

        unwrap(await ctx.sessions.delete([session.id]));

        assert.equal((unwrap(await ctx.sessions.listByProject(project.id))).some((s) => s.id === session.id), false);
        assert.equal(unwrapErr(await ctx.sessions.get(session.id)).key, "CHAT_NOT_FOUND");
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
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("keep")));
        const runStates = freshCore(ctx.conn).get("sessionRunState");
        await runStates.upsert(runState(session.id, project.id, "running"));

        const busy = unwrapErr(await ctx.sessions.delete([session.id]));
        assert.equal(busy.key, "SESSION_BUSY");
        assert.equal((busy.details as { id: string }).id, session.id, "params 带第一个忙碌的会话 id");
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
        assert.equal(rows[0]!.deleted_at_ms, null, "未标记");
        assert.notEqual(await new SqliteSessionRunStateRepository(ctx.conn).get(session.id), null, "运行状态行未被删");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id]), 1, "消息未动");

        await runStates.upsert(runState(session.id, project.id, "starting"));
        assert.equal(unwrapErr(await ctx.sessions.delete([session.id])).key, "SESSION_BUSY");

        // 父会话已 settled、子会话 starting：整树守卫仍拦，忙碌 id 指向子会话。
        await runStates.upsert(runState(session.id, project.id, "settled"));
        await runStates.upsert(runState(child.id, project.id, "starting"));
        const childBusy = unwrapErr(await ctx.sessions.delete([session.id]));
        assert.equal(childBusy.key, "SESSION_BUSY");
        assert.equal((childBusy.details as { id: string }).id, child.id);

        await runStates.upsert(runState(child.id, project.id, "settled"));
        unwrap(await ctx.sessions.delete([session.id]));
        await purgeSoftDeleted();
    });

    it("T-S3: delete([a, busyB, c]) 整批失败，a/c 均未标记", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const a = unwrap(await ctx.sessions.create(project.id, {title: "A"}));
        const b = unwrap(await ctx.sessions.create(project.id, {title: "B"}));
        const c = unwrap(await ctx.sessions.create(project.id, {title: "C"}));
        await freshCore(ctx.conn).get("sessionRunState").upsert(runState(b.id, project.id, "running"));

        assert.equal(unwrapErr(await ctx.sessions.delete([a.id, b.id, c.id])).key, "SESSION_BUSY");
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

        unwrap(await ctx.sessions.delete([parent.id]));

        for (const session of [parent, child, grandchild]) {
            const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
            assert.equal(rows.length, 1);
            assert.notEqual(rows[0]!.deleted_at_ms, null, "子孙行全部被标记");
        }
        assert.deepEqual(unwrap(await ctx.sessions.listByParentSession(parent.id)).map((s) => s.id), []);
        assert.equal((unwrap(await ctx.sessions.listByProject(project.id))).some((s) => s.id === parent.id), false);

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
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("plain")));
        assert.ok((unwrap(await ctx.sessions.get(session.id))).updatedAtMs > 1000, "普通分支触碰活动时间");

        await ctx.conn.execute("UPDATE chat_session SET updated_at_ms = 1000 WHERE id = ?", [session.id]);
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("with usage"), { usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } }));
        assert.ok((unwrap(await ctx.sessions.get(session.id))).updatedAtMs > 1000, "带用量分支触碰活动时间");
    });

    it("T-A1: 对子会话追加时父会话活动时间不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id));
        await ctx.conn.execute("UPDATE chat_session SET updated_at_ms = 1000 WHERE id = ?", [parent.id]);
        await ctx.conn.execute("UPDATE chat_session SET updated_at_ms = 1000 WHERE id = ?", [child.id]);

        unwrap(await ctx.messages.append(child.id, "user", TextBlocks.of("to child")));

        assert.equal((unwrap(await ctx.sessions.get(parent.id))).updatedAtMs, 1000, "子会话消息不冒泡到父会话");
        assert.ok((unwrap(await ctx.sessions.get(child.id))).updatedAtMs > 1000);
    });

    it("T-A1: fork 标题编号不受「已标记未 purge」会话影响", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "编号源"}));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        const deleted = unwrap(await ctx.sessions.create(project.id, {title: "编号源_ckpt_7"}));
        unwrap(await ctx.sessions.delete([deleted.id]));

        const forked = unwrap(await ctx.messages.fork(session.id, m1.id));

        assert.equal(forked.title, "编号源_ckpt_1", "已删行不参与编号");
        await purgeSoftDeleted();
    });

    it("T-C1: copy 返回 copying 占位——目标无消息、listByProject 含它、行记来源与边界", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("a")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("b")));

        const copy = unwrap(await ctx.sessions.copy(session.id));

        assert.equal(copy.copyStatus, "copying");
        assert.equal(copy.copySourceSessionId, session.id);
        assert.equal(copy.copySourceSeq, 2, "边界 = 来源当前 MAX(seq)");
        assert.equal((outcomeValue(await ctx.messages.listBySession(copy.id))).length, 0, "目标无消息");
        assert.equal((unwrap(await ctx.sessions.listByProject(project.id))).some((s) => s.id === copy.id), true, "占位出现在列表里");
        unwrap(await distSessions(ctx.conn));
    });

    it("T-C2: resumeCopies 后占位转正——消息数/边界一致、checkpoint 按文件有无、VFS 前缀与 workplace scope 存在", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        // 来源 A：带 VFS 文件；来源 B：无文件。
        const withFile = unwrap(await ctx.projects.create(`P-CPF-${suffix}`));
        const srcA = unwrap(await ctx.sessions.create(withFile.id, {title: "srcA"}));
        await ctx.sessionVfs(withFile.id, srcA.id).write(`${sessionWorkplaceRoot(withFile.id, srcA.id)}/cp.md`, "v1");
        await ctx.conn.execute("INSERT INTO workplace_file_rule (path) VALUES (?)", [`${sessionWorkplaceRoot(withFile.id, srcA.id)}/cp.md`]);
        for (const text of ["1", "2", "3"]) {
            unwrap(await ctx.messages.append(srcA.id, "user", TextBlocks.of(text)));
        }
        const noFile = unwrap(await ctx.projects.create(`P-CNF-${suffix}`));
        const srcB = unwrap(await ctx.sessions.create(noFile.id, {title: "srcB"}));
        unwrap(await ctx.messages.append(srcB.id, "user", TextBlocks.of("only")));

        const copyA = unwrap(await ctx.sessions.copy(srcA.id));
        const copyB = unwrap(await ctx.sessions.copy(srcB.id));
        assert.equal((await distSessions(ctx.conn)).ok, true);

        assert.equal((unwrap(await ctx.sessions.get(copyA.id))).copyStatus, null);
        assert.equal((unwrap(await ctx.sessions.get(copyB.id))).copyStatus, null);
        const msgsA = outcomeValue(await ctx.messages.listBySession(copyA.id));
        assert.equal(msgsA.length, 3, "消息数 = 来源 seq <= 边界的条数");
        assert.deepEqual(msgsA.map((m) => m.seq), [1, 2, 3], "保留来源 seq");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [copyA.id]), 3, "有文件时每条消息都有 checkpoint");
        assert.ok(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE path LIKE ?", [`/projects/${withFile.id}/sessions/${copyA.id}/%`]) > 0, "VFS 前缀复制");
        assert.ok(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM workplace_file_rule WHERE path LIKE ?", [`${sessionWorkplaceRoot(withFile.id, copyA.id)}/%`]) > 0, "workplace 会话规则复制");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [copyB.id]), 0, "无文件时 checkpoint 恒为 0");
        const msgsB = outcomeValue(await ctx.messages.listBySession(copyB.id));
        assert.equal(msgsB.length, 1);
        assert.equal(firstTextBlock(msgsB[0]!.content), "only");
    });

    it("T-C3: copy 后来源追加的新消息不进占位", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("2")));

        const copy = unwrap(await ctx.sessions.copy(session.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("3-late")));
        unwrap(await distSessions(ctx.conn));

        const msgs = outcomeValue(await ctx.messages.listBySession(copy.id));
        assert.equal(msgs.length, 2, "边界之后的新消息不带走");
        assert.equal(firstTextBlock(msgs[1]!.content), "2");
    });

    it("T-C4: copy 后删除来源并 purge，resumeCopies 取消占位（标记删除、无残留数据）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.sessionVfs(project.id, session.id).write("/cp.md", "v1");
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));

        const copy = unwrap(await ctx.sessions.copy(session.id));
        unwrap(await ctx.sessions.delete([session.id]));
        await purgeSoftDeleted();

        unwrap(await distSessions(ctx.conn));
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [copy.id]);
        assert.equal(rows.length, 1, "占位行仍在（标记删除，等下一轮 purge）");
        assert.notEqual(rows[0]!.deleted_at_ms, null, "占位被标记删除");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [copy.id]), 0, "无残留消息");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE path LIKE ?", [`/projects/${project.id}/sessions/${copy.id}/%`]), 0, "无残留 VFS");
        await purgeSoftDeleted();
        await assertSessionPurged(ctx, project.id, copy.id);
    });

    it("T-C5: 第 2 批抛错 → 占位 failed；resumeCopies 不自动重试 failed；failed 占位可删可清", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        // 250 条 > 一批 200：直插保证第 2 批存在（append 250 次太慢）。
        const bulk: ChatMessageData[] = Array.from({ length: 250 }, (_, i) => ({
            id: `bulk-${testIsolationSuffix()}-${i}`,
            sessionId: session.id,
            seq: i + 1,
            role: "user",
            content: TextBlocks.of(`m${i}`),
            provider: null,
            modelName: null,
            providerId: null,
            raw: null,
            createdAtMs: 1,
            hidden: false,
        }));
        await new SqliteMessageRepository(ctx.conn).batchInsert(bulk);
        const copy = unwrap(await ctx.sessions.copy(session.id));

        // resumeCopies 的事务序：清残留(1) → prepare(2) → 批1(3) → 批2(4)。批 2 注入失败。
        // service 用 dist 产物链装配（嵌套事务降级判定依赖同产物 TdbcError）。
        const wrapper = interruptAtTransaction(ctx.conn, 4);
        const core = freshCore(wrapper);
        // 原sessionDeps窄桩改条目补登（di 方案 Step 4）：桩 as unknown as 到完整端口类型。
        core.register("state", { getCurrentAgentId: async () => Result.ok(undefined), getCurrentModelId: async () => Result.ok(undefined) } as unknown as PersistentStateService);
        core.register("agentRegistry", { listAgentIds: async () => [] } as unknown as AgentRegistryService);
        const service = core.get("sessions");
        assert.equal((await service.resumeCopies()).ok, false, "批 2 失败整体返回 err");
        assert.equal((unwrap(await ctx.sessions.get(copy.id))).copyStatus, "failed", "占位标 failed");

        assert.equal((await distSessions(ctx.conn)).ok, true, "failed 不自动重试");
        assert.equal((unwrap(await ctx.sessions.get(copy.id))).copyStatus, "failed");

        unwrap(await ctx.sessions.delete([copy.id]), "failed 占位可删除");
        assert.notEqual(await ctx.conn.query("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [copy.id]).then((r) => r[0]!.deleted_at_ms), null);
        await purgeSoftDeleted();
        await assertSessionPurged(ctx, project.id, copy.id);
    });

    it("T-C9: 来源项目被标记删除并 purge（占位被连带硬删）后 resumeCopies 不抛错、无孤儿行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));

        const copy = unwrap(await ctx.sessions.copy(session.id));
        unwrap(await ctx.projects.deleteByIds([project.id]));
        await purgeSoftDeleted();
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_session WHERE id = ?", [copy.id]), 0, "项目 purge 连带硬删占位行");

        assert.equal((await distSessions(ctx.conn)).ok, true, "不抛错");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id IN (?, ?)", [session.id, copy.id]), 0, "不留指向已消失会话的消息");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE (path LIKE ? OR path LIKE ?)", [`/projects/${project.id}/sessions/${session.id}/%`, `/projects/${project.id}/sessions/${copy.id}/%`]), 0, "不留孤儿 VFS 行");
    });

    it("T-C6: 步骤 3 完成后、消息批未完的中断态重跑 resumeCopies，从头重做无重复消息", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.sessionVfs(project.id, session.id).write(`${sessionWorkplaceRoot(project.id, session.id)}/cp.md`, "v1");
        for (const text of ["1", "2", "3"]) {
            unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of(text)));
        }
        const copy = unwrap(await ctx.sessions.copy(session.id));

        // 直构中间态：手工执行事务 1（VFS + revision + workplace）与首批（前 2 条），
        // 模拟「复制到一半进程被杀」。不向 resumeCopies 注异常（那会转 failed）。
        // 事务写法定稿（对象装配「事务入口」）：开事务经内部行 repos 的 execute，
        // 仓储一律回调给的 tx 取件；prepareTarget 的 Err 在回调里写成 failed 整体回滚。
        const all = outcomeValue(await ctx.messages.listBySession(session.id));
        const seedOutcome = await getInternalRow("repos").execute(async (tx) => {
            const vfsCopied = await VfsTreeCopy.copyTree({ repo: tx.get(SqliteVfsEntryRepository), from: { pathPrefix: sessionWorkplaceRoot(project.id, session.id) }, to: { pathPrefix: sessionWorkplaceRoot(project.id, copy.id) }, contentStore: tx.get(SqliteVfsContentStore) });
            assert.equal(vfsCopied.kind, "completed");
            return outcomeOf(await new ForkCopySeeder().prepareTarget(tx, { projectId: project.id, sourceSessionId: session.id, targetSessionId: copy.id }));
        });
        if (seedOutcome.kind === "failed") throw seedOutcome.error;
        await new SqliteMessageRepository(ctx.conn).batchInsert(all.slice(0, 2).map((m) => ({ ...m, id: `half-${m.seq}`, sessionId: copy.id })));
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [copy.id]), 2, "前置：中断态已有半批消息");

        unwrap(await distSessions(ctx.conn));

        assert.equal((unwrap(await ctx.sessions.get(copy.id))).copyStatus, null);
        const msgs = outcomeValue(await ctx.messages.listBySession(copy.id));
        assert.deepEqual(msgs.map((m) => m.seq), [1, 2, 3], "与 T-C2 一致：3 条消息");
        assert.equal(new Set(msgs.map((m) => m.seq)).size, 3, "无重复 seq");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [copy.id]), 3, "checkpoint 与消息数一致（来源有文件）");
    });

    it("T-C8: 对 copying 的会话再次 copy 返回 SESSION_COPYING", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        const copying = unwrap(await ctx.sessions.copy(session.id));
        assert.equal(unwrapErr(await ctx.sessions.copy(copying.id)).key, "SESSION_COPYING", "对 copying 的会话再 copy 被拦");
        unwrap(await distSessions(ctx.conn));
    });

    it("T-C7: copying/failed 占位不可写入、不可作 fork/copy 来源；fork 出的新会话 copyStatus 为 null", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        const copying = unwrap(await ctx.sessions.copy(session.id));

        assert.equal(unwrapErr(await ctx.messages.append(copying.id, "user", TextBlocks.of("x"))).key, "SESSION_COPYING", "append 到 copying 占位被拦");
        assert.equal(unwrapErr(outcomeAsResult(await ctx.messages.fork(copying.id, m1.id))).key, "SESSION_COPYING", "copying 占位不能作 fork 来源");
        assert.equal(unwrapErr(await ctx.sessions.copy(copying.id)).key, "SESSION_COPYING");

        // failed 的半成品占位：可进入（get 正常）、可删除，但同样不能写入 / 作来源。
        const sessionRepo = new SqliteSessionRepository(ctx.conn);
        assert.equal(await sessionRepo.setCopyStatus(copying.id, "failed"), true);
        assert.ok((await ctx.sessions.get(copying.id)).ok, "failed 占位可以 get");
        assert.equal(unwrapErr(await ctx.messages.append(copying.id, "user", TextBlocks.of("x"))).key, "SESSION_COPYING");
        assert.equal(unwrapErr(outcomeAsResult(await ctx.messages.fork(copying.id, m1.id))).key, "SESSION_COPYING");
        assert.equal(unwrapErr(await ctx.sessions.copy(copying.id)).key, "SESSION_COPYING");
        unwrap(await ctx.sessions.delete([copying.id]));

        // 正常 fork 的新会话 copyStatus 为 null（内容断言在主 describe 的 fork 用例）。
        const forked = unwrap(await ctx.messages.fork(session.id, m1.id));
        assert.equal(forked.copyStatus, null);
        unwrap(await distSessions(ctx.conn));
        await purgeSoftDeleted();
    });
});

/** Outcome → Result 视图：让 unwrapErr 能断言 Outcome.failed 的 error。 */
function outcomeAsResult<T>(outcome: Outcome<T>): Result<T, AppError> {
    if (outcome.kind === "completed") return Result.ok(outcome.value);
    if (outcome.kind === "failed") return Result.err(outcome.error);
    return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `unexpected outcome ${outcome.kind}` }));
}
