/**
 * checkpoint seed 批量化的性能验证（500 消息 × 同一条 record，紧凑记录形态）。
 *
 * 根因：fork/copy 播种对每条消息调 insertCheckpoint，逐条实现下 500 消息
 * 500+ 次往返。批量化后 seedCheckpoints 一次写入 1 条 record（INSERT OR IGNORE）
 * + 分块锚点多值 INSERT（4 参/行，900 变量上限切块）。
 *
 * 紧凑记录形态下「消息数 × 文件数」的平方级指针行不复存在：全部锚点指向
 * **同一条** record（同一棵树只存一份），锚点行数只随消息数线性增长。
 *
 * @module test/message/checkpoint-seed-batch-perf
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  performance  } from "node:perf_hooks";
import {  openCheckpointDb, checkpointTestId, loadRecordTree, hasCheckpoint  } from "../helpers/checkpoint-db.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  CheckpointPayload  } from "../../src/internal/domain/component/message/checkpoint-payload-codec.js";

const MESSAGE_COUNT = 500;
const FILE_COUNT = 200;
/**
 * 性能上限：seedCheckpoints 批量实现远低于此；退化到逐条会超时失败。
 *
 * 500 锚点按 900 变量上限切成 3 条多值 INSERT（参考机毫秒级）；逐条实现的
 * 500 次往返在本机约 0.4s+。1500ms 预算沿用旧形态口径：卡数量级回归、
 * 不卡环境噪声（并行抖动余量）。
 */
const SEED_BUDGET_MS = 1500;

describe("checkpoint seed 批量化性能（500 消息 × 同一 record）", () => {
    it("T-PERF-BATCH：500 条消息播种应在预算内且全部锚点共享一条 record", async () => {
        const db = await openCheckpointDb();
        try {
            const pid = checkpointTestId("seed-perf-p");
            const sid = checkpointTestId("seed-perf-s");
            await db.createProject(pid);
            await db.createSession(pid, sid);
            // 准备 200 文件的树状态 record（payload 体积与文件数相关、锚点行数只与消息数相关）
            const entries = Array.from({ length: FILE_COUNT }, (_, i) => ({ path: `dir-${i % 20}/file-${i}.md`, version: i + 1 }));
            const record = CheckpointPayload.encode(entries);

            const messages = Array.from({ length: MESSAGE_COUNT }, (_, i) => ({ id: `seed-msg-${i}` }));
            const start = performance.now();
            unwrap(await db.checkpointRepo.insertBatch(messages.map((m) => ({ sessionId: sid, messageId: m.id, createdAtMs: Date.now(), record }))));
            const elapsed = performance.now() - start;

            assert.ok(elapsed < SEED_BUDGET_MS, `seed 500 消息耗时 ${elapsed.toFixed(0)}ms 超过预算 ${SEED_BUDGET_MS}ms`);
            assert.equal((unwrap(await db.checkpointRepo.queryByParams({ sessionId: sid, messageIds: messages.map((m) => m.id) }))).length, MESSAGE_COUNT);
            // 全部锚点指向同一条 record
            assert.equal(unwrap(await db.checkpointRepo.listAliveRecordHashes()).size, 1);
            // record 树完整可解
            const tree = await loadRecordTree(db.checkpointRepo, sid, messages[0]!.id);
            assert.ok(tree != null);
            assert.equal(tree.size, FILE_COUNT);
            assert.equal(tree.get(entries[0]!.path), 1);
        } finally {
            await db.conn.close();
        }
    });
});
