/**
 * SkillService 集成测试（T-SK5）。
 *
 * 覆盖：listSkills 清单与有效性、read 生效副本解析、`..` 路径拒绝、
 * write 缺域报错、SKILL_NAME_PATTERN 校验、edit 局部改、setDisabled /
 * effectiveSkills、deleteSkill 清理负清单。
 *
 * @module test/skills/skills.service
 */

import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  AppErrorOps  } from "../../src/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SkillsServiceFactory  } from "@novel-master/core/skills";
import {  AGENT_CONFIG_SKILL_MD  } from "../../src/bootstrap/skills/seed-builtin-skills.js";
import {  SqliteVfsContentStore  } from "../../src/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";

import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  tCore  } from "../helpers/core-i18n.js";

novelMasterTestFixture();

const VALID_SKILL_MD = `---
name: demo-skill
description: 演示技能
---

# 演示技能正文
`;

function entry(name: string, description: string): string {
    return `---\nname: ${name}\ndescription: ${description}\n---\n\n正文\n`;
}

describe("SkillService（T-SK5）", () => {
    it("write 新建技能（缺省 SKILL.md）后 listSkills 可见且有效", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        // 目录名与 frontmatter name 必须一致（§3.4，Step 9 起 name≠目录名判 invalid）。
        const name = `demo-skill-${testIsolationSuffix()}`;

        unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "演示技能") }));

        const list = outcomeValue(await skills.listSkills("global"));
        const item = list.find((s) => s.name === name);
        assert.ok(item != null, "新建技能应出现在全局清单");
        assert.equal(item.valid, true);
        assert.equal(item.description, "演示技能");
        assert.deepEqual(item.files, ["SKILL.md"]);
    });

    it("write 对已存在文件：缺省 last-write-wins，版本比对已从底层移除", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const name = `ovw-${testIsolationSuffix()}`;

        unwrap(await skills.writeSkillFile({ domain: "global", name, content: VALID_SKILL_MD }));
        const read = unwrap(await skills.readSkillFile("global", name));

        // 不带版本（skill 工具的 LLM 路径）：直接覆盖成功，不再要求先 read 拿版本
        const blind = unwrap(await skills.writeSkillFile({ domain: "global", name, content: "# 盲写" }));
        assert.ok(blind.version > read.version, "盲写覆盖后版本应递增");

        // 多轮覆盖：每轮版本递增，无 CONFLICT
        const again = unwrap(await skills.writeSkillFile({ domain: "global", name, content: "# 再写" }));
        assert.ok(again.version > blind.version, "二次覆盖版本应递增");

        const fresh = unwrap(await skills.readSkillFile("global", name));
        assert.equal(fresh.content, "# 再写");
    });

    it("T-S10 listSkills 中途 abort：返回 Outcome.cancelled 而非半份清单", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();
        for (const name of [`abort-a-${suffix}`, `abort-b-${suffix}`, `abort-c-${suffix}`]) {
            unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "中止用例") }));
        }
        let calls = 0;
        const outcome = await skills.listSkills("global", {
            checkpoint: () => (++calls >= 2 ? { kind: "cancelled", reason: "user-stop" } : null),
        });
        assert.deepEqual(outcome, { kind: "cancelled", reason: "user-stop" }, "中途 abort 必须返回 Outcome.cancelled 而非半份清单");
        assert.ok(calls >= 2, "检查点必须在每个技能边界真实触发");
    });

    it("listSkills：front matter 坏 / 缺 SKILL.md 的技能标无效", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();

        unwrap(await skills.writeSkillFile({ domain: "global", name: `bad-fm-${suffix}`, content: "没有 front matter 的正文" }));
        // 只有辅助文件、没有 SKILL.md 的技能目录（技能落 meta 域）
        await ctx.globalMetaVfs().write(
            `/meta/skills/no-entry-${suffix}/notes.md`,
            "辅助文件",
        );

        const list = outcomeValue(await skills.listSkills("global"));
        const badFm = list.find((s) => s.name === `bad-fm-${suffix}`);
        assert.ok(badFm != null);
        assert.equal(badFm.valid, false);
        assert.ok(badFm.invalidReason != null);

        const noEntry = list.find((s) => s.name === `no-entry-${suffix}`);
        assert.ok(noEntry != null);
        assert.equal(noEntry.valid, false);
        assert.deepEqual(noEntry.files, ["notes.md"]);
    });

    it("write 缺域报错（MISSING_DOMAIN）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);

        await rejectsErr(
            () =>
                skills.writeSkillFile({ name: `no-domain-${testIsolationSuffix()}`, content: VALID_SKILL_MD }),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_MISSING_DOMAIN"),
        );
    });

    it("read/write 的 `..` 路径拒绝且不得逃逸技能目录", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const name = `path-guard-${testIsolationSuffix()}`;
        unwrap(await skills.writeSkillFile({ domain: "global", name, content: VALID_SKILL_MD }));

        // read：显式 .. 段
        await rejectsErr(
            () => skills.readSkillFile("global", name, "../other/SKILL.md"),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_INVALID_PATH"),
        );
        // write：`..` 会被 PathNormalizer.normalize 静默消化成回溯，必须在这里拦截
        await rejectsErr(
            () =>
                skills.writeSkillFile({ domain: "global", name, path: "notes/../../victim.md", content: "逃逸内容" }),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_INVALID_PATH"),
        );
        // 隔壁技能目录未被写脏（VFS 读口已改返回 Result，NOT_FOUND 走 Err 通道）
        const victim = await ctx.globalMetaVfs().read("/meta/skills/victim.md");
        assert.ok(!victim.ok, "逃逸路径读口应走 Err 通道");
        if (!victim.ok) assert.ok(AppErrorOps.is(victim.error, "VFS_NOT_FOUND"));
    });

    it("write 新建技能名须过 SKILL_NAME_PATTERN 校验", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);

        for (const bad of [".hidden", "has space", "a/b", "SKILL.md"]) {
            await rejectsErr(
                () => skills.writeSkillFile({ domain: "global", name: bad, content: VALID_SKILL_MD }),
                (error: unknown) =>
                    AppErrorOps.is(error, "SKILL_INVALID_NAME"),
                `技能名 ${bad} 应被拒绝`,
            );
        }
    });

    it("read 域缺省按生效副本解析：同名项目副本优先，显式域读原件", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const name = `dual-${suffix}`;

        unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "全局版") }));
        unwrap(await skills.writeSkillFile({ domain: "project", name, content: entry(name, "项目版"), projectId: project.id }));

        // 域缺省：项目副本优先
        const effective = unwrap(await skills.readSkillFile(
            undefined,
            name,
            undefined,
            project.id,
        ));
        assert.equal(effective.domain, "project");
        assert.match(effective.content, /项目版/);

        // 显式 global：读全局原件
        const globalCopy = unwrap(await skills.readSkillFile("global", name));
        assert.equal(globalCopy.domain, "global");
        assert.match(globalCopy.content, /全局版/);

        // 项目无同名副本时回落 global
        const other = unwrap(await ctx.projects.create(`P2-${suffix}`));
        const fallback = unwrap(await skills.readSkillFile(
            undefined,
            name,
            undefined,
            other.id,
        ));
        assert.equal(fallback.domain, "global");

        // 显式 project 但该项目没有副本：不回落 global，报「在 project 域不存在」并提示去 global 读
        const wrongDomain = await skills.readSkillFile("project", name, undefined, other.id);
        assert.ok(!wrongDomain.ok, "显式域读不到应返回失败，不回落另一域");
        const wrong = wrongDomain.error as unknown as { key: string; messageKey?: string; messageParams?: Record<string, unknown> };
        assert.equal(wrong.key, "SKILL_NOT_FOUND");
        assert.equal(wrong.messageKey, "error.skill.not_found_in_domain");
        assert.deepEqual(wrong.messageParams, { name, domain: "project", path: "SKILL.md", hint: { key: "error.skill.not_found_in_domain_hint.read_other_domain", params: { other_domain: "global" } } });

        // 两边都没有：提示另一域也没有
        const neither = await skills.readSkillFile("project", `missing-${suffix}`, undefined, other.id);
        assert.ok(!neither.ok);
        assert.equal((neither.error as unknown as { messageParams?: { hint: { key: string } } }).messageParams?.hint.key, "error.skill.not_found_in_domain_hint.read_neither_domain");

        // 不存在：NOT_FOUND
        await rejectsErr(
            () =>
                skills.readSkillFile(undefined, `missing-${suffix}`, undefined, project.id),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_NOT_FOUND"),
        );
    });

    it("editSkillFile 局部修改（normalize-for-match 语义）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const name = `demo-skill-${testIsolationSuffix()}`;
        unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "演示技能") }));

        // editSkillFile 端口随 skill 工具的 edit 动作退役（变更点 30）：管理页与
        // 智能体的局部修改改走通用文件工具（edit 工具），normalize-for-match
        // 语义的载体回归由 VFS edit 工具链测试承载。
        const replaced = unwrap(await ctx.globalMetaVfs().replace(`/meta/skills/${name}/SKILL.md`, "正文", "改过的正文"));
        assert.equal(replaced.replacements, 1);

        const read = unwrap(await skills.readSkillFile("global", name));
        assert.match(read.content, /改过的正文/);
        assert.doesNotMatch(read.content, /演示技能正文/);
        // front matter 未动，技能仍有效
        const item = (outcomeValue(await skills.listSkills("global"))).find(
            (s) => s.name === name,
        );
        assert.ok(item != null && item.valid);
    });

    it("setDisabled + effectiveSkills：落行/删行与合并视图联动", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));

        unwrap(await skills.writeSkillFile({ domain: "global", name: "g-skill", content: entry("g-skill", "全局技能") }));
        unwrap(await skills.writeSkillFile({ domain: "project", name: "p-skill", content: entry("p-skill", "项目技能"), projectId: project.id }));

        let view = unwrap(await skills.effectiveSkills(project.id));
        const gSkill = view.find((s) => s.name === "g-skill");
        const pSkill = view.find((s) => s.name === "p-skill");
        assert.ok(gSkill != null && pSkill != null);
        assert.equal(gSkill.effective, true);
        assert.equal(pSkill.effective, true);
        assert.equal(pSkill.domain, "project");

        unwrap(await skills.setDisabled(project.id, "g-skill", true));
        view = unwrap(await skills.effectiveSkills(project.id));
        const disabledOne = view.find((s) => s.name === "g-skill");
        assert.ok(disabledOne != null);
        assert.equal(disabledOne.disabled, true);
        assert.equal(disabledOne.effective, false);

        unwrap(await skills.setDisabled(project.id, "g-skill", false));
        view = unwrap(await skills.effectiveSkills(project.id));
        assert.equal(view.find((s) => s.name === "g-skill")?.effective, true);
    });


    it("deleteSkill project 域：清目录且只清本项目负清单行", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();
        const p1 = unwrap(await ctx.projects.create(`P1-${suffix}`));
        const p2 = unwrap(await ctx.projects.create(`P2-${suffix}`));

        unwrap(await skills.writeSkillFile({ domain: "project", name: "del-skill", content: entry("del-skill", "待删"), projectId: p1.id }));
        // 同名技能种在另一个项目（负清单行也落一份），删除 p1 不应影响它
        unwrap(await skills.writeSkillFile({ domain: "project", name: "del-skill", content: entry("del-skill", "另一个项目的同名技能"), projectId: p2.id }));
        unwrap(await skills.setDisabled(p1.id, "del-skill", true));
        unwrap(await skills.setDisabled(p2.id, "del-skill", true));

        unwrap(await skills.deleteSkill({ domain: "project", projectId: p1.id, name: "del-skill" }));

        const p1List = outcomeValue(await skills.listSkills({ projectId: p1.id }));
        assert.equal(p1List.find((s) => s.name === "del-skill"), undefined);

        // p1 的负清单行被清理；p2 的技能与负清单行原样保留
        const p1View = unwrap(await skills.effectiveSkills(p1.id));
        assert.equal(p1View.find((s) => s.name === "del-skill"), undefined);
        const p2View = unwrap(await skills.effectiveSkills(p2.id));
        const p2Item = p2View.find((s) => s.name === "del-skill");
        assert.ok(p2Item != null);
        assert.equal(p2Item.disabled, true);

        // 删除后原目录不可读
        await rejectsErr(
            () => skills.readSkillFile("project", "del-skill", undefined, p1.id),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_NOT_FOUND"),
        );
    });

    /**
   * L1-1 / core1-C-2（OQ3 乙案）blob 口径牙齿：技能整目录删除跑完后，
   * **被删掉的独有内容**不得留下 `ref_count <= 0` 的 blob 行。
   *
   * 机理同 zip/角色卡两条链（见 `vfs-tree-copy.ts` `sweepRevisionsUnderScope` 的
   * @remarks）：CS-06/CS-07 的守卫触发器让 sweep 后旧 blob 计数落 0、行留着，
   * `vfs_entry` 零触发器补不了这一步 ⇒ 残留只能靠 `DeferredBlobGc.run` 收，而
   * 本链（`skills.service.ts` deleteSkill）**从不调**它。**红了就是该升方案甲**。
   *
   * description 带 isolation suffix ⇒ SKILL.md 正文本次唯一，不被别处共享，
   * 残留若有必是本链自己留下的。
   */
    it("deleteSkill 后无 ref_count<=0 的 blob 残留行", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();
        const p = unwrap(await ctx.projects.create(`P-delgc-${suffix}`));
        const name = `del-gc-skill`;

        const skillMd = entry(name, `待删-gc-${suffix}`);
        unwrap(await skills.writeSkillFile({ domain: "project", name, content: skillMd, projectId: p.id }));
        const skillHash = await new SqliteVfsContentStore(ctx.conn).put(skillMd);

        unwrap(await skills.deleteSkill({ domain: "project", projectId: p.id, name }));

        const residue = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_content_blob
    WHERE content_hash = ? AND ref_count <= 0`,
            [skillHash],
        );
        assert.equal(
            Number(residue[0]!.n),
            0,
            "deleteSkill 后不应残留 ref_count<=0 的 blob 行（本链不调 DeferredBlobGc.run）",
        );
    });

    it("deleteSkill global 域：清所有项目的同名负清单行", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();
        const p1 = unwrap(await ctx.projects.create(`PG1-${suffix}`));
        const p2 = unwrap(await ctx.projects.create(`PG2-${suffix}`));

        unwrap(await skills.writeSkillFile({ domain: "global", name: "g-del", content: entry("g-del", "全局待删") }));
        unwrap(await skills.setDisabled(p1.id, "g-del", true));
        unwrap(await skills.setDisabled(p2.id, "g-del", true));

        unwrap(await skills.deleteSkill({ domain: "global", name: "g-del" }));

        // 直接查表确认负清单行全清（listDisabledNames 无公开 service 入口）
        const rows = await ctx.conn.query<{ scope_key: string }>(
            "SELECT scope_key FROM skill_disabled_rule WHERE skill_name = 'g-del'",
        );
        assert.equal(rows.length, 0, "global 技能删除后所有项目的负清单行都应清理");

        const globalList = outcomeValue(await skills.listSkills("global"));
        assert.equal(globalList.find((s) => s.name === "g-del"), undefined);
    });

    it("project 域操作缺 projectId 报错", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);

        await rejectsErr(
            () =>
                skills.writeSkillFile({ domain: "project", name: "no-pid", content: VALID_SKILL_MD }),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_MISSING_PROJECT_ID"),
        );
    });

    it("deleteSkill global 域内置名不再拦（§3.4 拆门）：删除成功且清单消失（T-AS2）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);

        // 测试库经 bootstrap 种入，global 域 agent-config 目录存在。
        // 内置名不可删门已拆（§3.4 拍板 / 变更点 29）：任何通道删除都不拦，
        // 缺失由 seed 快路径「agent-config 目录缺失时补种」在下次启动兜回
        // （变更点 32，T-AG2 锁补种）。
        unwrap(await skills.deleteSkill({ domain: "global", name: "agent-config" }));
        const item = (outcomeValue(await skills.listSkills("global"))).find(
            (s) => s.name === "agent-config",
        );
        assert.equal(item, undefined, "内置技能删除后不应再出现在清单");

        // 重种恢复（builtinSeed 豁免新建门）：同文件后续用例（writeSkillFile
        // 内置保留名、updateSkillInfo ④⑤⑨ 等）依赖 agent-config 目录存在，
        // 避免用例间顺序耦合（同 T-AS6 末尾的恢复先例）。
        unwrap(await skills.writeSkillFile({ domain: "global", name: "agent-config", content: AGENT_CONFIG_SKILL_MD, builtinSeed: true }));
    });

    it("deleteSkill project 域历史同名副本可正常删（T-AS2）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-AC-${suffix}`));

        // 升级前建的 project 域同名副本：writeSkillFile 的新建拦截会挡住正常通道，
        // 存量数据只能经 VFS 直写落盘（模拟）
        await ctx
            .projectMetaVfs(project.id)
            .write(`/projects/${project.id}/meta/skills/agent-config/SKILL.md`, entry("agent-config", "项目域历史副本"));

        unwrap(await skills.deleteSkill({
            domain: "project",
            projectId: project.id,
            name: "agent-config",
        }));

        const list = outcomeValue(await skills.listSkills({ projectId: project.id }));
        assert.equal(
            list.find((s) => s.name === "agent-config"),
            undefined,
            "project 域同名副本应可正常删除",
        );
    });

    it("writeSkillFile 内置保留名：目录已存在编辑放行，目录不存在新建拒绝（T-AS6）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-ACR-${suffix}`));

        // global 域目录已存在（bootstrap 种入）：编辑放行。writeSkillFile
        // 无版本校验，固定 last-write-wins：写入内容直接覆盖现有文件。
        // 先把内置本体重置为官方文案（前序用例可能盖过），保证下方 replace 锚点自足。
        unwrap(await skills.writeSkillFile({ domain: "global", name: "agent-config", content: AGENT_CONFIG_SKILL_MD, builtinSeed: true }));
        // 这里用辅助文件覆盖放行路径
        unwrap(await skills.writeSkillFile({ domain: "global", name: "agent-config", path: "notes.md", content: "内置技能的辅助文件" }));
        const note = unwrap(await skills.readSkillFile("global", "agent-config", "notes.md"));
        assert.equal(note.content, "内置技能的辅助文件");

        // 内置本体编辑放行：editSkillFile 端口已随工具缩减退役（变更点 30），
        // 编辑语义由通用文件工具承载——直接 replace 验证放行路径。
        const edit = unwrap(await ctx.globalMetaVfs().replace("/meta/skills/agent-config/SKILL.md", "智能体定义管理指南", "用户改过的指南"));
        assert.equal(edit.replacements, 1, "内置本体编辑应放行");

        // project 域目录不存在 = 新建，拒绝（中文 message）
        await rejectsErr(
            () =>
                skills.writeSkillFile({ domain: "project", name: "agent-config", content: VALID_SKILL_MD, projectId: project.id }),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_BUILTIN_NAME_RESERVED") &&
                renderError(error).includes("「agent-config」为内置技能保留名，不能用于新建"),
        );

        // global 域模拟 seed 缺失：物理清掉内置目录后，新建同样拒绝
        await ctx
            .globalMetaVfs()
            .hardDelete("/meta/skills/agent-config", { recursive: true });
        await rejectsErr(
            () =>
                skills.writeSkillFile({ domain: "global", name: "agent-config", content: VALID_SKILL_MD }),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_BUILTIN_NAME_RESERVED"),
        );

        // 恢复内置目录（builtinSeed 豁免重种）：同文件后续用例
        //（updateSkillInfo ④⑤⑨ 等）依赖 agent-config 目录存在，
        // 避免用例间顺序耦合。
        unwrap(await skills.writeSkillFile({ domain: "global", name: "agent-config", content: AGENT_CONFIG_SKILL_MD, builtinSeed: true }));
    });

    it("assertSkillNameNotReservedForCreate：ZIP 新建通道的保留名门（D-1）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = SkillsServiceFactory.create(ctx.conn);
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-D1-${suffix}`));

        // 非名单名：任意域直接放行（不抛）
        unwrap(await skills.assertSkillNameNotReservedForCreate(
            "project",
            `plain-${suffix}`,
            project.id,
        ));
        unwrap(await skills.assertSkillNameNotReservedForCreate("global", `plain-${suffix}`));

        // 名单内 + project 域目录不存在（= 新建，ZIP 导入场景）拒绝，中文 message
        await rejectsErr(
            () =>
                skills.assertSkillNameNotReservedForCreate(
                    "project",
                    "agent-config",
                    project.id,
                ),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_BUILTIN_NAME_RESERVED") &&
                renderError(error).includes("「agent-config」为内置技能保留名，不能用于新建"),
        );

        // project 域缺 projectId：与 writeSkillFile 的 vfsForDomain 校验同源拒绝
        await rejectsErr(
            () => skills.assertSkillNameNotReservedForCreate("project", "agent-config"),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_MISSING_PROJECT_ID"),
        );

        // builtinSeed 豁免仍仅 seed 通道有效：新入口无豁免参数（同一目录不存在
        // 场景恒拒绝）；writeSkillFile 带 builtinSeed 写入后目录已存在，新入口
        // 转为放行（编辑语义）。用例自建目录，不依赖其他用例的 global 域残留。
        unwrap(await skills.writeSkillFile({ domain: "project", name: "agent-config", content: VALID_SKILL_MD, projectId: project.id, builtinSeed: true }));
        unwrap(await skills.assertSkillNameNotReservedForCreate(
            "project",
            "agent-config",
            project.id,
        ));
    });

    describe("updateSkillInfo（T-S2 / T-S3）", () => {
        it("① 正常改名：目录迁移 + front matter name 同步 + $新名可解析（T-S3 revision 跟随）", async () => {
            const ctx = getNovelMasterTestContext();
            const skills = SkillsServiceFactory.create(ctx.conn);
            const suffix = testIsolationSuffix();
            const oldName = `ren-old-${suffix}`;
            const newName = `ren-new-${suffix}`;

            unwrap(await skills.writeSkillFile({ domain: "global", name: oldName, content: entry(oldName, "改名前描述") }));
            const before = unwrap(await skills.readSkillFile("global", oldName));

            unwrap(await skills.updateSkillInfo(
                { domain: "global", name: oldName },
                { newName },
            ));

            // 旧路径不可读，新路径可读且 front matter name 同步
            await rejectsErr(
                () => skills.readSkillFile("global", oldName),
                (error: unknown) =>
                    AppErrorOps.is(error, "SKILL_NOT_FOUND"),
            );
            const after = unwrap(await skills.readSkillFile("global", newName));
            assert.match(after.content, /name: "ren-new-[^"]*"/);
      // T-S3：同 entry 的 version 连续（renamePrefix 不重置，front matter
      // 重写 bump 一次）
      assert.ok(
        after.version > before.version,
        "改名后新路径 version 应高于改名前（revision 历史跟随）",
      );

      // 清单在新名下仍有效；$新名 进入合并视图
      const list = outcomeValue(await skills.listSkills("global"));
      const item = list.find((s) => s.name === newName);
      assert.ok(item != null && item.valid, "新名应出现在清单且有效");
      assert.equal(
        list.find((s) => s.name === oldName),
        undefined,
        "旧名不应再出现在清单",
      );
      const project = unwrap(await ctx.projects.create(`P-REN-${suffix}`));
      const view = unwrap(await skills.effectiveSkills(project.id));
      assert.ok(
        view.find((s) => s.name === newName) != null,
        "$新名应可解析（合并视图）",
      );
    });

    it("② 启停状态保留：改名前禁用，负清单行跟随新名", async () => {
      const ctx = getNovelMasterTestContext();
      const skills = SkillsServiceFactory.create(ctx.conn);
      const suffix = testIsolationSuffix();
      const project = unwrap(await ctx.projects.create(`P-DIS-${suffix}`));
      const oldName = `dis-old-${suffix}`;
      const newName = `dis-new-${suffix}`;

      unwrap(await skills.writeSkillFile({ domain: "global", name: oldName, content: entry(oldName, "禁用迁移") }));
      unwrap(await skills.setDisabled(project.id, oldName, true));

      unwrap(await skills.updateSkillInfo(
        { domain: "global", name: oldName },
        { newName },
      ));

      // 直查负清单表：行已迁移为新名（deleteSkill 用例的先例口径）
      const rows = await ctx.conn.query<{ skill_name: string }>(
        "SELECT skill_name FROM skill_disabled_rule WHERE skill_name = ?",
        [newName],
      );
      assert.equal(rows.length, 1, "负清单行应已迁移到新名");
      const oldRows = await ctx.conn.query<{ skill_name: string }>(
        "SELECT skill_name FROM skill_disabled_rule WHERE skill_name = ?",
        [oldName],
      );
      assert.equal(oldRows.length, 0, "旧名负清单行不应残留");

      // 合并视图：新名处于禁用态
      const view = unwrap(await skills.effectiveSkills(project.id));
      const moved = view.find((s) => s.name === newName);
      assert.ok(moved != null);
      assert.equal(moved.disabled, true, "改名后禁用状态应保留");
    });

    it("③ 域内查重撞名：SKILL_ALREADY_EXISTS（错误码还原不丢）", async () => {
      const ctx = getNovelMasterTestContext();
      const skills = SkillsServiceFactory.create(ctx.conn);
      const suffix = testIsolationSuffix();
      const victim = `dup-${suffix}`;

      unwrap(await skills.writeSkillFile({ domain: "global", name: victim, content: entry(victim, "占位技能") }));
      unwrap(await skills.writeSkillFile({ domain: "global", name: `src-${suffix}`, content: entry(`src-${suffix}`, "改名源") }));

      // 撞名拒绝；域内查重在事务内重查（事务内仍走 throw 回滚），事务边界解包还原错误码沿 Err 返回
      const failed = await skills.updateSkillInfo(
        { domain: "global", name: `src-${suffix}` },
        { newName: victim },
      );
      assert.ok(!failed.ok, "撞名应返回 Err");
      assert.ok(
        AppErrorOps.is(failed.error, "SKILL_ALREADY_EXISTS") &&
        renderError(failed.error).includes("已存在同名技能"),
      );
      // 拒绝后源技能原样（未半迁移）
      const list = outcomeValue(await skills.listSkills("global"));
      assert.ok(list.find((s) => s.name === `src-${suffix}`) != null);
      assert.ok(list.find((s) => s.name === victim) != null);
    });

    it("④ global 域内置技能改名拒：BUILTIN_SKILL_RENAME（中文文案）", async () => {
      const ctx = getNovelMasterTestContext();
      const skills = SkillsServiceFactory.create(ctx.conn);

      await rejectsErr(
        () =>
          skills.updateSkillInfo(
            { domain: "global", name: "agent-config" },
            { newName: `agent-renamed-${testIsolationSuffix()}` },
          ),
        (error: unknown) =>
          AppErrorOps.is(error, "SKILL_BUILTIN_RENAME") &&
          renderError(error).includes("内置技能不支持重命名：agent-config"),
      );

      // 拒绝后内置技能目录原样
      const item = (outcomeValue(await skills.listSkills("global"))).find(
        (s) => s.name === "agent-config",
      );
      assert.ok(item != null, "内置技能目录应仍在");
    });

    it("⑤ 目标名撞内置保留名拒：BUILTIN_SKILL_NAME_RESERVED", async () => {
      const ctx = getNovelMasterTestContext();
      const skills = SkillsServiceFactory.create(ctx.conn);
      const suffix = testIsolationSuffix();
      const src = `to-builtin-${suffix}`;

      unwrap(await skills.writeSkillFile({ domain: "global", name: src, content: entry(src, "想改成内置名") }));

      // 目标名 agent-config 在 global 域目录已存在（本体），先过保留名门
      //（目录存在放行）再被域内查重拦下（事务内 throw 回滚、事务外沿 Err 返回）；
      // project 域目录不存在则直接被保留名门拒（Result.err）——两条通道都要验证
      const failed = await skills.updateSkillInfo(
        { domain: "global", name: src },
        { newName: "agent-config" },
      );
      assert.ok(!failed.ok, "撞内置保留名应返回 Err");
      assert.ok(
        AppErrorOps.is(failed.error, "SKILL_BUILTIN_NAME_RESERVED") ||
        AppErrorOps.is(failed.error, "SKILL_ALREADY_EXISTS"),
      );

      const project = unwrap(await ctx.projects.create(`P-TB-${suffix}`));
      await rejectsErr(
        () =>
          skills.updateSkillInfo(
            { domain: "project", projectId: project.id, name: src },
            { newName: "agent-config" },
          ),
        (error: unknown) =>
          // 保留名门先于源目录存在性检查：project 域目标目录不存在
          //（= 新建语义）直接拒，不会走到 NOT_FOUND
          AppErrorOps.is(error, "SKILL_BUILTIN_NAME_RESERVED"),
      );

      // project 域真实存在的技能改名为内置名：目录不存在 → 保留名门拒
      unwrap(await skills.writeSkillFile({ domain: "project", name: src, content: entry(src, "项目域源"), projectId: project.id }));
      await rejectsErr(
        () =>
          skills.updateSkillInfo(
            { domain: "project", projectId: project.id, name: src },
            { newName: "agent-config" },
          ),
        (error: unknown) =>
          AppErrorOps.is(error, "SKILL_BUILTIN_NAME_RESERVED"),
      );
    });

    it("⑥ global 域改名：负清单全 scope 迁移（镜像 deleteSkill 连带口径）", async () => {
      const ctx = getNovelMasterTestContext();
      const skills = SkillsServiceFactory.create(ctx.conn);
      const suffix = testIsolationSuffix();
      const p1 = unwrap(await ctx.projects.create(`PG1-${suffix}`));
      const p2 = unwrap(await ctx.projects.create(`PG2-${suffix}`));
      const oldName = `gs-old-${suffix}`;
      const newName = `gs-new-${suffix}`;

      unwrap(await skills.writeSkillFile({ domain: "global", name: oldName, content: entry(oldName, "全局迁移") }));
      unwrap(await skills.setDisabled(p1.id, oldName, true));
      unwrap(await skills.setDisabled(p2.id, oldName, true));

      unwrap(await skills.updateSkillInfo(
        { domain: "global", name: oldName },
        { newName },
      ));

      // 两个项目的负清单行全部迁移到新名
      const rows = await ctx.conn.query<{ scope_key: string }>(
        "SELECT scope_key FROM skill_disabled_rule WHERE skill_name = ?",
        [newName],
      );
      assert.equal(rows.length, 2, "全 scope 负清单行都应迁移到新名");
      const oldRows = await ctx.conn.query<{ scope_key: string }>(
        "SELECT scope_key FROM skill_disabled_rule WHERE skill_name = ?",
        [oldName],
      );
      assert.equal(oldRows.length, 0, "旧名行不应残留");
    });

    it("⑦ invalid 技能改名：目录与负清单迁移、front matter 不动（仍 invalid）", async () => {
      const ctx = getNovelMasterTestContext();
      const skills = SkillsServiceFactory.create(ctx.conn);
      const suffix = testIsolationSuffix();
      const project = unwrap(await ctx.projects.create(`P-INV-${suffix}`));
      const oldName = `inv-old-${suffix}`;
      const newName = `inv-new-${suffix}`;

      // 无 front matter 的 SKILL.md = invalid（front matter 不可解析）
      unwrap(await skills.writeSkillFile({ domain: "global", name: oldName, content: "没有 front matter 的正文\n" }));
      unwrap(await skills.setDisabled(project.id, oldName, true));

      unwrap(await skills.updateSkillInfo(
        { domain: "global", name: oldName },
        { newName, description: "顺手提交的描述" },
      ));

      // 目录迁移了，但正文原样（未被补块/改写），仍 invalid
      const read = unwrap(await skills.readSkillFile("global", newName));
      assert.equal(read.content, "没有 front matter 的正文\n");
      const item = (outcomeValue(await skills.listSkills("global"))).find(
        (s) => s.name === newName,
      );
      assert.ok(item != null && item.valid === false, "invalid 技能改名后应仍 invalid");
      // 负清单行已迁移
      const rows = await ctx.conn.query<{ skill_name: string }>(
        "SELECT skill_name FROM skill_disabled_rule WHERE skill_name = ?",
        [newName],
      );
      assert.equal(rows.length, 1);
    });

    it("⑧ 仅改描述：无目录迁移、description 更新、revision 递增", async () => {
      const ctx = getNovelMasterTestContext();
      const skills = SkillsServiceFactory.create(ctx.conn);
      const suffix = testIsolationSuffix();
      const name = `desc-only-${suffix}`;

      unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "旧描述") }));
      const before = unwrap(await skills.readSkillFile("global", name));

      unwrap(await skills.updateSkillInfo(
        { domain: "global", name },
        { description: "仅改描述的新文案" },
      ));

      const after = unwrap(await skills.readSkillFile("global", name));
      assert.equal(after.name, name, "目录不应迁移");
      assert.ok(after.version > before.version, "改描述应 bump version（revision 记录）");
      const item = (outcomeValue(await skills.listSkills("global"))).find(
        (s) => s.name === name,
      );
      assert.ok(item != null);
      assert.equal(item.description, "仅改描述的新文案");
      assert.match(after.content, /正文/);
    });

    it("⑨ global 域 builtin 仅改描述：放行且只重写 front matter（防步骤②误拦回归）", async () => {
      const ctx = getNovelMasterTestContext();
      const skills = SkillsServiceFactory.create(ctx.conn);

      const before = unwrap(await skills.readSkillFile("global", "agent-config"));
      const newDescription = `内置技能描述更新-${testIsolationSuffix()}`;

      unwrap(await skills.updateSkillInfo(
        { domain: "global", name: "agent-config" },
        { description: newDescription },
      ));

      const after = unwrap(await skills.readSkillFile("global", "agent-config"));
      assert.ok(after.version > before.version, "仅改描述应产生新 revision");
      const item = (outcomeValue(await skills.listSkills("global"))).find(
        (s) => s.name === "agent-config",
      );
      assert.ok(item != null && item.valid, "内置技能改描述后应仍有效");
      assert.equal(item.description, newDescription);
    });
  });
});

/** 错误用户可见文案：带 messageKey 时经 tCore 渲染（G1-G3 descriptor 契约），否则回退 message。 */
function renderError(error: unknown): string {
  const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>};
  return textOf(error);
}

/** 含 cause 链（ToolError 包装 AppError 时 messageKey 在 cause 上）。 */
function textOf(error: unknown): string {
  const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>; cause?: unknown};
  if (e.messageKey != null) return tCore({key: e.messageKey as never, params: e.messageParams as never});
  if (e.cause != null && typeof e.cause === "object") return textOf(e.cause);
  return e.message;
}
