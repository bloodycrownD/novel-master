/**
 * T-FK2：fork/copy 消息写入批量化回归（→ Step 5 / 发现 9+12）。
 *
 * fork：`message.service.ts` 对每条消息走一次 `r.messages.insert` 曾是 M 条 INSERT，
 * 改成构造数组后一次 `batchInsert`（底层 `conn.batch`）压成 1 条。
 *
 * copy：Step 5 起 `sessions.copy` 只落 `copying` 占位行（不复制数据，spec
 * §总体方案 A），消息复制移到后台链 `resumeCopies` 的分批事务——批量化由
 * `ForkCopySeeder.seedMessages` 的 batchInsert 承担。占位阶段不发任何
 * chat_message 写；resumeCopies 一个批事务恰好 1 条 INSERT。
 *
 * 这里给 fork 40 条消息和 copy 40 条消息各一个用例，断言各自 `INSERT INTO chat_message`
 * 只出现 1 次（且走 batch 路径），并顺手校验目标会话消息数正确——证明批量化没破坏正确性。
 *
 * @module test/chat/fork-copy-batch-insert
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";

import { TextBlocks } from "@novel-master/core/model/message"
import type { SessionService } from "@novel-master/core/service/session";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  type PersistentStateService  } from "@/api/service/persistent-state/port/persistent-state.port.js";
import {  type AgentRegistryService  } from "@/api/service/agent/port/agent-registry.port.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  openSqlCountingNovelMasterTestConnection  } from "../helpers/sql-counting-connection.js";
import type { NovelMasterTestContext } from "../helpers/novel-master.js";
import {  testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

/**
 * resumeCopies 用工厂装配（同产物链）：事务边界与批量插入的降级判定对跨产物
 * instanceof 敏感，src 直构的 service 只在测试里踩（chat.services.test.ts 同款 helper）。
 */
function distSessions(conn: TdbcConnection): SessionService {
    const core = freshCore(conn);
    // 原 sessionDeps 窄桩改条目补登（di 方案 Step 4）：桩 as unknown as 到完整端口类型。
    core.register("persistentStateService", { getCurrentAgentId: async () => Result.ok(undefined), getCurrentModelId: async () => Result.ok(undefined) } as unknown as PersistentStateService);
    core.register("agentRegistryManager", { listAgentIds: async () => [] } as unknown as AgentRegistryService);
    return core.get("sessionRuntimeService");
}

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
            const m = unwrap(await c.messages.append(
                session.id,
                i % 2 === 0 ? "user" : "assistant",
                new TextBlocks(`m${i}`),
            ));
            lastId = m.id;
        }

        // 清掉准备阶段的 SQL，只统计 fork 这一段。
        c.counter.clear();

        const forked = unwrap(await c.messages.fork(session.id, lastId));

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
        assert.equal(
            chatInserts[0]!.via,
            "batch",
            "chat_message INSERT 应走 batch 路径（batchInsert）",
        );

        // 正确性：fork 出的会话消息数 = 源会话，且逐条 seq/role/content/hidden 一致。
        const sourceMsgs = outcomeValue(await c.messages.listBySession(session.id));
        const forkedMsgs = outcomeValue(await c.messages.listBySession(forked.id));
        assert.equal(forkedMsgs.length, MSG_COUNT);
        assertMessagesClone(sourceMsgs, forkedMsgs, "fork");
    });

    it(`copy ${MSG_COUNT} 条消息：resumeCopies 的消息 INSERT 只发 1 条（batch）`, async () => {
        const c = getCtx();
        const project = unwrap(await c.projects.create(`P-fk2cp-${testIsolationSuffix()}`));
        const session = unwrap(await c.sessions.create(project.id));

        for (let i = 0; i < MSG_COUNT; i++) {
            unwrap(await c.messages.append(
                session.id,
                i % 2 === 0 ? "user" : "assistant",
                new TextBlocks(`c${i}`),
            ));
        }

        // 占位先行：copy 只落 copying 行，不写 chat_message（spec §总体方案 A）。
        const copied = unwrap(await c.sessions.copy(session.id));
        assert.equal(copied.copyStatus, "copying", "前置：占位先行");

        // 清掉占位阶段的 SQL，只统计 resumeCopies 这一段。40 条 < 200（一批），恰好一个批事务。
        c.counter.clear();
        unwrap(await distSessions(c.conn).resumeCopies());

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
            `resumeCopies 应只发 1 条 chat_message INSERT，实际 ${chatInserts.length}（改造前逐条 ${MSG_COUNT} 条）`,
        );
        assert.equal(
            chatInserts[0]!.via,
            "batch",
            "chat_message INSERT 应走 batch 路径（batchInsert）",
        );

        // 正确性：复制完成后目标会话消息数 = 源会话，且逐条 seq/role/content/hidden 一致。
        const copiedMsgs = outcomeValue(await c.messages.listBySession(copied.id));
        assert.equal(copiedMsgs.length, MSG_COUNT);
        const sourceMsgs = outcomeValue(await c.messages.listBySession(session.id));
        assertMessagesClone(sourceMsgs, copiedMsgs, "copy");
    });
});
