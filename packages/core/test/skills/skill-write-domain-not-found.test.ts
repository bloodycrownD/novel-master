/**
 * 写操作（writeSkillFile）双域语义契约。
 *
 * WHY 这个测试存在：skill 工具的 write 缺省 domain=project，而多数技能只存在于
 * global 域——write 语义必须是「向新目录写即新建（tools.port 既有约定）」，
 * 在 project 域新建副本、不动 global 本体。
 *
 * 历史注记：edit（含「域内未找到报错指向另一域」契约）随 skill 工具缩减为仅
 * load 退役（变更点 30 / PRD 已决「不再有动作字段」），read/write/edit 交由
 * 通用文件工具承担，`editSkillFile` 服务方法随之删除——本文件只保留 write 的
 * 双域行为锁。
 *
 * @module test/skills/skill-write-domain-not-found
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SkillsServiceFactory  } from "@novel-master/core/factory";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

function entry(name: string, description: string): string {
    return `---\nname: ${name}\ndescription: ${description}\n---\n\n正文\n`;
}

describe("写操作双域语义（writeSkillFile）", () => {
    it("write 落 project 域、技能只在 global 域：在 project 域新建副本，不动 global", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create({ conn: ctx.conn });
        const suffix = testIsolationSuffix();
        const name = `global-only-w-${suffix}`;
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));

        unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "全局技能") }));
        unwrap(await skills.writeSkillFile({ domain: "project", name, content: "覆盖", projectId: project.id }));

        // write 语义 = 向新目录写即新建（tools.port 既有约定），不是「找到生效副本改」
        const projectCopy = unwrap(await skills.readSkillFile(
            "project",
            name,
            undefined,
            project.id
        ));
        assert.equal(projectCopy.domain, "project");
        assert.equal(projectCopy.content, "覆盖");

        const global = unwrap(await skills.readSkillFile("global", name));
        assert.match(global.content, /全局技能/, "global 域本体不应被 write 波及");
    });

    it("显式传对 domain 时 write 覆盖既有技能成功（防止改坏正向路径）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create({ conn: ctx.conn });
        const name = `global-ok-${testIsolationSuffix()}`;

        unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "全局技能") }));
        unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "全局技能").replace("正文", "改写后的正文") }));

        const read = unwrap(await skills.readSkillFile("global", name));
        assert.match(read.content, /改写后的正文/);
    });
});
