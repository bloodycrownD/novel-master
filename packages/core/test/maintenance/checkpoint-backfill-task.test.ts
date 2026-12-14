/**
 * checkpoint-backfill 任务的会话枚举形态（T-MT4 Step 7 段，spec §3.5 / §8）。
 *
 * 任务体枚举 `chat_session` 全部在用会话（软删不入队）逐个补点，batchBudget
 * 控制单次处理的会话数——runAllAtStartup 形态覆盖多会话；游标纪律沿用
 * decideShortCircuit / scanGap / writeGap（Step 5 已锁单会话语义）。
 *
 * @module test/maintenance/checkpoint-backfill-task
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { CheckpointBackfillTask } from "../../src/internal/domain/manager/maintenance/checkpoint-backfill.manager.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";

let db: CheckpointDb;
let projectId: string;

before(async () => {
    db = await openCheckpointDb();
    projectId = checkpointTestId("proj");
    await db.createProject(projectId);
});
after(async () => {
    await db.conn.close();
});

describe("checkpoint-backfill 任务体（T-MT4）", () => {
    it("会话枚举覆盖多会话：两个缺口会话一次任务都补上点", async () => {
        const a = checkpointTestId("bf-a");
        const b = checkpointTestId("bf-b");
        await db.createSession(projectId, a);
        await db.createSession(projectId, b);
        for (const sid of [a, b]) {
            await db.writeWorkplaceFile(projectId, sid, "bf.md", "v1");
            const m1 = await db.appendMessage(sid, "assistant", "one");
            await db.messageCheckpoint.capture(sid, projectId, m1.id);
            await db.writeWorkplaceFile(projectId, sid, "bf.md", "v2");
            // m2 之后的空窗由任务补点。
            await db.appendMessage(sid, "assistant", "gap");
        }
        // 对象装配拍板②：任务类不在登记表（bootstrap 装配点现造），conn 经 CoreContainer
        // 取当代条目（openCheckpointDb 已 freshCore 装入），实例方法 run 不再吃 conn。
        const result = await new CheckpointBackfillTask().run({ conn: db.conn, batchBudget: 10 });
        assert.deepEqual(result, { done: true });
        for (const sid of [a, b]) {
            const headers = await db.conn.query<{ id: string }>("SELECT id FROM chat_message WHERE session_id = ? ORDER BY seq", [sid]);
            const last = headers.at(-1)!.id;
            assert.equal(await db.checkpointRepo.hasCheckpoint(sid, last), true, `会话 ${sid} 的空窗尾消息应补上 baseline`);
        }
    });

    it("软删会话不入队（purge 队列成员不补点）；batchBudget 截断时 done=false", async () => {
        const alive = checkpointTestId("bf-alive");
        const deleted = checkpointTestId("bf-deleted");
        await db.createSession(projectId, alive);
        await db.createSession(projectId, deleted);
        await db.conn.execute("UPDATE chat_session SET deleted_at_ms = ? WHERE id = ?", [Date.now(), deleted]);
        for (const sid of [alive, deleted]) {
            await db.writeWorkplaceFile(projectId, sid, "q.md", "v1");
            const m1 = await db.appendMessage(sid, "assistant", "one");
            await db.messageCheckpoint.capture(sid, projectId, m1.id);
            await db.appendMessage(sid, "assistant", "gap");
        }
        // batchBudget=1：只处理第一个进队的会话 → done=false（预算内没跑完）。
        const truncated = await new CheckpointBackfillTask().run({ conn: db.conn, batchBudget: 1 });
        assert.deepEqual(truncated, { done: false });
        // 全量跑完：软删会话不补点、在用会话补点。
        const result = await new CheckpointBackfillTask().run({ conn: db.conn, batchBudget: 100 });
        assert.deepEqual(result, { done: true });
        const headers = await db.conn.query<{ id: string }>("SELECT id FROM chat_message WHERE session_id = ? ORDER BY seq", [alive]);
        assert.equal(await db.checkpointRepo.hasCheckpoint(alive, headers.at(-1)!.id), true);
        const deletedHeaders = await db.conn.query<{ id: string }>("SELECT id FROM chat_message WHERE session_id = ? ORDER BY seq", [deleted]);
        assert.equal(await db.checkpointRepo.hasCheckpoint(deleted, deletedHeaders.at(-1)!.id), false, "软删会话不补点");
    });
});
