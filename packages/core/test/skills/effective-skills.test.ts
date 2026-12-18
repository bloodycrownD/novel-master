/**
 * 技能合并视图纯函数单测（T-SK4）：global ∪ project、同名覆盖、禁用过滤、无效保留。
 *
 * @module test/skills/effective-skills
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  EffectiveSkillsCalculator  } from "../../src/internal/domain/component/effective-skills/effective-skills.calculator.js";
import type { SkillSummary } from "../../src/api/model/skills/skill.schema.js";

function skill(
    name: string,
    domain: "global" | "project",
    overrides: Partial<SkillSummary> = {},
): SkillSummary {
    return {
        name,
        description: `${name}-desc`,
        domain,
        valid: true,
        ...overrides,
    };
}

describe("EffectiveSkillsCalculator.compute（T-SK4）", () => {
    it("global ∪ project 合并，按名称排序", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [skill("alpha", "global"), skill("gamma", "global")],
            project: [skill("beta", "project")],
        });
        assert.deepEqual(
            result.map((s) => s.name),
            ["alpha", "beta", "gamma"],
        );
        assert.deepEqual(
            result.map((s) => s.domain),
            ["global", "project", "global"],
        );
        assert.ok(result.every((s) => s.effective));
        assert.ok(result.every((s) => !s.overridden && !s.disabled));
    });

    it("同名时 project 副本覆盖 global 版并标 overridden，global 原件不出现", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [skill("helper", "global", { description: "global 版" })],
            project: [skill("helper", "project", { description: "project 版" })],
        });
        assert.equal(result.length, 1);
        assert.equal(result[0]!.domain, "project");
        assert.equal(result[0]!.description, "project 版");
        assert.equal(result[0]!.overridden, true);
    });

    it("关闭判定：global 条目命中全局名单时保留但关闭、标 disabledByGlobal", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [skill("alpha", "global"), skill("beta", "global")],
            project: [],
            globalDisabledNames: ["alpha"],
        });
        const alpha = result.find((s) => s.name === "alpha")!;
        assert.equal(alpha.disabled, true);
        assert.equal(alpha.disabledByGlobal, true, "命中全局名单的 global 条目标 disabledByGlobal");
        assert.equal(alpha.effective, false, "关闭技能不计入生效");
        assert.equal(alpha.valid, true, "关闭不影响有效性");
        const beta = result.find((s) => s.name === "beta")!;
        assert.equal(beta.disabled, false);
        assert.equal(beta.disabledByGlobal, false);
        assert.equal(beta.effective, true);
    });

    it("同名覆盖时关闭按范围 + 名命中（覆盖后的项目副本看项目名单）", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [skill("helper", "global")],
            project: [skill("helper", "project")],
            projectDisabledNames: new Set(["helper"]),
        });
        const helper = result.find((s) => s.name === "helper")!;
        assert.equal(helper.domain, "project");
        assert.equal(helper.overridden, true);
        assert.equal(helper.disabled, true);
        assert.equal(helper.disabledByGlobal, false, "项目条目恒不标 disabledByGlobal");
        assert.equal(helper.effective, false);
    });

    it("无效技能保留并标 invalid，不计入生效", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [
                skill("broken", "global", {
                    valid: false,
                    invalidReason: "缺少 front matter",
                    description: null,
                }),
            ],
            project: [],
        });
        assert.equal(result.length, 1, "无效技能应保留在清单");
        const broken = result[0]!;
        assert.equal(broken.valid, false);
        assert.equal(broken.invalidReason, "缺少 front matter");
        assert.equal(broken.effective, false, "无效技能不计入生效");
    });

    it("无效技能的同名 project 副本有效时按副本生效", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [
                skill("helper", "global", { valid: false, invalidReason: "YAML 坏了" }),
            ],
            project: [skill("helper", "project")],
        });
        const helper = result.find((s) => s.name === "helper")!;
        assert.equal(helper.domain, "project");
        assert.equal(helper.valid, true);
        assert.equal(helper.effective, true);
    });

    it("空输入返回空数组", () => {
        assert.deepEqual(EffectiveSkillsCalculator.compute({ global: [], project: [] }), []);
    });

    it("T-R5-7①：项目条目只看项目名单——名字只在全局名单里时项目条目不关闭", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [],
            project: [skill("solo", "project")],
            globalDisabledNames: ["solo"],
            projectDisabledNames: [],
        });
        assert.equal(result.length, 1);
        assert.equal(result[0]!.disabled, false, "关全局不影响项目同名副本（按范围 + 名判定）");
        assert.equal(result[0]!.effective, true);
    });

    it("T-R5-7②：全局条目两份名单并查——名字只在项目名单里时全局条目关闭", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [skill("shared", "global")],
            project: [],
            globalDisabledNames: [],
            projectDisabledNames: ["shared"],
        });
        assert.equal(result.length, 1);
        assert.equal(result[0]!.disabled, true, "会话面板对全局条目拨项目开关的写法要生效");
        assert.equal(result[0]!.effective, false);
        assert.equal(result[0]!.disabledByGlobal, false, "仅命中项目名单不标 disabledByGlobal");
    });

    it("T-R5-7③：disabledByGlobal——全局条目命中全局名单为 true、仅命中项目名单为 false；项目条目恒 false", () => {
        const byGlobal = EffectiveSkillsCalculator.compute({ global: [skill("g1", "global")], project: [], globalDisabledNames: ["g1"] })[0]!;
        assert.equal(byGlobal.disabledByGlobal, true);
        const byProject = EffectiveSkillsCalculator.compute({ global: [skill("g2", "global")], project: [], projectDisabledNames: ["g2"] })[0]!;
        assert.equal(byProject.disabledByGlobal, false);
        assert.equal(byProject.disabled, true);
        const projectEntry = EffectiveSkillsCalculator.compute({ global: [], project: [skill("p1", "project")], globalDisabledNames: ["p1"], projectDisabledNames: ["p1"] })[0]!;
        assert.equal(projectEntry.disabledByGlobal, false, "disabledByGlobal 仅对 global 条目有意义");
        assert.equal(projectEntry.disabled, true);
    });
});
