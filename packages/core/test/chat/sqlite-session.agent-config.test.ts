import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SessionRepository  } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("SessionRepository agent_config_json（v2，T-S2）", () => {
    it("update 写入后 get 读回一致；主模型上只有解析后的 agentConfig", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "agent-config-rw" }));

        // create 后由 service 写入非空配置
        const initial = unwrap(await repo.getSessionAgentConfig(session.id));
        assert.notEqual(initial, null);

        // 用仓储直接覆盖
        const json = JSON.stringify({ agentId: "agent-x" });
        assert.equal(unwrap(await repo.update(session.id, { agentConfigJson: json, updatedAtMs: Date.now() })), true);

        assert.equal(unwrap(await repo.getSessionAgentConfig(session.id)), json);

        // 主模型上只有解析后的 agentConfig，原始 JSON 列名不出现
        const main = unwrap(await repo.findById(session.id));
        assert.ok(main);
        assert.deepEqual(main!.agentConfig, { agentId: "agent-x" });
        assert.equal("agentConfigJson" in main!, false);
        assert.equal("agent_config_json" in main!, false);
    });

    it("update 带 agentConfigJson 连带更新 updated_at_ms", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "agent-config-ts" }));

        const before = unwrap(await repo.findById(session.id));
        const futureTs = before!.updatedAtMs + 60_000;
        assert.equal(unwrap(await repo.update(session.id, { agentConfigJson: JSON.stringify({ agentId: "a2" }), updatedAtMs: futureTs })), true);

        const after = unwrap(await repo.findById(session.id));
        assert.equal(after!.updatedAtMs, futureTs);
    });

    it("传 null 清空列（仓储层仍允许 null，由 service/migration 保证不写 null）", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "agent-config-clear" }));

        // 仓储契约保持：null 仍可写入（供未来其它路径使用）
        assert.equal(unwrap(await repo.update(session.id, { agentConfigJson: null, updatedAtMs: Date.now() })), true);
        assert.equal(unwrap(await repo.getSessionAgentConfig(session.id)), null);
    });

    it("不存在的会话 get 返回 null，update 返回 false", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SessionRepository(new TdbcTemplate(ctx.conn));
        assert.equal(unwrap(await repo.getSessionAgentConfig("nope-not-exist")), null);
        assert.equal(unwrap(await repo.update("nope-not-exist", { agentConfigJson: null })), false);
    });
});
