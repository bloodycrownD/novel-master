/**
 * assembleSkillsToolContext（主/子两装配点共用）的预算面测试。
 *
 * 本文件 import run-agent-turn（装配点的宿主），加载链经 agent 域 barrel 拉
 * `sqlite-agent-definition.repository`（Step 1 删 mapper 后的 G-34 暂红文件，
 * Step 10 file-based 仓储收口）——G-34 窗口内整文件挡面红，Step 10 收口转绿。
 *
 * 锁定语义（装配期预算口径）：runtime 未注入 skills 返回 undefined；
 * queryValidSkillByProjectId 失败沿 Result.err 交回不吞；deny skill 后不注入闭包且
 * 不产生预算 IO（D4 联动）。
 */
import {  Result  } from "../../src/api/common/errors/result.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { SKILL_TOOL_NAME } from "@/internal/domain/manager/tool/core/tool.manager.js";
import type {
    Skill,
} from "../../src/api/model/skills/skill.js";
import type {
    SkillService,
} from "../../src/api/service/skills/port/skill.port.js";
import {  assembleSkillsToolContext  } from "../../src/api/service/agent/impl/run-agent-turn.service.js";
import {  AgentTools  } from "../../src/internal/domain/manager/agent/resolve-agent-tools.manager.js";
/** di 测试改道（对象装配方案「测试」节）：AgentTools 原对象字面量补成类（内部行 agentTools），静态调用改经一代实例。 */
const agentTools = new AgentTools();
import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";

/** 空 SkillService 壳：装配面只数 queryValidSkillByProjectId 调用，其余方法不可达。 */
function spySkillService(): SkillService & { readonly calls: string[] } {
    const calls: string[] = [];
    const service = {
        queryValidSkillByProjectId: async (): Promise<Result<Skill[], AppError>> => {
            calls.push("queryValidSkillByProjectId");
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

    function turnNamesWithSkillOpt(denySkillOpt: boolean): ReadonlySet<string> {
        if (!denySkillOpt) return new Set(BuiltinTools.names());
        return agentTools.resolveNames(
            { ...def, tools: { deny: [SKILL_TOOL_NAME] } },
            { depth: 0 },
        );
    }

    it("runtime.skillsService 缺省（未注入）时返回 undefined", async () => {
        const r = await assembleSkillsToolContext(undefined, "p1", turnNamesWithSkillOpt(false));
        assert.ok(r.ok);
        assert.equal(r.value, undefined);
    });

    it("queryValidSkillByProjectId 读取失败时沿 Result.err 原样交回，不抛也不吞", async () => {
        const failure = new AppError("INFRA_UNEXPECTED_ERROR", { detail: "技能目录读取失败" });
        const svc: SkillService = {
            ...(spySkillService() as unknown as SkillService),
            queryValidSkillByProjectId: async (): Promise<Result<Skill[], AppError>> => Result.err(failure),
        };
        const runtime = { skills: () => svc };
        const r = await assembleSkillsToolContext(runtime.skills, "proj-9", turnNamesWithSkillOpt(false));
        assert.ok(!r.ok);
        assert.equal(r.error, failure);
    });

    it("名单含 skill 时预算有效清单并注入 projectId", async () => {
        const svc = spySkillService();
        const runtime = { skills: () => svc as SkillService };
        const r = await assembleSkillsToolContext(
            runtime.skills,
            "proj-9",
            turnNamesWithSkillOpt(false),
        );
        assert.ok(r.ok);
        const ctx = r.value;
        assert.ok(ctx != null);
        assert.equal(ctx.projectId, "proj-9");
        assert.equal(ctx.effective.length, 0);
        assert.deepEqual(svc.calls, ["queryValidSkillByProjectId"]);
    });

    it("deny skill 后名单不含它：不注入闭包且不产生预算 IO（D4 注册表侧联动）", async () => {
        const svc = spySkillService();
        const runtime = { skills: () => svc as SkillService };
        const turnNames = turnNamesWithSkillOpt(true);
        assert.ok(!turnNames.has(SKILL_TOOL_NAME));
        const r = await assembleSkillsToolContext(runtime.skills, "proj-9", turnNames);
        assert.ok(r.ok);
        assert.equal(r.value, undefined);
        assert.deepEqual(svc.calls, [], "deny 后不应调用 queryValidSkillByProjectId");
    });
});
