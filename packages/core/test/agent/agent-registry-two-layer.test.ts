import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { freshCore } from "../helpers/fresh-core.js";
import type { VfsService } from "@novel-master/core/service/vfs";
import { AgentYamlCodec } from "../../src/api/model/agent/agent-yaml-codec.js";
import { AgentPaths } from "../../src/api/model/agent/agent-paths.js";
import { Agent } from "../../src/api/model/agent/agent.js";
import { SerializationDecode } from "../../src/api/common/serialization/serialization-decode.js";
import { agentDefinitionSchema } from "../../src/api/model/agent/agent-definition.schema.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

const PID = "proj-two-layer";

function testVfs(ctx: ReturnType<typeof getNovelMasterTestContext>): VfsService {
    return ctx.globalVfs();
}

/** 项目层直写（与生产「文件工具直写项目 meta/agents/*.yaml」同通道形态）。 */
async function writeProjectAgent(ctx: ReturnType<typeof getNovelMasterTestContext>, id: string, def: Record<string, unknown>): Promise<void> {
    const decoded = unwrap(SerializationDecode.decode({ schemaVersion: 1, prompts: { persist: {}, dynamic: {} }, ...def }, agentDefinitionSchema));
    unwrap(await testVfs(ctx).write(AgentPaths.file("project", PID, id), unwrap(AgentYamlCodec.encode(decoded))));
}

/** 全局层 insert（现行写入口收实体；decoded 保持 Result 形态——Agent 构造收解码结果）。 */
async function insertGlobalAgent(ctx: ReturnType<typeof getNovelMasterTestContext>, id: string, def: Record<string, unknown>): Promise<void> {
    const manager = freshCore(ctx.conn).get("agentManager");
    const decoded = SerializationDecode.decode({ schemaVersion: 1, prompts: { persist: {}, dynamic: {} }, ...def }, agentDefinitionSchema);
    unwrap(await manager.insert(new Agent(id, "global", null, 0, "", decoded)));
}

/**
 * 两层合并（T-AG1 / G-38，变更点 31）：项目层条目进合并清单、按展示名覆盖
 * 全局同名条目、修改项目层定义 queryMergedByProjectId 即时可见（下一轮对话的
 * callableAgents 预算从同一入口取数）。
 */
describe("agent 定义两层清单合并（T-AG1）", () => {
    it("项目层条目进合并清单并标注所在层", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const name = `项目专属-${testIsolationSuffix()}`;
        await writeProjectAgent(ctx, `agent-proj-only-${testIsolationSuffix()}`, { name, description: "只在项目层", mode: "subagent" });
        const agents = unwrap(await manager.queryMergedByProjectId(PID));
        const hit = agents.find((agent) => agent.valid && agent.definition?.name === name);
        assert.ok(hit != null, "项目层条目进清单");
        assert.equal(hit?.layer, "project");
        assert.equal(hit?.definition?.description, "只在项目层");
    });

    it("项目层按展示名覆盖同名全局条目：被覆盖全局条目不进清单", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const name = `覆盖-${testIsolationSuffix()}`;
        const globalId = `agent-global-dup-${testIsolationSuffix()}`;
        await insertGlobalAgent(ctx, globalId, { name, description: "全局原版", mode: "subagent" });
        const entriesBefore = unwrap(await manager.queryMergedByProjectId(PID));
        assert.ok(entriesBefore.some((agent) => agent.valid && agent.id === globalId && agent.layer === "global"), "写项目层前全局条目在清单");

        const projectId = `agent-project-dup-${testIsolationSuffix()}`;
        await writeProjectAgent(ctx, projectId, { name, description: "项目覆盖版", mode: "subagent" });
        const agents = unwrap(await manager.queryMergedByProjectId(PID));
        const sameName = agents.filter((agent) => agent.valid && agent.definition?.name === name);
        assert.equal(sameName.length, 1, "同名展示名只剩一个条目（跨层同名被覆盖规则收敛，不歧义）");
        assert.equal(sameName[0]?.layer, "project");
        assert.equal(sameName[0]?.definition?.description, "项目覆盖版");
        assert.equal(sameName[0]?.overridden, true, "项目副本标注覆盖态");
        assert.ok(!agents.some((agent) => agent.id === globalId), "被覆盖的全局条目不进清单（不参与 task 候选）");
        // 全局清单语义（其他项目视角）：不传项目层条目时全局条目回归可见。
        const otherProjectAgents = unwrap(await manager.queryMergedByProjectId("proj-other"));
        assert.ok(otherProjectAgents.some((agent) => agent.valid && agent.id === globalId), "其他项目视角下全局条目仍在");
    });

    it("修改项目层定义后 queryMergedByProjectId 立即反映（下一轮对话生效的清单前提）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const name = `改稿-${testIsolationSuffix()}`;
        const fileName = `agent-edit-${testIsolationSuffix()}`;
        await writeProjectAgent(ctx, fileName, { name, description: "第一版", mode: "subagent" });
        await writeProjectAgent(ctx, fileName, { name, description: "第二版", mode: "subagent" });
        const agents = unwrap(await manager.queryMergedByProjectId(PID));
        const hit = agents.find((agent) => agent.valid && agent.id === fileName);
        assert.equal(hit?.definition?.description, "第二版");
    });

    it("同层内重复展示名在合并清单收敛为一条（mergeKey 去重），按层查询仍见两条", async () => {
        // 旧契约「同层重复展示名产生两个条目」已退役：现行 queryMergedByProjectId
        // 按 mergeKey（trim 后展示名）去重，同层同名收敛为一条（后写胜出）；
        // 不合并的按层查询（queryByParams）仍如实回两条文件条目。
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const name = `重复-${testIsolationSuffix()}`;
        const first = `agent-dup-a-${testIsolationSuffix()}`;
        const second = `agent-dup-b-${testIsolationSuffix()}`;
        await writeProjectAgent(ctx, first, { name, mode: "subagent" });
        await writeProjectAgent(ctx, second, { name, mode: "subagent" });
        const merged = unwrap(await manager.queryMergedByProjectId(PID)).filter((agent) => agent.valid && agent.definition?.name === name);
        assert.equal(merged.length, 1, "同层重复展示名被 mergeKey 去重收敛为一条");
        assert.equal(merged[0]?.id, second, "后写条目胜出");
        const byLayer = unwrap(await manager.queryByParams({ layer: "project", projectId: PID })).filter((agent) => agent.valid && agent.definition?.name === name);
        assert.equal(byLayer.length, 2, "按层不合并查询仍见两条文件条目");
    });

    it("insert 按实体指定落层：project 层实体落项目层、global 层实体落全局层", async () => {
        // 旧契约「registry 写入通道仍只落全局层」已退役：现行 insert 收 Agent 实体，
        // 落层由实体的 layer / projectId 决定。
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const gid = `agent-layer-g-${testIsolationSuffix()}`;
        const pid = `agent-layer-p-${testIsolationSuffix()}`;
        const name = `落层-${testIsolationSuffix()}`;
        const decoded = SerializationDecode.decode({ schemaVersion: 1, name, mode: "subagent", prompts: { persist: {}, dynamic: {} } }, agentDefinitionSchema);
        unwrap(await manager.insert(new Agent(gid, "global", null, 0, "", decoded)));
        unwrap(await manager.insert(new Agent(pid, "project", PID, 0, "", decoded)));
        assert.ok((unwrap(await manager.queryAgentFromGlobal(gid)))?.name === name, "global 实体落全局层");
        assert.ok((unwrap(await manager.queryAgentFromProject(PID, pid)))?.name === name, "project 实体落项目层");
        assert.equal(unwrap(await manager.queryAgentFromProject(PID, gid)), null, "project 视角查不到 global 独有身份（不回落）");
    });
});