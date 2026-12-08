/**
 * rollback-backfill-baseline-op: `BackfillBaselineCheckpoints.createOperation` 的
 * per-session 操作形态（变更点 22：任务化后形态保留，detect/repair 语义不变）。
 *
 * @module test/message-checkpoint/rollback-backfill-baseline-op
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  BackfillBaselineCheckpoints  } from "../../src/internal/domain/manager/message-checkpoint/backfill-baseline-checkpoints.manager.js";
import {  SqliteMessageRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  SqliteSessionKkvRepository  } from "../../src/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import {  BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, SESSION_KKV_DOMAIN_BACKFILL_CURSOR  } from "@/api/model/session-kkv/session-kkv-domains.js";
import {  openCheckpointDb, checkpointTestId, type CheckpointDb  } from "../helpers/checkpoint-db.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});

after(async () => {
    await db.conn.close();
});

describe("rollback-backfill-baseline-op: BackfillBaselineCheckpoints.createOperation", () => {
    it("空会话（无消息）detect 返回 needsRepair=false", async () => {
        const pid = checkpointTestId("op-empty-p");
        const sid = checkpointTestId("op-empty-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);

        const op = BackfillBaselineCheckpoints.createOperation({
            entryRepo: db.entryRepo,
            messageRepo: new SqliteMessageRepository(db.conn),
            checkpointRepo: db.checkpointRepo,
            sessionKkv: new SqliteSessionKkvRepository(db.conn),
            projectId: pid,
            sessionId: sid,
        });

        const detection = unwrap(await op.detect());
        assert.equal(detection.needsRepair, false);
    });

    it("有空窗消息时 detect=true，repair 补齐后再 detect=false", async () => {
        const pid = checkpointTestId("op-gap-p");
        const sid = checkpointTestId("op-gap-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);

        // 模拟旧会话：写文件 + 写消息，全程不 capture → 所有消息都是空窗
        await db.writeWorkplaceFile(pid, sid, "anchor.md", "at-send");
        await db.appendMessage(sid, "user", "anchor");
        await db.appendMessage(sid, "assistant", "hi");

        const op = BackfillBaselineCheckpoints.createOperation({
            entryRepo: db.entryRepo,
            messageRepo: new SqliteMessageRepository(db.conn),
            checkpointRepo: db.checkpointRepo,
            sessionKkv: new SqliteSessionKkvRepository(db.conn),
            projectId: pid,
            sessionId: sid,
        });

        const before = unwrap(await op.detect());
        assert.equal(before.needsRepair, true, "有空窗消息时应标记需修复");

        await op.repair();

        const after = unwrap(await op.detect());
        assert.equal(after.needsRepair, false, "补齐 baseline 后应不再需要修复");
    });

    it("游标短路：backfillMissingBaselines 确认无空窗后 detect 不再全量找空窗", async () => {
        const pid = checkpointTestId("op-cursor-p");
        const sid = checkpointTestId("op-cursor-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);

        await db.writeWorkplaceFile(pid, sid, "a.md", "v1");
        await db.appendMessage(sid, "user", "1");
        await db.appendMessage(sid, "assistant", "2");

        // 经 service 入口跑一次全量并落游标（detect 只读不写，游标由 backfill 路径写）。
        unwrap(await db.messageCheckpoint.backfillMissingBaselines(sid, pid));
        const kkv = new SqliteSessionKkvRepository(db.conn);
        assert.deepEqual(
            unwrap(await kkv.get(sid, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY)),
            { sessionId: sid, domain: SESSION_KKV_DOMAIN_BACKFILL_CURSOR, key: BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, value: "2" },
            "前置：游标已落库",
        );

        const op = BackfillBaselineCheckpoints.createOperation({
            entryRepo: db.entryRepo,
            messageRepo: new SqliteMessageRepository(db.conn),
            checkpointRepo: db.checkpointRepo,
            sessionKkv: kkv,
            projectId: pid,
            sessionId: sid,
        });
        const detection = unwrap(await op.detect());
        assert.equal(detection.needsRepair, false, "两段式短路时 detect 无需修复");
    });
});
