/**
 * 新建技能的双域语义契约（insert / updateByParams 口径）。
 *
 * WHY 这个测试存在：多数技能只存在于 global 域——project 域新建同名副本
 * 必须是「向新目录写即新建」，不动 global 本体；同域重复新建被查重拒绝，
 * 整篇替换走 updateByParams。
 *
 * 历史注记：旧 writeSkillFile / editSkillFile 服务方法随 skill 工具缩减为
 * 仅 load 退役（变更点 30 / PRD 已决「不再有动作字段」），read/write/edit
 * 交由通用文件工具承担；本文件锁新建与替换的双域行为。
 *
 * @module test/skills/skill-write-domain-not-found
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { Skill } from "../../src/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "../../src/api/model/skills/skill-front-matter.js";

novelMasterTestFixture();

function entry(name: string, description: string): string {
    return `---\nname: ${name}\ndescription: ${description}\n---\n\n正文\n`;
}

function makeSkill(name: string, domain: "global" | "project", content: string, projectId: string | null = null): Skill {
    return new Skill(name, domain, projectId, 1, content, SkillFrontMatterParser.parse(content));
}

describe("新建技能双域语义（insert）", () => {
    it("project 域新建、技能只在 global 域：project 域得到副本，不动 global", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get('skillsService');
        const suffix = testIsolationSuffix();
        const name = `global-only-w-${suffix}`;
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));

        unwrap(await skills.insert({ skill: makeSkill(name, "global", entry(name, "全局技能")) }));
        unwrap(await skills.insert({ skill: makeSkill(name, "project", "覆盖", project.id) }));

        // 新建语义 = 向新目录写即新建，不是「找到生效副本改」
        const projectCopy = unwrap(await skills.queryByLocation({ domain: "project", name, projectId: project.id }));
        assert.equal(projectCopy.length, 1);
        assert.equal(projectCopy[0]!.domain, "project");
        assert.equal(projectCopy[0]!.source, "覆盖");

        const global = unwrap(await skills.queryByLocation({ domain: "global", name }));
        assert.match(global[0]!.source ?? "", /全局技能/, "global 域本体不应被新建波及");
    });

    it("同域同名再新建被查重拒绝；updateByParams 整篇替换成功（防止改坏正向路径）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get('skillsService');
        const name = `global-ok-${testIsolationSuffix()}`;

        const first = entry(name, "全局技能");
        unwrap(await skills.insert({ skill: makeSkill(name, "global", first) }));

        // 域内同名查重：再 insert 同名技能被拒
        const dup = await skills.insert({ skill: makeSkill(name, "global", first.replace("正文", "改写后的正文")) });
        assert.equal(dup.ok, false, "同域同名新建应被查重拒绝");
        assert.equal(dup.ok === false ? dup.error.name : "", "SKILL_ALREADY_EXISTS");

        // 整篇替换走 updateByParams
        const replaced = makeSkill(name, "global", first.replace("正文", "改写后的正文"));
        unwrap(await skills.updateByParams({ domain: "global", name }, replaced));
        const read = unwrap(await skills.queryByLocation({ domain: "global", name }));
        assert.match(read[0]!.source ?? "", /改写后的正文/);
    });
});