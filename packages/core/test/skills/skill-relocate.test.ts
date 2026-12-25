/**
 * 技能存储重定位（T-SR1 / T-SR3，Step 1 — phase-skill-relocate）。
 *
 * - T-SR1：global 技能落 `/meta/skills/...`、project 技能落
 *   `/projects/{pid}/meta/skills/...`；上层（合并视图 / queryByLocation /
 *   项目副本覆盖）行为不变。
 * - T-SR3：`ProjectService.delete()` 后项目 workplace、项目 meta、会话 workplace
 *   三棵子树同样零 entry 残留；blob gc 后无 orphan blob。
 *
 * 统一路径模型：scope_key 退役，域归属由路径本身编码（变更点 29）。
 *
 * @module test/skills/skill-relocate
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  SqliteVfsContentRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import {  deleteAndPurge, getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { Skill } from "../../src/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "../../src/api/model/skills/skill-front-matter.js";

novelMasterTestFixture();

function entry(name: string, description: string): string {
    return `---\nname: ${name}\ndescription: ${description}\n---\n\n正文\n`;
}

function skillOf(name: string, domain: "global" | "project", projectId: string | null = null): Skill {
    const content = entry(name, domain === "global" ? "全局" : "项目");
    return new Skill(name, domain, projectId, 1, content, SkillFrontMatterParser.parse(content));
}

describe("技能存储重定位（T-SR1）", () => {
    it("global 技能落 /meta/skills，不落 workplace", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const name = `g-relocate-${suffix}`;

        unwrap(await skills.insert({ skill: skillOf(name, "global") }));

        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const rows = unwrap(await entryRepo.queryByPrefix("/meta"));
        const row = rows.find((e) => e.path === `/meta/skills/${name}/SKILL.md`);
        assert.ok(row != null, "global 技能应落 /meta/skills");
        // workplace 域无技能残留（域归属由路径编码，不再有第二套坐标）
        const workplaceRows = unwrap(await entryRepo.queryByPrefix("/workplace"));
        assert.equal(
            workplaceRows.filter((e) => e.path.startsWith("/workplace/meta/skills")).length,
            0,
            "global 技能不应再落旧 workplace 域",
        );

        // 上层行为不变：清单可见且有效
        const list = unwrap(await skills.queryByLocation({ domain: "global" }));
        const item = list.find((s) => s.name === name);
        assert.ok(item != null && item.valid);
        // insert 经 SkillText 规范化：front matter 标量带引号，断言放宽引号形态
        assert.match(item.source ?? "", /name: "?g-relocate-/);
    });

    it("project 技能落 /projects/{pid}/meta/skills，不落 workplace", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-sr1-${suffix}`));
        const name = `p-relocate-${suffix}`;

        unwrap(await skills.insert({ skill: new Skill(name, "project", project.id, 1, entry(name, "项目"), SkillFrontMatterParser.parse(entry(name, "项目"))) }));

        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const metaRows = unwrap(await entryRepo.queryByPrefix(`/projects/${project.id}/meta`));
        assert.ok(
            metaRows.some((e) => e.path === `/projects/${project.id}/meta/skills/${name}/SKILL.md`),
            "project 技能应落项目 meta 域",
        );
        const workplaceRows = unwrap(await entryRepo.queryByPrefix(`/projects/${project.id}/workplace`));
        assert.equal(
            workplaceRows.filter((e) => e.path.includes("/meta/skills")).length,
            0,
            "project 技能不应再落 project workplace 域",
        );

        // 上层行为不变：合并视图可见；项目副本优先、无副本回落 global
        const globalName = `g-fallback-${suffix}`;
        unwrap(await skills.insert({ skill: new Skill(globalName, "global", null, 1, entry(globalName, "全局回落"), SkillFrontMatterParser.parse(entry(globalName, "全局回落"))) }));
        const view = unwrap(await skills.queryValidSkillByProjectId(project.id));
        assert.ok(view.find((s) => s.name === name)?.valid);
        // 回落：globalName 只有 global 版，合并视图里域保持 global
        const fallback = view.find((s) => s.name === globalName);
        assert.ok(fallback != null);
        assert.equal(fallback.domain, "global");
        const projectCopy = view.find((s) => s.name === name);
        assert.ok(projectCopy != null);
        assert.equal(projectCopy.domain, "project");
    });

    it("deleteByParams 清 meta 域 VFS；重建同名技能默认生效", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-del2-${suffix}`));
        const name = `del-meta-${suffix}`;

        unwrap(await skills.insert({ skill: new Skill(name, "project", project.id, 1, entry(name, "待删"), SkillFrontMatterParser.parse(entry(name, "待删"))) }));

        unwrap(await skills.deleteByParams({ domain: "project", projectId: project.id, name }));

        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const metaRows = unwrap(await entryRepo.queryByPrefix(`/projects/${project.id}/meta`));
        assert.equal(
            metaRows.filter((e) => e.path.startsWith(`/projects/${project.id}/meta/skills/${name}`)).length,
            0,
            "meta 域技能 entry 应被清理",
        );
        // 重建同名技能：默认生效（启停态在 SKILL.md front matter，注册表已退役）
        unwrap(await skills.insert({ skill: new Skill(name, "project", project.id, 1, entry(name, "重建"), SkillFrontMatterParser.parse(entry(name, "重建"))) }));
        const view = unwrap(await skills.queryValidSkillByProjectId(project.id));
        const rebuilt = view.find((s) => s.name === name);
        assert.ok(rebuilt != null);
        assert.notEqual(rebuilt.disabled, true, "重建技能默认启用");
    });
});

describe("项目删除无孤儿（T-SR3）", () => {
    it("delete 后项目 workplace / 项目 meta / 会话 workplace 零 entry 残留", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-sr3-${suffix}`));
        const workplaceRoot = `/projects/${project.id}/workplace`;
        const metaRoot = `/projects/${project.id}/meta`;

        // 三域都种上内容：workplace 文件、meta 技能、session 文件
        await ctx.projectVfs(project.id).write(`${workplaceRoot}/novel.md`, "正文");
        unwrap(await skills.insert({ skill: new Skill(`sr3-skill-${suffix}`, "project", project.id, 1, entry(`sr3-skill-${suffix}`, "随项目删除"), SkillFrontMatterParser.parse(entry(`sr3-skill-${suffix}`, "随项目删除"))) }));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await ctx.sessionVfs(project.id, session.id).write(`${sessionRoot}/draft.md`, "草稿");

        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        for (const root of [workplaceRoot, metaRoot, sessionRoot]) {
            const before = unwrap(await entryRepo.queryByPrefix(root));
            assert.ok(before.length > 0, `${root} 删除前应有 entry`);
        }

        await deleteAndPurge(project.id);

        for (const root of [workplaceRoot, metaRoot, sessionRoot]) {
            const after = unwrap(await entryRepo.queryByPrefix(root));
            assert.equal(after.length, 0, `${root} 删除后不应残留 entry`);
        }

        // delete() 事务提交后已调度过一次 GC；这里再显式跑一遍幂等的
        // 内容仓储 gc，按全库引用集（entry 头 ∪ revision 反查，与 gc 自己的口径一致）验证无 orphan blob。
        // 条目头直接引用 blob、不再每次写入都记版本，所以只看 revision 会把在用的 blob 误判成孤儿。
        unwrap(await new SqliteVfsContentRepository(new TdbcTemplate(ctx.conn)).deleteUnreferenced());
        const orphanRows = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_content_blob b
    WHERE b.content_hash NOT IN (
        SELECT content_hash FROM vfs_entry WHERE content_hash IS NOT NULL
        UNION
        SELECT content_hash FROM vfs_revision WHERE content_hash IS NOT NULL )`,
        );
        assert.equal(
            Number(orphanRows[0]!.n),
            0,
            "blob gc 后不应有 orphan blob",
        );
    });
});
