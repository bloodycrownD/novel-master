/**
 * assembleSkillsToolContext（主/子两装配点共用）的预算面测试。
 *
 * 本文件 import run-agent-turn（装配点的宿主），加载链经 agent 域 barrel 拉
 * `sqlite-agent-definition.repository`（Step 1 删 mapper 后的 G-34 暂红文件，
 * Step 10 file-based 仓储收口）——G-34 窗口内整文件挡面红，Step 10 收口转绿。
 *
 * 锁定语义（装配期预算口径）：runtime 未注入 skills 返回 undefined；
 * effectiveSkills 失败沿 Result.err 交回不吞；deny skill 后不注入闭包且
 * 不产生预算 IO（D4 联动）。
 */
import {  Result  } from "../../src/api/common/errors/either.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  ToolRegistry  } from "../../src/internal/domain/component/tool/tool-registry.js";
import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/register-builtin-tools.manager.js";
import {  SKILL_TOOL_NAME  } from "../../src/internal/domain/model/tool/tool.js";
import type {
    EffectiveSkill,
} from "../../src/internal/domain/component/effective-skills/effective-skills.js";
import type {
    SkillService,
} from "../../src/api/service/skills/port/skill.port.js";
import {  AgentTurnService  } from "../../src/api/service/agent/impl/run-agent-turn.service.js";
import {  AgentTools  } from "../../src/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";

/** 空 SkillService 壳：装配面只数 effectiveSkills 调用，其余方法不可达。 */
function spySkillService(): SkillService & { readonly calls: string[] } {
    const calls: string[] = [];
    const service = {
        effectiveSkills: async (): Promise<Result<EffectiveSkill[], AppError>> => {
            calls.push("effectiveSkills");
            return Result.ok([]);
        },
    } as unknown as SkillService;
    return Object.assign(service, { calls });
}

describe("assembleSkillsToolContext（主/子两装配点共用）", () => {
    const def: AgentDefinition = {
        name: "test",
        prompts: { persist: [], dynamic: [] },
    };

    function registryWithSkillOpt(denySkillOpt: boolean): ToolRegistry<BuiltinToolContext> {
        const base = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(base);
        if (!denySkillOpt) return base;
        return AgentTools.resolveRegistry(
            base,
            { ...def, tools: { deny: [SKILL_TOOL_NAME] } },
            { depth: 0 },
        );
    }

    it("runtime.skills 缺省（未注入）时返回 undefined", async () => {
        const r = await AgentTurnService.assembleSkillsToolContext({}, "p1", registryWithSkillOpt(false));
        assert.ok(r.ok);
        assert.equal(r.value, undefined);
    });

    it("effectiveSkills 读取失败时沿 Result.err 原样交回，不抛也不吞", async () => {
        const failure = new AppError("INFRA_UNEXPECTED_ERROR", { detail: "技能目录读取失败" });
        const svc: SkillService = {
            ...(spySkillService() as unknown as SkillService),
            effectiveSkills: async (): Promise<Result<EffectiveSkill[], AppError>> => Result.err(failure),
        };
        const runtime = { skills: () => svc };
        const r = await AgentTurnService.assembleSkillsToolContext(runtime, "proj-9", registryWithSkillOpt(false));
        assert.ok(!r.ok);
        assert.equal(r.error, failure);
    });

    it("registry 含 skill 时预算 effective 清单并注入 projectId", async () => {
        const svc = spySkillService();
        const runtime = { skills: () => svc as SkillService };
        const r = await AgentTurnService.assembleSkillsToolContext(
            runtime,
            "proj-9",
            registryWithSkillOpt(false),
        );
        assert.ok(r.ok);
        const ctx = r.value;
        assert.ok(ctx != null);
        assert.equal(ctx.projectId, "proj-9");
        assert.equal(ctx.effective.length, 0);
        assert.deepEqual(svc.calls, ["effectiveSkills"]);
    });

    it("deny skill 后 registry 不含它：不注入闭包且不产生预算 IO（D4 注册表侧联动）", async () => {
        const svc = spySkillService();
        const runtime = { skills: () => svc as SkillService };
        const registry = registryWithSkillOpt(true);
        assert.ok(!registry.list().includes(SKILL_TOOL_NAME));
        const r = await AgentTurnService.assembleSkillsToolContext(runtime, "proj-9", registry);
        assert.ok(r.ok);
        assert.equal(r.value, undefined);
        assert.deepEqual(svc.calls, [], "deny 后不应调用 effectiveSkills");
    });
});
