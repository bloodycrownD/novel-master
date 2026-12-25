import assert from "node:assert";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  BUILTIN_SKILL_NAMES  } from "../../src/api/model/skills/skill-constants.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("skill 空态", () => {
    it("全新库零技能时合并视图只含内置技能而非抛错", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const project = unwrap(await ctx.projects.create(`P-empty-${testIsolationSuffix()}`));

        // bootstrap 会幂等种入内置 agent-config（seed-builtin-skills），
        // 「空态」指除内置外无用户技能。
        const globalList = unwrap(await skills.queryByLocation({ domain: "global" }));
        assert.deepEqual(
            globalList.map((s) => s.name).filter((n) => !BUILTIN_SKILL_NAMES.has(n)),
            [],
        );

        const projectList = unwrap(await skills.queryByLocation({ domain: "project", projectId: project.id }));
        assert.deepEqual(projectList, []);

        const view = unwrap(await skills.queryValidSkillByProjectId(project.id));
        // 未禁用时内置技能计入生效列表（索引可见属预期）；断言仅含内置。
        assert.deepEqual(
            view.filter((s) => !BUILTIN_SKILL_NAMES.has(s.name)).map((s) => s.name),
            [],
        );
    });
});
