/**
 * restore-path resetHead 语义测试（T-W1 / T-W2）：
 *  - T-W1: 回滚到 checkpoint 后 revision 表行数不变（对比回滚前后 COUNT）
 *  - T-W2: 同文短路仍生效，不产生冗余 version 行（V12）
 *
 * @module test/message-checkpoint/restore-path-reset-head
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId, type CheckpointDb  } from "../helpers/checkpoint-db.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});

after(async () => {
    await db.conn.close();
});

async function revisionCount(): Promise<number> {
    const rows = await db.conn.query<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM vfs_revision");
    return Number(rows[0]!.cnt);
}

describe("restore-path resetHead semantics", () => {
    it("T-W1: 回滚到 checkpoint 后 revision 表行数不变", async () => {
        const pid = checkpointTestId("w1-p");
        const sid = checkpointTestId("w1-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);

        // 写若干 version
        await db.writeWorkplaceFile(pid, sid, "file.md", "v1");
        await db.writeWorkplaceFile(pid, sid, "file.md", "v2");
        await db.writeWorkplaceFile(pid, sid, "file.md", "v3");

        // capture checkpoint
        const assistant = await db.appendMessage(sid, "assistant", "checkpoint-1");
        await db.messageCheckpoint.capture(sid, pid, assistant.id);

        // 再写新 version
        await db.writeWorkplaceFile(pid, sid, "file.md", "v4");
        await db.writeWorkplaceFile(pid, sid, "file.md", "v5");

        // rollback 到 checkpoint（回滚的指针拨回那一半不产生版本；行数不增）
        const countBeforeRollback = await revisionCount();
        await db.rollback.rollbackToMessage(sid, pid, assistant.id);

        // Step 4/5 过渡形态：被撤销轮次的版本交由 version-cleanup（Step 7 接线）
        // 收走，本断言只锁「回滚的拨回那一半不 append 新 revision」——行数不变。
        const countAfterRollback = await revisionCount();
        assert.equal(countAfterRollback, countBeforeRollback, `rollback 不应新增 revision 行（前 ${countBeforeRollback} 后 ${countAfterRollback}）`);

        // 内容已恢复到 v3（head 拨回 capture 时点的版本）
        const result = await db.vfs.read(`/projects/${pid}/sessions/${sid}/workplace/file.md`);
        if (!result.ok) throw result.error;
        assert.equal(result.value.content, "v3", "rollback 后文件内容应恢复到 v3");
    });

    it("T-W2: 同文短路仍生效，不产生冗余 version 行（V12）", async () => {
        const pid = checkpointTestId("w2-p");
        const sid = checkpointTestId("w2-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);

        await db.writeWorkplaceFile(pid, sid, "short-circuit.md", "hello");
        const first = await db.vfs.read(`/projects/${pid}/sessions/${sid}/workplace/short-circuit.md`);
        if (!first.ok) throw first.error;
        const countAfterFirst = await revisionCount();

        // 连续写相同内容——不新增 revision 行、head version 不推进（全局发号下
        // version 是全库计数，断言「不推进」而非写死 1）
        await db.writeWorkplaceFile(pid, sid, "short-circuit.md", "hello");
        assert.equal(await revisionCount(), countAfterFirst, "同文写入不应新增 revision 行");
        const second = await db.vfs.read(`/projects/${pid}/sessions/${sid}/workplace/short-circuit.md`);
        if (!second.ok) throw second.error;
        assert.equal(second.value.version, first.value.version, "同文短路后 head version 不应推进");
        assert.equal(second.value.content, "hello", "内容应保持不变");

        await db.writeWorkplaceFile(pid, sid, "short-circuit.md", "hello");
        assert.equal(await revisionCount(), countAfterFirst, "多次同文写入不应新增 revision 行（V12）");
    });
});
