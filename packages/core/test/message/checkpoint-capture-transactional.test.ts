/**
 * capture 事务化 + 单次子树扫描（V8 / T-LS2）：
 *  - 事务原子性：capture 把「补录版本 + 更新消息截断点」包在一个事务里；中途写消息失败时，
 *    已经补录的版本行与条目 head 更新一起回滚；
 *  - capture 通过服务调用后，之后新增文件不影响已拍下的快照；
 *  - 并发 capture 在单连接事务上顺序执行，不重复补录版本；
 *  - T-LS2：capture 对 vfs_entry 的查询次数与文件数无关（单次子树扫描，无 per-file N+1）。
 *
 * @module test/message/checkpoint-capture-transactional
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Row, TdbcConnection } from "../../src/api/driver/tdbc.js";
import { Path } from "../../src/api/common/util/path.js";
import { openCheckpointDb, checkpointTestId } from "../helpers/checkpoint-db.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";

/** 包装连接：可选回调检查每条 execute/query；事务内的连接同样被包上（否则拦截不到事务内语句）。 */
function interceptConn(
    inner: TdbcConnection,
    onSql: (sql: string) => void,
): TdbcConnection {
    const wrap = (target: TdbcConnection): TdbcConnection => ({
        execute: async (sql, parameters) => {
            onSql(sql);
            return target.execute(sql, parameters);
        },
        query: async <R extends Row = Row>(sql: string, parameters?: readonly unknown[]) => {
            onSql(sql);
            return target.query<R>(sql, parameters);
        },
        batch: async (sql, parametersList) => {
            onSql(sql);
            return target.batch(sql, parametersList);
        },
        transaction: <U>(fn: (tx: TdbcConnection) => Promise<U>) => target.transaction((tx) => fn(wrap(tx))),
        close: () => target.close(),
    });
    return wrap(inner);
}

/** 发往 vfs_entry 的查询数（capture 的扫描面）。 */
function vfsEntrySelectCount(sqls: readonly string[]): number {
    return sqls.filter((sql) => /vfs_entry/i.test(sql) && /^\s*(SELECT|WITH)/i.test(sql)).length;
}

describe("checkpoint capture transactional（事务化 / T-LS2）", () => {
    it("capture 中途更新消息失败时，事务整体回滚：版本行与条目 head 都不留下", async () => {
        let failSnapshotUpdate = false;
        const db = await openCheckpointDb({
            wrapConn: (raw) => interceptConn(raw, (sql) => {
                if (failSnapshotUpdate && /UPDATE\s+chat_message/i.test(sql) && /snapshot_version/i.test(sql)) {
                    throw new Error("injected snapshot update failure");
                }
            }),
        });
        try {
            const pid = checkpointTestId("cap-tx-p");
            const sid = checkpointTestId("cap-tx-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            await db.writeWorkplaceFile(pid, sid, "story.md", "v1");
            const msg = await db.appendMessage(sid, "user", "capture");

            const path = `/projects/${pid}/sessions/${sid}/workplace/story.md`;
            assert.equal(unwrap(await db.revisionRepo.queryByParams({ path })).length, 0, "夹具前置：write 不记版本");
            assert.equal(unwrap(await db.entryRepo.queryByPath(path))?.version ?? null, null, "夹具前置：head 尚无版本");

            failSnapshotUpdate = true;
            const failed = await db.messageCheckpoint.capture(sid, pid, msg.id);
            failSnapshotUpdate = false;

            assert.equal(failed.ok, false, "消息更新失败时 capture 必须返回错误");
            assert.equal(unwrap(await db.revisionRepo.queryByParams({ path })).length, 0, "事务回滚后补录的版本行也不存在");
            assert.equal(unwrap(await db.entryRepo.queryByPath(path))?.version ?? null, null, "事务回滚后条目 head 更新也不存在");
            assert.equal(await db.snapshotVersionOf(msg.id), null, "消息截断点未写");

            // 故障解除后重跑 capture 成功：版本行与截断点一起出现。
            unwrap(await db.messageCheckpoint.capture(sid, pid, msg.id));
            const revisions = unwrap(await db.revisionRepo.queryByParams({ path }));
            assert.equal(revisions.length, 1);
            assert.equal(await db.snapshotVersionOf(msg.id), revisions[0]?.version);
            assert.equal(unwrap(await db.entryRepo.queryByPath(path))?.version, revisions[0]?.version);
        } finally {
            await db.conn.close();
        }
    });

    it("capture 通过服务调用写入截断点；之后新增文件不影响既有快照", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("cap-svc-p");
            const sid = checkpointTestId("cap-svc-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            await db.writeWorkplaceFile(pid, sid, "x.md", "xray");
            await db.writeWorkplaceFile(pid, sid, "y.md", "yankee");
            const root = `/projects/${pid}/sessions/${sid}/workplace`;

            const msg = await db.appendMessage(sid, "user", "capture-test");
            unwrap(await freshCore(db.conn).get("messageCheckpointManager").capture(sid, pid, msg.id));
            const snapshot = await db.snapshotVersionOf(msg.id);
            assert.ok(snapshot != null && snapshot.length > 0);

            const rowsAfterCapture = (await db.conn.query<{ path: string }>(
                "SELECT path FROM vfs_revision WHERE path >= ? AND path < ? ORDER BY path",
                [root, Path.subtreeRangeEnd(root)],
            )).map((row) => row.path);
            assert.deepEqual(rowsAfterCapture, [`${root}/x.md`, `${root}/y.md`]);

            // capture 之后新增文件：快照截断点与既有版本记录都不受影响。
            await db.writeWorkplaceFile(pid, sid, "z.md", "zulu");
            assert.equal(await db.snapshotVersionOf(msg.id), snapshot, "快照截断点不被后续写入改变");
            const rowsAfterWrite = (await db.conn.query<{ path: string }>(
                "SELECT path FROM vfs_revision WHERE path >= ? AND path < ? ORDER BY path",
                [root, Path.subtreeRangeEnd(root)],
            )).map((row) => row.path);
            assert.deepEqual(rowsAfterWrite, [`${root}/x.md`, `${root}/y.md`], "普通 write 不新增版本行");
        } finally {
            await db.conn.close();
        }
    });

    it("并发 capture 在事务上顺序执行，不重复补录版本", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("cap-con-p");
            const sid = checkpointTestId("cap-con-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            for (let i = 1; i <= 5; i += 1) {
                await db.writeWorkplaceFile(pid, sid, `f${i}.md`, `content-${i}`);
            }
            const msgA = await db.appendMessage(sid, "user", "msgA");
            const msgB = await db.appendMessage(sid, "user", "msgB");
            const capture = freshCore(db.conn).get("messageCheckpointManager");
            const captured = await Promise.all([capture.capture(sid, pid, msgA.id), capture.capture(sid, pid, msgB.id)]);
            for (const result of captured) {
                unwrap(result);
            }

            const root = `/projects/${pid}/sessions/${sid}/workplace`;
            const revisionRows = await db.conn.query<{ version: string }>(
                "SELECT version FROM vfs_revision WHERE path >= ? AND path < ?",
                [root, Path.subtreeRangeEnd(root)],
            );
            assert.equal(revisionRows.length, 5, "5 个文件各补录一版，不因并发重复");
            const snapA = await db.snapshotVersionOf(msgA.id);
            const snapB = await db.snapshotVersionOf(msgB.id);
            assert.ok(snapA != null && snapA.length > 0);
            assert.equal(snapA, snapB, "内容没变，两条快照截断点一致");
        } finally {
            await db.conn.close();
        }
    });

    it("T-LS2：capture 的 vfs_entry 查询次数与文件数无关（单次子树扫描，无 per-file N+1）", async () => {
        const sqls: string[] = [];
        const db = await openCheckpointDb({
            wrapConn: (raw) => interceptConn(raw, (sql) => {
                sqls.push(sql.trim());
            }),
        });
        try {
            const counts: Array<{ readonly files: number; readonly selects: number }> = [];
            for (const fileCount of [20, 80]) {
                const pid = checkpointTestId("ls2-count-p");
                const sid = checkpointTestId("ls2-count-s");
                await db.createProject(pid);
                await db.createSession(pid, sid);
                for (let i = 0; i < fileCount; i += 1) {
                    await db.writeWorkplaceFile(pid, sid, `f${i}.md`, `body-${i}`);
                }
                const msg = await db.appendMessage(sid, "user", "ls2");
                sqls.length = 0;
                unwrap(await freshCore(db.conn).get("messageCheckpointManager").capture(sid, pid, msg.id));
                counts.push({ files: fileCount, selects: vfsEntrySelectCount(sqls) });

                const snapshot = await db.snapshotVersionOf(msg.id);
                assert.ok(snapshot != null && snapshot.length > 0);
                const rows = await db.conn.query<{ n: number }>(
                    "SELECT COUNT(*) AS n FROM vfs_revision WHERE path >= ? AND path < ?",
                    [`/projects/${pid}/sessions/${sid}/workplace`, `/projects/${pid}/sessions/${sid}/workplace0`],
                );
                assert.equal(Number(rows[0]!.n), fileCount, "每个文件恰补录一版");
            }
            assert.ok(counts[0]!.selects > 0, "探针应抓到 vfs_entry 查询");
            assert.equal(counts[0]!.selects, counts[1]!.selects, `查库调用数应与文件数无关：${JSON.stringify(counts)}`);
        } finally {
            await db.conn.close();
        }
    });
});
