/**
 * T-FK2：fork 消息搬运单条化回归（→ Step 5 / 发现 9+12）。
 *
 * fork 的消息写入最早是 M 条逐条 INSERT，先收成一次 `batchInsert`
 * （底层 `conn.batch`）压成 1 条，随 SQL 整段搬运改造（变更点 23）再收成
 * 事务内单条 `INSERT INTO chat_message … SELECT`。
 *
 * 给 fork 40 条消息一个用例，断言 `INSERT INTO chat_message` 只出现 1 次且是
 * `INSERT … SELECT` 搬运形态，并顺手校验目标会话消息数与逐字段一致——证明搬运
 * 单条化没破坏正确性。旧 copy 侧用例随「移除复制会话」（3d53b8252，分叉是唯一
 * 派生入口）删除，同一批量不变量由 fork 用例守着。
 *
 * @module test/chat/fork-copy-batch-insert
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";

import { TextBlocks } from "@novel-master/core/model/message"
import {  openSqlCountingNovelMasterTestConnection  } from "../helpers/sql-counting-connection.js";
import type { NovelMasterTestContext } from "../helpers/novel-master.js";
import {  testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

type CountingCtx = NovelMasterTestContext & {
    readonly counter: import("../helpers/sql-counting-connection.js").SqlCounter;
};

let ctx: CountingCtx | undefined;

before(async () => {
    ctx = (await openSqlCountingNovelMasterTestConnection()) as CountingCtx;
});
after(async () => {
    if (ctx != null) {
        await ctx.conn.close();
        ctx = undefined;
    }
});

function getCtx(): CountingCtx {
    if (ctx == null) {
        throw new Error("before hook did not run");
    }
    return ctx;
}

const MSG_COUNT = 40;

/** 把 SQL 文本归一化（小写 + 压空白），方便用 includes 子串匹配业务语句。 */
function norm(sql: string): string {
    return sql.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * 逐条比对 fork/copy 出的消息与源消息：seq / role / content / hidden 应完全一致。
 *
 * fork 和 copy 都应原样复制消息体（只换 id / sessionId / createdAtMs），所以这四列
 * 必须逐条对齐——只看条数会漏掉「内容被篡改」的回归。
 */
function assertMessagesClone(
    source: ReadonlyArray<{ seq: number; role: string; content: unknown; hidden: boolean }>,
    target: ReadonlyArray<{ seq: number; role: string; content: unknown; hidden: boolean }>,
    label: string,
): void {
    assert.equal(target.length, source.length, `${label}: 条数应一致`);
    for (let i = 0; i < source.length; i++) {
        const s = source[i]!;
        const t = target[i]!;
        assert.equal(t.seq, s.seq, `${label}#${i}: seq 应一致`);
        assert.equal(t.role, s.role, `${label}#${i}: role 应一致`);
        assert.deepEqual(t.content, s.content, `${label}#${i}: content 应一致`);
        assert.equal(t.hidden, s.hidden, `${label}#${i}: hidden 应一致`);
    }
}

describe("T-FK2 fork/copy 消息批量化", () => {
    it(`fork ${MSG_COUNT} 条消息：INSERT INTO chat_message 只发 1 条（batch）`, async () => {
        const c = getCtx();
        const project = unwrap(await c.projects.create(`P-fk2-${testIsolationSuffix()}`));
        const session = unwrap(await c.sessions.create(project.id));

        // 准备阶段：append 40 条消息。这段 SQL 不计入统计。
        let lastId = "";
        for (let i = 0; i < MSG_COUNT; i++) {
            const m = unwrap(await c.messages.append(session.id, NovelMasterChatMessage.builder().role(i % 2 === 0 ? "user" : "assistant").content(TextBlocks.fromText(`m${i}`)).build()));
            lastId = m.id;
        }

        // 清掉准备阶段的 SQL，只统计 fork 这一段。
        c.counter.clear();

        const forked = unwrap(await c.sessions.fork(session.id, lastId));

        // fork 内部除了消息 INSERT，还有 session insert / VFS copy / checkpoint seed 等，
        // 但只有 batchInsert 这一条会碰 chat_message 表——找出所有 chat_message 的 INSERT。
        const chatInserts = c.counter
            .all()
            .filter((r) => norm(r.sql).includes("insert into chat_message"));

        if (chatInserts.length !== 1) {
            for (const r of c.counter.all()) {
                console.log(`[${r.via}] ${r.kind}: ${r.sql.slice(0, 140)}`);
            }
        }
        assert.equal(
            chatInserts.length,
            1,
            `fork 应只发 1 条 chat_message INSERT，实际 ${chatInserts.length}（改造前 ${MSG_COUNT}）`,
        );
        assert.match(
            norm(chatInserts[0]!.sql),
            /^insert into chat_message .*select/,
            "消息搬运应是单条 INSERT…SELECT（事务内 SQL 整段搬运；逐条与应用层 batch 通道均已退役）",
        );

        // 正确性：fork 出的会话消息数 = 源会话，且逐条 seq/role/content/hidden 一致。
        const sourceMsgs = unwrap(await c.messages.queryByParams({ sessionId: session.id }));
        const forkedMsgs = unwrap(await c.messages.queryByParams({ sessionId: forked.id }));
        assert.equal(forkedMsgs.length, MSG_COUNT);
        assertMessagesClone(sourceMsgs, forkedMsgs, "fork");
    });

    // 「copy 40 条消息」用例已删：复制会话已整体移除（3d53b8252），
    // 分叉是唯一的会话派生入口；INSERT…SELECT 批量不变量由上面的 fork 用例守着。
});
