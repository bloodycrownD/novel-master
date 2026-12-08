/**
 * 技能双名口径单测（变更点 28，T-SK1）：
 * - 身份 name 走窄正则 SKILL_ID_PATTERN（[a-z0-9-]{1,64}）；
 * - 宽正则 SKILL_NAME_PATTERN 口径不被收窄（中文 `$` token 靠它放行）；
 * - 展示名 displayName 的管理页保存校验。
 *
 * @module test/skills/skill-name
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SKILL_ID_PATTERN, SKILL_NAME_PATTERN, SKILL_NAME_PATTERN_SOURCE, SkillName  } from "@/api/model/skills/skill-name.js";

import {  tCore  } from "../helpers/core-i18n.js";

describe("SkillName.validate（窄正则，身份 name）", () => {
    it("合法名通过：小写字母 / 数字 / 连字符，1-64 字符", () => {
        for (const name of [
            "my-skill",
            "skill2",
            "a",
            "skill-8f3a2c",
            "a".repeat(64),
        ]) {
            assert.equal(SkillName.validate(name), null, `${name} 应合法`);
            assert.ok(SKILL_ID_PATTERN.test(name));
        }
    });

    it("超长（>64 字符）被拒绝", () => {
        assert.ok(SkillName.validate("a".repeat(65)) != null);
    });

    it("大写被拒绝", () => {
        for (const name of ["My-Skill", "SKILL", "demoA"]) {
            const reason = SkillName.validate(name);
            assert.ok(reason != null, `${name} 应非法`);
            assert.match(tCore(reason!), /小写字母/);
        }
    });

    it("中文被拒绝（身份 name 不再接受排除式旧口径的宽字符）", () => {
        for (const name of ["写作助手", "技能-中文", "写文档"]) {
            assert.ok(SkillName.validate(name) != null, `${name} 应非法`);
        }
    });

    it("下划线 / 空白 / `/` / 前导点 / 空串被拒绝", () => {
        for (const name of ["my_skill", "my skill", "my\tskill", "my/skill", ".hidden", ""]) {
            assert.ok(SkillName.validate(name) != null, `${JSON.stringify(name)} 应非法`);
        }
    });
});

describe("SKILL_NAME_PATTERN（宽正则，$ token 扫描口径不被收窄）", () => {
    it("中文与宽字符名仍被宽正则放行（attachment-scanner 扫描层口径）", () => {
        for (const name of ["写作助手", "技能-中文", "my_skill", "v1.2"]) {
            assert.ok(SKILL_NAME_PATTERN.test(name), `${name} 应被宽正则放行`);
        }
        // 身份校验与扫描口径分道：同名在窄正则下被拒。
        assert.ok(SkillName.validate("写作助手") != null);
    });

    it("SKILL_NAME_PATTERN_SOURCE 可组合（$ token 捕获形态）", () => {
        const tokenRe = new RegExp(`^(\\$)(${SKILL_NAME_PATTERN_SOURCE})$`);
        const m = tokenRe.exec("$my-skill");
        assert.ok(m);
        assert.equal(m[2], "my-skill");
        // 前导 . 不会被捕获为合法 token 名
        assert.ok(!tokenRe.test("$.hidden"));
        assert.ok(!tokenRe.test("$a b"));
    });
});

describe("SkillName.validateDisplayName（展示名保存校验）", () => {
    it("中文等任意文字合法", () => {
        for (const name of ["写作助手", "翻译技能", "a.b点中间"]) {
            assert.equal(SkillName.validateDisplayName(name), null, `${name} 应合法`);
        }
    });

    it("含 `/`、空白、以 . 开头被拒绝", () => {
        for (const name of ["a/b", "a b", "a\tb", ".hidden", ""]) {
            assert.ok(SkillName.validateDisplayName(name) != null, `${JSON.stringify(name)} 应非法`);
        }
    });
});
