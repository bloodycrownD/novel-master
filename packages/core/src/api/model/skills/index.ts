/**
 * skills 域数据契约出口（`@novel-master/core/model/skills`）：技能名规则、
 * 内置清单、入口文件常量、技能实体、服务入参类型、合并技能形态与纯 ZIP 解析。
 *
 * @module api/model/skills
 */

export type { SkillDomain } from "./skill.schema.js";
export { BUILTIN_SKILL_NAMES, SKILL_ENTRY_FILE } from "./skill-constants.js";
export { SKILL_NAME_PATTERN } from "./skill-name.js";
export { SkillName } from "./skill-name.js";
export { Skill } from "./skill.js";
export type { SkillDocBodyVariant, SkillFile, SkillInsertParams, SkillLocation, SkillLocationFilter, SkillPatch } from "./skill.js";
export { SkillFrontMatterParser } from "./skill-front-matter.js";
export type { ParsedSkillFrontMatter } from "./skill-front-matter.js";
export { SkillFrontMatterRewriter } from "./skill-front-matter.rewriter.js";
export type { SkillFrontMatterValues } from "./skill-front-matter.rewriter.js";
export { SkillDoc } from "./skill-doc.js";
export { SkillText } from "./skill-text.js";
export { SkillZip } from "./skill-zip.js";
export type { SkillZipInfo } from "./skill-zip.js";
