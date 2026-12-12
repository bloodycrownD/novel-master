import { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  freshCore  } from "../helpers/fresh-core.js";
import { RevisionAwareVfsService } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  GENERAL_AGENT_ID } from "../../src/api/model/agent/general-agent.js";
import {  GENERAL_AGENT_FILE_PATH, BuiltinGeneralAgent  } from "../../src/internal/bootstrap/agent/seed-general-agent.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  unwrap  } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

/** 文件版 general 断言（T-AG2，翻转原「虚拟 general 不入库」契约，spec 变更点 31/§3.4）。 */
describe("general 落文件后的 registry 语义（T-AG2）", () => {
    it("bootstrap 已种出 general.yaml，listAgentIds 首位固定 general", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const ids = await registry.listAgentIds("proj-general-test");
        assert.ok(ids.length > 0 && ids[0] === GENERAL_AGENT_ID, `listAgentIds 首位应为 general，实际 ${ids[0]}`);
        const entries = await registry.list("proj-general-test");
        const general = entries.find((e) => e.fileName === GENERAL_AGENT_ID);
        assert.ok(general != null && general.kind === "valid", "清单含 valid 的 general 文件条目");
        assert.equal(general.kind === "valid" ? general.def.mode : undefined, "subagent");
    });

    it("get(general) 命中真实文件（虚拟 seed 的「get 不合并」语义退役）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const got = await registry.get("proj-general-test", GENERAL_AGENT_ID);
        assert.ok(got.ok, "general 是真实文件，get 直接命中");
        assert.equal(got.ok ? got.value.name : undefined, "general");
    });

    it("空 agentId 回落链：state 为空时 resolveCurrentId 回落到 general 首位", async () => {
        const { AgentRunShared } = await import("../../src/internal/domain/manager/agent/agent-run-shared.manager.js");
        const ctx = getNovelMasterTestContext();
        const core = freshCore(ctx.conn);
        // di 测试改道（对象装配拍板②）：AgentRunShared 补成类后依赖改类内取值属性经
        // CoreInternal 取——state / sessions 假件登记进当代登记表（register 进条目，
        // 读取时条目优先于行缓存），agentRegistry 走当代真行（回落链要看清单首位 general）。
        core.register("state", { getCurrentAgentId: async () => ({ ok: true, value: undefined } as never), getCurrentModelId: async () => ({ ok: true, value: undefined } as never) } as never);
        core.register("sessions", { getSessionAgentConfig: async () => ({ ok: false, error: {} } as never) } as never);
        const resolved = unwrap(await new AgentRunShared().resolveCurrentId("proj-general-test"));
        assert.equal(resolved, GENERAL_AGENT_ID);
    });

    it("general 损坏标 invalid 时空值回落跳过它，退到下一个真实 agent", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const vfs = new RevisionAwareVfsService(new DefaultVfsService(new VfsManager(new SqliteVfsEntryRepository(ctx.conn))));
        const otherId = `agent-fallback-${testIsolationSuffix()}`;
        unwrap(await registry.upsert(otherId, { name: `回落-${testIsolationSuffix()}`, prompts: { persist: [], dynamic: [] } } as never));
        // 把 general.yaml 改写成坏内容（entry 行还在 → 启动重种不会动它，内容不设防）。
        unwrap(await vfs.write(GENERAL_AGENT_FILE_PATH, "schemaVersion: 1\nprompts: 不是对象\n"));

        const ids = await registry.listAgentIds("proj-general-test");
        assert.ok(ids[0] !== GENERAL_AGENT_ID || !ids.includes(GENERAL_AGENT_ID), `invalid general 不进回落候选，实际首位 ${ids[0]}`);
        assert.ok(ids.includes(otherId), "回落退到下一个真实 agent");

        // 复原：删掉坏文件经启动段重种回来（下一个用例依赖干净的 general）。
        unwrap(await vfs.hardDelete(GENERAL_AGENT_FILE_PATH));
        const seeded = await BuiltinGeneralAgent.seed(ctx.conn);
        assert.ok(seeded.ok);
    });
});
