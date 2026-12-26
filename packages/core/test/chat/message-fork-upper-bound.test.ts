/**
 * C1-1：fork 全量读收窄（CD-13）。
 *
 * 观测面纪律：断言打在 **repository prototype** 上（spy `queryByParams` 的调用数，
 * 按参数有无 `toSeq` 区分上界读与全量读），不是「服务内部调了哪个方法」——后者在换实现后
 * 立刻失真（RULE「给读路径换实现后观测面必须同步换」）。
 *
 * 接口变更注记：旧 `listBySession` / `listBySessionUpToSeq` 读口已并入 `queryByParams`
 * 条件查询（返回原始 Row[]，不再做模型解析）；旧 UB5「读路径分片让步」用例随
 * mapRows 解析读口的退役删除——读口现无解析、无片间让步，insertBatch 的片间让步
 * 由 message-repository-yield.test.ts 专测。
 */
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  MessageRepository  } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";

novelMasterTestFixture();

/**
 * 装一个计数 spy：挂现行读口 queryByParams，按参数有无 toSeq 区分上界读与全量读。
 *
 * 原型要取 fixture 实际仓储行的（dist 血缘）——freshCore 的行体是包导出，
 * ctx.messages 的取件链解析到包血缘的 MessageRepository 类；挂 src 类的原型
 * 一次都拦不到（双血缘：src 直导入与包导出是两份类对象）。管理器按
 * container.get 取缓存行实例，事务范围行也是同一原型现造，挂原型两侧都拦得住。
 */
function spyReadMouths(): {
    restore: () => void;
    fullReads: () => number;
    upToSeqReads: () => number;
} {
    const proto = Object.getPrototypeOf(getInternalRow("messageRepository"));
    const origQuery = proto.queryByParams;
    let fullCalls = 0;
    let upToCalls = 0;
    proto.queryByParams = function patched(params: { toSeq?: number }) {
        if (params.toSeq == null) fullCalls += 1;
        else upToCalls += 1;
        return origQuery.call(this, params);
    };
    return {
        restore: () => {
            proto.queryByParams = origQuery;
        },
        fullReads: () => fullCalls,
        upToSeqReads: () => upToCalls,
    };
}

/** 造 N 条消息，其中 hidden 分布：每第 7 条 hidden=true（两侧都有）。 */
async function seedSession(
    sessionId: string,
    count: number
): Promise<{ ids: string[]; seqs: number[] }> {
    const ctx = getNovelMasterTestContext();
    const ids: string[] = [];
    const seqs: number[] = [];
    for (let i = 0; i < count; i++) {
        const m = unwrap(await ctx.messages.append(sessionId, NovelMasterChatMessage.builder().role(i % 2 === 0 ? "user" : "assistant").content(TextBlocks.fromText(`消息 ${i}`)).build()));
        ids.push(m.id);
        seqs.push(m.seq);
        if (i % 7 === 3) {
            unwrap(await ctx.messages.updateHiddenRange(sessionId, m.seq, m.seq, true));
        }
    }
    return { ids, seqs };
}

describe("fork 上界读口（CD-13）", () => {
    it("T-FORK-UB1 锚点前 3 条：零次全量读、恰好一次上界读（toSeq）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-fork-ub1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { ids } = await seedSession(session.id, 100);

        const spy = spyReadMouths();
        let forkedId = "";
        try {
            const forked = unwrap(await ctx.messages.fork(session.id, ids[2]!));
            forkedId = forked.id;
        } finally {
            spy.restore();
        }

        assert.equal(spy.fullReads(), 0, "fork 不得触发全量读");
        assert.equal(spy.upToSeqReads(), 1, "fork 必须恰好一次上界读（toSeq）");
        const forkedMsgs = unwrap(await ctx.messages.queryByParams({ sessionId: forkedId }));
        assert.equal(forkedMsgs.length, 3);
    });

    it("T-FORK-UB2 上界读与全量读 filter(seq<=N) 逐行等价（hidden 两侧分布）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-fork-ub2-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { ids } = await seedSession(session.id, 40);

        const anchorId = ids[20]!;
        const anchor = unwrap(await ctx.messages.queryById(anchorId));
        const repo = new MessageRepository(new TdbcTemplate(ctx.conn));
        // 现行 queryByParams 返回原始 Row[]（seq/hidden 是行列），两侧都用它做等价基准。
        const allRows = unwrap(await repo.queryByParams({ sessionId: session.id }));
        const expectedRows = allRows.filter((r) => Number(r.seq) <= anchor.seq);
        assert.ok(
            expectedRows.filter((r) => Number(r.hidden) === 1).length >= 2,
            "夹具须含锚点两侧的 hidden 行",
        );
        assert.ok(
            expectedRows.filter((r) => Number(r.hidden) !== 1).length >= 2,
            "夹具须含锚点两侧的可见行",
        );

        const actualRows = unwrap(await repo.queryByParams({ sessionId: session.id, toSeq: anchor.seq }));
        assert.deepEqual(actualRows, expectedRows, "上界读必须逐行等价");
        // hidden 行逐条保留（若实现误加 `AND hidden = 0`，此处必红）。
        assert.equal(
            actualRows.filter((r) => Number(r.hidden) === 1).length,
            expectedRows.filter((r) => Number(r.hidden) === 1).length
        );

        const forked = unwrap(await ctx.messages.fork(session.id, anchorId));
        const forkedMsgs = unwrap(await ctx.messages.queryByParams({ sessionId: forked.id }));
        assert.equal(forkedMsgs.length, expectedRows.length);
        for (const m of forkedMsgs) {
            const src = expectedRows.find((r) => Number(r.seq) === m.seq);
            assert.ok(src != null);
            assert.equal(m.hidden, Number(src.hidden) === 1, "fork 须逐条保留 hidden 状态");
        }
    });

    it("T-FORK-UB3 空集合守卫仍在事务开之前抛出", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-fork-ub3-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { ids } = await seedSession(session.id, 5);

        // 锚点 seq 比库里最小 seq 还小 ⇒ 上界读口返回空集合。
        // 用 prototype 桩制造该形态（真实数据里锚点由 queryById 定位，构造不出空集合）。
        const proto = MessageRepository.prototype;
        const orig = proto.queryByParams;
        const origTx = ctx.conn.transaction;
        let txCalls = 0;
        proto.queryByParams = async () => Result.ok([]);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (ctx.conn as any).transaction = (...args: never[]) => {
            txCalls += 1;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            return (origTx as any).apply(ctx.conn, args);
        };
        try {
            // 空集合守卫在事务外拒绝：err 分支带错误码与原文案（fork 已随 58dccbe9e 回到 Result）。
            const emptyFork = await ctx.messages.fork(session.id, ids[0]!);
            assert.equal(emptyFork.ok, false, "空集合守卫返回 err");
            if (!emptyFork.ok) {
                assert.ok(AppErrorOps.is(emptyFork.error, "CHAT_INVALID_ARGUMENT"));
                assert.ok(emptyFork.error.message.includes("No messages to fork up to the given id"));
            }
            assert.equal(txCalls, 0, "空集合守卫必须发生在开事务之前");
        } finally {
            proto.queryByParams = orig;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (ctx.conn as any).transaction = origTx;
        }
    });

    it("T-FORK-UB4 上界闭区间：锚点是最后一条 ⇒ fork 出全部消息", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-fork-ub4-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { ids } = await seedSession(session.id, 12);
        const forked = unwrap(await ctx.messages.fork(session.id, ids[11]!));
        const forkedMsgs = unwrap(await ctx.messages.queryByParams({ sessionId: forked.id }));
        assert.equal(forkedMsgs.length, 12);
    });

    // T-FORK-UB5（读路径分片让步）已删：旧 listBySessionUpToSeq 读口退役后，现行
    // queryByParams 返回原始 Row[]、无模型解析也就无片间让步；insertBatch 的片间
    // 让步由 message-repository-yield.test.ts 专测（依据：58dccbe9e 读口并入条件查询）。
});