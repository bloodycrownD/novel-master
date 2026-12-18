/**
 * 技能存储重定位（T-SR1 / T-SR3，Step 1 — phase-skill-relocate）。
 *
 * - T-SR1：global 技能落 `/meta/skills/...`、project 技能落
 *   `/projects/{pid}/meta/skills/...`；上层（effectiveSkills / readSkillFile /
 *   项目副本覆盖）行为不变。
 * - T-SR3：`ProjectService.delete()` 后项目 workplace、项目 meta、会话 workplace
 *   三棵子树同样零 entry 残留；blob gc 后无 orphan blob。
 *
 * 统一路径模型：scope_key 退役，域归属由路径本身编码（变更点 29）。
 *
 * @module test/skills/skill-relocate
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  SqliteVfsContentRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import {  deleteAndPurge, getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

function entry(name: string, description: string): string {
    return `---\nname: ${name}\ndescription: ${description}\n---\n\n正文\n`;
}

describe("技能存储重定位（T-SR1）", () => {
    it("global 技能落 /meta/skills，不落 workplace", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const name = `g-relocate-${suffix}`;

        unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "全局") }));

        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const rows = unwrap(await entryRepo.queryByPrefix({ pathPrefix: "/meta" }));
        const row = rows.find((e) => e.path === `/meta/skills/${name}/SKILL.md`);
        assert.ok(row != null, "global 技能应落 /meta/skills");
        // workplace 域无技能残留（域归属由路径编码，不再有第二套坐标）
        const workplaceRows = unwrap(await entryRepo.queryByPrefix({ pathPrefix: "/workplace" }));
        assert.equal(
            workplaceRows.filter((e) => e.path.startsWith("/workplace/meta/skills")).length,
            0,
            "global 技能不应再落旧 workplace 域",
        );

        // 上层行为不变：清单可见且有效
        const list = outcomeValue(await skills.listSkills("global"));
        const item = list.find((s) => s.name === name);
        assert.ok(item != null && item.valid);
        const read = unwrap(await skills.readSkillFile("global", name));
        assert.match(read.content, /name: g-relocate-/);
    });

    it("project 技能落 /projects/{pid}/meta/skills，不落 workplace", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-sr1-${suffix}`));
        const name = `p-relocate-${suffix}`;

        unwrap(await skills.writeSkillFile({ domain: "project", name, content: entry(name, "项目"), projectId: project.id }));

        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const metaRows = unwrap(await entryRepo.queryByPrefix({ pathPrefix: `/projects/${project.id}/meta` }));
        assert.ok(
            metaRows.some((e) => e.path === `/projects/${project.id}/meta/skills/${name}/SKILL.md`),
            "project 技能应落项目 meta 域",
        );
        const workplaceRows = unwrap(await entryRepo.queryByPrefix({ pathPrefix: `/projects/${project.id}/workplace` }));
        assert.equal(
            workplaceRows.filter((e) => e.path.includes("/meta/skills")).length,
            0,
            "project 技能不应再落 project workplace 域",
        );

        // 上层行为不变：合并视图可见；域缺省读取项目副本优先、无副本回落 global
        const globalName = `g-fallback-${suffix}`;
        unwrap(await skills.writeSkillFile({ domain: "global", name: globalName, content: entry(globalName, "全局回落") }));
        const view = unwrap(await skills.effectiveSkills(project.id));
        assert.ok(view.find((s) => s.name === name)?.effective);
        const fallback = unwrap(await skills.readSkillFile(
            undefined,
            globalName,
            undefined,
            project.id,
        ));
        assert.equal(fallback.domain, "global");
        const projectCopy = unwrap(await skills.readSkillFile(
            undefined,
            name,
            undefined,
            project.id,
        ));
        assert.equal(projectCopy.domain, "project");
    });

    it("deleteSkill 清 meta 域 VFS 且注册表行同删", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-del2-${suffix}`));
        const name = `del-meta-${suffix}`;

        unwrap(await skills.writeSkillFile({ domain: "project", name, content: entry(name, "待删"), projectId: project.id }));
        unwrap(await skills.setDisabled({ projectId: project.id }, name, true));

        unwrap(await skills.deleteSkill({ domain: "project", projectId: project.id, name }));

        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const metaRows = unwrap(await entryRepo.queryByPrefix({ pathPrefix: `/projects/${project.id}/meta` }));
        assert.equal(
            metaRows.filter((e) => e.path.startsWith(`/projects/${project.id}/meta/skills/${name}`)).length,
            0,
            "meta 域技能 entry 应被清理",
        );
        // 负清单行同删：重建同名技能不会被意外禁用
        const rows = await ctx.conn.query<{ skill_name: string }>(
            "SELECT skill_name FROM skill_register WHERE skill_name = ?",
            [name],
        );
        assert.equal(rows.length, 0, "删除技能后注册表关闭行应清理");

        // 重建同名技能：默认生效
        unwrap(await skills.writeSkillFile({ domain: "project", name, content: entry(name, "重建"), projectId: project.id }));
        const view = unwrap(await skills.effectiveSkills(project.id));
        const rebuilt = view.find((s) => s.name === name);
        assert.ok(rebuilt != null);
        assert.notEqual(rebuilt.disabled, true, "重建技能不应被残留关闭行误伤");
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
        unwrap(await skills.writeSkillFile({ domain: "project", name: `sr3-skill-${suffix}`, content: entry(`sr3-skill-${suffix}`, "随项目删除"), projectId: project.id }));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await ctx.sessionVfs(project.id, session.id).write(`${sessionRoot}/draft.md`, "草稿");

        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        for (const root of [workplaceRoot, metaRoot, sessionRoot]) {
            const before = unwrap(await entryRepo.queryByPrefix({ pathPrefix: root }));
            assert.ok(before.length > 0, `${root} 删除前应有 entry`);
        }

        await deleteAndPurge(project.id);

        for (const root of [workplaceRoot, metaRoot, sessionRoot]) {
            const after = unwrap(await entryRepo.queryByPrefix({ pathPrefix: root }));
            assert.equal(after.length, 0, `${root} 删除后不应残留 entry`);
        }

        // delete() 事务提交后已调度过一次 GC；这里再显式跑一遍幂等的
        // 内容仓储 gc，按全库引用集（entry 头 ∪ revision 反查，与 gc 自己的口径一致）验证无 orphan blob。
        // 条目头直接引用 blob、不再每次写入都记版本，所以只看 revision 会把在用的 blob 误判成孤儿。
        unwrap(await new SqliteVfsContentRepository(new TdbcTemplate(ctx.conn)).gc());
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
