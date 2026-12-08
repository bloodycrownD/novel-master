/**
 * 技能双名与 displayName 保存链集成测试（变更点 28/29/30，T-SK1 / T-SK3 / T-SK4）。
 *
 * 自建内存库直驱形态（G-34 窗口：novel-master-fixture 的加载链拉进 agent 域
 * 暂红文件，Step 10 收口后本文件与 fixture 化测试同权）。
 *
 * 覆盖：
 * - T-SK1：窄正则 name 校验（大写/中文/超长拒）、displayName 缺省回落、
 *   双向查找（resolveRef：展示名/name/未命中/歧义兜底）、displayName 编辑
 *   保存链（frontmatter 更新 + 两条保存校验 + `$` 引用按新展示名命中）。
 * - T-SK3：name ≠ 目录名标 invalid 且不阻断其他技能；管理页改 name 后目录
 *   改名、`$` 引用与负清单跟随。
 * - T-SK4：文件工具直写新建合规技能 → 下一轮清单生效；fs mv 改目录名 →
 *   name ≠ 目录名 → 标 invalid。
 *
 * @module test/skills/skills-dual-name
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  openCheckpointDb  } from "../helpers/checkpoint-db.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  SkillsServiceFactory  } from "../../src/api/factory/skills/create-skills-service.js";
import {  EffectiveSkills  } from "../../src/internal/domain/component/effective-skills/effective-skills.js";
import {  SKILLS_ROOT  } from "@/api/model/vfs/vfs-roots.js";

function skillMd(name: string, displayName?: string): string {
    const lines = ["---", `name: ${name}`, "description: 演示技能"];
    if (displayName != null) lines.push(`displayName: ${displayName}`);
    lines.push("---", "", "正文");
    return lines.join("\n");
}

describe("技能双名与 displayName 保存链（T-SK1/T-SK3/T-SK4）", () => {
    it("T-SK1：writeSkillFile 的 name 走窄正则——大写 / 中文 / 超长 / 下划线拒，合法名通过", async () => {
        const db = await openCheckpointDb();
        const skills = SkillsServiceFactory.create(db.conn);
        for (const bad of ["My-Skill", "写作助手", "a".repeat(65), "my_skill"]) {
            await rejectsErr(
                () => skills.writeSkillFile({ domain: "global", name: bad, content: skillMd(bad) }),
                (e: unknown) => AppErrorOps.is(e, "SKILL_INVALID_NAME"),
                `name ${bad} 应被窄正则拒绝`,
            );
        }
        unwrap(await skills.writeSkillFile({ domain: "global", name: "ok-skill", content: skillMd("ok-skill") }));
        const list = await skills.listSkills("global");
        assert.ok(list.kind === "completed" && list.value.some((s) => s.name === "ok-skill"));
    });

    it("T-SK1：displayName 进清单条目；未设置时为 null（展示侧回落 name）", async () => {
        const db = await openCheckpointDb();
        const skills = SkillsServiceFactory.create(db.conn);
        unwrap(await skills.writeSkillFile({ domain: "global", name: "with-display", content: skillMd("with-display", "写作助手") }));
        unwrap(await skills.writeSkillFile({ domain: "global", name: "no-display", content: skillMd("no-display") }));
        const list = await skills.listSkills("global");
        assert.ok(list.kind === "completed");
        const withDisplay = list.value.find((s) => s.name === "with-display");
        const noDisplay = list.value.find((s) => s.name === "no-display");
        assert.equal(withDisplay?.displayName, "写作助手");
        assert.equal(withDisplay?.valid, true);
        assert.equal(noDisplay?.displayName, null);
    });

    it("T-SK1：resolveRef 双向查找——展示名精确匹配优先、再按 name；未命中统一 null", async () => {
        const skills = [
            { name: "skill-8f3a2c", description: null, displayName: "写作助手", domain: "global" as const, overridden: false, disabled: false, disabledByGlobal: false, valid: true, effective: true },
            { name: "another", description: null, displayName: null, domain: "global" as const, overridden: false, disabled: false, disabledByGlobal: false, valid: true, effective: true },
        ];
        // 展示名命中 → 归一到 name
        assert.deepEqual(EffectiveSkills.resolveRef(skills, "写作助手"), { name: "skill-8f3a2c", ambiguous: false });
        // name 直命中
        assert.deepEqual(EffectiveSkills.resolveRef(skills, "another"), { name: "another", ambiguous: false });
        // 未命中：统一 null（不区分名字非法与不存在）
        assert.deepEqual(EffectiveSkills.resolveRef(skills, "no-such"), { name: null, ambiguous: false });
    });

    it("T-SK1：展示名重名运行时按 name 兜底（清单排序后取第一个）并标歧义", async () => {
        const skills = [
            { name: "aaa", description: null, displayName: "同名展示", domain: "global" as const, overridden: false, disabled: false, disabledByGlobal: false, valid: true, effective: true },
            { name: "bbb", description: null, displayName: "同名展示", domain: "project" as const, overridden: false, disabled: false, disabledByGlobal: false, valid: true, effective: true },
        ];
        const resolved = EffectiveSkills.resolveRef(skills, "同名展示");
        assert.equal(resolved.name, "aaa");
        assert.equal(resolved.ambiguous, true);
    });

    it("T-SK1（A-1）：管理页编辑 displayName 保存后 frontmatter 更新，`$` 引用按新展示名命中", async () => {
        const db = await openCheckpointDb();
        const skills = SkillsServiceFactory.create(db.conn);
        unwrap(await skills.writeSkillFile({ domain: "global", name: "rename-me", content: skillMd("rename-me") }));
        unwrap(await skills.updateSkillInfo({ domain: "global", name: "rename-me" }, { displayName: "新展示名" }));
        const read = unwrap(await skills.readSkillFile("global", "rename-me"));
        // frontmatter 重写按 YAML 双引号标量落值（SkillFrontMatterValues 契约）
        assert.match(read.content, /displayName: "新展示名"/);
        const list = await skills.listSkills("global");
        assert.ok(list.kind === "completed");
        assert.equal(list.value.find((s) => s.name === "rename-me")?.displayName, "新展示名");
        // `$` 引用（展示名）经 resolveRef 命中
        const effective = unwrap(await skills.effectiveSkills("proj-x"));
        assert.deepEqual(EffectiveSkills.resolveRef(effective, "新展示名"), { name: "rename-me", ambiguous: false });
    });

    it("T-SK1（A-1）：displayName 两条保存校验——非法字符拒存；与现存展示名重复拒存", async () => {
        const db = await openCheckpointDb();
        const skills = SkillsServiceFactory.create(db.conn);
        unwrap(await skills.writeSkillFile({ domain: "global", name: "holder", content: skillMd("holder", "占位展示名") }));
        unwrap(await skills.writeSkillFile({ domain: "global", name: "editor", content: skillMd("editor") }));
        // 校验①：含 `/`、空白、`.` 开头拒存（SKILL_INVALID_NAME）
        for (const bad of ["a/b", "a b", ".hidden"]) {
            await rejectsErr(
                () => skills.updateSkillInfo({ domain: "global", name: "editor" }, { displayName: bad }),
                (e: unknown) => AppErrorOps.is(e, "SKILL_INVALID_NAME"),
                `displayName ${bad} 应被字符校验拒绝`,
            );
        }
        // 校验②：与现存展示名（holder 的「占位展示名」）重复拒存（SKILL_DISPLAY_NAME_DUPLICATE）
        await rejectsErr(
            () => skills.updateSkillInfo({ domain: "global", name: "editor" }, { displayName: "占位展示名" }),
            (e: unknown) => AppErrorOps.is(e, "SKILL_DISPLAY_NAME_DUPLICATE"),
        );
        // 自身现值（同 name 条目）不参与撞名：同值重复提交放行
        unwrap(await skills.updateSkillInfo({ domain: "global", name: "holder" }, { displayName: "占位展示名" }));
    });

    it("T-SK3：frontmatter name ≠ 目录名标 invalid（不阻断其他技能）；文件工具直写同样生效", async () => {
        const db = await openCheckpointDb();
        const skills = SkillsServiceFactory.create(db.conn);
        // 智能体用通用文件工具直写：合规 name 目录 + frontmatter
        unwrap(await db.vfs.write(`${SKILLS_ROOT}/good-dir/SKILL.md`, skillMd("good-dir")));
        // 目录名与 frontmatter name 不一致（模拟 fs mv 改目录名后的形态）
        unwrap(await db.vfs.write(`${SKILLS_ROOT}/moved-dir/SKILL.md`, skillMd("original-name")));
        unwrap(await db.vfs.write(`${SKILLS_ROOT}/plain/SKILL.md`, skillMd("plain")));
        const list = await skills.listSkills("global");
        assert.ok(list.kind === "completed");
        const moved = list.value.find((s) => s.name === "moved-dir");
        assert.equal(moved?.valid, false);
        assert.ok(moved?.invalidReason != null);
        // 不阻断其他技能
        assert.equal(list.value.find((s) => s.name === "good-dir")?.valid, true);
        assert.equal(list.value.find((s) => s.name === "plain")?.valid, true);
        // invalid 技能不计入生效，但保留在合并清单（验收 prd.md:218 对话可继续）
        const effective = unwrap(await skills.effectiveSkills("proj-x"));
        assert.equal(effective.find((s) => s.name === "moved-dir")?.effective, false);
        assert.ok(effective.some((s) => s.name === "good-dir" && s.effective));
    });

    it("T-SK4：fs mv 改目录名后 frontmatter name 不随迁 → 标 invalid", async () => {
        const db = await openCheckpointDb();
        const skills = SkillsServiceFactory.create(db.conn);
        unwrap(await db.vfs.write(`${SKILLS_ROOT}/old-dir/SKILL.md`, skillMd("old-dir")));
        // fs 工具对目录的 mv 走 renamePrefix（子树前缀改写）；frontmatter name 不随迁
        unwrap(await db.vfs.renamePrefix(`${SKILLS_ROOT}/old-dir`, `${SKILLS_ROOT}/new-dir`));
        const list = await skills.listSkills("global");
        assert.ok(list.kind === "completed");
        const renamed = list.value.find((s) => s.name === "new-dir");
        assert.ok(renamed != null, "改名后的目录应出现在清单");
        assert.equal(renamed.valid, false);
    });

    it("T-SK3：管理页改 name = 目录改名 + frontmatter 同步 + `$` 引用与负清单跟随", async () => {
        const db = await openCheckpointDb();
        const skills = SkillsServiceFactory.create(db.conn);
        unwrap(await skills.writeSkillFile({ domain: "global", name: "old-name", content: skillMd("old-name") }));
        await skills.setDisabled({ projectId: "proj-x" }, "old-name", true);
        unwrap(await skills.updateSkillInfo({ domain: "global", name: "old-name" }, { newName: "new-name" }));
        // 目录改名：旧名读不到，新名命中且 frontmatter name 已同步
        const oldRead = await skills.readSkillFile("global", "old-name");
        assert.ok(!oldRead.ok, "旧名应已不存在");
        const newRead = unwrap(await skills.readSkillFile("global", "new-name"));
        assert.match(newRead.content, /^---\nname: "new-name"/);
        // 负清单跟随：新名标 disabled（global 域改名迁所有 scope 同名行）
        const effective = unwrap(await skills.effectiveSkills("proj-x"));
        const renamed = effective.find((s) => s.name === "new-name");
        assert.equal(renamed?.disabled, true);
        assert.ok(!effective.some((s) => s.name === "old-name"));
    });

    it("M1-38：合并视图透传 displayName，project 副本覆盖 global 时条目取生效副本的展示名", async () => {
        const db = await openCheckpointDb();
        const skills = SkillsServiceFactory.create(db.conn);
        unwrap(await skills.writeSkillFile({ domain: "global", name: "shared-skill", content: skillMd("shared-skill", "全局展示名") }));
        unwrap(await skills.writeSkillFile({ domain: "project", name: "shared-skill", content: skillMd("shared-skill", "项目展示名"), projectId: "proj-x" }));
        const effective = unwrap(await skills.effectiveSkills("proj-x"));
        const merged = effective.find((s) => s.name === "shared-skill");
        assert.ok(merged != null);
        assert.equal(merged.domain, "project");
        assert.equal(merged.overridden, true);
        assert.equal(merged.displayName, "项目展示名");
    });
});
