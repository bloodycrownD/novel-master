/**
 * version-cleanup 任务的分批纪律与进度上报（T-MT1 / T-MT3，spec §8 / §3.5）。
 *
 * - 小事务分批：每批 ≤ batchBudget 行，一轮跑完后再跑幂等收敛同一终态；
 * - onProgress 按批序上报「批完成数 + purged 计数」。
 *
 * 调度器（Maintenance 的 register / schedule / runOne 与同名任务并发去重）已退役：清理任务
 * 登记为行，由手动清理链逐个 await，不在启动时跑、也不在写入后安排——原调度器契约用例随之删除。
 *
 * @module test/maintenance/maintenance-registry
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { VfsRoots } from "../../src/api/model/vfs/vfs-roots.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import type { CoreSet } from "../../src/api/registry/core-set.port.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { unwrap } from "../helpers/result-unwrap.js";

/** 装一代连接（freshCore(conn)）后取内部行：freshCore 返回的 CoreServices.get 只认对外行，内部行经 getInternalRow 读。 */
function coreRow<K extends keyof CoreSet>(conn: TdbcConnection, name: K): CoreSet[K] {
    freshCore(conn);
    return getInternalRow(name);
}

let db: CheckpointDb;
let projectId: string;
let sessionId: string;

before(async () => {
    db = await openCheckpointDb();
    projectId = checkpointTestId("proj");
    sessionId = checkpointTestId("sess");
    await db.createProject(projectId);
    await db.createSession(projectId, sessionId);
});
after(async () => {
    await db.conn.close();
});

const wp = (rel: string): string => `${VfsRoots.sessionWorkplace(projectId, sessionId)}/${rel}`;

/** 会话 workplace 内写入 n 个版本：版本是检查点快照，写入本身不记版本，每次写后经登记行 vfsVersionManager 记一版。 */
async function writeVersions(rel: string, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
        await db.writeWorkplaceFile(projectId, sessionId, rel, `${rel}#${i}`);
        unwrap(await coreRow(db.conn, "vfsVersionManager").record([wp(rel)], "user", "valid"));
    }
}

const versionCount = async (rel: string): Promise<number> => unwrap(await db.revisionRepo.queryByParams({ path: wp(rel) })).length;

describe("version-cleanup 分批纪律与进度上报（T-MT1 / T-MT3）", () => {
    it("小事务分批落库，复跑幂等收敛同一终态", async () => {
        const rel = "interrupted.md";
        await writeVersions(rel, 30);
        // 预算 10：run 内部按小事务分批（每批 ≤10 行），任一批之间被杀时已提交批次留痕、
        // 剩余候选按库内现状现算——重跑只处理剩余（本用例一轮跑完后复跑幂等）。
        // 本文件不写偏好行，保留上限现读回落缺省 20。
        unwrap(await coreRow(db.conn, "versionCleanup").run({ batchBudget: 10 }));
        assert.equal(await versionCount(rel), 21);
        // 重启重跑（幂等）：无活可干，终态不变。
        unwrap(await coreRow(db.conn, "versionCleanup").run({ batchBudget: 10 }));
        // 一轮跑完的终态 = head + 最近 20 份无引用。
        assert.equal(await versionCount(rel), 21);
    });

    it("每批 ≤ batchBudget 行小事务，onProgress 按批序上报累计 purged", async () => {
        const rel = "batched.md";
        await writeVersions(rel, 30);
        const progress: Array<{ batch: number; purged: number }> = [];
        unwrap(await coreRow(db.conn, "versionCleanup").run({ batchBudget: 8, onProgress: (p) => { progress.push({ ...p }); } }));
        // 候选 29 份（head 除外）→ 删 9 份 = 2 批（8 + 1）。
        assert.deepEqual(progress, [{ batch: 1, purged: 8 }, { batch: 2, purged: 9 }]);
        assert.equal(await versionCount(rel), 21);
    });
});
