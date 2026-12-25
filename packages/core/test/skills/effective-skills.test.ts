/**
 * 技能合并视图纯函数单测（T-SK4）：global ∪ project、同名覆盖、禁用取自技能自身、无效保留。
 *
 * 旧「按范围 + 名单关闭」（globalDisabledNames / projectDisabledNames / disabledByGlobal）
 * 已退役：禁用状态随 SKILL.md 的 `status: disabled` 走，合并视图不再收名单。
 *
 * @module test/skills/effective-skills
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  EffectiveSkillsCalculator  } from "../../src/internal/domain/component/effective-skills/effective-skills.calculator.js";
import { Skill } from "../../src/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "../../src/api/model/skills/skill-front-matter.js";

interface SkillOpts {
    readonly description?: string;
    readonly disabled?: boolean;
    readonly valid?: boolean;
}

/** 造 Skill 实体：默认带合法 front matter；valid=false 走无原文构造（entry_file_missing）。 */
function skill(name: string, domain: "global" | "project", opts: SkillOpts = {}): Skill {
    const projectId = domain === "project" ? "proj-x" : null;
    if (opts.valid === false) {
        return new Skill(name, domain, projectId, 1);
    }
    const frontMatter = [
        `name: ${name}`,
        `description: ${opts.description ?? `${name}-desc`}`,
        ...(opts.disabled ? ["status: disabled"] : []),
    ].join("\n");
    const source = `---\n${frontMatter}\n---\n`;
    return new Skill(name, domain, projectId, 1, source, SkillFrontMatterParser.parse(source));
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

    it("禁用取自技能自身 status：禁用条目保留、effective=false、valid 不受影响", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [skill("alpha", "global", { disabled: true }), skill("beta", "global")],
            project: [],
        });
        const alpha = result.find((s) => s.name === "alpha")!;
        assert.equal(alpha.disabled, true);
        assert.equal(alpha.effective, false, "禁用技能不计入生效");
        assert.equal(alpha.valid, true, "禁用不影响有效性");
        const beta = result.find((s) => s.name === "beta")!;
        assert.equal(beta.disabled, false);
        assert.equal(beta.effective, true);
    });

    it("无效技能保留并标 invalid，不计入生效", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [skill("broken", "global", { valid: false })],
            project: [],
        });
        assert.equal(result.length, 1, "无效技能应保留在清单");
        const broken = result[0]!;
        assert.equal(broken.valid, false);
        assert.ok(broken.invalidReason != null);
        assert.equal(broken.effective, false, "无效技能不计入生效");
    });

    it("无效技能的同名 project 副本有效时按副本生效", () => {
        const result = EffectiveSkillsCalculator.compute({
            global: [skill("helper", "global", { valid: false })],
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
});