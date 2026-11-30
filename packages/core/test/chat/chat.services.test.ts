import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, rejectsErr, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  type Row, type TdbcConnection  } from "@novel-master/core";

import {  type MessageContent  } from "@novel-master/core/chat";
import {  TextBlocks  } from "@novel-master/core/chat";
import {  ChatServiceFactory, type SessionService } from "@novel-master/core/chat";
import {  SqliteSessionRepository  } from "@/domain/chat/repositories/impl/sqlite-session.repository.js";
import {  SqliteMessageCheckpointRepository  } from "@/domain/message-checkpoint/repositories/impl/sqlite-message-checkpoint.repository.js";
import {  deleteAndPurge, getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  DefaultProjectService  } from "@/service/chat/impl/project.service.js";
import {  DefaultSessionService  } from "@/service/chat/impl/session.service.js";
import {  SqliteProjectRepository  } from "@/domain/chat/repositories/impl/sqlite-project.repository.js";
import {  SqliteMessageRepository  } from "@/domain/chat/repositories/impl/sqlite-message.repository.js";
import {  SqliteVfsEntryRepository  } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import {  SqliteSkillDisabledRuleRepository  } from "@/domain/skills/repositories/impl/sqlite-skill-disabled-rule.repository.js";
import {  createSessionRunStateService  } from "@/service/session-run-state/create-session-run-state-service.js";
import {  createFailureInjector  } from "../helpers/failure-injection.js";
import {  openSqlCountingNovelMasterTestConnection  } from "../helpers/sql-counting-connection.js";
import {  ForkCopySeeder  } from "@/domain/chat/logic/fork-copy-seeder.js";
import {  TdbcTransaction  } from "@/infra/tdbc/logic/transaction-helper.js";
import {  VfsTreeCopy  } from "@/domain/vfs/logic/vfs-tree-copy.js";
import {  SqliteVfsContentStore  } from "@/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import type {  ChatMessageData  } from "@/domain/chat/model/message.js";
import {  AppError  } from "@/errors/app-error.js";
import {  Result  } from "@/errors/either.js";
import type {  Outcome  } from "@/errors/outcome.js";

function firstTextBlock(content: MessageContent): string {
    const block = content.blocks[0];
    assert.equal(block?.type, "text");
    return block!.type === "text" ? block.text : "";
}

async function assertNoSessionFsData(
    conn: TdbcConnection,
    sessionId: string,
): Promise<void> {
    const checkpoints = new SqliteMessageCheckpointRepository(conn);
    assert.equal((await checkpoints.listFilePointersForSession(sessionId)).length, 0);
}


novelMasterTestFixture();

describe("Chat services", () => {
    it("session create copies project template to session vfs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write("/a.md", "A");
        await pvfs.write("/sub/b.md", "B");

        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const paths = unwrap(await svfs.list("/", { recursive: true }))
            .filter((e) => e.kind === "file")
            .map((e) => e.path);
        assert.deepEqual(paths.sort(), ["/a.md", "/sub/b.md"]);
        assert.equal(unwrap(await svfs.read("/a.md")).content, "A");
    });

    it("project template changes after session create do not affect session vfs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write("/a.md", "A");
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);

        await pvfs.write("/a.md", "CHANGED", { versionCheck: false });
        await pvfs.write("/new.md", "NEW");

        assert.equal(unwrap(await svfs.read("/a.md")).content, "A");
        const paths = unwrap(await svfs.list("/", { recursive: true }))
            .filter((e) => e.kind === "file")
            .map((e) => e.path);
        assert.deepEqual(paths.sort(), ["/a.md"]);
    });

    it("empty template yields empty session vfs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create("Empty"));
        const session = unwrap(await ctx.sessions.create(project.id));
        const paths = unwrap(await ctx.sessionVfs(project.id, session.id).list("/"));
        assert.deepEqual(paths, []);
    });

    it("project rename updates name and updatedAtMs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create("Old Name"));
        const renamed = unwrap(await ctx.projects.rename(project.id, "New Name"));
        assert.equal(renamed.name, "New Name");
        assert.ok(renamed.updatedAtMs >= project.updatedAtMs);
        const loaded = unwrap(await ctx.projects.get(project.id));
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

        unwrap(await ctx.messages.truncateAfter(session.id, u1.id));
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

        unwrap(await ctx.messages.truncateAfter(session.id, null));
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
            files: [],
        });
        assert.equal(await checkpointRepo.hasCheckpoint(session.id, a1.id), true);

        unwrap(await ctx.messages.truncateAfter(session.id, u1.id));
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
        await svfs.write("/note.md", "edited");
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
            unwrap(await ctx.sessionVfs(project.id, forked.id).read("/note.md")).content,
            "edited",
        );
        assert.equal((outcomeValue(await ctx.messages.listBySession(session.id))).length, 3);
    });

    it("message fork titles session as sourceName_ckpt_n", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "新会话1"));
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
        await svfs.write("/note.md", "body");
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("hi")));
        unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("hey")));

        const copy = unwrap(await ctx.sessions.copy(session.id));
        assert.equal(copy.copyStatus, "copying", "占位落库即 copying");
        assert.equal(copy.copySourceSessionId, session.id);
        assert.equal((outcomeValue(await ctx.messages.listBySession(copy.id))).length, 0, "占位先无消息");

        unwrap(await distSessions(ctx.conn).resumeCopies());
        const done = unwrap(await ctx.sessions.get(copy.id));
        assert.equal(done.copyStatus, null, "复制完成清复制态");
        const copyVfs = ctx.sessionVfs(project.id, copy.id);
        assert.equal(unwrap(await copyVfs.read("/note.md")).content, "body");
        const copyMsgs = outcomeValue(await ctx.messages.listBySession(copy.id));
        assert.equal(copyMsgs.length, 2);
        assert.equal(firstTextBlock(copyMsgs[0]!.content), "hi");
        assert.equal(firstTextBlock(copyMsgs[1]!.content), "hey");
        assert.notEqual(copyMsgs[0]!.id, (outcomeValue(await ctx.messages.listBySession(session.id)))[0]!.id);

        await svfs.write("/note.md", "mutated", { versionCheck: false });
        assert.equal(unwrap(await copyVfs.read("/note.md")).content, "body");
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
        await ctx.sessionVfs(project.id, session.id).write("/cp.md", "v1", {
            versionCheck: false,
        });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const checkpointRepo = new SqliteMessageCheckpointRepository(ctx.conn);
        assert.equal(
            await checkpointRepo.hasCheckpoint(session.id, assistant.id),
            true,
        );
        assert.ok((await checkpointRepo.listFilePointersForSession(session.id)).length > 0);

        unwrap(await ctx.sessions.delete([session.id]));
        assert.equal(
            await checkpointRepo.hasCheckpoint(session.id, assistant.id),
            true,
            "标记阶段不清数据",
        );
        unwrap(await ctx.sessions.purgeDeleted());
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
            await ctx.sessionVfs(project.id, session.id).write("/cp.md", "v1", {
                versionCheck: false,
            });
            unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        }

        await deleteAndPurge(project.id);
        await assertNoSessionFsData(ctx.conn, s1.id);
        await assertNoSessionFsData(ctx.conn, s2.id);
    });

    it("session rename updates title", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "旧名"));
        const renamed = unwrap(await ctx.sessions.rename(session.id, "新名"));
        assert.equal(renamed.title, "新名");
        const loaded = unwrap(await ctx.sessions.get(session.id));
        assert.equal(loaded.title, "新名");
    });

    it("project copy copies template only", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        await ctx.projectVfs(project.id).write("/foo.md", "FOO");
        unwrap(await ctx.sessions.create(project.id));

        const copy = unwrap(await ctx.projects.copy(project.id));
        assert.equal(
            unwrap(await ctx.projectVfs(copy.id).read("/foo.md")).content,
            "FOO",
        );
        assert.equal((unwrap(await ctx.sessions.listByProject(copy.id))).length, 0);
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
    await ctx.projectVfs(project.id).write("/tpl.md", "T");
    await ctx.projectMetaVfs(project.id).write("/skill.md", "S");
    const assistant = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("hello")));
    await ctx.sessionVfs(project.id, session.id).write("/cp.md", "v1");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
    await ctx.sessionKkv.set(session.id, "test", "k", "v");
    await createSessionRunStateService(ctx.conn).upsert(runState(session.id, project.id, "settled"));
    await new SqliteSkillDisabledRuleRepository(ctx.conn).upsert(`project:${project.id}`, "some-skill");
    await ctx.conn.execute("INSERT INTO workplace_dir_rule (scope_key, logical_path) VALUES (?, '/'), (?, '/')", [`project:${project.id}`, `session:${session.id}`]);
    await ctx.conn.execute("INSERT INTO workplace_file_rule (scope_key, logical_path) VALUES (?, '/a.md'), (?, '/b.md')", [`project:${project.id}`, `session:${session.id}`]);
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
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM message_checkpoint_file WHERE session_id IN (" + placeholders + ")", sessionIds), 0, "检查点文件指针");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_file_cache_entry WHERE session_id IN (" + placeholders + ")", sessionIds), 0, "文件缓存引用");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_kkv_entry WHERE session_id IN (" + placeholders + ")", sessionIds), 0, "会话 kkv");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ? OR scope_key = ? OR scope_key LIKE ?", [`project:${projectId}`, `project:${projectId}:meta`, `session:${projectId}:%`]), 0, "VFS 三个 scope 的 entry");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_run_state WHERE project_id = ?", [projectId]), 0, "run_state");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM skill_disabled_rule WHERE scope_key = ?", [`project:${projectId}`]), 0, "技能负清单");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_dir_rule WHERE scope_key = ?", [`project:${projectId}`]), 0, "workplace 项目 scope 目录规则");
    assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_file_rule WHERE scope_key = ?", [`project:${projectId}`]), 0, "workplace 项目 scope 文件规则");
    for (const sessionId of sessionIds) {
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_dir_rule WHERE scope_key = ?", [`session:${sessionId}`]), 0, "workplace 会话 scope 目录规则");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_file_rule WHERE scope_key = ?", [`session:${sessionId}`]), 0, "workplace 会话 scope 文件规则");
    }
}

describe("project soft delete", () => {
    it("T-C1: 删除只标记——list/get/rename 立刻看不到，数据到 purgeDeleted 才清", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedFullProject(ctx, testIsolationSuffix());

        unwrap(await ctx.projects.delete([project.id]));

        assert.equal((await ctx.projects.list()).some((p) => p.id === project.id), false);
        assert.equal(unwrapErr(await ctx.projects.get(project.id)).key, "CHAT_NOT_FOUND");
        assert.equal(unwrapErr(await ctx.projects.rename(project.id, "x")).key, "CHAT_NOT_FOUND");
        // 标记与清理之间：会话行与其数据都还在，等后台清理。
        assert.equal((unwrap(await ctx.sessions.listByProject(project.id))).length, 1);
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id]), 1);

        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 1);
        await assertProjectPurged(ctx, project.id, [session.id]);
        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 0, "没有待清理项目时个数为 0");
    });

    it("T-C1: 批量里含已标记或不存在的 id 时整体回滚，另一个项目原样保留", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const a = unwrap(await ctx.projects.create(`A-${suffix}`));
        const b = unwrap(await ctx.projects.create(`B-${suffix}`));
        const sessionB = unwrap(await ctx.sessions.create(b.id));
        unwrap(await ctx.messages.append(sessionB.id, "assistant", TextBlocks.of("keep")));

        unwrap(await ctx.projects.delete([a.id]));
        const stale = unwrapErr(await ctx.projects.delete([b.id, a.id]));
        assert.equal(stale.key, "CHAT_NOT_FOUND");
        assert.equal(unwrapErr(await ctx.projects.delete([b.id, "no-such-project"])).key, "CHAT_NOT_FOUND");

        assert.deepEqual(unwrap(await ctx.projects.get(b.id)).name, `B-${suffix}`);
        assert.equal((await ctx.projects.list()).some((p) => p.id === b.id), true);
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [sessionB.id]), 1);
        unwrap(await ctx.projects.purgeDeleted());
        assert.equal(unwrap(await ctx.projects.get(b.id)).name, `B-${suffix}`, "purgeDeleted 不碰未标记的项目");
    });

    it("T-C1: 有会话 starting/running 时返回 PROJECT_BUSY，项目与运行状态都不变", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedFullProject(ctx, testIsolationSuffix());
        const runStates = createSessionRunStateService(ctx.conn);
        await runStates.upsert(runState(session.id, project.id, "running"));

        const busy = unwrapErr(await ctx.projects.delete([project.id]));
        assert.equal(busy.key, "PROJECT_BUSY");
        assert.ok((await ctx.projects.get(project.id)).ok);
        assert.equal((await ctx.projects.list()).some((p) => p.id === project.id), true);
        assert.notEqual(await runStates.get(session.id), null, "运行状态行未被删");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id]), 1);

        await runStates.upsert(runState(session.id, project.id, "starting"));
        assert.equal(unwrapErr(await ctx.projects.delete([project.id])).key, "PROJECT_BUSY");

        await runStates.upsert(runState(session.id, project.id, "settled"));
        unwrap(await ctx.projects.delete([project.id]));
        assert.equal(await runStates.get(session.id), null, "标记时删掉 run_state 行，避免重启水合出幽灵单元");
        unwrap(await ctx.projects.purgeDeleted());
    });

    it("T-C2: purgeDeleted 清掉 3 个项目，各域（含 workplace 两个 scope）无残留", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const seeded = await Promise.all([1, 2, 3].map((n) => seedFullProject(ctx, `${suffix}-${n}`)));
        for (const { project } of seeded) {
            unwrap(await ctx.projects.delete([project.id]));
        }
        assert.equal((await ctx.projects.list()).some((p) => seeded.some((s) => s.project.id === p.id)), false);
        // 前置：标记不清数据，下面每一域在清理前都有行——否则「无残留」断言是空转。
        for (const { project, session } of seeded) {
            for (const [sql, params] of [
                ["SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id]],
                ["SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [session.id]],
                ["SELECT COUNT(*) AS n FROM message_checkpoint_file WHERE session_id = ?", [session.id]],
                ["SELECT COUNT(*) AS n FROM session_kkv_entry WHERE session_id = ?", [session.id]],
                ["SELECT COUNT(*) AS n FROM skill_disabled_rule WHERE scope_key = ?", [`project:${project.id}`]],
                ["SELECT COUNT(*) AS n FROM workplace_dir_rule WHERE scope_key = ?", [`project:${project.id}`]],
                ["SELECT COUNT(*) AS n FROM workplace_file_rule WHERE scope_key = ?", [`session:${session.id}`]],
                ["SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ?", [`project:${project.id}`]],
                ["SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ?", [`project:${project.id}:meta`]],
                ["SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ?", [`session:${project.id}:${session.id}`]],
            ] as const) {
                assert.ok((await countRows(ctx.conn, sql, params)) > 0, `前置：清理前应有数据 —— ${sql} ${params.join(",")}`);
            }
        }

        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 3);
        assert.equal((await ctx.projects.list()).some((p) => seeded.some((s) => s.project.id === p.id)), false);
        for (const { project, session } of seeded) {
            await assertProjectPurged(ctx, project.id, [session.id]);
        }
    });

    it("T-C2: 清理在第二个会话的事务处被打断，重跑后仍清干净", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.projects.purgeDeleted());
        const { project } = await seedFullProject(ctx, testIsolationSuffix());
        const extra = [unwrap(await ctx.sessions.create(project.id)), unwrap(await ctx.sessions.create(project.id))];
        for (const session of extra) {
            unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("more")));
            await ctx.sessionVfs(project.id, session.id).write("/cp.md", "v1");
        }
        const sessionIds = unwrap(await ctx.sessions.listByProject(project.id)).map((s) => s.id);
        assert.equal(sessionIds.length, 3);
        unwrap(await ctx.projects.delete([project.id]));
        const entriesBefore = await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key LIKE ?", [`session:${project.id}:%`]);

        // 第 2 个事务（第 2 个会话）一进门就失败：第 1 个会话已提交清掉，其余原样。
        const interrupted = new DefaultProjectService({ conn: interruptAtTransaction(ctx.conn, 2), projects: new SqliteProjectRepository(ctx.conn), sessions: new SqliteSessionRepository(ctx.conn), messages: new SqliteMessageRepository(ctx.conn), vfs: new SqliteVfsEntryRepository(ctx.conn) });
        assert.equal((await interrupted.purgeDeleted()).ok, false);
        const remaining = await countRows(ctx.conn, `SELECT COUNT(*) AS n FROM chat_message WHERE session_id IN (${sessionIds.map(() => "?").join(", ")})`, sessionIds);
        const entriesAfter = await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key LIKE ?", [`session:${project.id}:%`]);
        assert.equal(remaining, 2, "被打断时只清掉了 1 个会话");
        assert.ok(entriesBefore > 0 && entriesAfter < entriesBefore, `会话 VFS 只清掉了一部分（${entriesBefore} → ${entriesAfter}）`);
        assert.equal(await ctx.conn.query("SELECT deleted_at_ms FROM chat_project WHERE id = ?", [project.id]).then((r) => r.length), 1, "标记保留等下一轮");

        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 1);
        await assertProjectPurged(ctx, project.id, sessionIds);
    });

    it("T-C2: 清理末尾发现标记之后才提交的进行中任务时跳过该项目，等下一轮", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.projects.purgeDeleted());
        const { project, session } = await seedFullProject(ctx, testIsolationSuffix());
        unwrap(await ctx.projects.delete([project.id]));
        const runStates = createSessionRunStateService(ctx.conn);
        await runStates.upsert(runState(session.id, project.id, "running"));

        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 0);
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_project WHERE id = ?", [project.id]), 1, "项目行保留");
        assert.notEqual(await runStates.get(session.id), null, "进行中的运行状态行未被删");
        assert.equal((await ctx.projects.list()).some((p) => p.id === project.id), false, "列表里仍看不到");

        await runStates.upsert(runState(session.id, project.id, "settled"));
        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 1);
        await assertProjectPurged(ctx, project.id, [session.id]);
    });

    it("T-C2: 清了 0 个项目时两个 GC 仍被调用；并发调用共用同一次清理", async () => {
        const ctx = await openSqlCountingNovelMasterTestConnection();
        try {
            const purgeA = ctx.projects.purgeDeleted();
            const purgeB = ctx.projects.purgeDeleted();
            assert.equal(purgeA, purgeB, "单飞：并发调用拿到同一个 promise");
            assert.equal(unwrap(await purgeA), 0);

            const gcDeletes = ctx.counter.all().filter((r) => r.kind === "DELETE" && (r.sql.includes("vfs_content_blob") || r.sql.includes("session_file_cache_blob")));
            assert.ok(gcDeletes.some((r) => r.sql.includes("vfs_content_blob")), "blob GC 被调用");
            assert.ok(gcDeletes.some((r) => r.sql.includes("session_file_cache_blob")), "文件缓存 GC 被调用");
        } finally {
            await ctx.conn.close();
        }
    });

    it("T-C2: 清理进行中新标记的项目在同一次 purgeDeleted 里被清掉，不留给下次启动", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.projects.purgeDeleted());
        const { project, session } = await seedFullProject(ctx, testIsolationSuffix());
        const late = unwrap(await ctx.projects.create(`P-Late-${testIsolationSuffix()}`));
        const lateSession = unwrap(await ctx.sessions.create(late.id));
        unwrap(await ctx.messages.append(lateSession.id, "assistant", TextBlocks.of("late")));
        unwrap(await ctx.projects.delete([project.id]));

        // 第一个清理事务开始前，另一个项目刚被标记。
        let marked = false;
        const conn: TdbcConnection = {
            execute: (sql, parameters) => ctx.conn.execute(sql, parameters),
            query: <T extends Row = Row>(sql: string, parameters?: readonly unknown[]) => ctx.conn.query<T>(sql, parameters),
            batch: (sql, parametersList) => ctx.conn.batch(sql, parametersList),
            transaction: <T>(fn: (tx: TdbcConnection) => Promise<T>) => {
                const run = () => ctx.conn.transaction(fn);
                if (marked) return run();
                marked = true;
                return ctx.projects.delete([late.id]).then((r) => {
                    assert.ok(r.ok);
                    return run();
                });
            },
            close: () => ctx.conn.close(),
        };
        const service = new DefaultProjectService({ conn, projects: new SqliteProjectRepository(conn), sessions: new SqliteSessionRepository(conn), messages: new SqliteMessageRepository(conn), vfs: new SqliteVfsEntryRepository(conn) });

        assert.equal(unwrap(await service.purgeDeleted()), 2, "两个已标记项目都在这一次里清掉");
        await assertProjectPurged(ctx, project.id, [session.id]);
        await assertProjectPurged(ctx, late.id, [lateSession.id]);
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_project WHERE id = ?", [late.id]), 0, "清理进行中标记的项目行已删");
    });

    it("T-C2: 末尾复查被跳过的项目不会被重看成死循环", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.projects.purgeDeleted());
        const { project, session } = await seedFullProject(ctx, testIsolationSuffix());
        unwrap(await ctx.projects.delete([project.id]));
        await createSessionRunStateService(ctx.conn).upsert(runState(session.id, project.id, "running"));
        const skipped = new SqliteProjectRepository(ctx.conn);
        let listed = 0;
        const counting = { ...skipped, listDeleted: async () => {
            listed += 1;
            return skipped.listDeleted();
        } };
        const service = new DefaultProjectService({ conn: ctx.conn, projects: counting, sessions: new SqliteSessionRepository(ctx.conn), messages: new SqliteMessageRepository(ctx.conn), vfs: new SqliteVfsEntryRepository(ctx.conn) });

        assert.equal(unwrap(await service.purgeDeleted()), 0);
        assert.equal(listed, 2, "只在开头与一轮结束时各列一次");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_project WHERE id = ?", [project.id]), 1, "被跳过的项目保留标记等下一轮");
    });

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
        assert.equal(unwrap(await ctx.projects.get(source.id)).name, source.name);
        assert.deepEqual((await ctx.projects.list()).find((p) => p.id === source.id), before.find((p) => p.id === source.id));
        assert.equal(unwrap(await ctx.state.getCurrentProjectId()), source.id);
    });

    it("T-C3: listByParentSession 只返回直接子会话，父会话不存在时 CHAT_NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`Sub-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await ctx.sessions.createSubSession(parent.id, project.id));
        const grandchild = unwrap(await ctx.sessions.createSubSession(child.id, project.id));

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

/**
 * resumeCopies 用 dist 产物链装配：驱动对嵌套事务的降级判定（TdbcError instanceof）
 * 在 tsx 混跑 src/dist 时跨产物失配——desktop / cli / mobile 的真实运行全部是同一
 * 产物链，只有测试里经 src 直构的 service 会踩；resumeCopies 的批量插入必须同产物。
 */
function distSessions(conn: TdbcConnection): SessionService {
    return ChatServiceFactory.createBundle(conn, {
        state: { getCurrentAgentId: async () => Result.ok(undefined), getCurrentModelId: async () => Result.ok(undefined) },
        agentRegistry: { listAgentIds: async () => [] },
    }).sessions;
}

describe("session soft delete / async copy", () => {
    /** 造一个「各域都有数据」的会话（复用项目夹具的域清单，但不删项目）。 */
    async function seedSessionWithData(ctx: ReturnType<typeof getNovelMasterTestContext>, suffix: string): Promise<{ project: { id: string }; session: { id: string } }> {
        const project = unwrap(await ctx.projects.create(`P-SSD-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const assistant = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("hello")));
        await ctx.sessionVfs(project.id, session.id).write("/cp.md", "v1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        await ctx.sessionKkv.set(session.id, "test", "k", "v");
        await createSessionRunStateService(ctx.conn).upsert(runState(session.id, project.id, "settled"));
        await ctx.conn.execute("INSERT INTO workplace_dir_rule (scope_key, logical_path) VALUES (?, '/')", [`session:${session.id}`]);
        await ctx.conn.execute("INSERT INTO workplace_file_rule (scope_key, logical_path) VALUES (?, '/a.md')", [`session:${session.id}`]);
        return { project, session };
    }

    /** 逐域断言该会话清理后无残留。 */
    async function assertSessionPurged(ctx: ReturnType<typeof getNovelMasterTestContext>, projectId: string, sessionId: string): Promise<void> {
        const conn = ctx.conn;
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM chat_session WHERE id = ?", [sessionId]), 0, "会话行");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [sessionId]), 0, "消息");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [sessionId]), 0, "检查点");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM message_checkpoint_file WHERE session_id = ?", [sessionId]), 0, "检查点文件指针");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_file_cache_entry WHERE session_id = ?", [sessionId]), 0, "文件缓存引用");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_kkv_entry WHERE session_id = ?", [sessionId]), 0, "会话 kkv");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ?", [`session:${projectId}:${sessionId}`]), 0, "VFS 会话 scope 的 entry");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM session_run_state WHERE session_id = ?", [sessionId]), 0, "run_state");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_dir_rule WHERE scope_key = ?", [`session:${sessionId}`]), 0, "workplace 会话 scope 目录规则");
        assert.equal(await countRows(conn, "SELECT COUNT(*) AS n FROM workplace_file_rule WHERE scope_key = ?", [`session:${sessionId}`]), 0, "workplace 会话 scope 文件规则");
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

        assert.equal(unwrap(await ctx.sessions.purgeDeleted()), 1);
        await assertSessionPurged(ctx, project.id, session.id);
    });

    it("T-S2: 树内有 starting/running run_state 时 delete 返回 SESSION_BUSY（带忙碌会话 id）且未标记", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await ctx.sessions.createSubSession(session.id, project.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("keep")));
        const runStates = createSessionRunStateService(ctx.conn);
        await runStates.upsert(runState(session.id, project.id, "running"));

        const busy = unwrapErr(await ctx.sessions.delete([session.id]));
        assert.equal(busy.key, "SESSION_BUSY");
        assert.equal((busy.details as { id: string }).id, session.id, "params 带第一个忙碌的会话 id");
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
        assert.equal(rows[0]!.deleted_at_ms, null, "未标记");
        assert.notEqual(await runStates.get(session.id), null, "运行状态行未被删");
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
        unwrap(await ctx.sessions.purgeDeleted());
    });

    it("T-S3: delete([a, busyB, c]) 整批失败，a/c 均未标记", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const a = unwrap(await ctx.sessions.create(project.id, "A"));
        const b = unwrap(await ctx.sessions.create(project.id, "B"));
        const c = unwrap(await ctx.sessions.create(project.id, "C"));
        await createSessionRunStateService(ctx.conn).upsert(runState(b.id, project.id, "running"));

        assert.equal(unwrapErr(await ctx.sessions.delete([a.id, b.id, c.id])).key, "SESSION_BUSY");
        for (const session of [a, b, c]) {
            const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
            assert.equal(rows[0]!.deleted_at_ms, null, `${session.title ?? session.id} 未标记`);
        }
    });

    it("T-S4: 删除带子会话的父会话，子孙行全部被标记；listByParentSession 不再返回", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, "parent"));
        const child = unwrap(await ctx.sessions.createSubSession(parent.id, project.id));
        const grandchild = unwrap(await ctx.sessions.createSubSession(child.id, project.id));

        unwrap(await ctx.sessions.delete([parent.id]));

        for (const session of [parent, child, grandchild]) {
            const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
            assert.equal(rows.length, 1);
            assert.notEqual(rows[0]!.deleted_at_ms, null, "子孙行全部被标记");
        }
        assert.deepEqual(unwrap(await ctx.sessions.listByParentSession(parent.id)).map((s) => s.id), []);
        assert.equal((unwrap(await ctx.sessions.listByProject(project.id))).some((s) => s.id === parent.id), false);

        unwrap(await ctx.sessions.purgeDeleted());
        await assertSessionPurged(ctx, project.id, parent.id);
        await assertSessionPurged(ctx, project.id, child.id);
        await assertSessionPurged(ctx, project.id, grandchild.id);
    });

    it("T-S5: purgeDeleted 后各域无残留（消息/checkpoint/VFS 前缀/workplace/session KKV/run_state/行）", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedSessionWithData(ctx, testIsolationSuffix());
        // 前置：清理前每一域都有行——否则「无残留」断言是空转。
        for (const [sql, params, label] of [
            ["SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [session.id], "消息"],
            ["SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [session.id], "检查点"],
            ["SELECT COUNT(*) AS n FROM session_kkv_entry WHERE session_id = ?", [session.id], "会话 kkv"],
            ["SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ?", [`session:${project.id}:${session.id}`], "VFS 会话 scope"],
            ["SELECT COUNT(*) AS n FROM session_run_state WHERE session_id = ?", [session.id], "run_state"],
            ["SELECT COUNT(*) AS n FROM workplace_dir_rule WHERE scope_key = ?", [`session:${session.id}`], "workplace 目录规则"],
            ["SELECT COUNT(*) AS n FROM workplace_file_rule WHERE scope_key = ?", [`session:${session.id}`], "workplace 文件规则"],
        ] as const) {
            assert.ok((await countRows(ctx.conn, sql, params)) > 0, `前置：清理前应有数据 —— ${label}`);
        }

        unwrap(await ctx.sessions.delete([session.id]));
        assert.equal(unwrap(await ctx.sessions.purgeDeleted()), 1);
        await assertSessionPurged(ctx, project.id, session.id);
        assert.equal(unwrap(await ctx.sessions.purgeDeleted()), 0, "没有待清理会话时个数为 0");
    });

    it("T-S9: 清理持续抛错时不重复处理、不死循环，返回 err；下轮干净连接能清掉", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedSessionWithData(ctx, testIsolationSuffix());
        unwrap(await ctx.sessions.delete([session.id]));

        const repo = new SqliteSessionRepository(ctx.conn);
        let listed = 0;
        const countingRepo: typeof repo = { ...repo, listDeleted: async () => {
            listed += 1;
            return repo.listDeleted();
        } };
        const failingConn: TdbcConnection = {
            execute: (sql, parameters) => ctx.conn.execute(sql, parameters),
            query: <T extends Row = Row>(sql: string, parameters?: readonly unknown[]) => ctx.conn.query<T>(sql, parameters),
            batch: (sql, parametersList) => ctx.conn.batch(sql, parametersList),
            transaction: <T>(_fn: (tx: TdbcConnection) => Promise<T>) => Promise.reject(new Error("boom")),
            close: () => ctx.conn.close(),
        };
        const service = new DefaultSessionService({ conn: failingConn, projects: new SqliteProjectRepository(ctx.conn), sessions: countingRepo, messages: new SqliteMessageRepository(ctx.conn), vfs: new SqliteVfsEntryRepository(ctx.conn), state: ctx.state, agentRegistry: ctx.agentRegistry });

        const failed = await service.purgeDeleted();
        assert.equal(failed.ok, false, "持续抛错返回 err");
        assert.equal(listed, 2, "只在开头与一轮结束时各列一次（handled 集合防重看）");
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [session.id]);
        assert.equal(rows.length, 1, "标记保留等下一轮");

        assert.equal(unwrap(await ctx.sessions.purgeDeleted()), 1, "干净连接的下一轮清掉");
        await assertSessionPurged(ctx, project.id, session.id);
    });

    it("T-S6: 清理进行中新标记的会话在同一次 purgeDeleted 里被清掉", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedSessionWithData(ctx, testIsolationSuffix());
        const lateProject = unwrap(await ctx.projects.create(`P-Late-${testIsolationSuffix()}`));
        const lateSession = unwrap(await ctx.sessions.create(lateProject.id));
        unwrap(await ctx.messages.append(lateSession.id, "assistant", TextBlocks.of("late")));
        unwrap(await ctx.sessions.delete([session.id]));

        // 第一个清理事务开始前，另一个会话刚被标记。
        let marked = false;
        const conn: TdbcConnection = {
            execute: (sql, parameters) => ctx.conn.execute(sql, parameters),
            query: <T extends Row = Row>(sql: string, parameters?: readonly unknown[]) => ctx.conn.query<T>(sql, parameters),
            batch: (sql, parametersList) => ctx.conn.batch(sql, parametersList),
            transaction: <T>(fn: (tx: TdbcConnection) => Promise<T>) => {
                const run = () => ctx.conn.transaction(fn);
                if (marked) return run();
                marked = true;
                return ctx.sessions.delete([lateSession.id]).then((r) => {
                    assert.ok(r.ok);
                    return run();
                });
            },
            close: () => ctx.conn.close(),
        };
        const service = new DefaultSessionService({ conn, projects: new SqliteProjectRepository(ctx.conn), sessions: new SqliteSessionRepository(ctx.conn), messages: new SqliteMessageRepository(ctx.conn), vfs: new SqliteVfsEntryRepository(ctx.conn), state: ctx.state, agentRegistry: ctx.agentRegistry });

        assert.equal(unwrap(await service.purgeDeleted()), 2, "两个已标记会话都在这一次里清掉");
        await assertSessionPurged(ctx, project.id, session.id);
        await assertSessionPurged(ctx, lateProject.id, lateSession.id);
    });

    it("T-S6: 并发两次 purgeDeleted 共用同一次清理（单飞）", async () => {
        const ctx = await openSqlCountingNovelMasterTestConnection();
        try {
            const purgeA = ctx.sessions.purgeDeleted();
            const purgeB = ctx.sessions.purgeDeleted();
            assert.equal(purgeA, purgeB, "单飞：并发调用拿到同一个 promise");
            assert.equal(unwrap(await purgeA), 0);

            const gcDeletes = ctx.counter.all().filter((r) => r.kind === "DELETE" && (r.sql.includes("vfs_content_blob") || r.sql.includes("session_file_cache_blob")));
            assert.ok(gcDeletes.some((r) => r.sql.includes("vfs_content_blob")), "blob GC 被调用");
            assert.ok(gcDeletes.some((r) => r.sql.includes("session_file_cache_blob")), "文件缓存 GC 被调用");
        } finally {
            await ctx.conn.close();
        }
    });

    it("T-S7: 项目 purge 对「项目内已软删的会话」仍能清掉（不过滤语句枚举）", async () => {
        const ctx = getNovelMasterTestContext();
        const { project, session } = await seedSessionWithData(ctx, testIsolationSuffix());
        unwrap(await ctx.sessions.delete([session.id]), "先软删会话");

        unwrap(await ctx.projects.delete([project.id]));
        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 1);
        await assertSessionPurged(ctx, project.id, session.id);
    });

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
        const child = unwrap(await ctx.sessions.createSubSession(parent.id, project.id));
        await ctx.conn.execute("UPDATE chat_session SET updated_at_ms = 1000 WHERE id = ?", [parent.id]);
        await ctx.conn.execute("UPDATE chat_session SET updated_at_ms = 1000 WHERE id = ?", [child.id]);

        unwrap(await ctx.messages.append(child.id, "user", TextBlocks.of("to child")));

        assert.equal((unwrap(await ctx.sessions.get(parent.id))).updatedAtMs, 1000, "子会话消息不冒泡到父会话");
        assert.ok((unwrap(await ctx.sessions.get(child.id))).updatedAtMs > 1000);
    });

    it("T-A1: fork 标题编号不受「已标记未 purge」会话影响", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, "编号源"));
        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        const deleted = unwrap(await ctx.sessions.create(project.id, "编号源_ckpt_7"));
        unwrap(await ctx.sessions.delete([deleted.id]));

        const forked = unwrap(await ctx.messages.fork(session.id, m1.id));

        assert.equal(forked.title, "编号源_ckpt_1", "已删行不参与编号");
        unwrap(await ctx.sessions.purgeDeleted());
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
        unwrap(await distSessions(ctx.conn).resumeCopies());
    });

    it("T-C2: resumeCopies 后占位转正——消息数/边界一致、checkpoint 按文件有无、VFS 前缀与 workplace scope 存在", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        // 来源 A：带 VFS 文件；来源 B：无文件。
        const withFile = unwrap(await ctx.projects.create(`P-CPF-${suffix}`));
        const srcA = unwrap(await ctx.sessions.create(withFile.id, "srcA"));
        await ctx.sessionVfs(withFile.id, srcA.id).write("/cp.md", "v1");
        await ctx.conn.execute("INSERT INTO workplace_file_rule (scope_key, logical_path) VALUES (?, '/cp.md')", [`session:${srcA.id}`]);
        for (const text of ["1", "2", "3"]) {
            unwrap(await ctx.messages.append(srcA.id, "user", TextBlocks.of(text)));
        }
        const noFile = unwrap(await ctx.projects.create(`P-CNF-${suffix}`));
        const srcB = unwrap(await ctx.sessions.create(noFile.id, "srcB"));
        unwrap(await ctx.messages.append(srcB.id, "user", TextBlocks.of("only")));

        const copyA = unwrap(await ctx.sessions.copy(srcA.id));
        const copyB = unwrap(await ctx.sessions.copy(srcB.id));
        assert.equal((await distSessions(ctx.conn).resumeCopies()).ok, true);

        assert.equal((unwrap(await ctx.sessions.get(copyA.id))).copyStatus, null);
        assert.equal((unwrap(await ctx.sessions.get(copyB.id))).copyStatus, null);
        const msgsA = outcomeValue(await ctx.messages.listBySession(copyA.id));
        assert.equal(msgsA.length, 3, "消息数 = 来源 seq <= 边界的条数");
        assert.deepEqual(msgsA.map((m) => m.seq), [1, 2, 3], "保留来源 seq");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [copyA.id]), 3, "有文件时每条消息都有 checkpoint");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint_file WHERE session_id = ?", [copyA.id]), 3, "文件指针与来源树一致");
        assert.ok(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ?", [`session:${withFile.id}:${copyA.id}`]) > 0, "VFS 前缀复制");
        assert.ok(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM workplace_file_rule WHERE scope_key = ?", [`session:${copyA.id}`]) > 0, "workplace 会话 scope 复制");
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
        unwrap(await distSessions(ctx.conn).resumeCopies());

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
        unwrap(await ctx.sessions.purgeDeleted());

        unwrap(await distSessions(ctx.conn).resumeCopies());
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [copy.id]);
        assert.equal(rows.length, 1, "占位行仍在（标记删除，等下一轮 purge）");
        assert.notEqual(rows[0]!.deleted_at_ms, null, "占位被标记删除");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [copy.id]), 0, "无残留消息");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ?", [`session:${project.id}:${copy.id}`]), 0, "无残留 VFS");
        unwrap(await ctx.sessions.purgeDeleted());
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
        const service = ChatServiceFactory.createBundle(wrapper, {
            state: { getCurrentAgentId: async () => Result.ok(undefined), getCurrentModelId: async () => Result.ok(undefined) },
            agentRegistry: { listAgentIds: async () => [] },
        }).sessions;
        assert.equal((await service.resumeCopies()).ok, false, "批 2 失败整体返回 err");
        assert.equal((unwrap(await ctx.sessions.get(copy.id))).copyStatus, "failed", "占位标 failed");

        assert.equal((await distSessions(ctx.conn).resumeCopies()).ok, true, "failed 不自动重试");
        assert.equal((unwrap(await ctx.sessions.get(copy.id))).copyStatus, "failed");

        unwrap(await ctx.sessions.delete([copy.id]), "failed 占位可删除");
        assert.notEqual(await ctx.conn.query("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [copy.id]).then((r) => r[0]!.deleted_at_ms), null);
        unwrap(await ctx.sessions.purgeDeleted());
        await assertSessionPurged(ctx, project.id, copy.id);
    });

    it("T-C9: 来源项目被标记删除并 purge（占位被连带硬删）后 resumeCopies 不抛错、无孤儿行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.sessionVfs(project.id, session.id).write("/cp.md", "v1");
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));

        const copy = unwrap(await ctx.sessions.copy(session.id));
        unwrap(await ctx.projects.delete([project.id]));
        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 1, "项目 purge 连带硬删占位行");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_session WHERE id = ?", [copy.id]), 0, "占位行已被硬删");

        assert.equal((await distSessions(ctx.conn).resumeCopies()).ok, true, "不抛错");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id IN (?, ?)", [session.id, copy.id]), 0, "不留指向已消失会话的消息");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key IN (?, ?)", [`session:${project.id}:${session.id}`, `session:${project.id}:${copy.id}`]), 0, "不留孤儿 VFS 行");
    });

    it("T-C6: 步骤 3 完成后、消息批未完的中断态重跑 resumeCopies，从头重做无重复消息", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        await ctx.sessionVfs(project.id, session.id).write("/cp.md", "v1");
        for (const text of ["1", "2", "3"]) {
            unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of(text)));
        }
        const copy = unwrap(await ctx.sessions.copy(session.id));

        // 直构中间态：手工执行事务 1（VFS + revision + workplace）与首批（前 2 条），
        // 模拟「复制到一半进程被杀」。不向 resumeCopies 注异常（那会转 failed）。
        const all = outcomeValue(await ctx.messages.listBySession(session.id));
        await ctx.conn.transaction(async (tx) => {
            const r = ChatServiceFactory.createRepoDeps(tx);
            const vfsCopied = await VfsTreeCopy.copyTree({ repo: r.vfs, from: { scope: { scopeKey: `session:${project.id}:${session.id}` }, pathPrefix: "/" }, to: { scope: { scopeKey: `session:${project.id}:${copy.id}` }, pathPrefix: "/" }, contentStore: new SqliteVfsContentStore(tx) });
            assert.equal(vfsCopied.kind, "completed");
            await TdbcTransaction.unwrapOrRollback(await ForkCopySeeder.prepareTarget(tx, { projectId: project.id, sourceSessionId: session.id, targetSessionId: copy.id }));
        });
        await new SqliteMessageRepository(ctx.conn).batchInsert(all.slice(0, 2).map((m) => ({ ...m, id: `half-${m.seq}`, sessionId: copy.id })));
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [copy.id]), 2, "前置：中断态已有半批消息");

        unwrap(await distSessions(ctx.conn).resumeCopies());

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
        unwrap(await distSessions(ctx.conn).resumeCopies());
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
        unwrap(await distSessions(ctx.conn).resumeCopies());
        unwrap(await ctx.sessions.purgeDeleted());
    });
});

/** Outcome → Result 视图：让 unwrapErr 能断言 Outcome.failed 的 error。 */
function outcomeAsResult<T>(outcome: Outcome<T>): Result<T, AppError> {
    if (outcome.kind === "completed") return Result.ok(outcome.value);
    if (outcome.kind === "failed") return Result.err(outcome.error);
    return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `unexpected outcome ${outcome.kind}` }));
}
