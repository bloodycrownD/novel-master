/**
 * 项目复制携带技能与注册表行（T-SK6 / 设计决策 D1）。
 *
 * - 项目 copy 后：项目域技能文件随 "/" 整树复制到新项目、
 *   skill_register 行按 scope_key 一并复制（enabled 随行带）。
 * - sessions 不复制（copy 不变量保持），注册表行不串项目。
 *
 * @module test/skills/project-copy-skills
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SkillsServiceFactory  } from "@novel-master/core/factory";
import {  deleteAndPurge, getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

function entry(name: string, description: string): string {
    return `---\nname: ${name}\ndescription: ${description}\n---\n\n正文\n`;
}

describe("项目复制携带技能与负清单（T-SK6 / D1）", () => {
    it("copy 后技能与禁用行都在，且与源项目互不影响", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create({ conn: ctx.conn });
        const suffix = testIsolationSuffix();
        const source = unwrap(await ctx.projects.create(`P-${suffix}`));

        // 项目域技能（SKILL.md + 辅助文件，辅助文件直接写项目 meta 子树 vfs）
        unwrap(await skills.writeSkillFile({ domain: "project", name: "novel-helper", content: entry("novel-helper", "项目技能"), projectId: source.id }));
        await ctx.projectMetaVfs(source.id).write(
            `/projects/${source.id}/meta/skills/novel-helper/prompt.md`,
            "辅助提示词",
        );
        // 同名 global 技能被项目副本覆盖 + 一条禁用行 + 一条无关禁用行
        unwrap(await skills.writeSkillFile({ domain: "global", name: "shared-tool", content: entry("shared-tool", "全局版") }));
        unwrap(await skills.writeSkillFile({ domain: "project", name: "shared-tool", content: entry("shared-tool", "项目覆盖版"), projectId: source.id }));
        unwrap(await skills.setDisabled({ projectId: source.id }, "shared-tool", true));
        unwrap(await skills.setDisabled({ projectId: source.id }, "novel-helper", true));

        const copy = unwrap(await ctx.projects.copy(source.id));

        // 技能文件随整树复制到新项目
        const copyList = outcomeValue(await skills.listSkills({ projectId: copy.id }));
        const helper = copyList.find((s) => s.name === "novel-helper");
        assert.ok(helper != null, "项目技能应随复制携带");
        assert.equal(helper.valid, true);
        assert.deepEqual(helper.files, ["SKILL.md", "prompt.md"]);
        const copiedPrompt = unwrap(await skills.readSkillFile(
            "project",
            "novel-helper",
            "prompt.md",
            copy.id,
        ));
        assert.equal(copiedPrompt.content, "辅助提示词");

        // 负清单行按 scope_key 复制：新项目里同名禁用行生效
        const copyView = unwrap(await skills.effectiveSkills(copy.id));
        assert.equal(copyView.find((s) => s.name === "novel-helper")?.disabled, true);
        assert.equal(copyView.find((s) => s.name === "shared-tool")?.domain, "project");

        // 副本禁用行独立于源：副本里关掉，源不受影响
        unwrap(await skills.setDisabled({ projectId: copy.id }, "novel-helper", false));
        const sourceView = unwrap(await skills.effectiveSkills(source.id));
        assert.equal(
            sourceView.find((s) => s.name === "novel-helper")?.disabled,
            true,
            "源项目禁用行不应被副本操作改动",
        );
        const copyViewAfter = unwrap(await skills.effectiveSkills(copy.id));
        assert.equal(
            copyViewAfter.find((s) => s.name === "novel-helper")?.disabled,
            false,
        );
    });

    it("copy 不携带 sessions，负清单行不串项目", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create({ conn: ctx.conn });
        const suffix = testIsolationSuffix();
        const source = unwrap(await ctx.projects.create(`P-ns-${suffix}`));
        unwrap(await ctx.sessions.create(source.id, "源会话"));
        unwrap(await skills.writeSkillFile({ domain: "project", name: "solo-skill", content: entry("solo-skill", "只有源项目有"), projectId: source.id }));

        const copy = unwrap(await ctx.projects.copy(source.id));

        // sessions 不复制（既有不变式）：新项目无会话
        const copySessions = unwrap(await ctx.sessions.listByProject(copy.id));
        assert.equal(copySessions.length, 0);

        // 技能在新项目、原项目也还在；其他项目（新建第三个项目）不串
        const copyList = outcomeValue(await skills.listSkills({ projectId: copy.id }));
        assert.ok(copyList.some((s) => s.name === "solo-skill"));
        const sourceList = outcomeValue(await skills.listSkills({ projectId: source.id }));
        assert.ok(sourceList.some((s) => s.name === "solo-skill"));

        const third = unwrap(await ctx.projects.create(`P3-${suffix}`));
        const thirdView = unwrap(await skills.effectiveSkills(third.id));
        assert.equal(
            thirdView.find((s) => s.name === "solo-skill"),
            undefined,
            "项目域技能不应出现在无关项目的合并视图",
        );
    });

    it("delete 项目后负清单行一并清理", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create({ conn: ctx.conn });
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-del-${suffix}`));
        unwrap(await skills.writeSkillFile({ domain: "project", name: "doomed-skill", content: entry("doomed-skill", "随项目删除"), projectId: project.id }));
        unwrap(await skills.setDisabled({ projectId: project.id }, "doomed-skill", true));

        await deleteAndPurge(project.id);

        const rows = await ctx.conn.query<{ scope_key: string }>(
            "SELECT scope_key FROM skill_register WHERE scope_key = ?",
            [`project:${project.id}`],
        );
        assert.equal(rows.length, 0, "项目删除后其注册表行应清理");
    });
});
