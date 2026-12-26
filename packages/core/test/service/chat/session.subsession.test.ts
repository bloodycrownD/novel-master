/**
 * agent-subagent M1 / Step 2-3 SessionService 子会话能力测试。
 *
 * 覆盖：
 *  - T-S2：createSubSession 创建的 session parentSessionId 正确；
 *          listByProject 不返回子 session；listByParentSession 返回子 session。
 *  - T-S3：删父 session 级联删子（messages/fs/kkv/vfs 全清）；项目删除同理。
 *  - T-S4（P2-13）：copy / fork 带子 session 的主会话后，新主会话 parentSessionId=null，
 *          原父的子 session 不会被挂到新主会话下。
 *
 * @module test/service/chat/session.subsession.test
 */

import {  outcomeValue  } from "../../helpers/outcome-value.js";
import {  unwrap, rejectsErr  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { type TdbcConnection } from "@novel-master/core/driver/tdbc";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  SessionRepository  } from "../../../src/internal/domain/repository/session/impl/session.repository.js";
import { getInternalRow } from "../../helpers/fresh-core.js";

/** createSubSession 仅管理器有：取登记表里的 sessionManager 行。 */
function sessionManagerFor(_ctx: ReturnType<typeof getNovelMasterTestContext>) {
    return getInternalRow("sessionManager");
}
import { TdbcTemplate } from "../../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  deleteAndPurge, getNovelMasterTestContext, novelMasterTestFixture, purgeSoftDeleted, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 直连 chat_session 行，读取 parent_session_id 原始列值（绕开 model 映射做断言）。 */
async function readParentSessionId(
    conn: TdbcConnection,
    sessionId: string,
): Promise<string | null> {
    const rows = await conn.query<{ parent_session_id: string | null }>(
        `SELECT parent_session_id FROM chat_session WHERE id = ?`,
        [sessionId],
    );
    if (rows.length === 0) {
        return undefined as unknown as null;
    }
    return rows[0]!.parent_session_id;
}

describe("SessionSubsession T-S2：createSubSession 基本行为", () => {
    it("createSubSession 写入的 session parentSessionId 正确，且不碰 VFS", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, { title: "父会话" }));

        const child = unwrap(await sessionManagerFor(ctx).createSubSession(
            parent.id,
            project.id,
            "查大纲",
        ));

        assert.equal(child.parentSessionId, parent.id);
        assert.equal(child.projectId, project.id);
        assert.equal(child.title, "查大纲");

        // DB 行也应正确写入 parent_session_id。
        assert.equal(await readParentSessionId(ctx.conn, child.id), parent.id);

        // createSubSession 不应建 child VFS scope：子 session scope 读不到任何文件，
        // 也不应继承父 scope 的模板内容（父 scope 此时也没写文件，所以两边都空）。
        // 统一路径模型：scope_key 列已退役，等价断言是 child 会话子树没有任何行。
        const entryRows = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n FROM vfs_entry
             WHERE path >= ? AND path < ?`,
            [
                `/projects/${project.id}/sessions/${child.id}/workplace`,
                `/projects/${project.id}/sessions/${child.id}/workplace0`,
            ],
        );
        assert.equal(entryRows[0]!.n, 0, "createSubSession 不应建 child VFS scope");
    });

    it("createSubSession 父不存在时抛 NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        await rejectsErr(
            () => sessionManagerFor(ctx).createSubSession("nope-not-exist", project.id, "x"),
            (error: unknown) =>
                error instanceof Error && /session/i.test(error.message),
        );
    });

    it("listByProject 不返回子 session；listByParentSession 返回子 session", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, { title: "父" }));
        const child1 = unwrap(await sessionManagerFor(ctx).createSubSession(
            parent.id,
            project.id,
            "c1",
        ));
        unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id, "c2"));

        // 仓储层 listByProject 应过滤掉子 session。
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const projectSessions = unwrap(await repo.queryByParams({ projectId: project.id, parentSessionId: null, deleted: false }));
        assert.equal(projectSessions.length, 1);
        assert.equal(projectSessions[0]!.id, parent.id);

        // listByParentSession 只返回直接子。
        const children = unwrap(await repo.queryByParams({ parentSessionId: parent.id, deleted: false }));
        assert.equal(children.length, 2);
        const childIds = new Set(children.map((s) => s.id));
        assert.ok(childIds.has(child1.id));
        for (const c of children) {
            assert.equal(c.parentSessionId, parent.id);
        }

        // service 层 queryByParams（parentSessionId: null）同样只返顶层。
        const serviceList = unwrap(await ctx.sessions.queryByParams({ projectId: project.id, parentSessionId: null }));
        assert.equal(serviceList.length, 1);
        assert.equal(serviceList[0]!.id, parent.id);
    });
});

describe("SessionSubsession T-S3：删父 session 级联删子", () => {
    it("delete 父 session 级联标记全部子 session，purge 后行与 messages 一并清", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, { title: "父" }));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(
            parent.id,
            project.id,
            "c",
        ));
        const grandchild = unwrap(await sessionManagerFor(ctx).createSubSession(
            child.id,
            project.id,
            "gc",
        ));

        // 给子 / 孙 各写一条消息，验证级联清消息。
        unwrap(await ctx.messages.append(child.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("子消息")).build()));
        unwrap(await ctx.messages.append(grandchild.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("孙消息")).build()));

        // 软删：delete 整树标记（行保留、数据不动），purge 才真删。
        unwrap(await ctx.sessions.deleteByParams({ ids: [parent.id] }));
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        for (const session of [parent, child, grandchild]) {
            const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>(
                `SELECT deleted_at_ms FROM chat_session WHERE id = ?`,
                [session.id],
            );
            assert.equal(rows.length, 1);
            assert.notEqual(rows[0]!.deleted_at_ms, null, "子孙行全部被标记");
        }

        await purgeSoftDeleted();

        // purge 后父 / 子 / 孙行都没了。
        assert.equal(unwrap(await repo.queryById(parent.id)), null);
        assert.equal(unwrap(await repo.queryById(child.id)), null);
        assert.equal(unwrap(await repo.queryById(grandchild.id)), null);

        // 消息也被级联清。
        assert.deepEqual(unwrap(await ctx.messages.queryByParams({ sessionId: child.id })), []);
        assert.deepEqual(unwrap(await ctx.messages.queryByParams({ sessionId: grandchild.id })), []);
    });

    it("delete 单独子 session 不影响父与兄弟", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, { title: "父" }));
        const c1 = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id, "c1"));
        const c2 = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id, "c2"));

        // 软删：只标记 c1 自身，父与兄弟未标记。
        unwrap(await ctx.sessions.deleteByParams({ ids: [c1.id] }));

        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        assert.notEqual((unwrap(await repo.queryById(c1.id)))?.deletedAtMs ?? null, null, "c1 被标记");
        assert.equal((unwrap(await repo.queryById(parent.id)))?.deletedAtMs ?? null, null);
        assert.equal((unwrap(await repo.queryById(c2.id)))?.deletedAtMs ?? null, null);

        await purgeSoftDeleted();
        assert.equal(unwrap(await repo.queryById(c1.id)), null);
        assert.ok((unwrap(await repo.queryById(parent.id))) != null);
        assert.ok((unwrap(await repo.queryById(c2.id))) != null);

        const remaining = unwrap(await repo.queryByParams({ parentSessionId: parent.id, deleted: false }));
        assert.equal(remaining.length, 1);
        assert.equal(remaining[0]!.id, c2.id);
    });

    it("deleteByProject（项目删除）级联清理主会话及其全部子 session", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, { title: "父" }));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(
            parent.id,
            project.id,
            "c",
        ));
        unwrap(await ctx.messages.append(child.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("子消息")).build()));

        await deleteAndPurge(project.id);

        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        assert.equal(unwrap(await repo.queryById(parent.id)), null);
        assert.equal(unwrap(await repo.queryById(child.id)), null);
        // 子 session 的消息也应被清掉（项目删除路径走 BFS 展开了子 session）。
        assert.deepEqual(unwrap(await ctx.messages.queryByParams({ sessionId: child.id })), []);
    });
});

describe("SessionSubsession T-S4（P2-13）：copy/fork 不继承 parent 关系", () => {
    it("copy 带子 session 的主会话后，新主会话 parentSessionId=null 且不带子", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, { title: "父" }));
        unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id, "子"));

        const copy = unwrap(await ctx.sessions.copy(parent.id));

        // 新主会话是独立主会话：parentSessionId=null。
        assert.equal(copy.parentSessionId, null);
        assert.equal(await readParentSessionId(ctx.conn, copy.id), null);

        // 原 parent 的子 session 不应挂到 copy 下。
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const childrenOfCopy = unwrap(await repo.queryByParams({ parentSessionId: copy.id, deleted: false }));
        assert.equal(childrenOfCopy.length, 0);

        // 原 parent 的子 session 仍挂在原 parent 下（未被偷走）。
        const childrenOfOriginal = unwrap(await repo.queryByParams({ parentSessionId: parent.id, deleted: false }));
        assert.equal(childrenOfOriginal.length, 1);
    });

    it("messages.fork 带子 session 的主会话后，forked session parentSessionId=null", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, { title: "父" }));
        unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id, "子"));
        const m1 = unwrap(await ctx.messages.append(parent.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        unwrap(await ctx.messages.append(parent.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("2")).build()));

        const forked = unwrap(await ctx.messages.fork(parent.id, m1.id));

        assert.equal(forked.parentSessionId, null);
        assert.equal(await readParentSessionId(ctx.conn, forked.id), null);

        // fork 出的会话也不应带上原 parent 的子 session。
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        assert.equal((unwrap(await repo.queryByParams({ parentSessionId: forked.id, deleted: false }))).length, 0);
    });
});
