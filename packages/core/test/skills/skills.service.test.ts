/**
 * SkillService 集成测试（T-SK5）。
 *
 * 覆盖：insert 新建与域内查重、updateByParams 整篇替换 / 改名搬目录 / 撞名拒、
 * queryByLocation 清单与有效性（front matter 坏 / 缺 SKILL.md 标 invalid）、
 * 附加文件 `..` 路径拒绝（SkillPathsResolver）、合并视图（项目副本优先 /
 * 回落 global）、front matter status 启停联动、deleteByParams 按域清理。
 *
 * 历史注记：listSkills Outcome 通道 / T-S10 abort 检查点 / readSkillFile 生效
 * 副本解析（not_found_in_domain 无生产方）/ updateSkillInfo（改名、描述、内置
 * 改名拒、保留名撞名门）/ setDisabled 注册表联动 / moveSkill 跨范围移动 /
 * 内置保留名新建门（SKILL_BUILTIN_NAME_RESERVED、SKILL_BUILTIN_RENAME 码位
 * 均无生产方）随技能域接口收敛退役，相关用例已删除或改锁现行通道；
 * skill_register 注册表随 skill-register-drop-v1 落表删除，启停态改存
 * SKILL.md front matter `status`。
 *
 * @module test/skills/skills.service
 */

import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  AGENT_CONFIG_SKILL_MD  } from "../../src/internal/bootstrap/skills/seed-builtin-skills.js";

import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  tCore  } from "../helpers/core-i18n.js";
import { Skill } from "../../src/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "../../src/api/model/skills/skill-front-matter.js";

novelMasterTestFixture();

const VALID_SKILL_MD = `---
name: demo-skill
description: 演示技能
---

# 演示技能正文
`;

function entry(name: string, description: string, status?: "enabled" | "disabled"): string {
    const statusLine = status != null ? `\nstatus: ${status}` : "";
    return `---\nname: ${name}\ndescription: ${description}${statusLine}\n---\n\n正文\n`;
}

function skillOf(name: string, domain: "global" | "project", content: string, projectId: string | null = null): Skill {
    return new Skill(name, domain, projectId, 1, content, SkillFrontMatterParser.parse(content));
}

type SkillsService = import("../../src/api/service/skills/port/skill.port.js").SkillService;

function getSkillsService(conn: Parameters<typeof freshCore>[0]): SkillsService {
    return freshCore(conn).get("skillsService");
}

/** 启停切换的现行通道：updateByParams 重写 front matter status（注册表 setDisabled 已退役）。 */
async function setDisabled(skills: SkillsService, domain: "global" | "project", name: string, projectId: string | null, disabled: boolean, description: string): Promise<void> {
    unwrap(await skills.updateByParams({ domain, name, ...(projectId != null ? { projectId } : {}) }, skillOf(name, domain, entry(name, description, disabled ? "disabled" : "enabled"), projectId)));
}

describe("SkillService（T-SK5）", () => {
    it("insert 新建技能后 queryByLocation 可见且有效", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);
        // 目录名与 frontmatter name 必须一致（§3.4，Step 9 起 name≠目录名判 invalid）。
        const name = `demo-skill-${testIsolationSuffix()}`;

        unwrap(await skills.insert({ skill: skillOf(name, "global", entry(name, "演示技能")) }));

        const list = unwrap(await skills.queryByLocation({ domain: "global" }));
        const item = list.find((s) => s.name === name);
        assert.ok(item != null, "新建技能应出现在全局清单");
        assert.equal(item.valid, true);
        assert.equal(item.description, "演示技能");
    });

    it("updateByParams 对已存在技能：整篇替换 last-write-wins，版本比对已从底层移除", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);
        const name = `ovw-${testIsolationSuffix()}`;

        unwrap(await skills.insert({ skill: skillOf(name, "global", VALID_SKILL_MD.replace("demo-skill", name)) }));
        // 不带版本（skill 工具的 LLM 路径）：直接覆盖成功
        unwrap(await skills.updateByParams({ domain: "global", name }, skillOf(name, "global", "# 盲写")));
        assert.equal(unwrap(await skills.queryByLocation({ domain: "global", name }))[0]?.source, "# 盲写");

        // 多轮覆盖：同样直接成功，无 CONFLICT
        unwrap(await skills.updateByParams({ domain: "global", name }, skillOf(name, "global", "# 再写")));
        assert.equal(unwrap(await skills.queryByLocation({ domain: "global", name }))[0]?.source, "# 再写");
    });

    it("queryByLocation：front matter 坏 / 缺 SKILL.md 的技能标无效", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);
        const suffix = testIsolationSuffix();

        unwrap(await skills.insert({ skill: skillOf(`bad-fm-${suffix}`, "global", "没有 front matter 的正文") }));
        // 只有辅助文件、没有 SKILL.md 的技能目录（技能落 meta 域）
        unwrap(await ctx.globalMetaVfs().write(
            `/meta/skills/no-entry-${suffix}/notes.md`,
            "辅助文件",
        ));

        const list = unwrap(await skills.queryByLocation({ domain: "global" }));
        const badFm = list.find((s) => s.name === `bad-fm-${suffix}`);
        assert.ok(badFm != null);
        assert.equal(badFm.valid, false);
        assert.ok(badFm.invalidReason != null);

        const noEntry = list.find((s) => s.name === `no-entry-${suffix}`);
        assert.ok(noEntry != null, "缺 SKILL.md 的目录也应列进清单");
        assert.equal(noEntry.valid, false);
    });

    it("insert 的附加文件 `..` 路径拒绝且不得逃逸技能目录", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);
        const name = `path-guard-${testIsolationSuffix()}`;
        unwrap(await skills.insert({ skill: skillOf(name, "global", entry(name, "演示技能")) }));

        // `..` 会被 PathNormalizer.normalize 静默消化成回溯，必须在入口拦截
        await rejectsErr(
            () =>
                skills.insert({
                    skill: skillOf(name, "global", entry(name, "演示技能")),
                    files: [{ path: "notes/../../victim.md", content: "逃逸内容" }],
                }),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_INVALID_PATH"),
        );
        // 隔壁技能目录未被写脏（VFS 读口返回 Result，NOT_FOUND 走 Err 通道）
        const victim = await ctx.globalMetaVfs().read("/meta/skills/victim.md");
        assert.ok(!victim.ok, "逃逸路径读口应走 Err 通道");
        if (!victim.ok) assert.ok(AppErrorOps.is(victim.error, "VFS_NOT_FOUND"));
    });

    it("insert 新建技能名须过 SKILL_NAME_PATTERN 校验", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);

        for (const bad of [".hidden", "has space", "a/b", "SKILL.md"]) {
            await rejectsErr(
                () => skills.insert({ skill: skillOf(bad, "global", VALID_SKILL_MD) }),
                (error: unknown) =>
                    AppErrorOps.is(error, "SKILL_INVALID_NAME"),
            );
        }
    });

    it("合并视图：同名项目副本优先，无副本回落 global，不串项目", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const name = `dual-${suffix}`;

        unwrap(await skills.insert({ skill: skillOf(name, "global", entry(name, "全局版")) }));
        unwrap(await skills.insert({ skill: skillOf(name, "project", entry(name, "项目版"), project.id) }));

        // 项目副本优先：合并视图取 project 域且标 overridden
        const effective = unwrap(await skills.queryValidSkillByProjectId(project.id));
        const merged = effective.find((s) => s.name === name);
        assert.ok(merged != null);
        assert.equal(merged.domain, "project");
        assert.equal(merged.overridden, true);
        assert.match(merged.source ?? "", /项目版/);

        // 显式域读原件：global 原件内容不受覆盖影响
        const globalCopy = unwrap(await skills.queryByLocation({ domain: "global", name }));
        assert.equal(globalCopy[0]?.domain, "global");
        assert.match(globalCopy[0]?.source ?? "", /全局版/);

        // 项目无同名副本时回落 global
        const other = unwrap(await ctx.projects.create(`P2-${suffix}`));
        const fallback = unwrap(await skills.queryValidSkillByProjectId(other.id));
        assert.equal(fallback.find((s) => s.name === name)?.domain, "global");

        // 无关项目的清单不含别家项目域技能
        const otherList = unwrap(await skills.queryByLocation({ domain: "project", projectId: other.id }));
        assert.ok(!otherList.some((s) => s.name === name), "project 域技能不串项目");
    });

    it("通用文件工具局部修改 SKILL.md 后清单仍有效（normalize-for-match 语义由 VFS edit 链承载）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);
        const name = `demo-skill-${testIsolationSuffix()}`;
        unwrap(await skills.insert({ skill: skillOf(name, "global", entry(name, "演示技能")) }));

        // 局部修改改走通用文件工具（edit 工具），技能服务不再有 edit 端口。
        const replaced = unwrap(await ctx.globalMetaVfs().edit(`/meta/skills/${name}/SKILL.md`, "正文", "改过的正文"));
        assert.equal(replaced.replacements, 1);

        const list = unwrap(await skills.queryByLocation({ domain: "global", name }));
        assert.match(list[0]?.source ?? "", /改过的正文/);
        assert.doesNotMatch(list[0]?.source ?? "", /演示技能正文/);
        // front matter 未动，技能仍有效
        assert.ok(list[0]?.valid);
    });

    it("front matter status 启停：合并视图联动 disabled / effective", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));

        unwrap(await skills.insert({ skill: skillOf("g-skill", "global", entry("g-skill", "全局技能")) }));
        unwrap(await skills.insert({ skill: skillOf("p-skill", "project", entry("p-skill", "项目技能"), project.id) }));

        let view = unwrap(await skills.queryValidSkillByProjectId(project.id));
        const gSkill = view.find((s) => s.name === "g-skill");
        const pSkill = view.find((s) => s.name === "p-skill");
        assert.ok(gSkill != null && pSkill != null);
        assert.equal(gSkill.effective, true);
        assert.equal(pSkill.effective, true);
        assert.equal(pSkill.domain, "project");

        await setDisabled(skills, "global", "g-skill", null, true, "全局技能");
        view = unwrap(await skills.queryValidSkillByProjectId(project.id));
        const disabledOne = view.find((s) => s.name === "g-skill");
        assert.ok(disabledOne != null);
        assert.equal(disabledOne.disabled, true);
        assert.equal(disabledOne.effective, false);

        await setDisabled(skills, "global", "g-skill", null, false, "全局技能");
        view = unwrap(await skills.queryValidSkillByProjectId(project.id));
        assert.equal(view.find((s) => s.name === "g-skill")?.effective, true);
    });

    it("deleteByParams project 域：只清本项目的技能目录", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);
        const suffix = testIsolationSuffix();
        const p1 = unwrap(await ctx.projects.create(`P1-${suffix}`));
        const p2 = unwrap(await ctx.projects.create(`P2-${suffix}`));

        unwrap(await skills.insert({ skill: skillOf("del-skill", "project", entry("del-skill", "待删"), p1.id) }));
        // 同名技能种在另一个项目：删除 p1 不应影响它
        unwrap(await skills.insert({ skill: skillOf("del-skill", "project", entry("del-skill", "另一个项目的同名技能"), p2.id) }));

        unwrap(await skills.deleteByParams({ domain: "project", projectId: p1.id, name: "del-skill" }));

        const p1List = unwrap(await skills.queryByLocation({ domain: "project", projectId: p1.id }));
        assert.equal(p1List.find((s) => s.name === "del-skill"), undefined);

        // p2 的技能原样保留
        const p2View = unwrap(await skills.queryValidSkillByProjectId(p2.id));
        const p2Item = p2View.find((s) => s.name === "del-skill");
        assert.ok(p2Item != null);
        assert.match(p2Item.source ?? "", /另一个项目的同名技能/);
    });

    it("project 域操作缺 projectId 报错（SkillLocationValidator）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);

        await rejectsErr(
            () =>
                skills.insert({ skill: skillOf(`no-pid-${testIsolationSuffix()}`, "project", VALID_SKILL_MD, null) }),
            (error: unknown) =>
                AppErrorOps.is(error, "SKILL_MISSING_PROJECT_ID"),
        );
    });

    it("deleteByParams global 域内置名不再拦（§3.4 拆门）：删除成功且清单消失（T-AS2）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);

        // 测试库经 bootstrap 种入，global 域 agent-config 目录存在。
        // 内置名不可删门已拆（§3.4 拍板 / 变更点 29）：任何通道删除都不拦，
        // 缺失由 seed 快路径「agent-config 目录缺失时补种」在下次启动兜回
        // （变更点 32，T-AG2 锁补种）。
        unwrap(await skills.deleteByParams({ domain: "global", name: "agent-config" }));
        const list = unwrap(await skills.queryByLocation({ domain: "global" }));
        assert.equal(list.find((s) => s.name === "agent-config"), undefined, "内置技能删除后不应再出现在清单");

        // 重种恢复（VFS 直写官方文案）：同文件后续用例依赖 agent-config 目录存在，
        // 避免用例间顺序耦合（同 T-AS6 末尾的恢复先例）。
        unwrap(await ctx.globalMetaVfs().write("/meta/skills/agent-config/SKILL.md", AGENT_CONFIG_SKILL_MD));
    });

    it("deleteByParams project 域历史同名副本可正常删（T-AS2）", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = getSkillsService(ctx.conn);
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-AC-${suffix}`));

        // 升级前建的 project 域同名副本：存量数据只能经 VFS 直写落盘（模拟）
        unwrap(await ctx
            .projectMetaVfs(project.id)
            .write(`/projects/${project.id}/meta/skills/agent-config/SKILL.md`, entry("agent-config", "项目域历史副本")));

        unwrap(await skills.deleteByParams({
            domain: "project",
            projectId: project.id,
            name: "agent-config",
        }));

        const list = unwrap(await skills.queryByLocation({ domain: "project", projectId: project.id }));
        assert.equal(
            list.find((s) => s.name === "agent-config"),
            undefined,
            "project 域同名副本应可正常删除",
        );
    });

    describe("updateByParams 改名与描述（T-S2 / T-S3 改锁现行通道）", () => {
        it("① 正常改名：目录迁移 + front matter name 同步 + $新名可解析", async () => {
            const ctx = getNovelMasterTestContext();
            const skills = getSkillsService(ctx.conn);
            const suffix = testIsolationSuffix();
            const oldName = `ren-old-${suffix}`;
            const newName = `ren-new-${suffix}`;

            unwrap(await skills.insert({ skill: skillOf(oldName, "global", entry(oldName, "改名前描述")) }));

            unwrap(await skills.updateByParams({ domain: "global", name: oldName }, skillOf(newName, "global", entry(newName, "改名前描述"))));

            // 旧名清单消失，新名命中且 front matter name 同步
            const oldList = unwrap(await skills.queryByLocation({ domain: "global", name: oldName }));
            assert.equal(oldList.length, 0, "旧名应已不存在");
            const after = unwrap(await skills.queryByLocation({ domain: "global", name: newName }));
            assert.match(after[0]?.source ?? "", /name: "ren-new-[^"]*"/);

            // 清单在新名下仍有效；$新名 进入合并视图
            const list = unwrap(await skills.queryByLocation({ domain: "global" }));
            const item = list.find((s) => s.name === newName);
            assert.ok(item != null && item.valid, "新名应出现在清单且有效");
            assert.equal(
                list.find((s) => s.name === oldName),
                undefined,
                "旧名不应再出现在清单",
            );
            const project = unwrap(await ctx.projects.create(`P-REN-${suffix}`));
            const view = unwrap(await skills.queryValidSkillByProjectId(project.id));
            assert.ok(
                view.find((s) => s.name === newName) != null,
                "$新名应可解析（合并视图）",
            );
        });

        it("② 启停状态保留：改名实体自带关闭态，front matter 随目录迁移", async () => {
            const ctx = getNovelMasterTestContext();
            const skills = getSkillsService(ctx.conn);
            const suffix = testIsolationSuffix();
            const project = unwrap(await ctx.projects.create(`P-DIS-${suffix}`));
            const oldName = `dis-old-${suffix}`;
            const newName = `dis-new-${suffix}`;

            unwrap(await skills.insert({ skill: skillOf(oldName, "global", entry(oldName, "禁用迁移")) }));
            await setDisabled(skills, "global", oldName, null, true, "禁用迁移");

            // 改名实体是改后的完整形态：status 由实体携带（SkillText 按实体字段重写）
            unwrap(await skills.updateByParams({ domain: "global", name: oldName }, skillOf(newName, "global", entry(newName, "禁用迁移", "disabled"))));

            // 合并视图：新名处于禁用态（status 在 SKILL.md 里，随目录一起迁）
            const view = unwrap(await skills.queryValidSkillByProjectId(project.id));
            const moved = view.find((s) => s.name === newName);
            assert.ok(moved != null);
            assert.equal(moved.disabled, true, "改名后禁用状态应保留");
        });

        it("③ 域内查重撞名：SKILL_ALREADY_EXISTS（错误码还原不丢）", async () => {
            const ctx = getNovelMasterTestContext();
            const skills = getSkillsService(ctx.conn);
            const suffix = testIsolationSuffix();
            const victim = `dup-${suffix}`;

            unwrap(await skills.insert({ skill: skillOf(victim, "global", entry(victim, "占位技能")) }));
            unwrap(await skills.insert({ skill: skillOf(`src-${suffix}`, "global", entry(`src-${suffix}`, "改名源")) }));

            // 撞名拒绝；目标查重沿 Err 返回
            const failed = await skills.updateByParams(
                { domain: "global", name: `src-${suffix}` },
                skillOf(victim, "global", entry(victim, "改名源")),
            );
            assert.ok(!failed.ok, "撞名应返回 Err");
            assert.ok(
                AppErrorOps.is(failed.error, "SKILL_ALREADY_EXISTS") &&
                renderError(failed.error).includes("已存在同名技能"),
            );
            // 拒绝后源技能原样（未半迁移）
            const list = unwrap(await skills.queryByLocation({ domain: "global" }));
            assert.ok(list.find((s) => s.name === `src-${suffix}`) != null);
            assert.ok(list.find((s) => s.name === victim) != null);
        });

        it("⑦ invalid 技能改名：目录迁移、正文原样（仍 invalid）", async () => {
            const ctx = getNovelMasterTestContext();
            const skills = getSkillsService(ctx.conn);
            const suffix = testIsolationSuffix();
            const oldName = `inv-old-${suffix}`;
            const newName = `inv-new-${suffix}`;

            // 无 front matter 的 SKILL.md = invalid（front matter 不可解析）
            unwrap(await skills.insert({ skill: skillOf(oldName, "global", "没有 front matter 的正文\n") }));

            unwrap(await skills.updateByParams({ domain: "global", name: oldName }, skillOf(newName, "global", "没有 front matter 的正文\n")));

            // 目录迁移了，但正文原样（无效技能 SkillText 原样返回，不补块/不改写），仍 invalid
            const read = unwrap(await skills.queryByLocation({ domain: "global", name: newName }));
            assert.equal(read[0]?.source, "没有 front matter 的正文\n");
            assert.equal(read[0]?.valid, false, "invalid 技能改名后应仍 invalid");
        });

        it("⑧ 仅改描述：无目录迁移、description 更新、SKILL.md front matter 重写", async () => {
            const ctx = getNovelMasterTestContext();
            const skills = getSkillsService(ctx.conn);
            const suffix = testIsolationSuffix();
            const name = `desc-only-${suffix}`;

            unwrap(await skills.insert({ skill: skillOf(name, "global", entry(name, "旧描述")) }));

            unwrap(await skills.updateByParams({ domain: "global", name }, skillOf(name, "global", entry(name, "仅改描述的新文案"))));

            const after = unwrap(await skills.queryByLocation({ domain: "global", name }));
            assert.equal(after[0]?.name, name, "目录不应迁移");
            assert.notEqual(after[0]?.source, entry(name, "旧描述"), "改描述应重写 SKILL.md 正文");

            const list = unwrap(await skills.queryByLocation({ domain: "global" }));
            const item = list.find((s) => s.name === name);
            assert.ok(item != null);
            assert.equal(item.description, "仅改描述的新文案");
            assert.match(after[0]?.source ?? "", /正文/);
        });

        it("⑨ global 域内置技能仅改描述：放行且改后仍有效", async () => {
            const ctx = getNovelMasterTestContext();
            const skills = getSkillsService(ctx.conn);

            const before = unwrap(await skills.queryByLocation({ domain: "global", name: "agent-config" }));
            const newDescription = `内置技能描述更新-${testIsolationSuffix()}`;
            const edited = AGENT_CONFIG_SKILL_MD.replace(/^description: .*$/m, `description: ${newDescription}`);

            unwrap(await skills.updateByParams(
                { domain: "global", name: "agent-config" },
                new Skill("agent-config", "global", null, 1, edited, SkillFrontMatterParser.parse(edited)),
            ));

            const after = unwrap(await skills.queryByLocation({ domain: "global", name: "agent-config" }));
            assert.notEqual(after[0]?.source, before[0]?.source, "仅改描述应重写 SKILL.md 正文");
            assert.ok(after[0]?.valid, "内置技能改描述后应仍有效");
            assert.equal(after[0]?.description, newDescription);

            // 恢复官方文案，避免用例间顺序耦合
            unwrap(await skills.updateByParams(
                { domain: "global", name: "agent-config" },
                new Skill("agent-config", "global", null, 1, AGENT_CONFIG_SKILL_MD, SkillFrontMatterParser.parse(AGENT_CONFIG_SKILL_MD)),
            ));
        });
    });
});

/** 错误用户可见文案：带 messageKey 时经 tCore 渲染（G1-G3 descriptor 契约），否则回退 message。 */
function renderError(error: unknown): string {
  return textOf(error);
}

/** 含 cause 链（ToolError 包装 AppError 时 messageKey 在 cause 上）。 */
function textOf(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>; cause?: unknown};
  if (e.messageKey != null) return tCore({key: e.messageKey as never, params: e.messageParams as never});
  if (e.cause != null && typeof e.cause === "object") return textOf(e.cause);
  return e.message;
}