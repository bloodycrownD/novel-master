/**
 * 人工新建技能的 SKILL.md 模板（纯拼装，不涉及 IO）：front matter 写
 * name / description（展示名与技能名不同时再写 displayName），正文给一段使用说明。
 * 两端表单拿它拼出唯一那条文件，再连同技能位置交给 `insert`。
 *
 * @module api/model/skills/skill-doc
 */

import { SkillFrontMatterRewriter } from "./skill-front-matter.rewriter.js";
import type { SkillDocBodyVariant } from "./skill.js";

export const SkillDoc = {
    create(name: string, description: string, displayName: string | null, bodyVariant: SkillDocBodyVariant): string {
        let body: string[];
        if (bodyVariant === "mobile") {
            body = [`# ${name}`, "", description, "", "## 使用说明", "", "- 这里描述技能的用途、触发时机与使用方式，模型会据此决定是否使用本技能。", "- 辅助文件可放在本目录或子目录（如 `references/notes.md`），", "  由模型经文件工具按需读取；正文无需内联全文。", ""];
        } else {
            body = [`# ${name}`, "", description, "", "<!-- 在这里编写技能说明。可添加辅助文件（如 references/x.md），模型会用文件工具按需读取。 -->", ""];
        }
        const values = { name, description, ...(displayName != null && displayName !== name ? { displayName } : {}) };
        return SkillFrontMatterRewriter.rewrite(body.join("\n"), values);
    },
} as const;
