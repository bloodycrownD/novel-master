import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SerializationDecode } from "../../src/api/common/serialization/serialization-decode.js";

import { freshCore } from "../helpers/fresh-core.js";
import { agentDefinitionSchema } from "../../src/api/model/agent/agent-definition.schema.js";
import { AppErrorOps } from "@novel-master/core/common";
import { Agent } from "../../src/api/model/agent/agent.js";
import { GENERAL_AGENT_ID } from "../../src/api/model/agent/general-agent.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap, rejectsErr } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

/** 清单/解析的项目上下文（文件层不依赖 chat_project 行，任意稳定 id 即可）。 */
const PID = "proj-registry-test";

/** 从 wire 文档解出定义并包成 project 层 Agent 实体（现行写入口收实体，不再收裸定义）。 */
function agentFromRaw(id: string, raw: unknown, layer: "global" | "project" = "project", projectId: string | null = PID): Agent {
    const decoded = SerializationDecode.decode(raw, agentDefinitionSchema);
    return new Agent(id, layer, projectId, 0, "", decoded);
}

describe("AgentManager（原 AgentRegistryService 契约翻修）", () => {
    it("insert 落盘后 queryAgentFromProject 读回展示名", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const id = `agent-writer-${testIsolationSuffix()}`;
        unwrap(await manager.insert(agentFromRaw(id, {
            schemaVersion: 1,
            name: "写作助手",
            prompts: { persist: {}, dynamic: {} },
        })));
        const loaded = unwrap(await manager.queryAgentFromProject(PID, id));
        assert.equal(loaded?.name, "写作助手");
    });

    it("insert 对已占位置报 AGENT_DUPLICATE_NAME（现行重名门按位置，不再按展示名跨 id 查重）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const id = `agent-dup-${testIsolationSuffix()}`;
        const raw = { schemaVersion: 1, name: `写作助手-${testIsolationSuffix()}`, prompts: { persist: {}, dynamic: {} } };
        unwrap(await manager.insert(agentFromRaw(id, raw)));
        await rejectsErr(
            () => manager.insert(agentFromRaw(id, { ...raw, name: `写作助手-${testIsolationSuffix()}-2` })),
            (e: unknown) => assert.ok(AppErrorOps.is(e as never, "AGENT_DUPLICATE_NAME"))
        );
    });

    it("updateByParams 整篇替换：未提供的键不保留（旧 patch 深合并语义已退役）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const id = `agent-patch-${testIsolationSuffix()}`;
        unwrap(await manager.insert(agentFromRaw(id, {
            schemaVersion: 1,
            name: "patch",
            description: "旧描述",
            model: "11111111-1111-4111-8111-111111111111",
            prompts: { persist: {}, dynamic: {} },
            runtime: { maxSteps: 3, doomLoopThreshold: 2 },
        })));
        unwrap(await manager.updateByParams(
            { layer: "project", projectId: PID, id },
            agentFromRaw(id, {
                schemaVersion: 1,
                name: "patch",
                description: "新描述",
                prompts: { persist: {}, dynamic: {} },
            })
        ));
        const loaded = unwrap(await manager.queryAgentFromProject(PID, id));
        assert.equal(loaded?.description, "新描述");
        assert.equal(loaded?.model, undefined);
        assert.equal(loaded?.runtime, undefined);
    });

    it("updateByParams 对不存在的 agent 报 AGENT_NOT_FOUND 且不落盘", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const id = `agent-missing-${testIsolationSuffix()}`;
        await rejectsErr(
            () => manager.updateByParams({ layer: "project", projectId: PID, id }, agentFromRaw(id, {
                schemaVersion: 1,
                name: "missing",
                prompts: { persist: {}, dynamic: {} },
            })),
            (e: unknown) => assert.ok(AppErrorOps.is(e as never, "AGENT_NOT_FOUND"))
        );
    });

    // 写入门禁的现行落点：实体解码失败（Agent.valid=false）→ AgentText.from 拒序列化，
    // insert 报 AGENT_INVALID_SCHEMA 且不落盘。旧 messageKey（name_required /
    // prompts_shape）已随 schema 改造退役，现行只锁错误码与「不落盘」两件事。
    it("写入门禁：缺 name 的定义被拒且不落盘（毒行防护）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const id = `agent-poison-${testIsolationSuffix()}`;
        const bad = SerializationDecode.decode({ schemaVersion: 1, prompts: { persist: {}, dynamic: {} } }, agentDefinitionSchema);
        assert.ok(!bad.ok, "前置：缺 name 的文档应解码失败");
        await rejectsErr(
            () => manager.insert(new Agent(id, "project", PID, 0, "", bad)),
            (e: unknown) => assert.ok(AppErrorOps.is(e as never, "AGENT_INVALID_SCHEMA"))
        );
        assert.equal(unwrap(await manager.queryAgentFromProject(PID, id)), null);
    });

    it("写入门禁：prompts 为字符串/数组/数字时解码拒绝且不落盘（不兜底）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        for (const [tag, prompts] of [["str", "你是翻译"], ["arr", [{ persist: {}, dynamic: {} }]], ["num", 42]] as const) {
            const id = `agent-bad-${tag}-${testIsolationSuffix()}`;
            const bad = SerializationDecode.decode({ schemaVersion: 1, name: `坏形状-${tag}`, prompts }, agentDefinitionSchema);
            assert.ok(!bad.ok, `前置：prompts=${tag} 应解码失败`);
            await rejectsErr(
                () => manager.insert(new Agent(id, "project", PID, 0, "", bad)),
                (e: unknown) => assert.ok(AppErrorOps.is(e as never, "AGENT_INVALID_SCHEMA"))
            );
            assert.equal(unwrap(await manager.queryAgentFromProject(PID, id)), null);
        }
    });

    it("AG4: deleteByParams 删除后读回 null；再删报 AGENT_NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const id = `agent-sum-${testIsolationSuffix()}`;
        unwrap(await manager.insert(agentFromRaw(id, {
            schemaVersion: 1,
            name: "summarizer",
            prompts: { persist: {}, dynamic: {} },
        })));
        unwrap(await manager.deleteByParams({ layer: "project", projectId: PID, id }));
        assert.equal(unwrap(await manager.queryAgentFromProject(PID, id)), null);
        await rejectsErr(
            () => manager.deleteByParams({ layer: "project", projectId: PID, id }),
            (e: unknown) => assert.ok(AppErrorOps.is(e as never, "AGENT_NOT_FOUND"))
        );
    });

    it("valid 的 general 拒删（内置不可删门）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        await rejectsErr(
            () => manager.deleteByParams({ layer: "global", id: GENERAL_AGENT_ID }),
            (e: unknown) => assert.ok(AppErrorOps.is(e as never, "AGENT_INVALID_SCHEMA"))
        );
    });

    it("queryMergedByProjectId：同展示名的 project 副本按 mergeKey 覆盖 global（单条、project 胜出）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const name = `合并助手-${testIsolationSuffix()}`;
        const gid = `agent-merge-g-${testIsolationSuffix()}`;
        const pid = `agent-merge-p-${testIsolationSuffix()}`;
        unwrap(await manager.insert(agentFromRaw(gid, { schemaVersion: 1, name, prompts: { persist: {}, dynamic: {} } }, "global", null)));
        unwrap(await manager.insert(agentFromRaw(pid, { schemaVersion: 1, name, description: "项目层副本", prompts: { persist: {}, dynamic: {} } })));
        const merged = unwrap(await manager.queryMergedByProjectId(PID));
        const hits = merged.filter((agent) => agent.mergeKey() === name);
        assert.equal(hits.length, 1, "同 mergeKey 只余一条");
        assert.equal(hits[0]?.layer, "project");
        assert.equal(hits[0]?.overridden, true);
    });

    it("queryAgentFromProject 不回落全局层：全局独有定义在项目视角查无", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const gid = `agent-only-g-${testIsolationSuffix()}`;
        unwrap(await manager.insert(agentFromRaw(gid, {
            schemaVersion: 1,
            name: `全局独有-${testIsolationSuffix()}`,
            prompts: { persist: {}, dynamic: {} },
        }, "global", null)));
        assert.equal(unwrap(await manager.queryAgentFromProject(PID, gid)), null);
        assert.ok((unwrap(await manager.queryAgentFromGlobal(gid)))?.name.startsWith("全局独有-"));
    });

    // AG5a/AG5b（delete 当前 Agent 重置指针 / 删非当前保留指针）已删：现行
    // deleteByParams 不触 persistentState，setCurrentAgentId 只收 string（无重置
    // 形态）——「删除即重置指针」这条契约在生产已不存在，用例随之退役（负责人
    // 汇报单列，不在测试里造替身锁死契约）。
});