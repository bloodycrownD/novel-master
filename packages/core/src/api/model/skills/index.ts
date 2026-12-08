/**
 * skills 域数据契约出口（`@novel-master/core/model/skills`）：技能名规则、
 * 内置清单、入口文件常量与生效技能形态（layer-exports-plan §3.2 skills 行
 * mdl 段）。服务端口与 zip / front matter 零件走
 * `@novel-master/core/service/skills`。
 *
 * @module api/model/skills
 */

export type { SkillDomain } from "@/internal/domain/model/skills/skill.schema.js";
export { SKILL_ENTRY_FILE } from "@/internal/domain/component/skills/skill-paths.js";
export { BUILTIN_SKILL_NAMES } from "@/internal/domain/model/skills/builtin-skill-names.js";
export { SKILL_NAME_PATTERN } from "@/internal/domain/model/skills/skill-name.js";
export type { SkillName } from "@/internal/domain/model/skills/skill-name.js";
export type { EffectiveSkill } from "@/internal/domain/component/effective-skills/effective-skills.js";
