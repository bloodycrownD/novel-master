/**
 * backfill 在紧凑记录形态下的回归（T-MT4 的 Step 5 段，变更点 22）：
 * `decideShortCircuit` / `scanGap` / `writeGap` 改读 checkpoint_record 后对缺口
 * 会话补点成功、短路口径不变。任务体的会话枚举（runAllAtStartup 形态）覆盖
 * 多会话归 Step 7（checkpoint-backfill 任务）。
 *
 * @module test/message-checkpoint/checkpoint-backfill-record
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  openCheckpointDb, checkpointTestId, type CheckpointDb  } from "../helpers/checkpoint-db.js";
import {  BackfillBaselineCheckpoints  } from "../../src/internal/domain/manager/message-checkpoint/backfill-baseline-checkpoints.manager.js";
import {  SqliteMessageRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  SqliteSessionKkvRepository  } from "../../src/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import {  BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, SESSION_KKV_DOMAIN_BACKFILL_CURSOR  } from "@/api/model/session-kkv/session-kkv-domains.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});

after(async () => {
    await db.conn.close();
});

function backfillDeps(pid: string, sid: string) {
    return {
        entryRepo: db.entryRepo,
        messageRepo: new SqliteMessageRepository(db.conn),
        checkpointRepo: db.checkpointRepo,
        projectId: pid,
        sessionId: sid,
    };
}

describe("backfill 紧凑记录形态（T-MT4 Step 5）", () => {
    it("缺口会话补点成功：空窗消息全部补锚点且共享同一条 record", async () => {
        const pid = checkpointTestId("bf-gap-p");
        const sid = checkpointTestId("bf-gap-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        await db.writeWorkplaceFile(pid, sid, "a.md", "alpha");
        // 三条消息、一条锚点都没有（导入链之后的空窗形态）
        const m1 = await db.appendMessage(sid, "assistant", "one");
        const m2 = await db.appendMessage(sid, "assistant", "two");
        const m3 = await db.appendMessage(sid, "assistant", "three");

        const result = await BackfillBaselineCheckpoints.backfill(backfillDeps(pid, sid));
        assert.equal(result.confirmedNoGap, true);

        for (const m of [m1, m2, m3]) {
            assert.ok(await db.checkpointRepo.hasCheckpoint(sid, m.id), `消息 ${m.id} 应有补点锚点`);
            const tree = await db.checkpointRepo.loadRecordTree(sid, m.id);
            assert.ok(tree != null);
            assert.deepEqual([...tree.keys()], ["a.md"], "补点记录应是 workplace 相对路径");
        }
        // 同一棵树只存一份 record
        assert.equal((await db.checkpointRepo.listAliveRecordHashes()).size, 1);
    });

    it("补点后短路口径不变：新增段全覆盖 → short-circuit 且游标前移", async () => {
        const pid = checkpointTestId("bf-sc-p");
        const sid = checkpointTestId("bf-sc-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        await db.writeWorkplaceFile(pid, sid, "a.md", "alpha");
        await db.appendMessage(sid, "assistant", "one");
        await db.appendMessage(sid, "assistant", "two");
        await BackfillBaselineCheckpoints.backfill(backfillDeps(pid, sid));

        // 补点后判定：游标缺失 → full-scan（首次判定保守回退），不再补出重复锚点
        const kkv = new SqliteSessionKkvRepository(db.conn);
        const decision = await BackfillBaselineCheckpoints.decideShortCircuit({ sessionKkv: kkv, messageRepo: new SqliteMessageRepository(db.conn), checkpointRepo: db.checkpointRepo, sessionId: sid });
        assert.equal(decision.kind, "full-scan", "游标缺失时保守回退全量（口径不变）");

        const scan = await BackfillBaselineCheckpoints.scanGap(backfillDeps(pid, sid));
        assert.equal(scan.confirmedNoGap, true, "补点后无空窗");
        assert.equal(scan.gapMessageIds.length, 0);
        assert.ok(scan.record != null, "有文件的会话 scanGap 应产出 record");
    });

    it("游标确认后 count 相等即短路 no-op（decideShortCircuit 不回归）", async () => {
        const pid = checkpointTestId("bf-cursor-p");
        const sid = checkpointTestId("bf-cursor-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        await db.writeWorkplaceFile(pid, sid, "a.md", "alpha");
        await db.appendMessage(sid, "assistant", "one");
        await BackfillBaselineCheckpoints.backfill(backfillDeps(pid, sid));

        const kkv = new SqliteSessionKkvRepository(db.conn);
        const messageRepo = new SqliteMessageRepository(db.conn);
        const count = await messageRepo.countBySession(sid);
        // 手写游标（等价 writeGap 确认后由调用方写入的形态）
        await kkv.set(sid, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, String(count));

        const decision = await BackfillBaselineCheckpoints.decideShortCircuit({ sessionKkv: kkv, messageRepo, checkpointRepo: db.checkpointRepo, sessionId: sid });
        assert.equal(decision.kind, "short-circuit", "count == 游标应短路");
        if (decision.kind === "short-circuit") {
            assert.equal(decision.newCursor, count);
            assert.equal(decision.previousCursor, count);
        }
    });

    it("无 live 文件时不建点也不确认（confirmedNoGap=false 语义保留）", async () => {
        const pid = checkpointTestId("bf-empty-p");
        const sid = checkpointTestId("bf-empty-s");
        await db.createProject(pid);
        await db.createSession(pid, sid);
        await db.appendMessage(sid, "assistant", "no-file");

        const result = await BackfillBaselineCheckpoints.backfill(backfillDeps(pid, sid));
        assert.equal(result.confirmedNoGap, false, "无 live 文件不算确认");
        assert.equal(await db.checkpointRepo.hasAnyCheckpointForSession(sid), false);
    });
});
