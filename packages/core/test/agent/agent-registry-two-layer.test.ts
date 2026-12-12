import { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  freshCore  } from "../helpers/fresh-core.js";
import { RevisionAwareVfsService } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  AgentYamlCodec } from "../../src/internal/domain/component/agent/agent-yaml-codec.js";
import {  projectAgentsDir } from "../../src/internal/domain/repo/agent/impl/file-based-agent-definition.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  unwrap  } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

const PID = "proj-two-layer";

function testVfs(ctx: ReturnType<typeof getNovelMasterTestContext>): RevisionAwareVfsService {
    return new RevisionAwareVfsService(new DefaultVfsService(new VfsManager(new SqliteVfsEntryRepository(ctx.conn))));
}

/** 项目层直写（与生产「文件工具直写 /projects/{pid}/meta/agents/*.yaml」同通道形态）。 */
async function writeProjectAgent(ctx: ReturnType<typeof getNovelMasterTestContext>, fileName: string, yaml: string): Promise<void> {
    unwrap(await testVfs(ctx).write(`${projectAgentsDir(PID)}/${fileName}.yaml`, yaml));
}

/**
 * 两层合并（T-AG1 / G-38，变更点 31）：项目层条目进合并清单、按展示名覆盖
 * 全局同名条目、修改项目层定义 registry.list 即时可见（下一轮对话的
 * callableAgents 预算从同一入口取数，验收 prd.md:217 的两层解释）。
 */
describe("agent 定义两层清单合并（T-AG1）", () => {
    it("项目层条目进合并清单并标注所在层", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const name = `项目专属-${testIsolationSuffix()}`;
        await writeProjectAgent(ctx, `agent-proj-only-${testIsolationSuffix()}`, unwrap(AgentYamlCodec.encode({ name, description: "只在项目层", mode: "subagent", prompts: { persist: [], dynamic: [] } } as never)));
        const entries = await registry.list(PID);
        const hit = entries.find((e) => e.kind === "valid" && e.def.name === name);
        assert.ok(hit != null, "项目层条目进清单");
        assert.equal(hit!.layer, "project");
        assert.equal(hit!.kind === "valid" ? hit!.def.description : undefined, "只在项目层");
    });

    it("项目层按展示名覆盖同名全局条目：被覆盖全局条目不进清单", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const name = `覆盖-${testIsolationSuffix()}`;
        const globalId = `agent-global-dup-${testIsolationSuffix()}`;
        unwrap(await registry.upsert(globalId, { name, description: "全局原版", mode: "subagent", prompts: { persist: [], dynamic: [] } } as never));
        const entriesBefore = await registry.list(PID);
        assert.ok(entriesBefore.some((e) => e.kind === "valid" && e.fileName === globalId && e.layer === "global"), "写项目层前全局条目在清单");

        const projectId = `agent-project-dup-${testIsolationSuffix()}`;
        await writeProjectAgent(ctx, projectId, unwrap(AgentYamlCodec.encode({ name, description: "项目覆盖版", mode: "subagent", prompts: { persist: [], dynamic: [] } } as never)));
        const entries = await registry.list(PID);
        const globals = entries.filter((e) => e.kind === "valid" && e.def.name === name);
        assert.equal(globals.length, 1, "同名展示名只剩一个条目（跨层同名被覆盖规则收敛，不歧义）");
        assert.equal(globals[0]!.layer, "project");
        assert.equal(globals[0]!.kind === "valid" ? globals[0]!.def.description : undefined, "项目覆盖版");
        assert.ok(!entries.some((e) => e.fileName === globalId), "被覆盖的全局条目不进清单（不参与 task 候选）");
        // 全局清单语义（其他项目视角）：不传项目层时全局条目回归可见。
        const otherProjectEntries = await registry.list("proj-other");
        assert.ok(otherProjectEntries.some((e) => e.kind === "valid" && e.fileName === globalId), "其他项目视角下全局条目仍在");
    });

    it("修改项目层定义后 registry.list 立即反映（下一轮对话生效的清单前提）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const name = `改稿-${testIsolationSuffix()}`;
        const fileName = `agent-edit-${testIsolationSuffix()}`;
        await writeProjectAgent(ctx, fileName, unwrap(AgentYamlCodec.encode({ name, description: "第一版", mode: "subagent", prompts: { persist: [], dynamic: [] } } as never)));
        await writeProjectAgent(ctx, fileName, unwrap(AgentYamlCodec.encode({ name, description: "第二版", mode: "subagent", prompts: { persist: [], dynamic: [] } } as never)));
        const entries = await registry.list(PID);
        const hit = entries.find((e) => e.kind === "valid" && e.fileName === fileName);
        assert.equal(hit != null && hit.kind === "valid" ? hit.def.description : undefined, "第二版");
    });

    it("同层内重复展示名产生两个条目（task 歧义兜底的清单前提）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const name = `重复-${testIsolationSuffix()}`;
        const first = `agent-dup-a-${testIsolationSuffix()}`;
        const second = `agent-dup-b-${testIsolationSuffix()}`;
        await writeProjectAgent(ctx, first, unwrap(AgentYamlCodec.encode({ name, mode: "subagent", prompts: { persist: [], dynamic: [] } } as never)));
        await writeProjectAgent(ctx, second, unwrap(AgentYamlCodec.encode({ name, mode: "subagent", prompts: { persist: [], dynamic: [] } } as never)));
        const entries = (await registry.list(PID)).filter((e) => e.kind === "valid" && e.def.name === name);
        assert.equal(entries.length, 2, "同层重复展示名不被覆盖规则消解——留给 task 查找报歧义");
        assert.ok(entries.every((e) => e.layer === "project"));
    });

    it("registry 写入通道仍只落全局层（项目层文件只能经文件工具直写）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const id = `agent-upsert-layer-${testIsolationSuffix()}`;
        unwrap(await registry.upsert(id, { name: `落层-${testIsolationSuffix()}`, mode: "subagent", prompts: { persist: [], dynamic: [] } } as never));
        const entries = await registry.list(PID);
        const hit = entries.find((e) => e.fileName === id);
        assert.equal(hit?.layer, "global");
    });
});
