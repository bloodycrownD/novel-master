import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

// T-SC11（A-22 乐观锁）：resolveRollbackPlan 多次 await 读与 conn.transaction 写之间
// 存在 TOCTOU 间隙——agent 可在此期间往会话 workplace 子树写文件，推高子树
// MAX(version) 快照，导致 plan 基于过期读。这里通过包装 conn.transaction 在事务体
// 真正跑之前注入一次「竞态写入」，验证：(a) 冲突被检出并以 ROLLBACK_CONFLICT
// 重试，耗尽后向上抛；(b) 仅首次注入 → 重试时拿到最新快照即可成功提交（乐观锁
// 重试生效）；(c) 没有并发写入的正常路径完全不受影响。
// 观测面用文件写入而非消息 append：纯文本 append 只推高消息 id 序列（TAIL_DRIFT，
// 直接向上不重试——那是另一条护栏，rollback-fingerprint-lock.test.ts R5 承载），
// 乐观锁重试路径只有文件面冲突能触发。
novelMasterTestFixture();

/**
 * 构造一个「事务开始前注入写入」的包装 conn。
 *
 * 写入通过注入回调落库（独立事务、先于 rollback 的事务提交），使得 rollback 服务
 * 在事务内重读会话子树 MAX(version) 时拿到的是注入后的新值——与 plan 快照不一致 → 冲突。
 *
 * @param realConn       测试 fixture 共享的 conn
 * @param injectFn       真正执行「竞态写入」的回调（每次事务前调用一次）
 * @param maxInjections  一共注入多少次；达到上限后不再注入
 */
function wrapConnWithRaceWrite(
    realConn: TdbcConnection,
    injectFn: () => Promise<void>,
    maxInjections: number,
): TdbcConnection {
    let injections = 0;
    const wrapped: TdbcConnection = {
        execute: realConn.execute.bind(realConn),
        query: realConn.query.bind(realConn),
        batch: realConn.batch.bind(realConn),
        close: realConn.close.bind(realConn),
        async transaction<T>(fn: (tx: TdbcConnection) => Promise<T>): Promise<T> {
            if (injections < maxInjections) {
                injections += 1;
                await injectFn();
            }
            return realConn.transaction(fn);
        },
    };
    return wrapped;
}

/**
 * di 测试改道：注入写入走「真 conn 代」的完整 vfs 写链——对象装配后 vfs 写链的
 * 连接改经登记表现取（CoreContainer.get("repositoryManager") → conn），用例里 freshCore(wrapped)
 * 之后 svfs.write 会掉进自己劫持的事务里级联注入。注入回调先 freshCore(ctx.conn)
 * 切回真 conn 代完成真实文件写入（entry + revision 都落库，与「agent 并发写文件」
 * 等价），finally 再切回 wrapped 代让 rollback 链的下一个事务继续被劫持；此刻
 * rollback 事务尚未 BEGIN，切换只动登记表，事务回调内只用 tx 面、不受换代影响。
 */
function injectRaceWrite(
    realConn: TdbcConnection,
    wrappedConn: TdbcConnection,
    svfs: { write(path: string, content: string): Promise<unknown> },
    path: string,
): Promise<void> {
    return (async () => {
        freshCore(realConn);
        try {
            await svfs.write(path, `race-${path}`);
            // 写文件本身不再记版本行，推高子树 MAX(version) 的是随后的一版文件历史记录。
            unwrap(await getInternalRow("vfsVersionManager").record([path], "agent", "valid"));
        } finally {
            freshCore(wrappedConn);
        }
    })();
}

describe("MessageRollbackService A-22 optimistic lock (T-SC11)", () => {
    it("T-SC11a: 事务开始前持续注入子树写入 → 重试耗尽后 ROLLBACK_CONFLICT", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tsc11a-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        // 锡点消息：使其有 checkpoint 可回滚，避免被 S-13 护栏拦下。
        await svfs.write(`${wp}/a.md`, "at-anchor");
        const user1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("hi")).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, user1.id));
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "ok" }]).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // 事务开始前持续注入子树写入——多于重试上限，最后一次重试仍冲突并向上抛。
        const messagesBefore = (unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))).length;
        let raceRound = 0;
        const wrappedConn = wrapConnWithRaceWrite(
            ctx.conn,
            () => {
                raceRound += 1;
                return injectRaceWrite(ctx.conn, wrappedConn, svfs, `${wp}/race-${raceRound}.md`);
            },
            // 比重试上限多，确保最后一次重试仍然冲突 → 向上抛 ROLLBACK_CONFLICT。
            10,
        );
        const sessionFs = freshCore(wrappedConn).get("sessionFsService");

        const rejected = unwrapErr(await sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id));
        assert.equal(
            AppErrorOps.is(rejected, "SESSION_FS_ROLLBACK_CONFLICT"),
            true,
            "重试上限耗尽后应报 ROLLBACK_CONFLICT",
        );
        // service 边界已把驱动的 TdbcError 包装解包回原 AppError（错误通道迁移五期）：
        // descriptor 形态下 key/计数直接挂在 error 的 messageKey/messageParams 上，
        // 不再经 cause 链（cause 解包见 message-rollback.service 的 catch）。
        // params 键名沿用 expected/actual_message_count 字面（装载的是子树 MAX(version) 快照）。
        assert.equal(rejected.messageKey, "error.session_fs.rollback_conflict");
        assert.equal(typeof rejected.messageParams?.expected_message_count, "number");
        assert.equal(typeof rejected.messageParams?.actual_message_count, "number");

        // 冲突 → 未进行任何截断，锡点消息与其后的 assistant 都还在。
        const messagesAfter = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messagesAfter.length, messagesBefore, "冲突放弃重试不得截断消息");
        // /a.md 未被恢复到锡点版本——根本没有进入 reconcile。
        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "at-anchor");
    });

    it("T-SC11b: 仅第一次事务注入子树写入 → 重试后成功提交（乐观锁重试生效）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tsc11b-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        await svfs.write(`${wp}/a.md`, "v1");
        const user1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("u1")).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, user1.id));
        await svfs.write(`${wp}/a.md`, "v2");
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "a1" }]).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // 只注入 1 次：第一次事务冲突 → 重试；第二次重试时子树 MAX(version) 快照
        // 与事务内重读一致 → 提交成功。
        let raceRound = 0;
        const wrappedConn = wrapConnWithRaceWrite(
            ctx.conn,
            () => {
                raceRound += 1;
                return injectRaceWrite(ctx.conn, wrappedConn, svfs, `${wp}/race-${raceRound}.md`);
            },
            1,
        );
        const sessionFs = freshCore(wrappedConn).get("sessionFsService");

        unwrap(await sessionFs.rollbackFilesToMessage(session.id, project.id, user1.id));

        // 重试后锡点消息被截断（undo_send 语义含锡点），竞态写入的文件不在
        // 目标树内、随 reconcile 删除。
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 0);
        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "v1");
        const raceLeft = await svfs.read(`${wp}/race-1.md`);
        assert.ok(!raceLeft.ok, "竞态注入的文件不在目标树内，应被 reconcile 清掉");
    });

    it("T-SC11c: 无并发写入的正常路径不受影响", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tsc11c-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        await svfs.write(`${wp}/a.md`, "v1");
        const user1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("u1")).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, user1.id));
        await svfs.write(`${wp}/a.md`, "v2");
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "a1" }]).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        // 走默认的 ctx.sessionFs（未包装 conn，没有任何注入）。
        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id);

        // rewind 锡点 assistant1 保留，其后无 tail。
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 2);
        assert.equal(messages[1]!.id, assistant1.id);
        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "v2");
    });
});
