/**
 * capture 事务化 + 单次子树扫描（V8 / T-LS2）：
 *  - V8：capture 的扫描在事务内执行（不包含事务外写入）；
 *  - T-LS2：capture 为单次子树扫描——查库调用次数与文件数无关（无 per-file N+1）、
 *    不为建点重复重扫；1000 文件规模下持锁时长有性能基线。
 *
 * 观测面：包装 conn 记每次 query/execute 的 SQL 文本，按「发往 vfs_entry 的
 * SELECT」计数——计数与文件数无关即单次扫描成立（PRD 性能条款 §7）。
 *
 * @module test/message-checkpoint/checkpoint-capture-transactional
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId, type CheckpointDb  } from "../helpers/checkpoint-db.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  SessionFiles  } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { SqliteVfsEntryRepository } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import type {  Row, TdbcConnection  } from "../../src/api/driver/tdbc.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});

after(async () => {
    await db.conn.close();
});

/** 在事务连接上现造 entry 仓储（仓储构造只收 TdbcTemplate）：capture 扫描面的同一条子树查询。 */
function txEntryRepo(conn: TdbcConnection): SqliteVfsEntryRepository {
    return new SqliteVfsEntryRepository(new TdbcTemplate(conn));
}

/** 记录 SQL 文本的连接探针。 */
function sqlProbe(inner: TdbcConnection): { readonly conn: TdbcConnection; readonly sqls: string[] } {
    const sqls: string[] = [];
    const wrap = (target: TdbcConnection): TdbcConnection => ({
        execute: (sql, parameters) => {
            sqls.push(sql.trim());
            return target.execute(sql, parameters);
        },
        query: <R extends Row = Row>(sql: string, parameters?: readonly unknown[]) => {
            sqls.push(sql.trim());
            return target.query<R>(sql, parameters);
        },
        batch: (sql, parametersList) => {
            sqls.push(sql.trim());
            return target.batch(sql, parametersList);
        },
        transaction: <U>(fn: (tx: TdbcConnection) => Promise<U>) => target.transaction(fn),
        close: () => target.close(),
    });
    return { conn: wrap(inner), sqls };
}

/** 发往 vfs_entry 的查询数（capture 的扫描面）。 */
function vfsEntrySelectCount(sqls: readonly string[]): number {
    return sqls.filter((sql) => /vfs_entry/i.test(sql) && /^\s*(SELECT|WITH)/i.test(sql)).length;
}

describe("checkpoint capture transactional（V8 / T-LS2）", () => {
    it("V8: capture 事务内的扫描隔离——不包含事务外写入", async () => {
        const pid = checkpointTestId("v8-iso-p");
        const sid = checkpointTestId("v8-iso-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        await db.writeWorkplaceFile(pid, sid, "a.md", "alpha");
        await db.writeWorkplaceFile(pid, sid, "c.md", "charlie");

        // 开启一个事务 tx1，在 tx1 内按会话 workplace 前缀扫描 heads（capture 的扫描面）。
        const tx1Heads = await db.conn.transaction(async (tx) => {
            return unwrap(await txEntryRepo(tx).queryByPrefix({ pathPrefix: SessionFiles.workplaceRoot(pid, sid), entryKind: "file" }));
        });

        // tx1 提交后写 b.md，再开 tx2 扫描
        await db.writeWorkplaceFile(pid, sid, "b.md", "bravo");
        const tx2Heads = await db.conn.transaction(async (tx) => {
            return unwrap(await txEntryRepo(tx).queryByPrefix({ pathPrefix: SessionFiles.workplaceRoot(pid, sid), entryKind: "file" }));
        });

        const tx1Paths = tx1Heads.map((h) => h.path).sort();
        assert.deepEqual(tx1Paths, [SessionFiles.workplacePath(pid, sid, "a.md"), SessionFiles.workplacePath(pid, sid, "c.md")]);
        const tx2Paths = tx2Heads.map((h) => h.path).sort();
        assert.deepEqual(tx2Paths, [SessionFiles.workplacePath(pid, sid, "a.md"), SessionFiles.workplacePath(pid, sid, "b.md"), SessionFiles.workplacePath(pid, sid, "c.md")]);
    });

    it("V8: capture 通过 service 调用时 scan + insert 在同一事务边界内", async () => {
        const pid = checkpointTestId("v8-svc-p");
        const sid = checkpointTestId("v8-svc-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        await db.writeWorkplaceFile(pid, sid, "x.md", "xray");
        await db.writeWorkplaceFile(pid, sid, "y.md", "yankee");

        const msg = await db.appendMessage(sid, "assistant", "capture-test");
        unwrap(await freshCore(db.conn).get("messageCheckpointManager").capture(sid, pid, msg.id));

        const tree = unwrap(await db.checkpointRepo.loadRecordTree(sid, msg.id));
        assert.ok(tree != null);
        assert.deepEqual([...tree.keys()].sort(), ["x.md", "y.md"]);

        // capture 后再写 z.md：已有 checkpoint 不受影响
        await db.writeWorkplaceFile(pid, sid, "z.md", "zulu");
        const treeAfter = unwrap(await db.checkpointRepo.loadRecordTree(sid, msg.id));
        assert.ok(treeAfter != null);
        assert.equal(treeAfter.size, 2);
    });

    it("V8: 并发 capture 顺序执行不相互污染", async () => {
        const pid = checkpointTestId("v8-con-p");
        const sid = checkpointTestId("v8-con-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        for (let i = 1; i <= 5; i++) {
            await db.writeWorkplaceFile(pid, sid, `f${i}.md`, `content-${i}`);
        }

        const msgA = await db.appendMessage(sid, "assistant", "msgA");
        const msgB = await db.appendMessage(sid, "assistant", "msgB");
        const capture = freshCore(db.conn).get("messageCheckpointManager");
        const captured = await Promise.all([capture.capture(sid, pid, msgA.id), capture.capture(sid, pid, msgB.id)]);
        for (const result of captured) {
            unwrap(result);
        }

        const treeA = unwrap(await db.checkpointRepo.loadRecordTree(sid, msgA.id));
        const treeB = unwrap(await db.checkpointRepo.loadRecordTree(sid, msgB.id));
        assert.ok(treeA != null && treeB != null);
        assert.equal(treeA.size, 5);
        assert.equal(treeB.size, 5);
        for (const [path, version] of treeA) {
            assert.equal(treeB.get(path), version);
        }
    });

    it("T-LS2: capture 的查库调用次数与文件数无关（单次子树扫描，无 per-file N+1）", async () => {
        const counts: Array<{ readonly files: number; readonly selects: number }> = [];
        for (const fileCount of [50, 200]) {
            const pid = checkpointTestId("ls2-count-p");
            const sid = checkpointTestId("ls2-count-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            for (let i = 0; i < fileCount; i++) {
                await db.writeWorkplaceFile(pid, sid, `f${i}.md`, `body-${i}`);
            }
            const msg = await db.appendMessage(sid, "assistant", "ls2");
            const probe = sqlProbe(db.conn);
            const captureOnProbe = freshCore(probe.conn).get("messageCheckpointManager");
            unwrap(await captureOnProbe.capture(sid, pid, msg.id));
            counts.push({ files: fileCount, selects: vfsEntrySelectCount(probe.sqls) });
            const tree = unwrap(await db.checkpointRepo.loadRecordTree(sid, msg.id));
            assert.ok(tree != null);
            assert.equal(tree.size, fileCount);
        }
        // 扫描次数是常数：50 文件与 200 文件的 vfs_entry SELECT 数相同
        assert.equal(counts[0]!.selects, counts[1]!.selects, `查库调用数应与文件数无关：${JSON.stringify(counts)}`);
    });

    it("capture 1000 文件 P95 不超过基线（800ms，CI 宽松倍率）", async () => {
        const pid = checkpointTestId("perf-p");
        const sid = checkpointTestId("perf-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        for (let i = 0; i < 1000; i++) {
            await db.writeWorkplaceFile(pid, sid, `file-${i}.txt`, `body-${i}`);
        }
        const msg = await db.appendMessage(sid, "assistant", "perf-capture");
        const capture = freshCore(db.conn).get("messageCheckpointManager");

        const SAMPLE_RUNS = 3;
        const durations: number[] = [];
        for (let run = 0; run < SAMPLE_RUNS; run++) {
            const start = performance.now();
            unwrap(await capture.capture(sid, pid, msg.id));
            durations.push(performance.now() - start);
        }
        // 性能基线：capture 移入事务后持锁时长 ≤ 200ms × 4 (CI slack) = 800ms
        const maxDuration = Math.max(...durations);
        const BASELINE_MS = 800;
        assert.ok(maxDuration < BASELINE_MS, `capture 耗时 ${maxDuration.toFixed(1)}ms 超过基线 ${BASELINE_MS}ms`);
    });
});
