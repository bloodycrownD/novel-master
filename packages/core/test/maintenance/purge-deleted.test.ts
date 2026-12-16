/**
 * purgeDeletedSoft 清理体的行为锁（T-GC3 / T-MT3 的 purge 面 + 变更点 34 清理体全貌）。
 *
 * 骨架纪律（队列按 handled 去重 / 逐项小事务 / 失败不中断整批 / 重列队列续清 /
 * 失败项保留软删标记等下一轮）从 BackgroundPurge 收敛进清理体后原样保留：
 *  - **中途失败一项**：清理体吞失败分支继续（失败通道为日志 + 保留标记），另一项已清。
 *  - **被打断后重启续清**：失败后重跑只清剩余项、已清项重复清为空操作。
 *  - **清理体全貌（变更点 34）**：删 checkpoint 锚点行 + 按会话路径前缀删
 *    vfs_revision 行 + 按前缀删 vfs_entry 行 + 消息 / kkv / workplace 各步不变；
 *    整体删除不走保留上限（上限压到 1 也不影响前缀删除的全量）。
 *  - **返回值**：runAll 返回删掉的项目数（失败项不计入；T-MT3 的逐批进度回调随
 *    后台任务退役删除——自动触发点全撤后进度只对任务循环有意义）。
 *  - **末尾安排**：队列清空后同批安排 blob/file-cache GC 与 version-cleanup /
 *    checkpoint-record-gc（已在 checkpoint-record-gc.test.ts 锁，此处不重复）。
 *
 * @module test/maintenance/purge-deleted
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Row, type TdbcConnection } from "@novel-master/core/driver/tdbc";
import { AppError } from "@/api/common/errors/app-error.js";
import { PurgeDeletedSoft } from "../../src/internal/domain/manager/maintenance/purge-deleted.manager.js";
import { SessionRepository } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import { SqliteWorkplaceRepository } from "../../src/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { createFailureInjector } from "../helpers/failure-injection.js";
import {  freshCore  } from "../helpers/fresh-core.js";

let db: CheckpointDb;

before(async () => {
    // workplace 规则域已随 Step 12 收口（规则行按会话子树绝对前缀清理，无需过渡 stub）。
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

async function countRows(sql: string, parameters: readonly unknown[]): Promise<number> {
    const rows = await db.conn.query<{ n: number }>(sql, parameters);
    return Number(rows[0]!.n);
}

/** 造一个「各域都有数据」的会话：消息 / 检查点锚点 / 会话 VFS / kkv。 */
async function seedSessionWithData(prefix: string): Promise<{ projectId: string; sessionId: string }> {
    const projectId = checkpointTestId(`${prefix}-proj`);
    const sessionId = checkpointTestId(`${prefix}-sess`);
    await db.createProject(projectId);
    await db.createSession(projectId, sessionId);
    await db.writeWorkplaceFile(projectId, sessionId, "bp.md", "v1");
    const message = await db.appendMessage(sessionId, "assistant", "bp");
    await db.messageCheckpoint.capture(sessionId, projectId, message.id);
    return { projectId, sessionId };
}

/** 包一层连接：第 `failAt` 个事务一进门就抛 `error`（其余事务放行）。 */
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

/** 清空上一用例遗留的待清理项：队列钉序与注入事务号都按「队列只有本用例的项」设计。 */
async function drainQueue(): Promise<void> {
    await runPurge();
}

/**
 * di 测试改道（对象装配「测试」节）：清理体登记为内部行 purgeDeletedSoft、连接在类内
 * 经取值属性走登记表条目（红线「管理器不碰连接」）——freshCore 把 conn 装进当代条目后
 * new 出实例再 runAll。注失败事务用 wrapped conn 装代即可命中清理体内的仓储取件。
 */
async function runPurge(conn: TdbcConnection = db.conn): Promise<number> {
    freshCore(conn);
    return new PurgeDeletedSoft().runAll();
}

/** 断言该会话已被彻底清掉（行 / 消息 / 锚点 / VFS 前缀 / revision 前缀）。 */
async function assertSessionGone(projectId: string, sessionId: string): Promise<void> {
    const prefix = `/projects/${projectId}/sessions/${sessionId}`;
    assert.equal(await countRows("SELECT COUNT(*) AS n FROM chat_session WHERE id = ?", [sessionId]), 0, "会话行已删");
    assert.equal(await countRows("SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [sessionId]), 0, "消息已清");
    assert.equal(await countRows("SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?", [sessionId]), 0, "检查点锚点已清");
    assert.equal(await countRows("SELECT COUNT(*) AS n FROM vfs_entry WHERE path >= ? AND path < ?", [prefix, `${prefix}0`]), 0, "VFS 会话前缀 entry 已清");
    assert.equal(await countRows("SELECT COUNT(*) AS n FROM vfs_revision WHERE path >= ? AND path < ?", [prefix, `${prefix}0`]), 0, "会话前缀 revision 已整体删除");
}

describe("purgeDeletedSoft 清理体", () => {
    it("清理体全貌：锚点 / 消息 / kkv / entry / revision / workplace 规则行前缀全清，整体删除不受保留上限约束", async () => {
        const a = await seedSessionWithData("pg");
        const { PREF_KEY_VFS_VERSION_RETENTION_LIMIT } = await import("@/api/model/persistent-preferences/preference-keys.js");
        const prefs = freshCore(db.conn).get("persistentPreferences");
        await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "1");
        try {
            for (let i = 0; i < 5; i++) await db.writeWorkplaceFile(a.projectId, a.sessionId, "bp.md", `v${i}`);
            // 会话子树内造一条 workplace 目录规则行：purge 后随前缀一并清理（Step 12 键形）。
            const workplaceRoot = `/projects/${a.projectId}/sessions/${a.sessionId}/workplace`;
            await new SqliteWorkplaceRepository(db.conn).upsertDirRule({ dirPath: `${workplaceRoot}/bp`, ruleEnabled: true, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "header" });
            await db.conn.execute("UPDATE chat_session SET deleted_at_ms = ? WHERE id = ?", [Date.now(), a.sessionId]);
            const purged = await runPurge();
            assert.equal(purged, 0, "仅会话队列：返回值只计项目数");
            await assertSessionGone(a.projectId, a.sessionId);
            assert.equal(
                (await new SqliteWorkplaceRepository(db.conn).listDirRulesUnderPrefix(workplaceRoot)).length,
                0,
                "会话子树的 workplace 规则行应随 purge 清空",
            );
        } finally {
            await prefs.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, "20");
        }
    });

    it("中途失败一项：吞失败分支继续清其余项，失败项保留软删标记与数据", async () => {
        await drainQueue();
        const a = await seedSessionWithData("pgf-a");
        const b = await seedSessionWithData("pgf-b");
        const now = Date.now();
        await db.conn.execute("UPDATE chat_session SET deleted_at_ms = ?, created_at_ms = ? WHERE id = ?", [now, 1000, a.sessionId]);
        await db.conn.execute("UPDATE chat_session SET deleted_at_ms = ?, created_at_ms = ? WHERE id = ?", [now, 1001, b.sessionId]);

        const injected = new AppError("CHAT_INVALID_ARGUMENT", { detail: "injected purge failure" });
        // 失败通道是日志 + 保留标记：首项事务注入失败，队列顺序按 created_at_ms 钉死打在 a 上。
        const purged = await runPurge(failTxAtWith(db.conn, 1, injected));
        assert.equal(purged, 0, "仅会话队列：失败项不中断整批，也不计入项目计数");

        await assertSessionGone(b.projectId, b.sessionId);
        const rows = await db.conn.query<{ deleted_at_ms: number | null }>("SELECT deleted_at_ms FROM chat_session WHERE id = ?", [a.sessionId]);
        assert.equal(rows.length, 1, "失败项行保留");
        assert.notEqual(rows[0]!.deleted_at_ms, null, "失败项保留软删标记等下一轮");
        assert.equal(await countRows("SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?", [a.sessionId]), 1, "失败项数据未清");
    });

    it("被打断后重启续清：只清剩余项，已清项重复清为空操作", async () => {
        await drainQueue();
        const a = await seedSessionWithData("pgi-a");
        const b = await seedSessionWithData("pgi-b");
        const now = Date.now();
        await db.conn.execute("UPDATE chat_session SET deleted_at_ms = ?, created_at_ms = ? WHERE id = ?", [now, 1000, a.sessionId]);
        await db.conn.execute("UPDATE chat_session SET deleted_at_ms = ?, created_at_ms = ? WHERE id = ?", [now, 1001, b.sessionId]);

        // 第 1 个会话事务（a）通过并提交，第 2 个（b）一进门就失败。
        const injected = new AppError("INFRA_UNEXPECTED_ERROR", { detail: "injected" });
        await runPurge(failTxAtWith(db.conn, 2, injected));
        await assertSessionGone(a.projectId, a.sessionId);
        assert.equal(await countRows("SELECT COUNT(*) AS n FROM chat_session WHERE id = ?", [b.sessionId]), 1, "剩余项保留标记");

        await runPurge();
        await assertSessionGone(b.projectId, b.sessionId);
        assert.equal(await new SessionRepository(db.conn).listDeleted().then((rows) => rows.filter((row) => row.projectId === a.projectId || row.projectId === b.projectId).length), 0, "已清项不在队列，重复清为空操作");
    });

    it("runAll 返回删掉的项目数：项目清理连带清项目下会话，失败项不计入", async () => {
        await drainQueue();
        const a = await seedSessionWithData("pgc-a");
        const b = await seedSessionWithData("pgc-b");
        const now = Date.now();
        // 项目级软删：项目 purge 连带清掉项目下会话数据，每个项目计数 1。
        await db.conn.execute("UPDATE chat_project SET deleted_at_ms = ?, created_at_ms = ? WHERE id = ?", [now, 1000, a.projectId]);
        await db.conn.execute("UPDATE chat_project SET deleted_at_ms = ?, created_at_ms = ? WHERE id = ?", [now, 1001, b.projectId]);

        assert.equal(await runPurge(), 2, "purged 按删掉的项目数计数");
        await assertSessionGone(a.projectId, a.sessionId);
        await assertSessionGone(b.projectId, b.sessionId);
        assert.equal(await countRows("SELECT COUNT(*) AS n FROM chat_project WHERE id = ?", [a.projectId]), 0, "项目行已删");
        assert.equal(await countRows("SELECT COUNT(*) AS n FROM chat_project WHERE id = ?", [b.projectId]), 0, "项目行已删");
    });
});
