/**
 * T-DS4（S-13 扩展）：backfillMissingBaselines 是会话级迁移入口——把「最后一个有
 * checkpoint 的消息之后」所有空窗消息都补上 baseline。这里直接覆盖 service 方法
 * 本身，runAgentTurn 集成由 run-agent-turn.test.ts 的 T-DS5 守护。
 *
 * @module test/message-checkpoint/rollback-backfill-baseline
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  isSessionFsError  } from "../../src/api/common/errors/guards.js";
import {  openCheckpointDb, checkpointTestId, type CheckpointDb  } from "../helpers/checkpoint-db.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});

after(async () => {
    await db.conn.close();
});

function wp(pid: string, sid: string, rel: string): string {
    return `/projects/${pid}/sessions/${sid}/workplace/${rel}`;
}

describe("MessageCheckpointService.backfillMissingBaselines (T-DS4)", () => {
    it("T-DS4a: 历史消息全部缺 baseline 时从头补齐，让 undo_send 能回滚", async () => {
        const pid = checkpointTestId("tds4a-p");
        const sid = checkpointTestId("tds4a-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);

        // 模拟旧会话：写文件 + 写消息，但全程不 capture。
        await db.writeWorkplaceFile(pid, sid, "anchor.md", "at-send");
        const user1 = (await db.appendMessage(sid, "user", "anchor")).id;
        await db.appendMessage(sid, "assistant", "hi");

        // backfill 前直接 undo_send 会被护栏拦下（空 targetTree）。
        await rejectsErr(
            () => db.sessionFs.rollbackFilesToMessage(sid, pid, user1),
            (error: unknown) => isSessionFsError(error) && (error as { key?: string }).key === "ROLLBACK_UNDO_SEND_EMPTY_TARGET",
        );

        // 跑一次 backfill，把所有空窗消息补上 baseline。
        unwrap(await db.messageCheckpoint.backfillMissingBaselines(sid, pid));

        // 之后又改了文件——backfill 时记下来的就是 at-send 版本。
        await db.writeWorkplaceFile(pid, sid, "anchor.md", "after-backfill");
        await db.writeWorkplaceFile(pid, sid, "later.md", "new");

        // 现在 undo_send 不再触发护栏，且回滚到 backfill 时的快照（user1 是
        // undo_send 锚点，回滚后 user1 自身也被删除——和 R2 同语义）。
        await db.sessionFs.rollbackFilesToMessage(sid, pid, user1);

        assert.equal(unwrap(await db.vfs.read(wp(pid, sid, "anchor.md"))).content, "at-send");
        assert.ok(!(await db.vfs.read(wp(pid, sid, "later.md"))).ok, "later.md 应已被回滚删除");
        const messages = outcomeValue(await db.messages.listBySession(sid));
        assert.equal(messages.length, 0);
    });

    it("T-DS4b: 已有 checkpoint 的消息不被覆盖，仅补其后的空窗", async () => {
        const pid = checkpointTestId("tds4b-p");
        const sid = checkpointTestId("tds4b-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);

        // 前半段：正常 capture，建立 baseline 快照 v1。
        await db.writeWorkplaceFile(pid, sid, "keep.md", "v1");
        await db.appendMessage(sid, "user", "first");
        const assistant1 = (await db.appendMessage(sid, "assistant", "ok")).id;
        await db.messageCheckpoint.capture(sid, pid, assistant1);

        // 后半段：模拟旧路径——追加消息但不 capture（无空窗消息，backfill no-op）。
        await db.writeWorkplaceFile(pid, sid, "keep.md", "v2");
        await db.writeWorkplaceFile(pid, sid, "tail.md", "tail-v");

        // 这次调用主要验证 backfill 不会把 assistant1 的 v1 覆盖成 v2。
        unwrap(await db.messageCheckpoint.backfillMissingBaselines(sid, pid));

        // 改文件后回滚到 assistant1：必须拿到 v1，证明 backfill 没覆盖。
        await db.writeWorkplaceFile(pid, sid, "keep.md", "dirty");
        await db.writeWorkplaceFile(pid, sid, "tail.md", "tail-dirty");
        await db.sessionFs.rollbackFilesToMessage(sid, pid, assistant1);

        assert.equal(unwrap(await db.vfs.read(wp(pid, sid, "keep.md"))).content, "v1");
        // tail.md 不在 assistant1 的 checkpoint 里——回滚会删除它。
        assert.ok(!(await db.vfs.read(wp(pid, sid, "tail.md"))).ok, "tail.md 应已被回滚删除");
        const messages = outcomeValue(await db.messages.listBySession(sid));
        assert.equal(messages.length, 2);
        assert.equal(messages[1]!.id, assistant1);
    });

    it("T-DS4c: 幂等——无空窗时是 no-op，连续调用结果一致", async () => {
        const pid = checkpointTestId("tds4c-p");
        const sid = checkpointTestId("tds4c-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);

        await db.writeWorkplaceFile(pid, sid, "a.md", "a");
        const user1 = (await db.appendMessage(sid, "user", "hi")).id;
        await db.messageCheckpoint.capture(sid, pid, user1);

        // 没有空窗：第一次 backfill 应直接 short-circuit；再跑一次验证幂等。
        unwrap(await db.messageCheckpoint.backfillMissingBaselines(sid, pid));
        unwrap(await db.messageCheckpoint.backfillMissingBaselines(sid, pid));

        await db.writeWorkplaceFile(pid, sid, "a.md", "dirty");
        await db.sessionFs.rollbackFilesToMessage(sid, pid, user1);
        assert.equal(unwrap(await db.vfs.read(wp(pid, sid, "a.md"))).content, "a");
    });

    it("T-DS4d: 无 live 文件时是 no-op，不抛错", async () => {
        const pid = checkpointTestId("tds4d-p");
        const sid = checkpointTestId("tds4d-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);

        await db.appendMessage(sid, "user", "hi");

        // 会话里没有任何文件，backfill 应直接返回，不写入 checkpoint。
        unwrap(await db.messageCheckpoint.backfillMissingBaselines(sid, pid));

        const messages = outcomeValue(await db.messages.listBySession(sid));
        assert.equal(messages.length, 1);
    });
});
