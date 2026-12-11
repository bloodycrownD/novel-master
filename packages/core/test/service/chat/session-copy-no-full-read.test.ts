/**
 * C2-3（CS-11）· copy 链事务内全量读的回归锁：C1 / C2 / C3。
 *
 * 病症原形态：旧同步 `session.service.ts::copy` 在一条**写事务里**对源会话做 21 列
 * 全量消息读（含 hidden、含正文），随后 `batchInsert` 再逐条 `JSON.stringify`。
 * 大会话上一次复制 = N 次 parse + N 次 stringify 全程独占连接写锁。
 * 同域的 `fork` 早已治过（读在 `conn.transaction` 之外），copy 是漏网的那个。
 *
 * Step 5（mobile-refactor-chat-sessions §总体方案 A）起 `copy` 只落 `copying` 占位行、
 * 不再复制数据，消息复制移到后台链 `resumeCopies` 的分批小事务——「事务外一次全量读、
 * 事务内只有写入面」的形状守卫随之迁到该链：边界内的全量读在 `runCopyTask` 的事务外
 * 恰发一次（`listBySessionUpToSeq`），每个批事务内的 chat_message 语句只有 batchInsert
 * 的 INSERT；fork 的对称口径不变。
 *
 * 三条验收（原始条款见 fix-spec/wave-c2.md §C2-3 验收表）：
 *  - **C1 事务内零全量读**：全量读的调用发生在 `conn.transaction` 回调**之外**；
 *    回调内消息相关语句只有 `batchInsert` 的分片 INSERT。
 *  - **C2 与 fork 对称**：copy 链与 fork 都是「事务外 list → 事务内写」。
 *  - **C3 复制结果等价**：hidden 行 / attachments / usage 都覆盖，逐字段比对。
 *
 * 观测面纪律（照 message-fork-upper-bound.test.ts 的既有形态）：
 *  - **语句窗口**用 conn 上的 `transaction` 覆写（better-sqlite3 的
 *    BEGIN/COMMIT 不经 `conn.execute` 发出，按 SQL 顺序判事务边界不可行，
 *    只能标记回调窗口本身）；读口调用点同样从**实际发出的 SELECT 文本**判定
 *    （「实际发出的 SQL 文本」是结构上稳定的观测面，且对 dist/src 产物链都不失明）。
 *
 * ⚠ C3 对压缩两列的口径：`content_encoding` / `content_blob` 两列
 * **不做逐字段比对**——写侧 `toMessageParams` 对这两列无条件写 `null`，
 * 副本行两列恒 NULL、正文落 content_json 是明文化拍板的正形态，不是回归。
 * V1' 退役（v1.5.40 同批）后全库单形态明文读，布局内不再造 legacy 压缩行。
 *
 * @module test/service/chat/session-copy-no-full-read
 */

import {  outcomeValue  } from "../../helpers/outcome-value.js";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat"
import { type SessionService } from "@novel-master/core/service/chat";
import {  freshCore  } from "../../helpers/fresh-core.js";
import {  type PersistentStateService  } from "@/api/service/persistent-state/port/persistent-state.port.js";
import {  type AgentRegistryService  } from "@/api/service/agent/port/agent-registry.port.js";
import {  SqliteMessageRepository  } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  Result  } from "@/api/common/errors/either.js";
import {  openSqlCountingNovelMasterTestConnection  } from "../../helpers/sql-counting-connection.js";
import {  testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";
import type { TdbcConnection } from "../../../src/internal/infra/tdbc/ports/connection.port.js";
import type { Row } from "../../../src/internal/infra/tdbc/types.js";

type Ctx = Awaited<ReturnType<typeof openSqlCountingNovelMasterTestConnection>>;

let ctx: Ctx;

before(async () => {
    ctx = await openSqlCountingNovelMasterTestConnection();
});
after(async () => {
    await ctx.conn.close();
});

/**
 * resumeCopies 用工厂装配（同产物链）：事务边界与批量插入的降级判定对跨产物
 * instanceof 敏感，src 直构的 service 只在测试里踩（chat.services.test.ts 同款 helper）。
 */
function distSessions(conn: TdbcConnection): SessionService {
    const core = freshCore(conn);
    // 原sessionDeps窄桩改条目补登（di 方案 Step 4）：桩 as unknown as 到完整端口类型。
    core.register("state", { getCurrentAgentId: async () => Result.ok(undefined), getCurrentModelId: async () => Result.ok(undefined) } as unknown as PersistentStateService);
    core.register("agentRegistry", { listAgentIds: async () => [] } as unknown as AgentRegistryService);
    return core.get("sessions");
}

// ---------------------------------------------------------------------------
// 观测面 1：事务回调窗口标记 + 窗口内外语句清单。
// ---------------------------------------------------------------------------

interface SqlTrace {
    readonly sql: string;
    readonly inTx: boolean;
}

/**
 * 在 `conn` 上装一个「事务回调窗口」探针。
 *
 * `transaction(fn)` 被包装成：进入 `fn(tx)` 前把 `inTx` 置真、并把传进去的
 * `tx` 再包一层记录器，于是事务内发出的每条语句都带 `inTx: true`。
 * 事务外发出的语句经 `conn` 自身的 execute/query/batch 记录，带 `inTx: false`。
 *
 * ⚠ 之所以不用 `SqlCounter` 的 SQL 顺序口径：better-sqlite3 的
 * BEGIN/COMMIT 不经 `conn.execute` 发出，探针记不到事务边界。
 */
function installTxWindowProbe(conn: TdbcConnection): {
    readonly trace: readonly SqlTrace[];
    /** 调用瞬间是否正处在 `conn.transaction` 回调窗口内。 */
    readonly inTx: () => boolean;
    restore: () => void;
} {
    const trace: SqlTrace[] = [];
    let depth = 0;
    const self = conn as unknown as Record<string, unknown>;
    const origExecute = conn.execute.bind(conn);
    const origQuery = conn.query.bind(conn);
    const origBatch = conn.batch.bind(conn);
    const origTransaction = conn.transaction.bind(conn);

    const record = (sql: string): void => {
        trace.push({ sql, inTx: depth > 0 });
    };

    const wrapTx = (tx: TdbcConnection): TdbcConnection => ({
        execute: (sql, parameters) => {
            record(sql);
            return tx.execute(sql, parameters);
        },
        query: <R extends Row = Row>(sql: string, parameters?: readonly unknown[]) => {
            record(sql);
            return tx.query<R>(sql, parameters);
        },
        batch: (sql, parametersList) => {
            record(sql);
            return tx.batch(sql, parametersList);
        },
        transaction: <U>(fn: (nested: TdbcConnection) => Promise<U>) =>
            tx.transaction(fn),
        close: () => tx.close(),
    });

    self.execute = (sql: string, p?: readonly unknown[]) => {
        record(sql);
        return origExecute(sql, p);
    };
    self.query = (sql: string, p?: readonly unknown[]) => {
        record(sql);
        return origQuery(sql, p);
    };
    self.batch = (sql: string, pl: readonly (readonly unknown[])[]) => {
        record(sql);
        return origBatch(sql, pl);
    };
    self.transaction = async <T>(fn: (tx: TdbcConnection) => Promise<T>): Promise<T> =>
        origTransaction(async (tx) => {
            depth += 1;
            try {
                return await fn(wrapTx(tx));
            } finally {
                depth -= 1;
            }
        });

    return {
        trace,
        inTx: () => depth > 0,
        restore: () => {
            // 这四个方法原本挂在原型上，删掉自有属性即回到原型实现。
            delete self.execute;
            delete self.query;
            delete self.batch;
            delete self.transaction;
        },
    };
}

// ---------------------------------------------------------------------------
// 观测面 2：全量读口调用点（从实际发出的 SELECT 文本判定）。
// ---------------------------------------------------------------------------

interface ReadObservation {
    readonly mouth: "listBySession" | "listBySessionUpToSeq";
    readonly inTx: boolean;
}

/**
 * 从 SQL 文本判定 21 列全量读口：`listBySessionUpToSeq` 的 WHERE 带 `seq <=`，
 * `listBySession` 不带（mapper 生成文本，空白不敏感）。非全量读（头投影、
 * 非消息表）返回 undefined。
 */
function fullReadMouth(sql: string): ReadObservation["mouth"] | undefined {
    if (!isFullMessageRead(sql)) return undefined;
    const upper = sql.replace(/\s+/g, " ").toUpperCase();
    return upper.includes("SEQ <=") ? "listBySessionUpToSeq" : "listBySession";
}

/** 从语句清单派生全量读观测：顺序保留，inTx 沿用记录时的窗口标记。 */
function fullReads(trace: readonly SqlTrace[]): readonly ReadObservation[] {
    const reads: ReadObservation[] = [];
    for (const entry of trace) {
        const mouth = fullReadMouth(entry.sql);
        if (mouth != null) reads.push({ mouth, inTx: entry.inTx });
    }
    return reads;
}

/**
 * 会话 scope 下全量读的 SQL 特征（含正文列 + token 列）。
 *
 * ⚠️ 正文列特征是 `CONTENT_JSON` 不是 `CONTENT_ENCODING`：V1' 退役
 * （migration-cleanup-r6）后读投影只认明文列，`content_encoding` /
 * `content_blob` 只留在 INSERT 列清单（恒绑 NULL），SELECT 已不含它——
 * 若仍以 CONTENT_ENCODING 为特征，事务外那次真读永远匹配不上，
 * 「窗口外必须有」的防恒真断言会反咬一口。
 */
function isFullMessageRead(sql: string): boolean {
    const norm = sql.replace(/\s+/g, " ").toUpperCase();
    return (
        norm.includes("FROM CHAT_MESSAGE") &&
        norm.includes("CONTENT_JSON") &&
        norm.includes("CACHE_READ_TOKENS")
    );
}

/** 事务窗口内跑一次 fn，读口观测与语句清单都从窗口探针的记录派生。 */
async function observe<T>(
    fn: () => Promise<T>
): Promise<{
    result: T;
    reads: readonly ReadObservation[];
    trace: readonly SqlTrace[];
}> {
    const probe = installTxWindowProbe(ctx.conn);
    try {
        const result = await fn();
        return { result, reads: fullReads(probe.trace), trace: probe.trace };
    } finally {
        probe.restore();
    }
}

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------

const MSG_COUNT = 6;

/** 造一条带消息的会话；返回 session id 与最后一条消息 id。 */
async function seedSession(prefix: string): Promise<{
    projectId: string;
    sessionId: string;
    lastMessageId: string;
}> {
    const project = unwrap(await ctx.projects.create(`P-${prefix}-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id, `S-${testIsolationSuffix()}`));
    let lastMessageId = "";
    for (let i = 0; i < MSG_COUNT; i++) {
        const m = unwrap(await ctx.messages.append(
            session.id,
            i % 2 === 0 ? "user" : "assistant",
            TextBlocks.of(`${prefix}-m${i}`),
        ));
        lastMessageId = m.id;
    }
    return { projectId: project.id, sessionId: session.id, lastMessageId };
}

// ---------------------------------------------------------------------------
// C1：事务内零全量读
// ---------------------------------------------------------------------------

describe("C2-3 C1: copy 链事务内零全量读", () => {
    it("T-COPY-0 探针自证：事务回调窗口内发起的全量读会被标成 inTx=true", async () => {
        // 对照组：没有它，「resumeCopies 的读在事务外」可能只是因为探针窗口压根
        // 没开过（即恒真）。这里故意把同一个全量读口放进事务回调里跑一次。
        const { sessionId } = await seedSession("c0");
        const { reads } = await observe(() =>
            ctx.conn.transaction(async (tx) => {
                outcomeValue(await new SqliteMessageRepository(tx).listBySession(sessionId));
                return null;
            })
        );
        assert.deepEqual(
            reads,
            [{ mouth: "listBySession", inTx: true }],
            "探针窗口必须真的会在事务内亮起来（否则 C1 是恒真断言）"
        );
    });

    it("T-COPY-1: resumeCopies 链的全量读恰一次且发生在事务回调之外", async () => {
        const { sessionId } = await seedSession("c1");
        const { result: copied, reads } = await observe(async () => {
            const placeholder = unwrap(await ctx.sessions.copy(sessionId));
            await distSessions(ctx.conn).resumeCopies();
            return placeholder;
        });

        const listReads = reads.filter((r) => r.mouth === "listBySessionUpToSeq");
        assert.equal(
            listReads.length,
            1,
            `copy 链应恰好做一次边界内全量读，实际 ${JSON.stringify(reads)}`
        );
        assert.equal(
            listReads[0]!.inTx,
            false,
            "全量读必须在 conn.transaction 回调之外（旧同步 copy 把读搬进写事务，那正是 CS-11 的病灶）"
        );
        assert.notEqual(copied.id, sessionId);
        assert.equal((unwrap(await ctx.sessions.get(copied.id))).copyStatus, null, "链末占位转正");
    });

    it("T-COPY-2: 事务回调窗口内没有任何 chat_message 全列 SELECT", async () => {
        const { sessionId } = await seedSession("c2");
        const { trace } = await observe(async () => {
            unwrap(await ctx.sessions.copy(sessionId));
            await distSessions(ctx.conn).resumeCopies();
        });

        const inTxFullReads = trace.filter(
            (t) => t.inTx && isFullMessageRead(t.sql)
        );
        assert.deepEqual(
            inTxFullReads.map((t) => t.sql.slice(0, 120)),
            [],
            "写事务内不得发出 21 列全量消息读（那正是 CS-11 的病灶）"
        );

        // 窗口外必须有——否则本条退化成「压根没读」。
        assert.ok(
            trace.some((t) => !t.inTx && isFullMessageRead(t.sql)),
            "事务外必须真的发出那次全量读（断言不是恒真）"
        );

        // 事务内的消息相关语句只有写入面（batchInsert 的 INSERT / seed 的读口）。
        const inTxChatStatements = trace.filter(
            (t) => t.inTx && /CHAT_MESSAGE/i.test(t.sql)
        );
        assert.ok(inTxChatStatements.length > 0, "事务内必须有消息写入面");
        for (const stmt of inTxChatStatements) {
            // SQL 常量重排多行后模板首部带换行，判断写入面前先 trim（语义不变）。
            const norm = stmt.sql.replace(/\s+/g, " ").trim().toUpperCase();
            assert.ok(
                !norm.includes("CONTENT_ENCODING") || norm.startsWith("INSERT"),
                `事务内不该出现带正文的读：${stmt.sql.slice(0, 120)}`
            );
        }
    });
});

// ---------------------------------------------------------------------------
// C2：与 fork 对称
// ---------------------------------------------------------------------------

describe("C2-3 C2: copy 链与 fork 的读/写顺序形状一致", () => {
    it("T-COPY-3: resumeCopies 与 fork 都是「事务外读一次 → 事务内写」", async () => {
        const copySeed = await seedSession("sym-copy");
        const copyRun = await observe(async () => {
            unwrap(await ctx.sessions.copy(copySeed.sessionId));
            await distSessions(ctx.conn).resumeCopies();
        });
        const copyReads = copyRun.reads.filter((r) => r.mouth === "listBySessionUpToSeq");
        assert.equal(copyReads.length, 1, "copy 链：全量读恰一次");
        assert.equal(copyReads[0]!.inTx, false, "copy 链：读在事务外");

        const forkSeed = await seedSession("sym-fork");
        const forkRun = await observe(() =>
            ctx.messages.fork(forkSeed.sessionId, forkSeed.lastMessageId)
        );
        const forkReads = forkRun.reads.filter(
            (r) => r.mouth === "listBySessionUpToSeq"
        );
        assert.equal(forkReads.length, 1, "fork：上界读恰一次");
        assert.equal(forkReads[0]!.inTx, false, "fork：读在事务外");

        // 形状对称：两者都恰好一次全量读、都发生在事务回调之外。
        assert.deepEqual(
            copyReads.map((r) => r.inTx),
            forkReads.map((r) => r.inTx),
            "copy 链与 fork 的读位置必须一致（不对称就是漏网的病）"
        );
    });
});

// ---------------------------------------------------------------------------
// C3：复制结果等价
// ---------------------------------------------------------------------------

describe("C2-3 C3: copy 结果等价（含 hidden / attachments / usage）", () => {
    it("T-COPY-4: 三类消息逐字段复制，两列恒 NULL", async () => {
        const project = unwrap(await ctx.projects.create(
            `P-c3-${testIsolationSuffix()}`
        ));
        const session = unwrap(await ctx.sessions.create(project.id, `S-${testIsolationSuffix()}`));

        // ① user + attachments
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("第一条"), {
            attachments: [
                {
                    name: "/notes/a.md",
                    source: "attach",
                    type: "text",
                    content: null,
                    path: "/notes/a.md",
                },
            ],
        }));
        // ② assistant + usage + provider 三件套 + raw
        unwrap(await ctx.messages.append(
            session.id,
            "assistant",
            TextBlocks.of("第二条"),
            {
                provider: "anthropic",
                providerId: "prov-1",
                modelName: "claude-x",
                raw: { stop_reason: "end_turn" },
                usage: {
                    promptTokens: 11,
                    completionTokens: 22,
                    totalTokens: 33,
                },
            }
        ));
        // ③ hidden 行（明文；V1' 后全库单形态明文读，布局内不再造压缩行）。
        const m3 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("第三条")));
        await ctx.conn.execute(
            `UPDATE chat_message SET hidden = 1 WHERE id = ?`,
            [m3.id]
        );

        const copied = unwrap(await ctx.sessions.copy(session.id));
        unwrap(await distSessions(ctx.conn).resumeCopies());
        const source = outcomeValue(await ctx.messages.listBySession(session.id));
        const target = outcomeValue(await ctx.messages.listBySession(copied.id));
        assert.equal(target.length, 3, "三条一条不少");

        // 逐字段对拍：id / sessionId 换新，其余必须一致。
        for (let i = 0; i < source.length; i++) {
            const s = source[i]!;
            const t = target[i]!;
            const label = `seq=${s.seq}`;
            assert.notEqual(t.id, s.id, `${label}: id 必须是新 UUID`);
            assert.notEqual(t.sessionId, s.sessionId, `${label}: sessionId 必须换新`);
            assert.equal(t.sessionId, copied.id, `${label}: 落到目标会话`);
            assert.equal(t.seq, s.seq, `${label}: seq 一致`);
            assert.equal(t.role, s.role, `${label}: role 一致`);
            assert.equal(t.hidden, s.hidden, `${label}: hidden 一致（含 hidden 行）`);
            assert.equal(t.provider, s.provider, `${label}: provider 一致`);
            assert.equal(t.providerId, s.providerId, `${label}: providerId 一致`);
            assert.equal(t.modelName, s.modelName, `${label}: modelName 一致`);
            assert.deepEqual(t.raw, s.raw, `${label}: raw 一致`);
            assert.deepEqual(t.attachments, s.attachments, `${label}: attachments 一致`);
            assert.deepEqual(t.usage, s.usage, `${label}: usage 一致`);
            assert.deepEqual(t.content, s.content, `${label}: content 一致`);
        }

        // hidden 逐条复核（deepEqual 之上再钉一次布尔列）。
        assert.equal(target.find((m) => m.seq === 3)!.hidden, true);
        assert.equal(target.find((m) => m.seq === 1)!.hidden, false);

        // 压缩两列：明文化正形态——副本行两列恒 NULL、正文落 content_json。
        const copyRows = await ctx.conn.query<{
            content_json: string;
            content_encoding: string | null;
            content_blob: Uint8Array | null;
        }>(
            `SELECT content_json, content_encoding, content_blob
    FROM chat_message
    WHERE session_id = ?
    ORDER BY seq ASC`,
            [copied.id]
        );
        assert.equal(copyRows.length, 3);
        for (const row of copyRows) {
            assert.equal(row.content_encoding, null, "副本行 content_encoding 恒 NULL");
            assert.equal(row.content_blob, null, "副本行 content_blob 恒 NULL");
            assert.ok(row.content_json.length > 0, "副本行正文落明文列");
        }
        // 第三条的明文正文与源一致。
        assert.deepEqual(
            JSON.parse(copyRows[2]!.content_json),
            TextBlocks.of("第三条"),
            "副本正文与源一致"
        );

        // 源行未被就地改写（copy 不得动源会话）。
        const sourceRows = await ctx.conn.query<{ hidden: number }>(
            `SELECT hidden FROM chat_message WHERE id = ?`,
            [m3.id]
        );
        assert.equal(Number(sourceRows[0]!.hidden), 1, "源行保持原状（hidden 仍置）");
    });

    it("T-COPY-5: 空会话 copy 不抛，resumeCopies 只发一次事务外读", async () => {
        const project = unwrap(await ctx.projects.create(`P-c3b-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const { result: copied, reads, trace } = await observe(async () => {
            const placeholder = unwrap(await ctx.sessions.copy(session.id));
            await distSessions(ctx.conn).resumeCopies();
            return placeholder;
        });
        assert.ok(copied.id.length > 0);
        assert.deepEqual(
            reads.filter((r) => r.mouth === "listBySessionUpToSeq"),
            [{ mouth: "listBySessionUpToSeq", inTx: false }],
            "空会话也走一次事务外读（不得跳过读口直接开事务）"
        );
        assert.deepEqual(
            trace.filter((t) => t.inTx && isFullMessageRead(t.sql)),
            []
        );
        assert.equal((unwrap(await ctx.sessions.get(copied.id))).copyStatus, null, "空边界复制完成，占位转正");
        assert.deepEqual(outcomeValue(await ctx.messages.listBySession(copied.id)), []);
    });
});