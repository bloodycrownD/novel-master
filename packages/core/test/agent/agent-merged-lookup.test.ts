import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { freshCore } from "../helpers/fresh-core.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";
import { Agent } from "../../src/api/model/agent/agent.js";
import { SerializationDecode } from "../../src/api/common/serialization/serialization-decode.js";
import { agentDefinitionSchema } from "../../src/api/model/agent/agent-definition.schema.js";

novelMasterTestFixture();

function decodedDefinition(name: string, description: string) {
    return SerializationDecode.decode(
        { schemaVersion: 1, name, description, prompts: { persist: {}, dynamic: {} } },
        agentDefinitionSchema,
    );
}

describe("AgentManager 两层合并查找", () => {
    it("项目层有就用项目层的", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const agentId = `agent-proj-${testIsolationSuffix()}`;
        const manager = freshCore(ctx.conn).get("agentManager");
        unwrap(await manager.insert(new Agent(agentId, "project", project.id, null, "", decodedDefinition("项目智能体", "项目层定义"))));

        const definition = unwrap(await manager.queryMergedById(project.id, agentId));
        assert.equal(definition.description, "项目层定义");
    });

    it("项目层没有再看全局层", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const agentId = `agent-global-${testIsolationSuffix()}`;
        const manager = freshCore(ctx.conn).get("agentManager");
        unwrap(await manager.insert(new Agent(agentId, "global", null, null, "", decodedDefinition("全局智能体", "全局定义"))));

        const definition = unwrap(await manager.queryMergedById(project.id, agentId));
        assert.equal(definition.description, "全局定义");
    });

    it("queryMergedById：两层都没有是错误 AGENT_NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const manager = freshCore(ctx.conn).get("agentManager");

        const error = unwrapErr(await manager.queryMergedById(project.id, `missing-${testIsolationSuffix()}`));
        assert.equal(error.key, "AGENT_NOT_FOUND");
    });

    it("ModelManager.queryBySession：会话绑定的 agent 不存在是错误，不再静默回落到会话记录的模型", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const created = unwrap(await ctx.sessions.create(project.id));
        const session = unwrap(await ctx.sessions.updateByParams({ id: created.id, agentId: `missing-${testIsolationSuffix()}`, modelId: "any-model" }));

        const error = unwrapErr(await freshCore(ctx.conn).get("modelManager").queryBySession(session));
        assert.equal(error.key, "AGENT_NOT_FOUND");
    });
});
