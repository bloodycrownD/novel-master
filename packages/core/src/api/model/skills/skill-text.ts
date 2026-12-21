/**
 * Skill 实体 → SKILL.md 文本的单源转换：front matter 的 name / description /
 * displayName / status 按实体字段重写，其余键与正文保留。
 *
 * 无效技能（缺 SKILL.md 或 front matter 解析不过）原样返回 source，不顺手改写。
 *
 * @module api/model/skills/skill-text
 */

import type { Skill } from "./skill.js";
import { SkillFrontMatterRewriter } from "./skill-front-matter.rewriter.js";

export const SkillText = {
    /** 实体转文本；缺 SKILL.md 时为 null。 */
    from(skill: Skill): string | null {
        // nm-style: keep-branch — 无效技能原样返回，属早返回的入参防御，重写主体保持平铺。
        if (skill.source == null || !skill.valid) {
            return skill.source;
        }
        return SkillFrontMatterRewriter.rewrite(skill.source, {
            name: skill.name,
            ...(skill.description != null ? { description: skill.description } : {}),
            ...(skill.displayName != null ? { displayName: skill.displayName } : {}),
            status: skill.disabled ? "disabled" : "enabled",
        });
    },
} as const;
