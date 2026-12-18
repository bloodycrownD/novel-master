/**
 * SessionRunStateService 单元/集成测试。
 *
 * 覆盖：UPSERT 原子覆盖、按 status 扫描、settled 行字段语义、
 * 删会话/删项目后 run_state 行级联清理（含子会话与多会话项目）。
 *
 * schema 升级慢路径测试见 test/bootstrap/session-run-state-schema.test.ts。
 *
 * @module test/session-run-state/session-run-state.service.test
 */

import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  SqliteSessionRunStateRepository  } from "../../src/internal/domain/repository/session-run-state/impl/sqlite-session-run-state.repository.js";
import type { SessionRunState } from "../../src/api/model/session-run-state/session-run-state.js";
import {  deleteAndPurge, getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** createSubSession 仅管理器有：取登记表里的 sessionManager 行。 */
function sessionManagerFor(_ctx: ReturnType<typeof getNovelMasterTestContext>) {
    return getInternalRow("sessionManager");
}

/** 构造一行 run_state（部分字段可覆盖）。 */
function makeRow(
    sessionId: string,
    projectId: string,
    overrides: Partial<SessionRunState> = {}
): SessionRunState {
    return {
        sessionId,
        projectId,
        runId: `run-${sessionId}`,
        status: "starting",
        startedAtMs: 1000,
        textChars: 0,
        thinkingChars: 0,
        completionTokens: 0,
        tokenSource: "heuristic",
        partialText: null,
        partialThinking: null,
        pendingChildrenJson: null,
        updatedAtMs: 1000,
        ...overrides,
    };
}

describe("SessionRunStateService", () => {
    it("UPSERT 原子覆盖：同 sessionId 二次写全列覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        // get 已随服务端口死方法退役：断言改打同一仓储（工厂本就是 repo.get 的原样转发）。
        const repo = new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn));
        const sid = `upsert-${testIsolationSuffix()}`;
        const pid = `proj-${testIsolationSuffix()}`;

        unwrap(await svc.upsert(
            makeRow(sid, pid, {
                status: "starting",
                runId: "run-old",
                textChars: 1,
                partialText: "旧 partial",
                pendingChildrenJson: '["child-1"]',
            })
        ));
        unwrap(await svc.upsert(
            makeRow(sid, pid, {
                status: "running",
                runId: "run-new",
                startedAtMs: 2000,
                textChars: 42,
                thinkingChars: 7,
                partialText: "新 partial",
                partialThinking: "新 thinking",
                pendingChildrenJson: "[]",
                updatedAtMs: 2500,
            })
        ));

        const row = unwrap(await repo.get(sid));
        assert.notEqual(row, null);
        assert.equal(row!.runId, "run-new");
        assert.equal(row!.status, "running");
        assert.equal(row!.startedAtMs, 2000);
        assert.equal(row!.textChars, 42);
        assert.equal(row!.thinkingChars, 7);
        assert.equal(row!.partialText, "新 partial");
        assert.equal(row!.partialThinking, "新 thinking");
        assert.equal(row!.pendingChildrenJson, "[]");
        assert.equal(row!.updatedAtMs, 2500);
    });

    it("按 status 扫描：starting/running 一批、settled 一批各自过滤正确", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        const pid = `proj-${testIsolationSuffix()}`;
        const sStarting = `scan-starting-${testIsolationSuffix()}`;
        const sRunning = `scan-running-${testIsolationSuffix()}`;
        const sSettled = `scan-settled-${testIsolationSuffix()}`;

        unwrap(await svc.upsert(makeRow(sStarting, pid, { status: "starting" })));
        unwrap(await svc.upsert(makeRow(sRunning, pid, { status: "running" })));
        unwrap(await svc.upsert(makeRow(sSettled, pid, { status: "settled" })));

        const active = unwrap(await svc.listByStatuses(["starting", "running"]));
        const activeIds = active.map((row) => row.sessionId);
        assert.ok(activeIds.includes(sStarting));
        assert.ok(activeIds.includes(sRunning));
        assert.ok(!activeIds.includes(sSettled));

        const settled = unwrap(await svc.listByStatuses(["settled"]));
        const settledIds = settled.map((row) => row.sessionId);
        assert.deepEqual(
            settledIds.filter((id) => id.startsWith("scan-")),
            [sSettled]
        );
        for (const row of settled) {
            assert.equal(row.status, "settled");
        }

        // 空状态列表直接返回空数组，不发 SQL。
        assert.deepEqual(unwrap(await svc.listByStatuses([])), []);
    });

    it("settled 行字段语义：settle 后 partial 清空、metrics 保留", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        const repo = new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn));
        const sid = `settle-${testIsolationSuffix()}`;
        const pid = `proj-${testIsolationSuffix()}`;

        // 先写 running 行（partial/pending 均有值）。
        unwrap(await svc.upsert(
            makeRow(sid, pid, {
                status: "running",
                runId: "run-final",
                startedAtMs: 3000,
                textChars: 10,
                thinkingChars: 2,
                partialText: "在途 partial",
                partialThinking: "在途 thinking",
                pendingChildrenJson: '["child-a","child-b"]',
                updatedAtMs: 3500,
            })
        ));

        // 收尾：写 settled 行（partial 清空、metrics 冻结为最终值——token 字段
        // 随 metrics 一并保留，T-M6 的落库往返面）。
        unwrap(await svc.settle({
            sessionId: sid,
            projectId: pid,
            runId: "run-final",
            startedAtMs: 3000,
            textChars: 100,
            thinkingChars: 25,
            completionTokens: 1234,
            tokenSource: "usage",
            updatedAtMs: 4000,
        }));

        const row = unwrap(await repo.get(sid));
        assert.notEqual(row, null);
        assert.equal(row!.status, "settled");
        assert.equal(row!.partialText, null);
        assert.equal(row!.partialThinking, null);
        assert.equal(row!.pendingChildrenJson, null);
        assert.equal(row!.textChars, 100);
        assert.equal(row!.thinkingChars, 25);
        assert.equal(row!.completionTokens, 1234);
        assert.equal(row!.tokenSource, "usage");
        assert.equal(row!.runId, "run-final");
        assert.equal(row!.startedAtMs, 3000);
        assert.equal(row!.updatedAtMs, 4000);

        // settled 行应出现在 settled 批次、不出现在 active 批次。
        const activeIds = (unwrap(await svc.listByStatuses(["starting", "running"]))).map(
            (r) => r.sessionId
        );
        assert.ok(!activeIds.includes(sid));
        const settledIds = (unwrap(await svc.listByStatuses(["settled"]))).map(
            (r) => r.sessionId
        );
        assert.ok(settledIds.includes(sid));
    });

    it("删行与按 session 删除：deleteBySession 生效且幂等", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        // deleteBySession/get 已随服务端口死方法退役：改打同一仓储（工厂原样转发，语义不变）。
        const repo = new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn));
        const sid = `del-${testIsolationSuffix()}`;
        const pid = `proj-${testIsolationSuffix()}`;
        unwrap(await svc.upsert(makeRow(sid, pid)));
        assert.equal(unwrap(await repo.deleteBySession(sid)), true);
        assert.equal(unwrap(await repo.get(sid)), null);
        assert.equal(unwrap(await repo.deleteBySession(sid)), false);
    });

    it("会话删除级联：含子会话的 run_state 行一并清理", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id));
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id));

        // 生成中（starting/running）的会话被删除守卫拦下（见 chat.services.test.ts T-S2）；
        // 这里用 settled 行验证「整树（含子会话）的 run_state 行在 delete 事务里一并清」。
        unwrap(await svc.upsert(makeRow(parent.id, project.id, { status: "settled" })));
        unwrap(await svc.upsert(
            makeRow(child.id, project.id, { status: "settled", textChars: 9 })
        ));

        // run_state 行在 delete 的标记事务里就地清掉，不等 purge
        unwrap(await ctx.sessions.delete([parent.id]));

        const repo = new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn));
        assert.equal(unwrap(await repo.get(parent.id)), null);
        assert.equal(unwrap(await repo.get(child.id)), null);
    });

    it("项目删除级联：多会话项目的 run_state 行全清（有进行中的行时拒绝删除）", async () => {
        const ctx = getNovelMasterTestContext();
        const svc = freshCore(ctx.conn).get("sessionRunStateService");
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const s1 = unwrap(await ctx.sessions.create(project.id));
        const s2 = unwrap(await ctx.sessions.create(project.id));
        const sub = unwrap(await sessionManagerFor(ctx).createSubSession(s1.id, project.id));

        unwrap(await svc.upsert(makeRow(s1.id, project.id, { status: "running" })));
        unwrap(await svc.upsert(makeRow(s2.id, project.id, { status: "starting" })));
        unwrap(await svc.upsert(makeRow(sub.id, project.id, { status: "settled" })));

        assert.equal(unwrapErr(await ctx.projects.deleteByIds([project.id])).key, "PROJECT_BUSY");
        const repo = new SqliteSessionRunStateRepository(new TdbcTemplate(ctx.conn));
        assert.notEqual(unwrap(await repo.get(sub.id)), null);

        unwrap(await svc.upsert(makeRow(s1.id, project.id, { status: "settled" })));
        unwrap(await svc.upsert(makeRow(s2.id, project.id, { status: "settled" })));
        await deleteAndPurge(project.id);

        assert.equal(unwrap(await repo.get(s1.id)), null);
        assert.equal(unwrap(await repo.get(s2.id)), null);
        assert.equal(unwrap(await repo.get(sub.id)), null);
    });
});
