/**
 * 项目复制携带技能文件（T-SK6 / 设计决策 D1）。
 *
 * - 项目 copy 后：项目域技能目录（SKILL.md + 附加文件）随 "/" 整树复制到新项目，
 *   与源项目互不影响（禁用态跟着各自的 SKILL.md front matter 走）。
 * - sessions 不复制（copy 不变量保持），技能不串项目。
 *
 * 历史注记：旧「负清单行」随 skill_register 注册表退役（skill-register-drop-v1，
 * 启停状态改存 SKILL.md front matter `status`），注册表孤儿行清理测试已随之删除。
 *
 * @module test/skills/project-copy-skills
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  deleteAndPurge, getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { Skill } from "../../src/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "../../src/api/model/skills/skill-front-matter.js";
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";

novelMasterTestFixture();

function entry(name: string, description: string, status?: "enabled" | "disabled"): string {
    const statusLine = status != null ? `\nstatus: ${status}` : "";
    return `---\nname: ${name}\ndescription: ${description}${statusLine}\n---\n\n正文\n`;
}

function skillOf(name: string, domain: "global" | "project", content: string, projectId: string | null = null): Skill {
    return new Skill(name, domain, projectId, 1, content, SkillFrontMatterParser.parse(content));
}

/** 启停切换：现行唯一通道是 updateByParams 重写 SKILL.md（注册表 setDisabled 已退役）。 */
async function setDisabled(skills: SkillService, domain: "global" | "project", name: string, projectId: string | null, disabled: boolean, description: string): Promise<void> {
    const content = entry(name, description, disabled ? "disabled" : "enabled");
    unwrap(await skills.updateByParams({ domain, name, ...(projectId != null ? { projectId } : {}) }, skillOf(name, domain, content, projectId)));
}

describe("项目复制携带技能文件（T-SK6 / D1）", () => {
    it("copy 后技能文件都在，且与源项目互不影响", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const source = unwrap(await ctx.projects.create(`P-${suffix}`));

        // 项目域技能（SKILL.md + 辅助文件，辅助文件直接写项目 meta 子树 vfs）
        unwrap(await skills.insert({ skill: skillOf("novel-helper", "project", entry("novel-helper", "项目技能"), source.id) }));
        await ctx.projectMetaVfs(source.id).write(
            `/projects/${source.id}/meta/skills/novel-helper/prompt.md`,
            "辅助提示词",
        );
        // 同名 global 技能被项目副本覆盖 + 两条禁用技能（front matter status）
        unwrap(await skills.insert({ skill: skillOf("shared-tool", "global", entry("shared-tool", "全局版")) }));
        unwrap(await skills.insert({ skill: skillOf("shared-tool", "project", entry("shared-tool", "项目覆盖版"), source.id) }));
        await setDisabled(skills, "project", "shared-tool", source.id, true, "项目覆盖版");
        await setDisabled(skills, "project", "novel-helper", source.id, true, "项目技能");

        const copy = unwrap(await ctx.projects.copy(source.id));

        // 技能文件随整树复制到新项目
        const copyList = unwrap(await skills.queryByLocation({ domain: "project", projectId: copy.id }));
        const helper = copyList.find((s) => s.name === "novel-helper");
        assert.ok(helper != null, "项目技能应随复制携带");
        assert.equal(helper.valid, true);
        assert.equal(helper.disabled, true, "禁用态随 SKILL.md front matter 一并复制");
        // 附加文件也随整树复制：直接读新项目 meta 子树
        const copiedPrompt = unwrap(await ctx.projectMetaVfs(copy.id).read(
            `/projects/${copy.id}/meta/skills/novel-helper/prompt.md`,
        ));
        assert.equal(copiedPrompt.content, "辅助提示词");

        // 合并视图：副本里项目覆盖版生效
        const copyView = unwrap(await skills.queryValidSkillByProjectId(copy.id));
        assert.equal(copyView.find((s) => s.name === "novel-helper")?.disabled, true);
        assert.equal(copyView.find((s) => s.name === "shared-tool")?.domain, "project");

        // 禁用行独立于源：副本里打开，源不受影响
        await setDisabled(skills, "project", "novel-helper", copy.id, false, "项目技能");
        const sourceView = unwrap(await skills.queryValidSkillByProjectId(source.id));
        assert.equal(
            sourceView.find((s) => s.name === "novel-helper")?.disabled,
            true,
            "源项目禁用态不应被副本操作改动",
        );
        const copyViewAfter = unwrap(await skills.queryValidSkillByProjectId(copy.id));
        assert.equal(
            copyViewAfter.find((s) => s.name === "novel-helper")?.disabled,
            false,
        );
    });

    it("copy 不携带 sessions，技能不串项目", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const source = unwrap(await ctx.projects.create(`P-ns-${suffix}`));
        unwrap(await ctx.sessions.create(source.id, { title: "源会话" }));
        unwrap(await skills.insert({ skill: skillOf("solo-skill", "project", entry("solo-skill", "只有源项目有"), source.id) }));

        const copy = unwrap(await ctx.projects.copy(source.id));

        // sessions 不复制（既有不变式）：新项目无会话
        const copySessions = unwrap(await ctx.sessions.queryByParams({ projectId: copy.id }));
        assert.equal(copySessions.length, 0);

        // 技能在新项目、原项目也还在；其他项目（新建第三个项目）不串
        const copyList = unwrap(await skills.queryByLocation({ domain: "project", projectId: copy.id }));
        assert.ok(copyList.some((s) => s.name === "solo-skill"));
        const sourceList = unwrap(await skills.queryByLocation({ domain: "project", projectId: source.id }));
        assert.ok(sourceList.some((s) => s.name === "solo-skill"));

        const third = unwrap(await ctx.projects.create(`P3-${suffix}`));
        const thirdView = unwrap(await skills.queryValidSkillByProjectId(third.id));
        assert.equal(
            thirdView.find((s) => s.name === "solo-skill"),
            undefined,
            "项目域技能不应出现在无关项目的合并视图",
        );
    });

    it("delete 项目后技能目录一并清理", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-del-${suffix}`));
        unwrap(await skills.insert({ skill: skillOf("doomed-skill", "project", entry("doomed-skill", "随项目删除"), project.id) }));

        await deleteAndPurge(project.id);

        const rows = unwrap(await skills.queryByLocation({ domain: "project", projectId: project.id }));
        assert.equal(rows.length, 0, "项目删除后其技能目录应清理");
    });
});