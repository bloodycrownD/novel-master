import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { freshCore } from "../helpers/fresh-core.js";
import { GENERAL_AGENT_ID } from "../../src/api/model/agent/general-agent.js";
import { GENERAL_AGENT_FILE_PATH, BuiltinGeneralAgent } from "../../src/internal/bootstrap/agent/seed-general-agent.js";
import { AgentPaths } from "../../src/api/model/agent/agent-paths.js";
import { Agent } from "../../src/api/model/agent/agent.js";
import { SerializationDecode } from "../../src/api/common/serialization/serialization-decode.js";
import { agentDefinitionSchema } from "../../src/api/model/agent/agent-definition.schema.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

/** 文件版 general 断言（T-AG2，翻转原「虚拟 general 不入库」契约，spec 变更点 31/§3.4）。 */
describe("general 落文件后的 AgentManager 语义（T-AG2）", () => {
    it("bootstrap 已种出 general.yaml，合并清单含 valid 的 general（subagent）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const agents = unwrap(await manager.queryMergedByProjectId("proj-general-test"));
        const general = agents.find((agent) => agent.id === GENERAL_AGENT_ID);
        assert.ok(general != null, "合并清单含 general 条目");
        assert.ok(general?.valid, "general 是 valid 条目");
        assert.equal(general?.definition?.mode, "subagent");
    });

    it("queryAgentFromGlobal(general) 命中真实文件（虚拟 seed 的「get 不合并」语义退役）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const got = unwrap(await manager.queryAgentFromGlobal(GENERAL_AGENT_ID));
        assert.ok(got != null, "general 是真实文件，直接命中");
        assert.equal(got?.name, "general");
    });

    it("空 agentId 回落链：state 为空时 resolveCurrentId 回落到 general", async () => {
        const { AgentResolveManager } = await import("../../src/internal/domain/manager/agent/agent-resolve.manager.js");
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        // di 测试改道（对象装配拍板②）：AgentResolveManager 的依赖是类内取值属性经
        // CoreContainer 取——state 假件登记进当代登记表（现行行名 persistentStateRepository），
        // agentManager 走当代真行（回落链要读 general 文件）。
        core.register("persistentStateRepository", { getCurrentAgentId: async () => ({ ok: true, value: undefined }) } as never);
        const resolved = unwrap(await new AgentResolveManager().resolveCurrentId("proj-general-test"));
        assert.equal(resolved, GENERAL_AGENT_ID);
    });

    it("general 损坏标 invalid 时回落链不再命中它（现行契约只回 general，不退到下一个 agent）", async () => {
        const { AgentResolveManager } = await import("../../src/internal/domain/manager/agent/agent-resolve.manager.js");
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const vfs = ctx.globalVfs();
        const otherId = `agent-fallback-${testIsolationSuffix()}`;
        const decoded = SerializationDecode.decode({ schemaVersion: 1, name: `回落-${testIsolationSuffix()}`, prompts: { persist: {}, dynamic: {} } }, agentDefinitionSchema);
        unwrap(await manager.insert(new Agent(otherId, "global", null, 0, "", decoded)));
        // 把 general.yaml 改写成坏内容（entry 行还在 → 启动重种不会动它，内容不设防）。
        unwrap(await vfs.write(GENERAL_AGENT_FILE_PATH, "schemaVersion: 1\nprompts: 不是对象\n"));

        // invalid general 视同不存在：queryAgentFromGlobal 回 null。
        assert.equal(unwrap(await manager.queryAgentFromGlobal(GENERAL_AGENT_ID)), null);
        // 回落链只认 general：general 无效 → undefined（旧「退到清单下一个真实 agent」契约已退役）。
        const core = freshCore(ctx.conn);
        core.register("persistentStateRepository", { getCurrentAgentId: async () => ({ ok: true, value: undefined }) } as never);
        const resolved = unwrap(await new AgentResolveManager().resolveCurrentId("proj-general-test"));
        assert.equal(resolved, undefined);

        // 复原：删掉坏文件经启动段重种回来（下一个用例依赖干净的 general）。
        unwrap(await vfs.rm(GENERAL_AGENT_FILE_PATH));
        const seeded = await BuiltinGeneralAgent.seed(ctx.conn);
        assert.ok(seeded.ok);
        assert.ok(unwrap(await manager.queryAgentFromGlobal(GENERAL_AGENT_ID)) != null, "重种后 general 可读回");
        // 清理本用例种的回落候选，避免污染后续清单断言。
        unwrap(await manager.deleteByParams({ layer: "global", id: otherId }));
    });
});