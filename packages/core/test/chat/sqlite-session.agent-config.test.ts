import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SessionRepository  } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/**
 * SessionRepository 会话行读写（T-S2 收窄）。
 *
 * 旧的 agent_config_json 列契约用例已删：该列随「会话绑定摊平」退役
 * （chat-session-split-agent-model-v1 拆成 agent_id / model_id 两列，仓储口
 * SessionChanges 只剩 title/agentId/modelId/deletedAtMs/updatedAtMs——再传
 * agentConfigJson 会被静默忽略成假绿）。现行绑定契约在本文件按摊平字段守。
 */
describe("SessionRepository 会话绑定读写（T-S2 收窄）", () => {
    it("create 带 workspace 绑定；update 覆盖 agentId 后读回一致", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "agent-bind-rw" }));

        // create 由 service 落 workspace 当前指针（夹具种了 test-default-agent）
        const initial = unwrap(await repo.queryById(session.id))?.agentId ?? null;
        assert.notEqual(initial, null, "create 应落 workspace 智能体绑定");
        assert.equal("agentConfig" in (unwrap(await repo.queryById(session.id)) ?? {}), false, "实体上不再有 agentConfig 读口");

        // 用仓储直接覆盖绑定
        assert.equal(unwrap(await repo.updateById(session.id, { agentId: "agent-x", updatedAtMs: Date.now() })), true);
        assert.equal(unwrap(await repo.queryById(session.id))?.agentId, "agent-x");
    });

    it("update 连带更新 updated_at_ms", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "agent-bind-ts" }));

        const before = unwrap(await repo.queryById(session.id));
        const futureTs = before!.updatedAtMs + 60_000;
        assert.equal(unwrap(await repo.updateById(session.id, { modelId: null, updatedAtMs: futureTs })), true);

        const after = unwrap(await repo.queryById(session.id));
        assert.equal(after!.updatedAtMs, futureTs);
    });

    it("不存在的会话 get 返回 null，update 返回 false", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        assert.equal(unwrap(await repo.queryById("nope-not-exist")) ?? null, null);
        assert.equal(unwrap(await repo.updateById("nope-not-exist", { title: "x" })), false);
    });
});
