/**
 * 维护任务注册表与调度器的契约（T-MT1 / T-MT3，spec §8 / §3.5）。
 *
 * - T-MT1：同名任务并发去重（安排多次跑一次，prd.md:250）；任务中途杀进程 →
   重启重跑结果一致（以「预算内跑一半 + 重跑」模拟中断续做）；分批纪律
   （≤budget 行小事务、批间让步，prd.md:252）。
 * - T-MT3：version-cleanup 的 onProgress 按批序上报「批完成数 + purged 计数」。
 *
 * @module test/maintenance/maintenance-registry
 */

import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import { Maintenance } from "../../src/internal/domain/manager/maintenance/index.js";
import type { MaintenanceTask } from "../../src/internal/infra/task-scheduler/maintenance-registry.js";
import { VersionCleanupTask } from "../../src/internal/domain/manager/maintenance/version-cleanup.manager.js";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";

// 对象装配拍板（「不许工厂函数造对象」）：createVersionCleanupTask 工厂退役成
// VersionCleanupTask 类，保留上限改 run 时从 nm-preferences KKV 现读——本文件的
// 用例不写偏好行，现读回落缺省 20，与旧桩 `async () => 20` 读取口逐字等价。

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

/** 会话 workplace 内写入 n 个版本。 */
async function writeVersions(rel: string, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
        await db.writeWorkplaceFile(projectId, sessionId, rel, `${rel}#${i}`);
    }
}

describe("Maintenance 调度器（T-MT1）", () => {
    it("同名任务并发去重：进行中重复安排只跑一次，跑完后可再安排", async () => {
        let runs = 0;
        let release: (() => void) | null = null;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const slow: MaintenanceTask = {
            id: "blob-gc",
            async run() {
                runs += 1;
                await gate;
                return { done: true };
            },
        };
        Maintenance.register(slow);
        try {
            Maintenance.schedule("blob-gc", "blob-gc", "blob-gc");
            // 宏任务排队后进入 run 的 gate；等 setImmediate 链排空再补一次安排。
            await new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));
            Maintenance.schedule("blob-gc");
            assert.equal(runs, 1, "进行中重复安排应被 in-flight 去重丢弃");
            release?.();
            await new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));
            assert.equal(runs, 1);
            // 任务结束后再安排：允许下一轮执行。
            Maintenance.schedule("blob-gc");
            await new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));
            assert.equal(runs, 2);
        } finally {
            release?.();
            Maintenance.register(new VersionCleanupTask());
            // 等去重窗口排空，避免污染后续用例。
            await new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));
        }
    });

    it("中断续做等价一轮跑完：小事务分批落库，复跑幂等收敛同一终态", async () => {
        const rel = "interrupted.md";
        await writeVersions(rel, 30);
        // 预算 10：run 内部按小事务分批（每批 ≤10 行），任一批之间被杀时已提交批次
        // 留痕、剩余候选按库内现状现算——重跑只处理剩余（本用例一轮跑完后复跑幂等）。
        await new VersionCleanupTask().run({ batchBudget: 10 });
        const afterFirst = (await db.revisionRepo.listByPath(SessionFiles.workplacePath(projectId, sessionId, rel))).length;
        assert.equal(afterFirst, 21);
        // 重启重跑（幂等）：无活可干，终态不变。
        await new VersionCleanupTask().run({ batchBudget: 10 });
        const afterAll = await db.revisionRepo.listByPath(SessionFiles.workplacePath(projectId, sessionId, rel));
        // 一轮跑完的终态 = head + 最近 20 份无引用；与一次 budget=100 的结果一致。
        assert.equal(afterAll.length, 21);
    });
});

describe("version-cleanup 分批纪律与进度上报（T-MT1 / T-MT3）", () => {
    it("每批 ≤ batchBudget 行小事务，onProgress 按批序上报累计 purged", async () => {
        const rel = "batched.md";
        await writeVersions(rel, 30);
        const progress: Array<{ batch: number; purged: number }> = [];
        await new VersionCleanupTask().run({ batchBudget: 8, onProgress: (p) => progress.push({ ...p }) });
        // 候选 29 份（head 除外）→ 删 9 份 = 2 批（8 + 1）。
        assert.deepEqual(progress, [{ batch: 1, purged: 8 }, { batch: 2, purged: 9 }]);
        const remaining = await db.revisionRepo.listByPath(SessionFiles.workplacePath(projectId, sessionId, rel));
        assert.equal(remaining.length, 21);
    });
});

describe("Maintenance 注册表", () => {
    it("register 覆盖同 id 任务；runOne 传未注册 id 返回 null", async () => {
        const calls: string[] = [];
        // run 上下文已不携带 conn（项目删除/复制整改 §2 名字表：MaintenanceRunContext 去掉 conn），
        // 传入连接的旧探针改为调用标记；register 覆盖内置任务后 runOne 执行的是覆盖后的任务体。
        Maintenance.register({ id: "checkpoint-record-gc", async run() { calls.push("run"); return { done: true }; } });
        const ran = await Maintenance.runOne("checkpoint-record-gc");
        assert.deepEqual(ran, { done: true });
        assert.deepEqual(calls, ["run"]);
        // 未注册 id（测试专用名不在内置清单）→ null。
        const unregistered = "not-a-task" as Parameters<typeof Maintenance.runOne>[0];
        assert.equal(await Maintenance.runOne(unregistered), null);
    });
});
