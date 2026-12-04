/**
 * 后台清理收敛模块的锁：项目 purge 与会话 purge 共用 {@link BackgroundPurge}
 * 的公共流程（队列按 handled 去重 / 逐项小事务 / 失败不中断整批 / 重列队列续清 /
 * 末尾恰好一轮 blob GC + 文件缓存 GC），会话数据五步清共用 {@link SessionDataPurge.clear}。
 *
 * 每种 purge 各跑三种情形 + 一条 ref_count 对账：
 *  - **中途失败一项**：注入域错误（经 TdbcError.cause 过事务边界）在第一项的事务里抛，
 *    断言返回 err(首错)、另一项已被清掉、失败项保留软删标记与数据。
 *  - **被打断后重启续清**：第一项清完后第二项失败，重跑只清剩余项、已清项不在队列
 *    （重复清为空操作）、计数正确。
 *  - **末尾 GC 恰好一轮**：SQL 文本计数观测整轮 purgeDeleted 里 ContentStore.gc 的
 *    DELETE 序列与文件缓存 gc 各恰好一次，且发生在队列清空（最后一行删除）之后。
 *  - **对账（会话）**：purge 后被删会话 scope 的 ref_count 降量 == 被删指针总数 +
 *    活头释放数——指针按对聚合全减（依赖工作包 1 的库端聚合递减；旧 IN 写法同对只
 *    更新一次，降量会短缺 (captures-1)/对），活头各 -1 后 revision 行被 GC 物理回收。
 *
 * @module test/chat/background-purge
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Row, type TdbcConnection } from "@novel-master/core";
import { TextBlocks } from "@novel-master/core/chat";
import { AppError } from "@/errors/app-error.js";
import { SqliteProjectRepository } from "@/domain/chat/repositories/impl/sqlite-project.repository.js";
import { SqliteSessionRepository } from "@/domain/chat/repositories/impl/sqlite-session.repository.js";
import { SqliteMessageRepository } from "@/domain/chat/repositories/impl/sqlite-message.repository.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { LogicalPath } from "@/domain/vfs/logic/vfs-path-mapper.js";
import { DefaultProjectService } from "@/service/chat/impl/project.service.js";
import { DefaultSessionService } from "@/service/chat/impl/session.service.js";
import { createFailureInjector } from "../helpers/failure-injection.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { openSqlCountingNovelMasterTestConnection, type SqlCounter } from "../helpers/sql-counting-connection.js";
import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

type Ctx = ReturnType<typeof getNovelMasterTestContext>;

/** 造一个「各域都有数据」的会话（消息 / 检查点指针 / 会话 VFS / kkv）。 */
async function seedSessionWithData(ctx: Ctx, suffix: string): Promise<{ readonly projectId: string; readonly sessionId: string }> {
    const project = unwrap(await ctx.projects.create(`P-BP-${suffix}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    await ctx.sessionVfs(project.id, session.id).write("/bp.md", "v1");
    const msg = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("bp")));
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, msg.id));
    await ctx.sessionKkv.set(session.id, "bp", "k", "v");
    return { projectId: project.id, sessionId: session.id };
}

/** listDeleted 按 created_at_ms 排序：显式钉住队序，注入失败要打在第一个进队项上。 */
async function pinQueueOrder(conn: TdbcConnection, table: "chat_project" | "chat_session", ids: readonly string[]): Promise<void> {
    for (const [i, id] of ids.entries()) {
        await conn.execute(`UPDATE ${table} SET created_at_ms = ? WHERE id = ?`, [1000 + i, id]);
    }
}

/** 包一层连接：第 `failAt` 个事务一进门就抛 `error`（其余事务放行）——注入失败沿驱动事务边界包成 TdbcError.cause。 */
function failTxAtWith(conn: TdbcConnection, failAt: number, error: unknown): TdbcConnection {
    const injector = createFailureInjector({ failAt, makeError: () => error });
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

/** 包一层连接：第 `at` 个事务回调体一进门先偷偷软删 `sessionId`（模拟清理进行中新落下的标记）。 */
function markDeletedInsideTxAt(conn: TdbcConnection, at: number, sessionId: string): TdbcConnection {
    let seen = 0;
    return {
        execute: (sql, parameters) => conn.execute(sql, parameters),
        query: <T extends Row = Row>(sql: string, parameters?: readonly unknown[]) => conn.query<T>(sql, parameters),
        batch: (sql, parametersList) => conn.batch(sql, parametersList),
        transaction: <T>(fn: (tx: TdbcConnection) => Promise<T>) => {
            seen += 1;
            return conn.transaction(async (tx) => {
                if (seen === at) {
                    await tx.execute("UPDATE chat_session SET deleted_at_ms = ? WHERE id = ?", [Date.now(), sessionId]);
                }
                return fn(tx);
            });
        },
        close: () => conn.close(),
    };
}

function sessionServiceOn(conn: TdbcConnection, ctx: Ctx): DefaultSessionService {
    return new DefaultSessionService({ conn, projects: new SqliteProjectRepository(ctx.conn), sessions: new SqliteSessionRepository(ctx.conn), messages: new SqliteMessageRepository(ctx.conn), vfs: new SqliteVfsEntryRepository(ctx.conn), state: ctx.state, agentRegistry: ctx.agentRegistry });
}

function projectServiceOn(conn: TdbcConnection, ctx: Ctx): DefaultProjectService {
    return new DefaultProjectService({ conn, projects: new SqliteProjectRepository(ctx.conn), sessions: new SqliteSessionRepository(ctx.conn), messages: new SqliteMessageRepository(ctx.conn), vfs: new SqliteVfsEntryRepository(ctx.conn) });
}

async function countRows(conn: TdbcConnection, sql: string, parameters: readonly unknown[]): Promise<number> {
    const rows = await conn.query<{ n: number }>(sql, parameters);
    return Number(rows[0]!.n);
}

/** 会话 scope 下全部 revision 的 ref_count 之和（entry JOIN 圈定）。 */
async function scopeRefSum(conn: TdbcConnection, scopeKey: string): Promise<number> {
    const rows = await conn.query<{ s: number }>(
        `SELECT COALESCE(SUM(r.ref_count), 0) AS s
         FROM vfs_revision r JOIN vfs_entry e ON e.entry_id = r.entry_id
         WHERE e.scope_key = ?`,
        [scopeKey],
    );
    return Number(rows[0]!.s);
}

/** 断言该会话已被彻底清掉（行 / 消息 / 检查点指针 / VFS 会话 scope）。 */
async function assertSessionGone(ctx: Ctx, projectId: string, sessionId: string): Promise<void> {
    assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_session WHERE id = ?", [sessionId]), 0, "会话行已删");
    assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [sessionId]), 0, "消息已清");
    assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint_file WHERE session_id = ?", [sessionId]), 0, "检查点指针已清");
    assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ?", [`session:${projectId}:${sessionId}`]), 0, "VFS 会话 scope 已清");
}

/** 断言该项目已被彻底清掉（行 + 其下会话无残留）。 */
async function assertProjectGone(ctx: Ctx, projectId: string, sessionIds: readonly string[]): Promise<void> {
    assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_project WHERE id = ?", [projectId]), 0, "项目行已删");
    for (const sessionId of sessionIds) await assertSessionGone(ctx, projectId, sessionId);
}

/** 恰好一轮「needle 指认的 DELETE」+ 它发生在队列清空（最后一行删除）之后。 */
function assertSingleGcAfterQueue(counter: SqlCounter, gcNeedles: readonly string[], lastQueueDeleteNeedles: readonly string[]): void {
    const flat = (s: string) => s.replace(/\s+/g, " ");
    const records = counter.all();
    const matching = (needle: string) => records.map((r, i) => (r.kind === "DELETE" && flat(r.sql).includes(flat(needle)) ? i : -1));
    const indexOfFirst = (needle: string) => matching(needle).find((i) => i >= 0) ?? -1;
    const indexOfLast = (needle: string) => Math.max(...matching(needle));
    for (const needle of gcNeedles) {
        assert.equal(matching(needle).filter((i) => i >= 0).length, 1, `恰好一轮：${needle}`);
    }
    const gcFirst = Math.min(...gcNeedles.map(indexOfFirst));
    const queueLast = Math.max(...lastQueueDeleteNeedles.map(indexOfLast));
    assert.ok(queueLast >= 0, "前置：队列清空应产生行删除");
    assert.ok(gcFirst > queueLast, `GC（index ${gcFirst}）应发生在队列清空（最后一行删除 index ${queueLast}）之后`);
}

describe("BackgroundPurge 会话 purge", () => {
    it("中途失败一项：返回 err(首错)，另一项已被清掉，失败项保留标记", async () => {
        const ctx = getNovelMasterTestContext();
        // 先清空上一用例遗留的待清理项：队列钉序与注入事务号都按「队列只有本用例的项」设计。
        unwrap(await ctx.sessions.purgeDeleted());
        const a = await seedSessionWithData(ctx, testIsolationSuffix());
        const b = await seedSessionWithData(ctx, testIsolationSuffix());
        unwrap(await ctx.sessions.delete([a.sessionId]));
        unwrap(await ctx.sessions.delete([b.sessionId]));
        await pinQueueOrder(ctx.conn, "chat_session", [a.sessionId, b.sessionId]);

        const injected = new AppError("CHAT_INVALID_ARGUMENT", { detail: "injected purge failure" });
        const failed = await sessionServiceOn(failTxAtWith(ctx.conn, 1, injected), ctx).purgeDeleted();
        assert.equal(failed.ok, false, "首项失败返回 err");
        assert.equal(unwrapErr(failed).key, "CHAT_INVALID_ARGUMENT", "首错 = 注入的域错误（经 TdbcError.cause 解包）");

        await assertSessionGone(ctx, b.projectId, b.sessionId);
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [a.sessionId]);
        assert.equal(rows.length, 1, "失败项行保留");
        assert.notEqual(rows[0]!.deleted_at_ms, null, "失败项保留软删标记等下一轮");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [a.sessionId]), 1, "失败项数据未清");
    });

    it("被打断后重启续清：只清剩余项，已清项重复清为空操作，计数正确", async () => {
        const ctx = getNovelMasterTestContext();
        // 先清空上一用例遗留的待清理项：队列钉序与注入事务号都按「队列只有本用例的项」设计。
        unwrap(await ctx.sessions.purgeDeleted());
        const a = await seedSessionWithData(ctx, testIsolationSuffix());
        const b = await seedSessionWithData(ctx, testIsolationSuffix());
        unwrap(await ctx.sessions.delete([a.sessionId]));
        unwrap(await ctx.sessions.delete([b.sessionId]));
        await pinQueueOrder(ctx.conn, "chat_session", [a.sessionId, b.sessionId]);

        // 第 1 个事务（会话 a）通过并提交，第 2 个（会话 b）一进门就失败。
        const injected = new AppError("INFRA_UNEXPECTED_ERROR", { detail: "injected" });
        const interrupted = sessionServiceOn(failTxAtWith(ctx.conn, 2, injected), ctx);
        assert.equal((await interrupted.purgeDeleted()).ok, false);
        await assertSessionGone(ctx, a.projectId, a.sessionId);
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_session WHERE id = ?", [b.sessionId]), 1, "剩余项保留标记");

        assert.equal(unwrap(await ctx.sessions.purgeDeleted()), 1, "重跑只清剩下的 1 个");
        await assertSessionGone(ctx, b.projectId, b.sessionId);
        assert.equal(unwrap(await ctx.sessions.purgeDeleted()), 0, "已清项不在队列，重复清为空操作");
    });

    it("同一次 run 内重列队列续清：清理进行中新软删的会话也在本次清掉", async () => {
        const ctx = getNovelMasterTestContext();
        // 先清空上一用例遗留的待清理项：队列设计按「初始只有本用例的 a、b」。
        unwrap(await ctx.sessions.purgeDeleted());
        const a = await seedSessionWithData(ctx, testIsolationSuffix());
        const b = await seedSessionWithData(ctx, testIsolationSuffix());
        const c = await seedSessionWithData(ctx, testIsolationSuffix());
        unwrap(await ctx.sessions.delete([a.sessionId]));
        unwrap(await ctx.sessions.delete([b.sessionId]));

        // 第 1 个会话事务进行中偷偷软删 c：while 第二轮 listQueue 要把它补进来一次清掉，
        // 不等下次启动。
        const inRun = sessionServiceOn(markDeletedInsideTxAt(ctx.conn, 1, c.sessionId), ctx);
        assert.equal(unwrap(await inRun.purgeDeleted()), 3, "a、b 与中途标记的 c 都在这一次 run 清掉");
        await assertSessionGone(ctx, a.projectId, a.sessionId);
        await assertSessionGone(ctx, b.projectId, b.sessionId);
        await assertSessionGone(ctx, c.projectId, c.sessionId);
    });

    it("末尾 GC 恰好一轮（ContentStore.gc 的 DELETE 序列 + 文件缓存 gc），且发生在队列清空之后", async () => {
        const ctx = await openSqlCountingNovelMasterTestConnection();
        try {
            const project = unwrap(await ctx.projects.create(`P-BP-GC-${testIsolationSuffix()}`));
            const session = unwrap(await ctx.sessions.create(project.id));
            await ctx.sessionVfs(project.id, session.id).write("/bp-gc.md", "v1");
            const msg = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("bp-gc")));
            unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, msg.id));
            unwrap(await ctx.sessions.delete([session.id]));

            ctx.counter.clear();
            unwrap(await ctx.sessions.purgeDeleted());
            assertSingleGcAfterQueue(
                ctx.counter,
                ["DELETE FROM vfs_content_blob WHERE content_hash NOT IN", "DELETE FROM vfs_content_pack_member WHERE content_hash NOT IN", "DELETE FROM vfs_content_pack WHERE pack_id NOT IN", "DELETE FROM session_file_cache_blob WHERE content_hash NOT IN"],
                ["DELETE FROM chat_session"],
            );
        } finally {
            await ctx.conn.close();
        }
    });

    it("对账：purge 后被删会话 scope 的 ref_count 降量 == 被删指针总数 + 活头释放数", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-BP-REF-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const files = 2;
        for (let i = 0; i < files; i++) await ctx.sessionVfs(project.id, session.id).write(`/bp-ref-${i}.md`, `v-${i}`);
        const captures = 2;
        for (let i = 0; i < captures; i++) {
            const msg = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of(`bp-ref-${i}`)));
            unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, msg.id));
        }
        const sk = LogicalPath.scopeKey({ kind: "session", projectId: project.id, sessionId: session.id });
        const pointers = await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM message_checkpoint_file WHERE session_id = ?", [session.id]);
        const liveHeads = await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ? AND entry_kind = 'file'", [sk]);
        assert.equal(pointers, files * captures, "前置：每个文件版本被每条检查点持有一次");
        const before = await scopeRefSum(ctx.conn, sk);

        unwrap(await ctx.sessions.delete([session.id]));
        unwrap(await ctx.sessions.purgeDeleted());

        const after = await scopeRefSum(ctx.conn, sk);
        // 降量拆解：指针按对聚合全减（工作包 1；旧 IN 写法同对只更新一次，会短缺
        // (captures-1)/对）+ 活头各 -1（decrementLiveUnderScope）。两路都归 0 后
        // revision 行被 sweepSession 物理回收，JOIN 圈定为空。
        assert.equal(before - after, Number(pointers) + Number(liveHeads), `每对应从 ${1 + captures} 全额释放（指针 ${pointers} + 活头 ${liveHeads}）`);
        assert.equal(after, 0, "会话 scope 下 revision 全部回收");
    });
});

describe("BackgroundPurge 项目 purge", () => {
    /** 造一个带一个「各域都有数据」会话的项目。 */
    async function seedProjectWithData(ctx: Ctx, suffix: string): Promise<{ readonly projectId: string; readonly sessionId: string }> {
        return await seedSessionWithData(ctx, `PRJ-${suffix}`);
    }

    it("中途失败一项：返回 err(首错)，另一项已被清掉，失败项保留标记", async () => {
        const ctx = getNovelMasterTestContext();
        // 先清空上一用例遗留的待清理项：队列钉序与注入事务号都按「队列只有本用例的项」设计。
        unwrap(await ctx.projects.purgeDeleted());
        const a = await seedProjectWithData(ctx, testIsolationSuffix());
        const b = await seedProjectWithData(ctx, testIsolationSuffix());
        unwrap(await ctx.projects.delete([a.projectId]));
        unwrap(await ctx.projects.delete([b.projectId]));
        await pinQueueOrder(ctx.conn, "chat_project", [a.projectId, b.projectId]);

        const injected = new AppError("CHAT_INVALID_ARGUMENT", { detail: "injected purge failure" });
        const failed = await projectServiceOn(failTxAtWith(ctx.conn, 1, injected), ctx).purgeDeleted();
        assert.equal(failed.ok, false, "首项失败返回 err");
        assert.equal(unwrapErr(failed).key, "CHAT_INVALID_ARGUMENT", "首错 = 注入的域错误（经 TdbcError.cause 解包）");

        await assertProjectGone(ctx, b.projectId, [b.sessionId]);
        const rows = await ctx.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_project WHERE id = ?", [a.projectId]);
        assert.equal(rows.length, 1, "失败项行保留");
        assert.notEqual(rows[0]!.deleted_at_ms, null, "失败项保留软删标记等下一轮");
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [a.sessionId]), 1, "失败项数据未清");
    });

    it("被打断后重启续清：只清剩余项，已清项重复清为空操作，计数正确", async () => {
        const ctx = getNovelMasterTestContext();
        // 先清空上一用例遗留的待清理项：队列钉序与注入事务号都按「队列只有本用例的项」设计。
        unwrap(await ctx.projects.purgeDeleted());
        const a = await seedProjectWithData(ctx, testIsolationSuffix());
        const b = await seedProjectWithData(ctx, testIsolationSuffix());
        unwrap(await ctx.projects.delete([a.projectId]));
        unwrap(await ctx.projects.delete([b.projectId]));
        await pinQueueOrder(ctx.conn, "chat_project", [a.projectId, b.projectId]);

        // 项目 a：会话事务（tx1）与末事务（tx2）都通过；项目 b 的第一个会话事务（tx3）一进门就失败。
        const injected = new AppError("INFRA_UNEXPECTED_ERROR", { detail: "injected" });
        const interrupted = projectServiceOn(failTxAtWith(ctx.conn, 3, injected), ctx);
        assert.equal((await interrupted.purgeDeleted()).ok, false);
        await assertProjectGone(ctx, a.projectId, [a.sessionId]);
        assert.equal(await countRows(ctx.conn, "SELECT COUNT(*) AS n FROM chat_project WHERE id = ?", [b.projectId]), 1, "剩余项保留标记");

        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 1, "重跑只清剩下的 1 个");
        await assertProjectGone(ctx, b.projectId, [b.sessionId]);
        assert.equal(unwrap(await ctx.projects.purgeDeleted()), 0, "已清项不在队列，重复清为空操作");
    });

    it("末尾 GC 恰好一轮（ContentStore.gc 的 DELETE 序列 + 文件缓存 gc），且发生在队列清空之后", async () => {
        const ctx = await openSqlCountingNovelMasterTestConnection();
        try {
            const project = unwrap(await ctx.projects.create(`P-BP-GC-${testIsolationSuffix()}`));
            const session = unwrap(await ctx.sessions.create(project.id));
            await ctx.sessionVfs(project.id, session.id).write("/bp-gc.md", "v1");
            const msg = unwrap(await ctx.messages.append(session.id, "assistant", TextBlocks.of("bp-gc")));
            unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, msg.id));
            unwrap(await ctx.projects.delete([project.id]));

            ctx.counter.clear();
            unwrap(await ctx.projects.purgeDeleted());
            assertSingleGcAfterQueue(
                ctx.counter,
                ["DELETE FROM vfs_content_blob WHERE content_hash NOT IN", "DELETE FROM vfs_content_pack_member WHERE content_hash NOT IN", "DELETE FROM vfs_content_pack WHERE pack_id NOT IN", "DELETE FROM session_file_cache_blob WHERE content_hash NOT IN"],
                ["DELETE FROM chat_session", "DELETE FROM chat_project"],
            );
        } finally {
            await ctx.conn.close();
        }
    });
});
