import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";

import { type AgentDefinition, type  AgentToolPolicy } from "@novel-master/core/model/agent"
import {  AgentTools  } from "../../src/internal/domain/manager/agent/resolve-agent-tools.manager.js";
/** di 测试改道（对象装配方案「测试」节）：AgentTools 原对象字面量补成类（内部行 agentTools），静态调用改经一代实例。 */
const agentTools = new AgentTools();
import { AgentDefinitionValidator } from "../../src/internal/domain/component/agent/agent-definition-validator.js";
import {  AgentToolPolicyValidator  } from "../../src/internal/domain/component/agent/agent-tool-policy-validator.js";
import { AppError, AppErrorOps } from "@novel-master/core/common";
import { Result } from "../../src/api/common/errors/result.js";

import {  ToolDefinitionsRegistry  } from "../../src/internal/domain/component/tool/tool-definitions.registry.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import {  rejectsErr  } from "../helpers/result-unwrap.js";

const BASE_DEF: AgentDefinition = {
    name: "test",
    prompts: { persist: [], dynamic: [] },
};

function vfsRegistryNames(): string[] {
    return BuiltinTools.names();
}

/** 挂一代全局表并补齐内置 11 件（定义面回表取实体的用例用）。 */
function ensuredRegistry(): ReturnType<typeof mountToolRegistry> {
    const registry = mountToolRegistry();
    BuiltinTools.ensure();
    return registry;
}

const mockToolCtx: BuiltinToolContext = {
    vfs: {} as never,
    projectId: "proj",
    sessionId: "sess",
    subagent: {
        agentRegistry: {} as never,
        messages: {} as never,
        sessions: {} as never,
        createChildSession: async () => Result.ok(""),
        runChildAgent: async () => Result.ok({} as never),
        resolveChildModelId: () => Result.ok({ savedModelId: "", workspaceModelId: "" }),
        depth: 0,
        parentSessionId: "sess",
        isSessionRunActive: () => false,
        parentSignal: new AbortController().signal,
        callableAgents: [{ name: "general" }],
    },
};

describe("agent tool policy", () => {
    const registryNames = new Set(vfsRegistryNames());

    function expectPolicyError(result: { readonly ok: boolean; readonly error?: unknown }): AppError<"AGENT_INVALID_TOOL_POLICY"> {
        assert.equal(result.ok, false);
        if (result.ok) {
            throw new Error("expected tool policy error");
        }
        assert.ok(AppErrorOps.is(result.error, "AGENT_INVALID_TOOL_POLICY"));
        return result.error;
    }

    it("T1: no tools config exposes all builtin tools", () => {
        const registry = ensuredRegistry();
        const filtered = agentTools.resolveNames(BASE_DEF);
        assert.deepEqual([...filtered].sort(), vfsRegistryNames().sort());
        assert.equal(ToolDefinitionsRegistry.fromRegistry(registry.resolveTools(filtered), mockToolCtx).length, vfsRegistryNames().length);
    });

    it("T2: allow list restricts LLM tools", () => {
        const def: AgentDefinition = {
            ...BASE_DEF,
            tools: { allow: ["read", "grep"] },
        };
        const registry = ensuredRegistry();
        const filtered = agentTools.resolveNames(def);
        assert.deepEqual([...filtered].sort(), ["grep", "read"]);
        assert.equal(ToolDefinitionsRegistry.fromRegistry(registry.resolveTools(filtered), mockToolCtx).length, 2);
        assert.ok(!filtered.has("write"));
    });

    it("T3: empty allow yields no tools", () => {
        const def: AgentDefinition = {
            ...BASE_DEF,
            tools: { allow: [] },
        };
        const filtered = agentTools.resolveNames(def);
        assert.deepEqual([...filtered], []);
        assert.equal(ToolDefinitionsRegistry.fromRegistry(ensuredRegistry().resolveTools(filtered), mockToolCtx).length, 0);
    });

    it("T4: deny list removes named tools", () => {
        const def: AgentDefinition = {
            ...BASE_DEF,
            tools: { deny: ["write"] },
        };
        const filtered = agentTools.resolveNames(def);
        assert.ok(!filtered.has("write"));
        assert.ok(filtered.has("read"));
        assert.equal(filtered.size, vfsRegistryNames().length - 1);
    });

    it("T5: allow and deny together fails validation", () => {
        expectPolicyError(AgentToolPolicyValidator.validate({ allow: ["read"], deny: ["write"] }, registryNames));
    });

    it("T5b: 不可信的 allow/deny 形状返回 policy error 而不是 TypeError", () => {
        expectPolicyError(AgentToolPolicyValidator.validate({ allow: "read" } as unknown as AgentToolPolicy, registryNames));
        expectPolicyError(AgentToolPolicyValidator.validate({ deny: [1] } as unknown as AgentToolPolicy, registryNames));
    });

    it("accepts legacy vfs.* names in allow list", () => {
        const def: AgentDefinition = {
            ...BASE_DEF,
            tools: { allow: ["vfs.read", "vfs.grep"] },
        };
        const filtered = agentTools.resolveNames(def);
        assert.deepEqual([...filtered].sort(), ["grep", "read"]);
    });

    it("T6: unknown tool name fails validation", () => {
        expectPolicyError(AgentToolPolicyValidator.validate({ allow: ["vfs.nope"] }, registryNames));
    });

    it("T9: legacy replace tool name fails validation with migration hint", () => {
        const error = expectPolicyError(AgentToolPolicyValidator.validate({ allow: ["replace"] }, registryNames));
        assert.ok(error.message.includes("replace"));
        assert.ok(error.message.includes("edit"));
    });

    it("AgentDefinitionValidator.validate runs tool policy against the internal builtin probe list", async () => {
        // registeredToolNames 入参传同一份内置名单（名单来源已归管理器层 BuiltinTools.names）；
        // 断言不变（未知工具名仍被 AGENT_INVALID_TOOL_POLICY 拒绝）。
        const result = await AgentDefinitionValidator.validate({ ...BASE_DEF, tools: { allow: ["vfs.nope"] } }, new Set(BuiltinTools.names()));
        expectPolicyError(result);
    });

    it("empty deny matches default (all tools)", () => {
        const def: AgentDefinition = { ...BASE_DEF, tools: { deny: [] } };
        const filtered = agentTools.resolveNames(def);
        assert.deepEqual([...filtered].sort(), vfsRegistryNames().sort());
    });

    it("A10: allow read-only rejects fs with NOT_FOUND", async () => {
        const def: AgentDefinition = {
            ...BASE_DEF,
            tools: { allow: ["read", "grep"] },
        };
        const registry = ensuredRegistry();
        const filtered = agentTools.resolveNames(def);
        const runner = new ToolRunner<BuiltinToolContext>();

        await rejectsErr(
            // 名单外的在册工具（fs）与未注册同款 TOOL_NOT_FOUND：ctx.toolNames 准入闸
            //（改前按回合表查询的同口径）。
            runner.call("fs", { command: "mv /a /b" }, { ...mockToolCtx, toolNames: filtered }),
            (e: unknown) => assert.ok(AppErrorOps.is(e, "TOOL_NOT_FOUND"))
        );
        assert.ok(registry.get("fs") != null, "fs 在全局表在册（挡它的是本回合名单，不是表）");
    });

    // T-SK7a：skill 可配置（allow / deny 校验通过，deny 后运行时名单不含它）
    it("T-SK7a: skill 在 allow / deny 名单中均校验通过", () => {
        // allow 名单含 skill：校验通过
        assert.equal(AgentToolPolicyValidator.validate({ allow: ["skill", "read"] }, registryNames).ok, true);
        // deny 名单含 skill：校验同样通过
        assert.equal(AgentToolPolicyValidator.validate({ deny: ["skill"] }, registryNames).ok, true);
        // 未知名 + skill 仍报错（skill 不是白名单里的例外）
        expectPolicyError(AgentToolPolicyValidator.validate({ allow: ["skill", "vfs.nope"] }, registryNames));
    });

    it("T-SK7a: deny skill 后运行时 resolve 产物不含 skill（其余工具不受影响）", () => {
        const def: AgentDefinition = {
            ...BASE_DEF,
            tools: { deny: ["skill"] },
        };
        const registry = ensuredRegistry();
        const filtered = agentTools.resolveNames(def);
        assert.ok(!filtered.has("skill"));
        assert.ok(filtered.has("read"));
        assert.ok(filtered.has("task"));
        assert.equal(filtered.size, vfsRegistryNames().length - 1);
        // LLM 侧定义也不暴露（ToolDefinitionsRegistry.fromRegistry 只遍历 resolve 后的名单）
        assert.ok(!ToolDefinitionsRegistry.fromRegistry(registry.resolveTools(filtered), mockToolCtx).some((t) => t.name === "skill"));
        // TODO(Step 10)：deny 后 skillsIndex 置空的 D4 联动在提示词预算侧验证；
        // `$` 引用不受影响（注入全文不依赖工具），属后续步骤验收。
    });

    // T-SK13：技能能力总开关（prompts.skillsEnabled）
    it("T-SK13: skillsEnabled=false 强制移除 skill 工具（即便 allow 名单含它）；缺省/true 保留", () => {
        const def: AgentDefinition = {
            ...BASE_DEF,
            prompts: { ...BASE_DEF.prompts, skillsEnabled: false },
            tools: { allow: ["skill", "read"] },
        };
        const filtered = agentTools.resolveNames(def);
        assert.ok(!filtered.has("skill"));
        assert.ok(filtered.has("read"));

        // 缺省（字段未写）与显式 true 均保留
        const defDefault: AgentDefinition = { ...BASE_DEF, tools: { allow: ["skill"] } };
        assert.ok(agentTools.resolveNames(defDefault).has("skill"));
        const defOn: AgentDefinition = {
            ...BASE_DEF,
            prompts: { ...BASE_DEF.prompts, skillsEnabled: true },
            tools: { allow: ["skill"] },
        };
        assert.ok(agentTools.resolveNames(defOn).has("skill"));
    });

    it("T-SK7a: allow 仅 skill 时名单只剩它", () => {
        const def: AgentDefinition = {
            ...BASE_DEF,
            tools: { allow: ["skill"] },
        };
        const filtered = agentTools.resolveNames(def);
        assert.deepEqual([...filtered], ["skill"]);
    });

    // T-AG3（变更点 32）：agent 工具随定义文件化退役——注册表不存在该工具，
    // 摘除硬规则只余 task；存量 deny/allow 里的 "agent" 成为未知名（迁移清洗归 Step 11）。
    it("T-AG3: 注册表不含 agent 工具；mode 为 subagent 或 depth>=2 仍摘 task", () => {
        const registry = ensuredRegistry();
        assert.ok(!registry.list().includes("agent"), "agent 工具不存在于注册表");

        // 子 agent（mode === "subagent"）：task 强制移除（agent 已不存在）
        const subDef: AgentDefinition = { ...BASE_DEF, mode: "subagent" };
        const sub = agentTools.resolveNames(subDef);
        assert.ok(!sub.has("task"));
        assert.ok(sub.has("read"));
        // LLM 侧定义也不暴露（ToolDefinitionsRegistry.fromRegistry 只遍历 resolve 后的名单）
        assert.ok(!ToolDefinitionsRegistry.fromRegistry(registry.resolveTools(sub), mockToolCtx).some((t) => t.name === "agent"));

        // 孙 agent（depth >= 2，递归上限双保险）：即使 allow 显式含 task 也移除
        const grandDef: AgentDefinition = {
            ...BASE_DEF,
            tools: { allow: ["task", "read"] },
        };
        const grand = agentTools.resolveNames(grandDef, { depth: 2 });
        assert.ok(!grand.has("task"));
        assert.ok(grand.has("read"));

        // 主 agent（depth=0、非 subagent）保留 task
        const main = agentTools.resolveNames(BASE_DEF);
        assert.ok(main.has("task"));
    });

    it("T-AG3: deny/allow 含退役的 agent 名按未知名拒绝（存量清洗归迁移体）", () => {
        // "agent" 已不在注册表名单——policy 校验按未知名拒绝（AGENT_INVALID_TOOL_POLICY），
        // 存量定义的清洗由迁移体负责（§6.1 步骤 8）。
        expectPolicyError(AgentToolPolicyValidator.validate({ deny: ["agent"] }, registryNames));
        expectPolicyError(AgentToolPolicyValidator.validate({ allow: ["agent", "read"] }, registryNames));
    });
});
