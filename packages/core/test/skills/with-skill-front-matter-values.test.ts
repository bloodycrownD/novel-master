/**
 * SkillFrontMatterRewriter.rewrite 单测（T-S1）。
 *
 * 语义对齐回收前 desktop skill-zip-import.test.tsx 的既有断言
 * （替换/补全/前置补块），另覆盖单字段提交（编辑信息只改其一）。
 *
 * @module test/skills/with-skill-front-matter-values
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { SkillFrontMatterRewriter } from "../../src/internal/domain/component/skills/skill-front-matter.rewriter.js";

describe("SkillFrontMatterRewriter.rewrite（T-S1）", () => {
    it("替换既有 name/description，保留其余键与正文（含冒号描述转义）", () => {
        const source =
            "---\nname: old-name\ndescription: 旧描述\nextra: 保留\n---\n\n正文。\n";
        const out = SkillFrontMatterRewriter.rewrite(source, {
            name: "new-name",
            description: "含: 冒号的描述",
        });
        assert.match(
            out,
            /^---\nname: "new-name"\ndescription: "含: 冒号的描述"\nextra: 保留\n---\n\n正文。\n$/
        );
    });

    it("块内缺失 name/description 键时补全", () => {
        const source = "---\nname: old\n---\n\n正文。\n";
        const out = SkillFrontMatterRewriter.rewrite(source, {
            name: "old",
            description: "新描述",
        });
        assert.match(out, /name: "old"/);
        assert.match(out, /description: "新描述"/);
    });

    it("无 front matter 块时前置补一个", () => {
        const out = SkillFrontMatterRewriter.rewrite("只有正文。\n", {
            name: "n",
            description: "d",
        });
        assert.match(out, /^---\nname: "n"\ndescription: "d"\n---\n\n只有正文。\n$/);
    });

    it("仅提交 name：description 原样保留", () => {
        const source = "---\nname: old\ndescription: 原描述\n---\n\n正文。\n";
        const out = SkillFrontMatterRewriter.rewrite(source, { name: "renamed" });
        assert.match(out, /^---\nname: "renamed"\ndescription: 原描述\n---\n\n正文。\n$/);
    });

    it("仅提交 description：name 原样保留", () => {
        const source = "---\nname: old\ndescription: 旧描述\n---\n\n正文。\n";
        const out = SkillFrontMatterRewriter.rewrite(source, { description: "新描述" });
        assert.match(
            out,
            /^---\nname: old\ndescription: "新描述"\n---\n\n正文。\n$/
        );
    });

    it("无 front matter 且仅提交单字段：补块只含该字段", () => {
        const out = SkillFrontMatterRewriter.rewrite("正文。\n", { description: "d" });
        assert.match(out, /^---\ndescription: "d"\n---\n\n正文。\n$/);
    });

    it("两字段均缺省：原样返回（防御）", () => {
        const source = "---\nname: old\n---\n\n正文。\n";
        assert.equal(SkillFrontMatterRewriter.rewrite(source, {}), source);
    });

    // —— MF-1：String.replace 字符串 replacement 的 $ 序列展开防护 ——
    it("提交值含 $$ / $& / $' ：改写后读回与提交值逐字一致（不折叠/不注入/不展开）", () => {
        const source = "---\nname: old\ndescription: 旧\n---\n\n正文。\n";
        // $$ 字符串形式会折叠成单个 $；$& 会注入整个匹配行；$' 会展开为匹配后缀
        const tricky = "价格 $$ 与 $& 与 $' 三序列";
        const out = SkillFrontMatterRewriter.rewrite(source, { description: tricky });
        assert.equal(
            out,
            `---\nname: old\ndescription: ${JSON.stringify(tricky)}\n---\n\n正文。\n`,
        );
    });

    it("保留的原键值行含 $' / $` ：正文不展开进 front matter、序列不被吞", () => {
        // 仅改写 description，name 行原样保留进 replacement；字符串形式下
        // 保留行里的 $' 会把匹配块之后的正文吸入 front matter、$` 会被展开吞掉
        const source = "---\nname: \"keep $' and $` here\"\ndescription: 旧\n---\n\n正文不被吸入。\n";
        const out = SkillFrontMatterRewriter.rewrite(source, { description: "新描述" });
        assert.equal(
            out,
            "---\nname: \"keep $' and $` here\"\ndescription: \"新描述\"\n---\n\n正文不被吸入。\n",
        );
    });
});
