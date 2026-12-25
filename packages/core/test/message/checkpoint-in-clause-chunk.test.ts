/**
 * C2-9（CS-10）· checkpoint 仓储 IN 列表 / 多值 INSERT 的 900 分块回归锁（紧凑记录
 * 形态）。
 *
 * 病症原形态：仓储按**变长 arity** 拼 `IN (#{id0}, #{id1}, …)` 且不分块，一条语句绑
 * 1201 个变量直接撞老版 SQLITE_MAX_VARIABLE_NUMBER=999。新形态下分块面四处：
 *  - **insertBatch**：锚点多值 INSERT 按 4 参/行切块（insertMultiValues）。
 *  - **queryByParams（messageIds）**：锚点 IN 查询，块 ≤899 个 id（含 sessionId ≤900）。
 *  - **deleteByParams（messageIds）**：锚点 IN 删除，块 ≤899 个 id。
 *  - **queryRecordsByParams（recordHashes）**：记录行 hash IN 查询，块 ≤900。
 *
 * 主差分断言：1200 个 id ⇒ 必然 ≥2 块，且**任一条语句的绑定变量总数 ≤ 900**；
 * 结果与整段语义一致（计数相等 / 删净 / 路径集合完整）。
 *
 * 观测面：包装 `conn` 记每次 `query` / `execute` / `batch` 的**绑定参数个数**
 * （SQL 文本留一份便于定位）。观测面刻意不复用 `sql-counting-connection` 的
 * SqlCounter——那边只记 SQL 文本，不记参数个数，而本条的全部牙齿都在
 * 「这一次绑了几个变量」上。
 *
 * @module test/message/checkpoint-in-clause-chunk
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId  } from "../helpers/checkpoint-db.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repository/message/impl/sqlite-message-checkpoint.repository.js";
import {  CheckpointPayload  } from "../../src/internal/domain/component/message/checkpoint-payload-codec.js";
import type {  Row, TdbcConnection  } from "../../src/api/driver/tdbc.js";

/** 单块变量数上限（含固定变量 sessionId）。与仓储里 `IN_LIST_MAX_VARS` 同值。 */
const MAX_VARS_PER_CHUNK = 900;

/** 主差分夹具规模：1200 > 900 ⇒ 必然切成 ≥2 块。 */
const BIG_ID_COUNT = 1200;

interface BindingTrace {
    readonly sql: string;
    readonly paramCount: number;
}

/** 在探针连接上现造 checkpoint 仓储（仓储构造只收 TdbcTemplate）。 */
function probeRepo(conn: TdbcConnection): SqliteMessageCheckpointRepository {
    return new SqliteMessageCheckpointRepository(new TdbcTemplate(conn));
}

/** 给连接套一层记录绑定参数个数的探针（SQL 文本也留一份便于定位）。 */
function bindingProbe(inner: TdbcConnection): {
    readonly conn: TdbcConnection;
    readonly trace: readonly BindingTrace[];
} {
    const trace: BindingTrace[] = [];
    const wrap = (target: TdbcConnection): TdbcConnection => ({
        execute: (sql, parameters) => {
            trace.push({ sql: sql.trim(), paramCount: parameters?.length ?? 0 });
            return target.execute(sql, parameters);
        },
        query: <R extends Row = Row>(sql: string, parameters?: readonly unknown[]) => {
            trace.push({ sql: sql.trim(), paramCount: parameters?.length ?? 0 });
            return target.query<R>(sql, parameters);
        },
        batch: (sql, parametersList) => {
            trace.push({ sql: sql.trim(), paramCount: parametersList[0]?.length ?? 0 });
            return target.batch(sql, parametersList);
        },
        transaction: <U>(fn: (tx: TdbcConnection) => Promise<U>) => target.transaction(fn),
        close: () => target.close(),
    });
    return { conn: wrap(inner), trace };
}

/** 只留锚点表相关的调用。 */
function checkpointCalls(trace: readonly BindingTrace[]): readonly BindingTrace[] {
    return trace.filter((t) => /message_checkpoint/i.test(t.sql));
}

describe("checkpoint 仓储 IN 列表 / 多值 INSERT 的 900 分块（紧凑记录形态）", () => {
    it("insertBatch：1200 锚点多值 INSERT 每条语句变量 ≤900 且全部落库", async () => {
        const db = await openCheckpointDb();
        try {
            const sid = checkpointTestId("chunk-seed-s");
            const probe = bindingProbe(db.conn);
            const repo = probeRepo(probe.conn);
            const ids = Array.from({ length: BIG_ID_COUNT }, (_, i) => `ck-msg-${i}`);
            const record = CheckpointPayload.encode([{ path: "a.md", version: 1 }]);

            unwrap(await repo.insertBatch(ids.map((id) => ({ sessionId: sid, messageId: id, createdAtMs: Date.now(), record }))));

            const inserts = checkpointCalls(probe.trace).filter((t) => /INSERT INTO message_checkpoint/.test(t.sql));
            assert.ok(inserts.length >= 2, `1200 行应切 ≥2 块，实际 ${inserts.length} 条 INSERT`);
            for (const call of inserts) {
                assert.ok(call.paramCount <= MAX_VARS_PER_CHUNK, `单条 INSERT 变量数 ${call.paramCount} 超过 ${MAX_VARS_PER_CHUNK}`);
            }
            assert.equal((unwrap(await repo.queryByParams({ sessionId: sid, messageIds: ids }))).length, BIG_ID_COUNT, "分块播种后全部锚点在库");
        } finally {
            await db.conn.close();
        }
    });

    it("queryByParams：1200 id 分块查询 ≤900/块且锚点集合完整", async () => {
        const db = await openCheckpointDb();
        try {
            const sid = checkpointTestId("chunk-count-s");
            const repo = db.checkpointRepo;
            const ids = Array.from({ length: BIG_ID_COUNT }, (_, i) => `ck-msg-${i}`);
            unwrap(await repo.insertBatch(ids.map((id) => ({ sessionId: sid, messageId: id, createdAtMs: Date.now(), record: CheckpointPayload.encode([{ path: "a.md", version: 1 }]) }))));

            const probe = bindingProbe(db.conn);
            const counting = probeRepo(probe.conn);
            const rows = unwrap(await counting.queryByParams({ sessionId: sid, messageIds: ids }));

            assert.equal(rows.length, BIG_ID_COUNT);
            const counts = checkpointCalls(probe.trace).filter((t) => /SELECT/.test(t.sql));
            assert.ok(counts.length >= 2, `1200 id 应切 ≥2 块，实际 ${counts.length} 条 SELECT`);
            for (const call of counts) {
                assert.ok(call.paramCount <= MAX_VARS_PER_CHUNK, `单条 SELECT 变量数 ${call.paramCount} 超过 ${MAX_VARS_PER_CHUNK}`);
            }
        } finally {
            await db.conn.close();
        }
    });

    it("deleteByParams：1200 id 分块删除 ≤900/块且删净", async () => {
        const db = await openCheckpointDb();
        try {
            const sid = checkpointTestId("chunk-del-s");
            const repo = db.checkpointRepo;
            const ids = Array.from({ length: BIG_ID_COUNT }, (_, i) => `ck-msg-${i}`);
            unwrap(await repo.insertBatch(ids.map((id) => ({ sessionId: sid, messageId: id, createdAtMs: Date.now(), record: CheckpointPayload.encode([{ path: "a.md", version: 1 }]) }))));

            const probe = bindingProbe(db.conn);
            const deleting = probeRepo(probe.conn);
            unwrap(await deleting.deleteByParams({ sessionId: sid, messageIds: ids }));

            const deletes = checkpointCalls(probe.trace).filter((t) => /DELETE/.test(t.sql));
            assert.ok(deletes.length >= 2, `1200 id 应切 ≥2 块，实际 ${deletes.length} 条 DELETE`);
            for (const call of deletes) {
                assert.ok(call.paramCount <= MAX_VARS_PER_CHUNK, `单条 DELETE 变量数 ${call.paramCount} 超过 ${MAX_VARS_PER_CHUNK}`);
            }
            assert.equal((unwrap(await repo.queryByParams({ sessionId: sid, messageIds: ids }))).length, 0, "分块删除后应删净");
        } finally {
            await db.conn.close();
        }
    });

    it("queryRecordsByParams：1200 hash 分块查询 ≤900/块且记录行完整；空列表早退不发 SQL", async () => {
        const db = await openCheckpointDb();
        try {
            const sid = checkpointTestId("chunk-paths-s");
            const repo = db.checkpointRepo;
            const ids = Array.from({ length: BIG_ID_COUNT }, (_, i) => `ck-msg-${i}`);
            // 每条记录 version 不同 ⇒ 1200 个互异 recordHash（同 hash 会被 INSERT OR IGNORE 去重）。
            const records = ids.map((_, i) => CheckpointPayload.encode([{ path: "p/a.md", version: i }, { path: "p/b.md", version: 2 }]));
            unwrap(await repo.insertBatch(ids.map((id, i) => ({ sessionId: sid, messageId: id, createdAtMs: Date.now(), record: records[i]! }))));

            const probe = bindingProbe(db.conn);
            const listing = probeRepo(probe.conn);
            const rows = unwrap(await listing.queryRecordsByParams({ recordHashes: records.map((r) => r.recordHash) }));

            assert.equal(rows.length, BIG_ID_COUNT);
            const paths = new Set<string>();
            for (const row of rows) {
                for (const entry of CheckpointPayload.decode(row.payload)) {
                    paths.add(entry.path);
                }
            }
            assert.deepEqual([...paths].sort(), ["p/a.md", "p/b.md"]);
            const selects = probe.trace.filter((t) => /checkpoint_record/.test(t.sql) && /SELECT/.test(t.sql));
            assert.ok(selects.length >= 2, "记录行 hash 查询应分块");
            for (const call of selects) {
                assert.ok(call.paramCount <= MAX_VARS_PER_CHUNK, `单条 SELECT 变量数 ${call.paramCount} 超过 ${MAX_VARS_PER_CHUNK}`);
            }

            // 空列表早退：不发任何 SQL
            const before = checkpointCalls(probe.trace).length;
            assert.equal(unwrap(await listing.queryRecordsByParams({ recordHashes: [] })).length, 0);
            assert.equal(checkpointCalls(probe.trace).length, before, "空列表不得发出 SQL");
        } finally {
            await db.conn.close();
        }
    });
});
