/**
 * skills 域数据契约出口（`@novel-master/core/model/skills`）：技能名规则、
 * 内置清单、入口文件常量与生效技能形态（layer-exports-plan §3.2 skills 行
 * mdl 段）。服务端口与 zip / front matter 零件走
 * `@novel-master/core/service/skills`。
 *
 * @module api/model/skills
 */

export type { SkillDomain } from "./skill.schema.js";
export { SKILL_ENTRY_FILE } from "./skill-entry-file.js";
export { BUILTIN_SKILL_NAMES } from "./builtin-skill-names.js";
export { SKILL_NAME_PATTERN } from "./skill-name.js";
// SkillName 本体是 const 校验器（validate / validateDisplayName），desktop/mobile 经值消费；
// export type 会让消费方 TS1362（值用法撞 type-only 导出）。
export { SkillName } from "./skill-name.js";
export type { EffectiveSkill } from "./effective-skill.js";
export type { SkillZipPreview } from "./skill-zip-preview.js";
export type { SkillImportOutcome, SkillDocBodyVariant } from "./skill-import-outcome.js";
