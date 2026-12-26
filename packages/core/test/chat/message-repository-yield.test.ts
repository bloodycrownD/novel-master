/**
 * T-R2（rollback-large-jank Step 2）：repository insertBatch 分片让步。
 *
 * 接口变更注记：旧读路径（listBySession / listBySessionTail）的 mapRows 解析分片
 * 让步已随读口并入条件查询退役（现行 queryByParams 返回原始 Row[]，无解析也就
 * 无让步，见 58dccbe9e）；yieldFn 现行唯一消费点是 insertBatch 的片间让步。本文件
 * 观测面同步搬到 insertBatch（RULE「给读路径换实现后观测面必须同步换」）。
 *
 * - 注入 yieldFn 后 insertBatch 每片下发完让步一次（含末片；受控 gate 注入——
 *   约束口径：测试体系须构造注入，禁宏任务裸让步），逐片放行不影响落库完整性；
 * - 计数口径：BATCH_PARAM_BUILD_CHUNK=200，n 行触发 ceil(n/200) 次让步
 *   （200 行 = 1 次，450 行 = 3 次）；
 * - 缺省不传 yieldFn（desktop/cli 形态）直通路径行为不变（T-R2c）。
 *
 * @module test/chat/message-repository-yield
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";
import type { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import {  MessageRepository  } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 批量消息平言行（chat.services 批量播种同款形态）：toParams 按字段鸭子消费，运行时够用。 */
function bulkMessages(sessionId: string, count: number, prefix: string): NovelMasterChatMessage[] {
    return Array.from({ length: count }, (_, i) => ({
        id: `${prefix}-${i}`,
        sessionId,
        seq: i + 1,
        role: "user",
        content: TextBlocks.fromText(`m${i}`),
        provider: null,
        modelName: null,
        createdAtMs: 1,
        hidden: false,
    })) as unknown as NovelMasterChatMessage[];
}

/** 受控让步：每次调用记一次数并挂起，由测试逐个放行。 */
function createGatedYield(): {
    yieldFn: () => Promise<void>;
    calls: () => number;
    /** 释放一个挂起的让步点；返回是否确有挂起者。 */
    releaseOne: () => boolean;
} {
    const pending: Array<() => void> = [];
    let count = 0;
    return {
        yieldFn: () =>
            new Promise<void>((resolve) => {
                count += 1;
                pending.push(resolve);
            }),
        calls: () => count,
        releaseOne: () => {
            const release = pending.shift();
            if (release == null) {
                return false;
            }
            release();
            return true;
        },
    };
}

/** 等待一个宏任务心跳：让微任务链先推进到（可能存在的）让步 gate。 */
function macroTick(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
}

describe("message repository insertBatch 分片让步（T-R2）", () => {
    it("T-R2a: insertBatch 450 行出 3 个片让步点，gate 逐片放行且全行落库", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tr2a-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        // 450 行 = 3 片（BATCH_PARAM_BUILD_CHUNK=200）。现行口径：每片下发完
        // 让步一次（含末片）——与旧读路径「仅片间让步」的口径不同。
        const gate = createGatedYield();
        const repo = new MessageRepository(new TdbcTemplate(ctx.conn), gate.yieldFn);
        const pending = repo.insertBatch(bulkMessages(session.id, 450, `tr2a-${testIsolationSuffix()}`));

        // 逐让步点验证：宏任务心跳等到下一个让步点挂起（此时结果必未完成——
        // 片循环仍停在片间 gate 上，让步真实生效而非瞬时同步返回），再放行。
        let settledEarly = false;
        void pending.then(() => {
            settledEarly = true;
        });
        for (let point = 1; point <= 3; point++) {
            for (let i = 0; i < 200 && gate.calls() < point; i++) {
                await macroTick();
            }
            assert.equal(
                gate.calls(),
                point,
                `450 行应出现第 ${point} 个片让步点`,
            );
            await macroTick();
            assert.equal(
                settledEarly,
                false,
                `第 ${point} 个让步点未放行时 insertBatch 不得完成`,
            );
            assert.ok(gate.releaseOne());
        }
        // 心跳排空后不得冒出第四个让步点（450 行 = 3 片 = 3 次让步）。
        await macroTick();
        await macroTick();
        assert.equal(gate.calls(), 3);

        const result = await pending;
        assert.equal(result.ok, true);
        // 完整性：450 行全量落库。
        const plain = new MessageRepository(new TdbcTemplate(ctx.conn));
        const stored = unwrap(await plain.queryByParams({ sessionId: session.id }));
        assert.equal(stored.length, 450);
    });

    it("T-R2b: 计数口径——200 行单片 1 次、450 行 3 片 3 次；让步版与直通落库一致", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();

        // 计数型让步（不挂起）：验证「每片下发完让步一次（含末片）」的次数口径。
        let yieldCount = 0;
        const repo = new MessageRepository(new TdbcTemplate(ctx.conn), async () => {
            yieldCount += 1;
        });
        const projectA = unwrap(await ctx.projects.create(`P-tr2b-${suffix}`));
        const sessionA = unwrap(await ctx.sessions.create(projectA.id));
        await repo.insertBatch(bulkMessages(sessionA.id, 200, `tr2b-a-${suffix}`));
        assert.equal(yieldCount, 1, "200 行整 = 1 片，片后让步一次");

        const projectB = unwrap(await ctx.projects.create(`P-tr2bb-${suffix}`));
        const sessionB = unwrap(await ctx.sessions.create(projectB.id));
        await repo.insertBatch(bulkMessages(sessionB.id, 450, `tr2b-b-${suffix}`));
        assert.equal(yieldCount, 4, "450 行 = 3 片，累计 1+3=4 次让步");

        // 结果等价：让步版与直通版（不传 yieldFn）落库的行形态一致。id 前缀须不同
        // （id 是主键，同前缀会冲突），所以比对 (seq, role) 序列而不是 id。
        const projectC = unwrap(await ctx.projects.create(`P-tr2bc-${suffix}`));
        const sessionC = unwrap(await ctx.sessions.create(projectC.id));
        const plain = new MessageRepository(new TdbcTemplate(ctx.conn));
        await plain.insertBatch(bulkMessages(sessionC.id, 200, `tr2b-c-${suffix}`));
        const rowsA = unwrap(await plain.queryByParams({ sessionId: sessionA.id }));
        const rowsC = unwrap(await plain.queryByParams({ sessionId: sessionC.id }));
        assert.deepEqual(
            rowsA.map((r) => [Number(r.seq), r.role]),
            rowsC.map((r) => [Number(r.seq), r.role]),
        );
    });

    it("T-R2c: 缺省不传 yieldFn——直通同步 map，desktop/cli 行为不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tr2c-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        for (let i = 0; i < 60; i++) {
            unwrap(await ctx.messages.append(session.id, "user", TextBlocks.fromText(`行 ${i}`)));
        }

        // desktop/cli 形态：构造缺省不传 yieldFn。现行 queryByParams 无解析与
        // 让步逻辑，60 行在直落下可正常返回且结果稳定（全量回归由 T-R6 既有
        // 用例群承担；insertBatch 的让步路径由 T-R2a/T-R2b 覆盖）。
        const repo = new MessageRepository(new TdbcTemplate(ctx.conn));
        const first = unwrap(await repo.queryByParams({ sessionId: session.id }));
        const second = unwrap(await repo.queryByParams({ sessionId: session.id }));
        assert.equal(first.length, 60);
        assert.deepEqual(first, second);
    });
});
