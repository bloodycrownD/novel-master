/**
 * 内置 agent-config 技能 seed 集成测试（T-AS1 + 版本化升级 T-AS4 + T-AG2 补种 + T-AG3）。
 *
 * - 全新库 bootstrap 后 global 域可见 agent-config 且内容与常量一致。
 * - 用户改过正文后再跑 seedBuiltinSkills 不覆盖（幂等跳过）。
 * - 版本化升级：台账落后即无条件重种当前文案（不比对内容——内置保留名
 *   技能是官方资产）；台账已应用当前版时早退（不读不写技能）。
 * - T-AG2（G-37）：删除 agent-config 后（global 域内置名不可删门已拆除），
 *   快路径「目录缺失时补种」在下次 seed 兜回。
 * - T-AG3（M1-36）：正文与 frontmatter description 均无 agent 工具残留引用
 *   （description 经 skillsIndex 每轮进提示词）。
 *
 * @module test/bootstrap/seed-builtin-skills
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import { Skill } from "../../src/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "../../src/api/model/skills/skill-front-matter.js";
import type { SkillService } from "../../src/api/service/skills/port/skill.port.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  AGENT_CONFIG_SKILL_MD, AGENT_CONFIG_SEED_VERSION, BuiltinSkills  } from "../../src/internal/bootstrap/skills/seed-builtin-skills.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";

/** agent-config 整篇替换：updateByParams 是现行唯一覆盖通道（writeSkillFile 已退役）。 */
async function overwriteAgentConfig(skills: SkillService, content: string): Promise<void> {
    const skill = new Skill("agent-config", "global", null, 1, content, SkillFrontMatterParser.parse(content));
    unwrap(await skills.updateByParams({ domain: "global", name: "agent-config" }, skill));
}

/** 读 global 域 agent-config 的 SKILL.md 原文（queryByLocation 是现行读口）。 */
async function readAgentConfigSource(skills: SkillService): Promise<string | null> {
    const list = unwrap(await skills.queryByLocation({ domain: "global", name: "agent-config" }));
    return list[0]?.source ?? null;
}

async function openMemory() {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", {
        driver: BETTER_SQLITE3_DRIVER_NAME,
        filename: ":memory:",
    });
}

/** 用户编辑后的版本（front matter 保持 name 与目录一致，维持有效态）。 */
const USER_EDITED_MD = `---
name: agent-config
description: 用户改过的指南
---

# 用户改过的指南
`;

describe("内置 agent-config 技能 seed（T-AS1）", () => {
    it("全新库 bootstrap 后 global 域可见 agent-config 且内容与常量一致", async () => {
        const conn = await openMemory();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);

        const skills = freshCore(conn).get("skillsService");
        const list = unwrap(await skills.queryByLocation({ domain: "global" }));
        const item = list.find((s) => s.name === "agent-config");
        assert.ok(item != null, "bootstrap 后 global 清单应含 agent-config");
        assert.equal(item.valid, true, "front matter 应过 strict 校验");

        assert.equal(await readAgentConfigSource(skills), AGENT_CONFIG_SKILL_MD);

        await conn.close();
    });

    it("预置用户改动后再跑 seedBuiltinSkills：内容保持用户版不变（幂等跳过）", async () => {
        const conn = await openMemory();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);

        const skills = freshCore(conn).get("skillsService");
        // 用户在种入版之上编辑：整文件覆盖走 updateByParams——writeSkillFile 已随
        // skill 工具 edit 动作退役。
        await overwriteAgentConfig(skills, USER_EDITED_MD);

        // 模拟下次启动重跑 seed：已存在且台账当前即跳过，不得覆盖用户改动
        await BuiltinSkills.seed(conn);

        const src = await readAgentConfigSource(skills);
        assert.match(src ?? "", /用户改过的指南/);
        assert.doesNotMatch(src ?? "", /智能体定义管理指南/);

        await conn.close();
    });

    it("T-AG3: 正文与 frontmatter description 均无 agent 工具残留引用（M1-36）", () => {
        // description 行（frontmatter 第一段）单独断言：它经 skillsIndex 每轮进提示词。
        const descriptionLine = AGENT_CONFIG_SKILL_MD.split("\n").find((line) => line.startsWith("description:")) ?? "";
        assert.ok(descriptionLine.length > 0, "frontmatter 含 description 行");
        assert.ok(!descriptionLine.includes("agent 工具"), "frontmatter description 不再指向 agent 工具");
        assert.ok(!AGENT_CONFIG_SKILL_MD.includes("agent 工具"), "正文无 agent 工具操作指引");
        assert.ok(!AGENT_CONFIG_SKILL_MD.includes("create / update"), "正文无 agent 工具动作语义");
        // 文件化口径的两条命名约定在正文（变更点 32）。
        assert.match(AGENT_CONFIG_SKILL_MD, /agent-编号/);
        assert.match(AGENT_CONFIG_SKILL_MD, /meta\/agents\//);
    });
});

/** 清空 seed 台账（模拟从未应用过版本化 seed 的存量库）。 */
async function clearSeedLedger(
    conn: Parameters<typeof BuiltinSkills.seed>[0],
): Promise<void> {
    await conn.execute(
        "DELETE FROM kkv_entry WHERE module = 'nm-seeds' AND key = 'agent-config'",
    );
}

describe("内置 agent-config 技能 seed 版本化升级（T-AS4）", () => {
    it("台账落后的库：无条件重种——任意旧内容（含用户改过）都升级到当前版", async () => {
        const conn = await openMemory();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const skills = freshCore(conn).get("skillsService");

        // 模拟版本落后的存量库：内容回写成任意旧态（v1 文案 / 用户改过版均同语义）
        await overwriteAgentConfig(skills, USER_EDITED_MD);
        await clearSeedLedger(conn);

        await BuiltinSkills.seed(conn);

        // 更新分支经 updateByParams 写回：frontmatter 被规范化为 YAML 引号标量 + status 行，
        // 故断言语义等价（name/description/正文与当前版常量一致），不逐字节比原文。
        const src = await readAgentConfigSource(skills);
        const parsed = SkillFrontMatterParser.parse(src ?? "");
        assert.equal(parsed.valid, true, "重种后 frontmatter 应可解析");
        assert.equal(parsed.name, "agent-config");
        assert.equal(parsed.description, SkillFrontMatterParser.parse(AGENT_CONFIG_SKILL_MD).description);
        const body = (src ?? "").split("---\n").slice(2).join("---\n");
        const constantBody = AGENT_CONFIG_SKILL_MD.split("---\n").slice(2).join("---\n");
        assert.equal(body, constantBody, "正文应升级到当前版文案");
        await conn.close();
    });

    it("稳态台账（已应用当前版）：技能在即早退，内容原样不被碰", async () => {
        const conn = await openMemory();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const skills = freshCore(conn).get("skillsService");

        // 台账已=当前版（bootstrap 首种即写入）：篡改内容后 seed 不得回写。
        await overwriteAgentConfig(skills, "稳态脏文本");
        await BuiltinSkills.seed(conn);
        assert.equal(await readAgentConfigSource(skills), "稳态脏文本");
        await conn.close();
    });

    it("T-AG2: 删除 agent-config 后 seed 补种（快路径目录缺失自愈，global 不可删门拆除的兜底）", async () => {
        const conn = await openMemory();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const skills = freshCore(conn).get("skillsService");

        // 用户/智能体经文件工具删除 agent-config 整目录（删除不再拦，M1-37）。
        unwrap(await skills.deleteByParams({ domain: "global", name: "agent-config" }));
        const afterDelete = unwrap(await skills.queryByLocation({ domain: "global" }));
        assert.ok(!afterDelete.some((s) => s.name === "agent-config"), "删除后清单不含 agent-config");

        // 台账仍是当前版——快路径必须仍探测目录缺失并补种（G-37 的执行落点）。
        await BuiltinSkills.seed(conn);
        assert.equal(await readAgentConfigSource(skills), AGENT_CONFIG_SKILL_MD, "缺失的 agent-config 按当前文案补回");
        assert.equal(AGENT_CONFIG_SEED_VERSION >= 4, true, "SEED_VERSION 已随文案改写推进");
        await conn.close();
    });
});
