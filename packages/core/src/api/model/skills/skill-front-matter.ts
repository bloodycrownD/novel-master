/**
 * SKILL.md front matter 解析（FrontMatter.splitMarkdown + parseText("yaml")）。
 *
 * 解析失败不抛错，产出有效性标记与无效原因——无效技能保留在清单里，
 * 管理界面展示原因并可修复。status 是弱字段：非标准字段、不做校验，
 * 只有恰好等于字符串 `disabled` 才算禁用，其他值与缺失一律按启用。
 *
 * @module api/model/skills/skill-front-matter
 */

import { FrontMatter } from "@/api/common/util/front-matter.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import type { MessageLike } from "@/api/common/i18n/index.js";
import { LocalizedMessage } from "@/api/common/i18n/localized-message.js";
import { SerializationParseText } from "@/api/common/serialization/serialization-parse-text.js";
import { skillFrontMatterSchema } from "./skill.schema.js";

/** front matter 解析结果（含有效性标记与无效原因；invalidReason 供 UI 翻译）。 */
export interface ParsedSkillFrontMatter {
    readonly valid: boolean;
    readonly invalidReason?: MessageLike;
    readonly name: string | null;
    readonly description: string | null;
    readonly displayName: string | null;
    readonly disabled: boolean;
}

export const SkillFrontMatterParser = {
    /** 尽力从原始映射里提取字段（无效时也保留可展示的部分元数据）。 */
    pickStringField(raw: unknown, key: string): string | null {
        if (Guards.isRecord(raw)) {
            const value = Coerce.strictText(raw[key]);
            return value != null && value.length > 0 ? value : null;
        }
        return null;
    },

    /**
   * 解析 SKILL.md 全文，产出 front matter 元数据与有效性。
   *
   * 有效 = front matter 存在、YAML 可解析、且通过 skillFrontMatterSchema
   * （name 与 description 非空，无未知键；status 弱字段放行）。
   */
    parse(source: string): ParsedSkillFrontMatter {
        const split = FrontMatter.splitMarkdown(source);
        // nm-style: keep-branch — front matter 缺失直接判无效，解析主体放后面。
        if (split.frontMatterLines === null) {
            return { valid: false, invalidReason: { key: "error.skill.front_matter_missing" }, name: null, description: null, displayName: null, disabled: false };
        }

        const text = SerializationParseText.parse(split.frontMatterLines.join("\n"), "yaml");
        if (!text.ok) {
            const message = text.error.message;
            return { valid: false, invalidReason: { key: "error.skill.front_matter_unparsable", params: { message } }, name: null, description: null, displayName: null, disabled: false };
        }
        const raw: unknown = text.value;
        const disabled = Guards.isRecord(raw) && raw.status === "disabled";

        const parsed = skillFrontMatterSchema.safeParse(raw);
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            return {
                valid: false,
                invalidReason: { key: "error.skill.front_matter_field_invalid", params: { message: LocalizedMessage.paramOf(issue?.message ?? "unknown") } },
                name: SkillFrontMatterParser.pickStringField(raw, "name"),
                description: SkillFrontMatterParser.pickStringField(raw, "description"),
                displayName: SkillFrontMatterParser.pickStringField(raw, "displayName"),
                disabled,
            };
        }

        return { valid: true, name: parsed.data.name, description: parsed.data.description, displayName: parsed.data.displayName ?? null, disabled };
    },
} as const;
