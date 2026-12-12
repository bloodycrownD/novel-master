/**
 * 回滚乐观锁回归锁（T-RB2 场景矩阵，spec 变更点 23）。
 *
 * 观测面 = **会话 workplace 子树内 `MAX(version)` 快照**（单行查询）+ **afterSeq
 * 后消息 id 序列逐 id 比对**的双重乐观锁；旧的「消息行数计数」与「live 树
 * path×headVersion 指纹」两个观测面已随统一路径重做退役。
 *
 * 这几条都只能在「plan 段与事务段之间存在一个可控间隙」时构造出来，而单连接写
 * 事务内**造不出真正的并发窗口**（同连接注入只会稳定复现坏状态）。因此本文件
 * 用的是 spec 点名的手法：**包一层 `conn`，在 `transaction` 回调真正开始之前
 * 做一次副作用**——那个位置正好落在 `resolveRollbackPlan` 之后、事务体第一行
 * 之前，就是真实世界的 TOCTOU 间隙。
 *
 * - **R3 文件面乐观锁有牙**：间隙里子树内写文件（推高子树 MAX、消息数不变）⇒
 *   必须抛 `ROLLBACK_CONFLICT`，重试耗尽后向上抛，**不静默**。
 * - **R4 删集合用事务内 live 树**：间隙里新增一个文件 ⇒ 冲突后重试的 plan 把它
 *   纳入事务内 live 快照，删集合**包含**它 ⇒ 该文件被删。
 * - **R5「行数不变、id 漂移」**：间隙里删一条 tail 又新增一条（总数不变、文件面
 *   不动）⇒ 计数类闸挡不住，id 序列逐 id 比对判为冲突放弃（`ROLLBACK_TAIL_DRIFT`），
 *   且那条新消息**未被截断**——重试会重新解析 plan、把用户新发的消息吸收进
 *   截断集合，所以消息面漂移不进重试循环。
 * - **同文短路不误报**：间隙里写同内容（无新版本行）⇒ 子树 MAX 不推高 ⇒ 回滚成功。
 * - **跨会话写入不误报**：其他会话持续写入推高全局号但本会话子树 MAX 不变 ⇒
 *   本会话回滚仍成功（子树收窄消除跨会话误报的回归锁）。
 * - **子树内 rename / 删除推高子树 MAX** ⇒ 冲突（子树内任何写入/删除/rename
 *   都会推高该子树 MAX 的回归锁）。
 *
 * @module test/message-checkpoint/rollback-fingerprint-lock
 */

import { outcomeValue } from "../helpers/outcome-value.js";
import { unwrap, rejectsErr } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { freshCore } from "../helpers/fresh-core.js";
import { SessionFiles } from "../../src/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { isSessionFsError } from "../../src/internal/domain/component/common/error-domain-guards.js";
import { openCheckpointDb, checkpointTestId, type CheckpointDb } from "../helpers/checkpoint-db.js";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import type { Row } from "../../src/internal/infra/tdbc/types.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

// ---------------------------------------------------------------------------
// 间隙注入夹具
// ---------------------------------------------------------------------------

/**
 * 包一层 conn，让 `transaction` 回调开始**之前**先跑一次副作用。
 *
 * @param onGap 副作用；`attempt` 是第几次进入事务（0 起）。
 */
function gapInjectingConn(
    inner: TdbcConnection,
    onGap: (attempt: number) => Promise<void>
): { readonly conn: TdbcConnection; readonly attempts: () => number } {
    let attempts = 0;
    // 对象装配后夹具服务（db.writeWorkplaceFile / messages 等）经 CoreInternal 取
    // **当代连接**——本文件把当代连接换成这个包装层后，onGap 里的副作用会重新
    // 进到包装层 transaction。间隙副作用是「并发写者自己的事务」，必须直达真实
    // 连接（inner），不计数、不再触发 onGap，否则 R3 这类每次都写的注入会自递归爆栈。
    let inGap = false;
    const conn: TdbcConnection = {
        execute: (sql, p) => inner.execute(sql, p),
        query: <R extends Row = Row>(sql: string, p?: readonly unknown[]) =>
            inner.query<R>(sql, p),
        batch: (sql, pl) => inner.batch(sql, pl),
        async transaction<T>(fn: (tx: TdbcConnection) => Promise<T>): Promise<T> {
            if (inGap) {
                return inner.transaction(fn);
            }
            const attempt = attempts++;
            // 关键：这一步发生在**事务之外**（还没有 BEGIN，驱动 mutex 未持有），
            // 所以副作用可以安全地用同一连接读写——这正是真实 TOCTOU 间隙的形状。
            inGap = true;
            try {
                await onGap(attempt);
            } finally {
                inGap = false;
            }
            return inner.transaction(fn);
        },
        close: () => inner.close(),
    };
    return { conn, attempts: () => attempts };
}

// ---------------------------------------------------------------------------
// 业务夹具：锚点（rewind 型）+ 一轮 tail
// ---------------------------------------------------------------------------

interface Fixture {
    readonly projectId: string;
    readonly sessionId: string;
    /** rewind 锚点（assistant，mode = rewind ⇒ hasDirectTargetTree = true）。 */
    readonly anchorId: string;
    /** 锚点时 /base.md 的正文（restore 后的期望值）。 */
    readonly anchorBody: string;
}

/** user1 → assistantA(+capture) → user2 → assistantB(+capture)。 */
async function seedRollbackFixture(prefix: string): Promise<Fixture> {
    const projectId = checkpointTestId(`${prefix}-p`);
    const sessionId = checkpointTestId(`${prefix}-s`);
    await db.createProject(projectId);
    await db.createSession(projectId, sessionId);

    const user1 = await db.appendMessage(sessionId, "user", "q1");
    const anchorA = await db.appendMessage(sessionId, "assistant", "a1");
    await db.writeWorkplaceFile(projectId, sessionId, "base.md", "anchor-body");
    await db.messageCheckpoint.capture(sessionId, projectId, anchorA.id);

    await db.appendMessage(sessionId, "user", "q2");
    const anchorB = await db.appendMessage(sessionId, "assistant", "a2");
    await db.writeWorkplaceFile(projectId, sessionId, "base.md", "tail-body");
    await db.writeWorkplaceFile(projectId, sessionId, "extra.md", "created-after-anchor");
    await db.messageCheckpoint.capture(sessionId, projectId, anchorB.id);

    assert.ok(user1.id.length > 0);
    return {
        projectId,
        sessionId,
        anchorId: anchorA.id,
        anchorBody: "anchor-body",
    };
}

/** 会话 workplace 子树内现有文件的绝对路径集合。 */
async function livePaths(projectId: string, sessionId: string): Promise<string[]> {
    const heads = await db.entryRepo.listFileHeadsUnderPrefix(SessionFiles.workplaceRoot(projectId, sessionId));
    return heads.map((head) => head.path);
}

// ---------------------------------------------------------------------------
// R3：文件面乐观锁（子树 MAX(version) 快照）
// ---------------------------------------------------------------------------

describe("T-RB2 R3: 间隙子树内写文件 ⇒ ROLLBACK_CONFLICT 且不静默", () => {
    it("T-RB-FP-R3: 消息数不变、只动文件面 ⇒ 冲突抛到底（重试耗尽）", async () => {
        const fx = await seedRollbackFixture("r3");

        // 前置：锚点时消息数 N；注入只写文件，不碰 chat_message。
        const messageCountBefore = (outcomeValue(await db.messages.listBySession(fx.sessionId))).length;

        // 每次进入事务都写一个**新路径** ⇒ 子树 MAX 每次都被推高 ⇒ 冲突不会被重试化解。
        const { conn, attempts } = gapInjectingConn(db.conn, async (attempt) => {
            await db.writeWorkplaceFile(fx.projectId, fx.sessionId, `gap-${attempt}.md`, `gap-${attempt}`);
        });
        const rollback = freshCore(conn).get("messageRollback");

        await rejectsErr(
            () => rollback.rollbackToMessage(fx.sessionId, fx.projectId, fx.anchorId),
            (error: unknown) => {
                assert.ok(
                    isSessionFsError(error) && (error as { key?: string }).key === "SESSION_FS_ROLLBACK_CONFLICT",
                    `子树内写入推高 MAX(version) 就必须报 SESSION_FS_ROLLBACK_CONFLICT（旧行数闸挡不住只动文件面的间隙），实际：${String(error)}`
                );
                return true;
            },
        );

        assert.ok(
            attempts() >= 2,
            `乐观锁重试循环应至少跑过 2 次 plan，实际只跑了 ${attempts()} 次`
        );
        // 注入没碰消息表 ⇒ 消息行数不变，这正是旧形态「只比行数」漏掉的那种间隙。
        assert.equal(
            (outcomeValue(await db.messages.listBySession(fx.sessionId))).length,
            messageCountBefore,
            "注入只动文件面，消息行数必须保持不变"
        );
        // 事务整体回滚 ⇒ 工作区未被半途改写（/base.md 仍是 tail 版本）。
        assert.equal(
            unwrap(await db.vfs.read(SessionFiles.workplacePath(fx.projectId, fx.sessionId, "base.md"))).content,
            "tail-body",
            "冲突后不得留下半途写盘的结果"
        );
    });
});

// ---------------------------------------------------------------------------
// R4：删集合用事务内 live 树
// ---------------------------------------------------------------------------

describe("T-RB2 R4: 间隙新增文件 ⇒ 删集合按事务内 live 树重算", () => {
    it("T-RB-FP-R4: 冲突后重试的 plan 已含新文件 ⇒ 它被事务内删集合删掉", async () => {
        const fx = await seedRollbackFixture("r4");

        // 一次性注入：只在第一次进入事务前建文件。
        const { conn, attempts } = gapInjectingConn(db.conn, async (attempt) => {
            if (attempt === 0) {
                await db.writeWorkplaceFile(fx.projectId, fx.sessionId, "gap-once.md", "gap");
            }
        });
        const rollback = freshCore(conn).get("messageRollback");

        await rollback.rollbackToMessage(fx.sessionId, fx.projectId, fx.anchorId);

        assert.ok(attempts() >= 2, "第一次必须撞冲突并重试（证明间隙被锁住了）");

        // 判据：删集合来自**事务内** live 快照 ⇒ 这个文件在集合里 ⇒ 被删。
        // 若删集合被回退成「取自事务外旧快照」，它会活下来 → 本条变红。
        const paths = await livePaths(fx.projectId, fx.sessionId);
        const gapPath = SessionFiles.workplacePath(fx.projectId, fx.sessionId, "gap-once.md");
        assert.equal(
            paths.includes(gapPath),
            false,
            "间隙新增的文件必须在事务内重算出的删集合里（否则就是按旧快照删/不删）"
        );
        // 锚点期的文件按 targetTree 恢复；tail 期新建的文件按删集合清掉。
        assert.deepEqual(
            paths,
            [SessionFiles.workplacePath(fx.projectId, fx.sessionId, "base.md")],
            `最终工作区应只剩锚点期的 base.md，实际 ${JSON.stringify(paths)}`
        );
        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(fx.projectId, fx.sessionId, "base.md"))).content, fx.anchorBody);
        // 消息按 afterSeq 截断到锚点。
        assert.equal((outcomeValue(await db.messages.listBySession(fx.sessionId))).length, 2);
    });
});

// ---------------------------------------------------------------------------
// R5：「行数不变、id 漂移」的 tail 断言
// ---------------------------------------------------------------------------

describe("T-RB2 R5: 行数不变、id 漂移 ⇒ ROLLBACK_TAIL_DRIFT 且新消息不被截断", () => {
    it("T-RB-FP-R5: 间隙删一条 tail 又新增一条（总数不变）⇒ 拒绝截断", async () => {
        const fx = await seedRollbackFixture("r5");

        // 找到 tail 里 seq 最小的那条（rewind 锚点之后的第一条）。
        const all = outcomeValue(await db.messages.listBySession(fx.sessionId));
        const anchorSeq = all.find((m) => m.id === fx.anchorId)!.seq;
        const tail = all.filter((m) => m.seq > anchorSeq);
        assert.ok(tail.length >= 2, "夹具要求 tail 至少两条");
        const victim = tail[0]!;
        let injectedId = "";

        // 一次性注入：删掉一条 tail、补一条 seq 更大的新消息。
        //   ① 消息**总数**不变 ⇒ 任何行数类比对都放行；
        //   ② 不碰文件     ⇒ 子树 MAX 不推高，文件面闸放行；
        //   ③ tail 构成变了 ⇒ 只能被 id 序列逐 id 比对拦下。
        const { conn } = gapInjectingConn(db.conn, async (attempt) => {
            if (attempt !== 0) {
                return;
            }
            const deleted = await db.messages.delete(victim.id);
            if (!deleted.ok) throw deleted.error;
            const fresh = await db.appendMessage(fx.sessionId, "user", "gap-injected");
            injectedId = fresh.id;
        });
        const rollback = freshCore(conn).get("messageRollback");

        await rejectsErr(
            () => rollback.rollbackToMessage(fx.sessionId, fx.projectId, fx.anchorId),
            (error: unknown) => {
                assert.ok(
                    isSessionFsError(error) && (error as { key?: string }).key === "SESSION_FS_ROLLBACK_TAIL_DRIFT",
                    `行数不变、id 漂移的间隙必须判冲突放弃（不比行数比 id 序列，否则用户新发的消息会被静默截断）：${String(error)}`
                );
                return true;
            },
        );

        // 事务整体回滚 ⇒ 注入的两条消息都还在（未被截断）。
        const after = outcomeValue(await db.messages.listBySession(fx.sessionId));
        assert.equal(
            after.some((m) => m.id === injectedId),
            true,
            "间隙注入的新消息不得被连带截断"
        );
        assert.equal(after.length, all.length, "被拒后消息一条不少");
    });
});

// ---------------------------------------------------------------------------
// 同文短路不误报
// ---------------------------------------------------------------------------

describe("T-RB2: 间隙同文写（无新版本行）不误报冲突", () => {
    it("T-RB-FP-SAME: 同文短路不产生版本行 ⇒ 子树 MAX 不推高 ⇒ 回滚成功", async () => {
        const fx = await seedRollbackFixture("same");

        // 注入把 base.md 写成与 live head 相同的内容：同文短路不 append 新版本行，
        // 子树 MAX 不变 ⇒ 乐观锁必须放行（写入没有改变任何版本状态）。
        const { conn, attempts } = gapInjectingConn(db.conn, async () => {
            await db.writeWorkplaceFile(fx.projectId, fx.sessionId, "base.md", "tail-body");
        });
        const rollback = freshCore(conn).get("messageRollback");

        await rollback.rollbackToMessage(fx.sessionId, fx.projectId, fx.anchorId);

        assert.equal(attempts(), 1, "同文写不应触发任何冲突重试");
        assert.equal(
            unwrap(await db.vfs.read(SessionFiles.workplacePath(fx.projectId, fx.sessionId, "base.md"))).content,
            fx.anchorBody,
            "回滚后 base.md 应恢复锚点内容"
        );
        // tail 期文件照常删除，消息截断到锚点。
        const paths = await livePaths(fx.projectId, fx.sessionId);
        assert.deepEqual(paths, [SessionFiles.workplacePath(fx.projectId, fx.sessionId, "base.md")]);
        assert.equal((outcomeValue(await db.messages.listBySession(fx.sessionId))).length, 2);
    });
});

// ---------------------------------------------------------------------------
// 跨会话写入不误报（子树收窄的回归锁）
// ---------------------------------------------------------------------------

describe("T-RB2: 其他会话持续写入时本会话回滚仍成功", () => {
    it("T-RB-FP-XSESS: 邻会话反复写入推高全局号 ⇒ 本会话子树 MAX 不变 ⇒ 回滚成功", async () => {
        const fx = await seedRollbackFixture("xsess");
        // 同项目的另一个会话：它的文件不在本会话 workplace 子树范围内。
        const otherSessionId = checkpointTestId("xsess-other-s");
        await db.createSession(fx.projectId, otherSessionId);

        // 每次进入事务前都在**别的会话**写一个新文件：全局 MAX(version) 被推高，
        // 但本会话子树内的 MAX 不变 ⇒ 不允许误报冲突（否则多会话并行时回滚会
        // 反复放弃重试）。
        const { conn, attempts } = gapInjectingConn(db.conn, async (attempt) => {
            await db.writeWorkplaceFile(fx.projectId, otherSessionId, `noise-${attempt}.md`, `noise-${attempt}`);
        });
        const rollback = freshCore(conn).get("messageRollback");

        await rollback.rollbackToMessage(fx.sessionId, fx.projectId, fx.anchorId);

        assert.equal(attempts(), 1, "跨会话写入不得触发本会话的冲突重试");
        const paths = await livePaths(fx.projectId, fx.sessionId);
        assert.deepEqual(
            paths,
            [SessionFiles.workplacePath(fx.projectId, fx.sessionId, "base.md")],
            "本会话工作区应正常回滚到锚点树"
        );
        assert.equal(unwrap(await db.vfs.read(SessionFiles.workplacePath(fx.projectId, fx.sessionId, "base.md"))).content, fx.anchorBody);
        // 邻会话的写入不受影响。
        assert.equal(
            unwrap(await db.vfs.read(SessionFiles.workplacePath(fx.projectId, otherSessionId, "noise-0.md"))).content,
            "noise-0",
            "邻会话文件不得被本会话回滚波及"
        );
    });
});

// ---------------------------------------------------------------------------
// 子树内 rename / 删除推高子树 MAX ⇒ 冲突
// ---------------------------------------------------------------------------

describe("T-RB2: 子树内 rename / 删除推高子树 MAX ⇒ 冲突", () => {
    it("T-RB-FP-RENAME: 间隙把子树内文件 rename（发 rename 版本行）⇒ 冲突", async () => {
        const fx = await seedRollbackFixture("rename");

        // 每次进入事务都写一个新文件再 rename 它：rename 按 §3.2 契约发
        // source='rename' 的新版本行 ⇒ 子树 MAX 每次都被推高 ⇒ 稳定冲突
        // （每次用新文件，避免上一轮 rename 走源路径后 NOT_FOUND）。
        const { conn, attempts } = gapInjectingConn(db.conn, async (attempt) => {
            const rel = `ren-${attempt}.md`;
            await db.writeWorkplaceFile(fx.projectId, fx.sessionId, rel, "tmp");
            const renamed = await db.vfs.renamePath(
                SessionFiles.workplacePath(fx.projectId, fx.sessionId, rel),
                SessionFiles.workplacePath(fx.projectId, fx.sessionId, `ren-${attempt}-moved.md`)
            );
            if (!renamed.ok) throw renamed.error;
        });
        const rollback = freshCore(conn).get("messageRollback");

        await rejectsErr(
            () => rollback.rollbackToMessage(fx.sessionId, fx.projectId, fx.anchorId),
            (error: unknown) => {
                assert.ok(
                    isSessionFsError(error) && (error as { key?: string }).key === "SESSION_FS_ROLLBACK_CONFLICT",
                    `子树内 rename 推高 MAX(version) 必须报 ROLLBACK_CONFLICT，实际：${String(error)}`
                );
                return true;
            },
        );
        assert.ok(attempts() >= 2, "rename 冲突应进入重试循环");
    });

    it("T-RB-FP-DELETE: 间隙子树内删除文件（发墓碑版本行）⇒ 冲突", async () => {
        const fx = await seedRollbackFixture("delete");

        // 每次进入事务都写一个新文件再删掉它：删除按 §3.2 发 deleted 墓碑版本行
        // ⇒ 子树 MAX 每次都被推高 ⇒ 稳定冲突（「删除也是版本」的乐观锁语义）。
        const { conn, attempts } = gapInjectingConn(db.conn, async (attempt) => {
            const rel = `del-${attempt}.md`;
            await db.writeWorkplaceFile(fx.projectId, fx.sessionId, rel, "tmp");
            const removed = await db.vfs.delete(SessionFiles.workplacePath(fx.projectId, fx.sessionId, rel));
            if (!removed.ok) throw removed.error;
        });
        const rollback = freshCore(conn).get("messageRollback");

        await rejectsErr(
            () => rollback.rollbackToMessage(fx.sessionId, fx.projectId, fx.anchorId),
            (error: unknown) => {
                assert.ok(
                    isSessionFsError(error) && (error as { key?: string }).key === "SESSION_FS_ROLLBACK_CONFLICT",
                    `子树内删除发墓碑推高 MAX(version) 必须报 ROLLBACK_CONFLICT，实际：${String(error)}`
                );
                return true;
            },
        );
        assert.ok(attempts() >= 2, "删除冲突应进入重试循环");
    });
});
