/**
 * checkpoint 批量删除的引用计数递减锁：库端一条聚合 UPDATE（修重复对漏减）。
 *
 * 病症原形态：`deleteCheckpointsForSession` / `deleteCheckpointsForMessages` 先把
 * message_checkpoint_file 指针读进 JS，再按 500 分组拼 `WHERE (entry_id, version) IN (...)`
 * 逐组 `ref_count - 1`。**IN 列表里同一对 (entry_id, version) 出现多次时 SQLite 对
 * 同一行只更新一次**——写入侧每个检查点给每对 +1，删除侧同对出现十几次却只减 1：
 * 25480 个指针只降了 3347 的计数，revision 永远降不到 0、永远不被回收（存储泄漏）。
 *
 * 修后语义（每条锁一段）：
 *  - **A**：删一个会话，SUM(ref_count) 减量 == 指针总数，每对恰好减「持有它的消息数」。
 *  - **B**：600 条消息指向同一对（单块）减 600；1200 条（跨 2 块）减 1200——
 *    各块 cnt 之和 == 指针总数（旧实现只减块数：1 / 2）。
 *  - **C**：`WHERE ref_count >= c.cnt` 夹逼——ref(3) < cnt(10) 的损坏行**整对不动**
 *    （保持 3、不抛错、不触发 CHECK(ref_count>=0)），同一条 UPDATE 里其余对正常减。
 *  - **D**：指针指向不存在的 revision 行是 no-op（UPDATE 命不中即跳过）。
 *  - **E**：purge 级——软删 + purgeDeleted 后，被删会话 scope 的 revision 行被回收。
 *
 * @module test/message-checkpoint/checkpoint-delete-ref-aggregate
 */

import { unwrap } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { SqliteMessageCheckpointRepository } from "@/domain/message-checkpoint/repositories/impl/sqlite-message-checkpoint.repository.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import { LogicalPath } from "@/domain/vfs/logic/vfs-path-mapper.js";
import { openSqlCountingNovelMasterTestConnection } from "../helpers/sql-counting-connection.js";
import { testIsolationSuffix } from "../helpers/novel-master-fixture.js";

type Ctx = Awaited<ReturnType<typeof openSqlCountingNovelMasterTestConnection>>;

let ctx: Ctx;

before(async () => {
    ctx = await openSqlCountingNovelMasterTestConnection();
});
after(async () => {
    await ctx.conn.close();
});

/** 一个文件版本的 (entryId, version) 对——message_checkpoint_file 指针的寻址单元。 */
interface Pair {
    readonly entryId: number;
    readonly version: number;
}

/** 写一个真实文件（活头 revision，ref_count=1），返回它的对。 */
async function appendFileRevision(projectId: string, sessionId: string, path: string): Promise<Pair> {
    const svfs = ctx.sessionVfs(projectId, sessionId);
    await svfs.write(path, `body-${path}`, { versionCheck: false });
    const sk = LogicalPath.scopeKey({ kind: "session", projectId, sessionId });
    const entry = unwrap(await new SqliteVfsEntryRepository(ctx.conn).findByPath(sk, path));
    return { entryId: entry!.entryId, version: unwrap(await svfs.read(path)).version };
}

/**
 * 造 msgCount 条检查点、每条都指向全部 pairs（复刻 seed-fork 的持有形态：同一条
 * 指针行在 N 条消息下重复 N 次）。走仓储 seedCheckpoints——生产写入路径本身
 * （多值 INSERT 文件行 + 每对 ref_count += msgCount）。
 */
async function seedPointers(sessionId: string, msgCount: number, pairs: readonly Pair[]): Promise<string[]> {
    const messages = Array.from({ length: msgCount }, (_, i) => ({ id: `agg-msg-${testIsolationSuffix()}-${i}` }));
    const files = pairs.map((p, i) => ({ entryId: p.entryId, revisionVersion: p.version, path: `/agg-${i}.md` }));
    await new SqliteMessageCheckpointRepository(ctx.conn).seedCheckpoints(sessionId, messages, files, Date.now());
    return messages.map((m) => m.id);
}

/** 读一对 revision 的 ref_count（行已回收时 0）。 */
async function refOf(p: Pair): Promise<number> {
    const rows = await ctx.conn.query<{ ref_count: number }>(
        `SELECT ref_count FROM vfs_revision WHERE entry_id = ? AND version = ?`,
        [p.entryId, p.version],
    );
    return Number(rows[0]?.ref_count ?? 0);
}

/** 会话 scope 下全部 revision 的 ref_count 之和（entry JOIN 圈定）。 */
async function scopeRefSum(scopeKey: string): Promise<number> {
    const rows = await ctx.conn.query<{ s: number }>(
        `SELECT COALESCE(SUM(r.ref_count), 0) AS s
         FROM vfs_revision r JOIN vfs_entry e ON e.entry_id = r.entry_id
         WHERE e.scope_key = ?`,
        [scopeKey],
    );
    return Number(rows[0]!.s);
}

/** 该会话剩余的检查点锚点行 / 文件指针行。 */
async function remainingRows(sessionId: string): Promise<{ anchors: number; files: number }> {
    const a = await ctx.conn.query<{ n: number }>(`SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?`, [sessionId]);
    const f = await ctx.conn.query<{ n: number }>(`SELECT COUNT(*) AS n FROM message_checkpoint_file WHERE session_id = ?`, [sessionId]);
    return { anchors: Number(a[0]!.n), files: Number(f[0]!.n) };
}

// ---------------------------------------------------------------------------
// A：整会话删除——减量 == 指针数
// ---------------------------------------------------------------------------

describe("checkpoint 删除的库端聚合递减", () => {
    it("A: 删除一个会话后 SUM(ref_count) 减量 == 指针总数，每对减「持有它的消息数」", async () => {
        const project = unwrap(await ctx.projects.create(`P-agg-a-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const K = 3;
        const N = 5;
        const pairs: Pair[] = [];
        for (let i = 0; i < K; i++) {
            pairs.push(await appendFileRevision(project.id, session.id, `/agg-a-${i}.md`));
        }
        await seedPointers(session.id, N, pairs);
        const sk = LogicalPath.scopeKey({ kind: "session", projectId: project.id, sessionId: session.id });
        const sumBefore = await scopeRefSum(sk);
        // 会话 VFS 可能带项目模板文件（create 复制模板），scope sum 只锁下界；
        // 精确对账由逐对断言承担。
        assert.ok(sumBefore >= K * (1 + N), `前置：活头 1 + 指针 N ⇒ 每对 ${1 + N}，K 对至少 ${K * (1 + N)}`);
        const before = new Map<string, number>();
        for (const p of pairs) before.set(`${p.entryId}:${p.version}`, await refOf(p));

        await new SqliteMessageCheckpointRepository(ctx.conn).deleteCheckpointsForSession(session.id);

        const sumAfter = await scopeRefSum(sk);
        assert.equal(sumBefore - sumAfter, N * K, "SUM 减量 == 指针总数（旧实现只减 K：同对只更新一次）");
        assert.deepEqual(await remainingRows(session.id), { anchors: 0, files: 0 });
        for (const p of pairs) {
            const key = `${p.entryId}:${p.version}`;
            assert.equal(before.get(key), 1 + N, `前置：${key} 的 ref_count 应为 ${1 + N}`);
            assert.equal(await refOf(p), 1, `${key} 应恰好减 ${N} 回到活头持有 1`);
        }
    });

    it("B: 同对重复 N 次的递减量 == N（600 单块减 600，1200 跨 2 块减 1200）", async () => {
        const cases: ReadonlyArray<{ readonly label: string; readonly msgCount: number }> = [
            { label: "单块", msgCount: 600 },
            { label: "跨 2 块", msgCount: 1200 },
        ];
        for (const c of cases) {
            const project = unwrap(await ctx.projects.create(`P-agg-b-${testIsolationSuffix()}`));
            const session = unwrap(await ctx.sessions.create(project.id));
            const pair = await appendFileRevision(project.id, session.id, "/agg-b.md");
            const messageIds = await seedPointers(session.id, c.msgCount, [pair]);
            const before = await refOf(pair);
            assert.equal(before, 1 + c.msgCount, `${c.label}：前置 ref_count 应为 ${1 + c.msgCount}`);

            await new SqliteMessageCheckpointRepository(ctx.conn).deleteCheckpointsForMessages(session.id, messageIds);

            assert.equal(1 + c.msgCount - (await refOf(pair)), c.msgCount, `${c.label}：${c.msgCount} 条消息指向同一对应一次减 ${c.msgCount}（旧实现只减块数）`);
            assert.equal(await refOf(pair), 1, `${c.label}：活头持有保留`);
            assert.deepEqual(await remainingRows(session.id), { anchors: 0, files: 0 }, `${c.label}：两表行清空`);
        }
    });

    it("C: ref_count < cnt 的损坏行整对不动（保持原值、不抛错），同语句内其余对正常减", async () => {
        const project = unwrap(await ctx.projects.create(`P-agg-c-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const bad = await appendFileRevision(project.id, session.id, "/agg-c-bad.md");
        const good = await appendFileRevision(project.id, session.id, "/agg-c-good.md");
        const msgCount = 10;
        await seedPointers(session.id, msgCount, [bad, good]);
        // 构造损坏：bad 对的 ref_count 被外部改小（前值 3 < 本会话指针数 10）。
        await ctx.conn.execute(`UPDATE vfs_revision SET ref_count = 3 WHERE entry_id = ? AND version = ?`, [bad.entryId, bad.version]);
        assert.equal(await refOf(bad), 3);
        assert.equal(await refOf(good), 1 + msgCount);

        await new SqliteMessageCheckpointRepository(ctx.conn).deleteCheckpointsForSession(session.id);

        assert.equal(await refOf(bad), 3, "前值不足整对不动：bad 保持 3，不触发 CHECK(ref_count>=0)");
        assert.equal(await refOf(good), 1, "同一条 UPDATE 里 good 正常减 10 回活头持有");
        assert.deepEqual(await remainingRows(session.id), { anchors: 0, files: 0 });
    });

    it("D: 指针指向缺失的 revision 行是 no-op，不抛错", async () => {
        const project = unwrap(await ctx.projects.create(`P-agg-d-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionIds = [`${session.id}`, `${session.id}-m`];
        const now = Date.now();
        // 两条裸指针分别指向不存在的 revision 行（vfs_revision 无 (entry, version)）。
        await ctx.conn.execute(
            `INSERT INTO message_checkpoint (session_id, message_id, created_at_ms) VALUES (?, ?, ?)`,
            [sessionIds[0], "agg-d-0", now],
        );
        await ctx.conn.execute(
            `INSERT INTO message_checkpoint_file (session_id, message_id, entry_id, revision_version, path) VALUES (?, ?, ?, ?, ?)`,
            [sessionIds[0], "agg-d-0", 999999001, 777, "/ghost.md"],
        );
        await ctx.conn.execute(
            `INSERT INTO message_checkpoint (session_id, message_id, created_at_ms) VALUES (?, ?, ?)`,
            [sessionIds[1], "agg-d-1", now],
        );
        await ctx.conn.execute(
            `INSERT INTO message_checkpoint_file (session_id, message_id, entry_id, revision_version, path) VALUES (?, ?, ?, ?, ?)`,
            [sessionIds[1], "agg-d-1", 999999002, 778, "/ghost2.md"],
        );

        await new SqliteMessageCheckpointRepository(ctx.conn).deleteCheckpointsForSession(sessionIds[0]!);
        assert.deepEqual(await remainingRows(sessionIds[0]!), { anchors: 0, files: 0 }, "缺失对 no-op 后文件行照常删除");
        await new SqliteMessageCheckpointRepository(ctx.conn).deleteCheckpointsForMessages(sessionIds[1]!, ["agg-d-1"]);
        assert.deepEqual(await remainingRows(sessionIds[1]!), { anchors: 0, files: 0 }, "分块版同样 no-op 不抛");
    });

    it("E: purge 级——软删 + purgeDeleted 后被删会话的 revision 行被回收", async () => {
        const project = unwrap(await ctx.projects.create(`P-agg-e-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const files = 2;
        const pairs: Pair[] = [];
        for (let i = 0; i < files; i++) {
            pairs.push(await appendFileRevision(project.id, session.id, `/agg-e-${i}.md`));
        }
        const captures = 2;
        for (let i = 0; i < captures; i++) {
            const msg = unwrap(await ctx.messages.append(session.id, "assistant", { blocks: [{ type: "text", text: `turn-${i}` }] }));
            unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, msg.id));
        }
        // 前置：每对 ref_count = 活头 1 + 每消息检查点 captures ⇒ 生产写路径的持有形态。
        for (const p of pairs) assert.equal(await refOf(p), 1 + captures, `前置：${p.entryId}:${p.version} 应为 ${1 + captures}`);

        unwrap(await ctx.sessions.delete([session.id]));
        const purged = unwrap(await ctx.sessions.purgeDeleted());
        assert.ok(purged >= 1, "至少清掉了本会话");

        for (const p of pairs) {
            const rows = await ctx.conn.query<{ n: number }>(`SELECT COUNT(*) AS n FROM vfs_revision WHERE entry_id = ?`, [p.entryId]);
            assert.equal(Number(rows[0]!.n), 0, `entry ${p.entryId} 的 revision 行应被 GC 物理回收（指针+活头全释放）`);
        }
        const sk = LogicalPath.scopeKey({ kind: "session", projectId: project.id, sessionId: session.id });
        assert.equal(await scopeRefSum(sk), 0, "会话 scope 下全部 revision 回收后 JOIN 圈定为空");
        assert.deepEqual(await remainingRows(session.id), { anchors: 0, files: 0 });
    });
});
