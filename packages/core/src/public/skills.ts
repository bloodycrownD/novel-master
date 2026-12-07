/**
 * Skills 能力的公开入口。
 *
 * 下游通过 `@novel-master/core/skills` 子路径消费本 barrel，
 * 收拢 SkillService 工厂、端口与 domain 层类型/常量导出。
 *
 * @module public/skills
 */

export { SkillsServiceFactory } from "../bootstrap/skills/create-skills-service.js";
export type {
    SkillService,
    SkillListScope,
    SkillListItem,
    SkillFileContent,
    SkillLocation,
    SkillMoveTarget,
} from "../service/skills/port/skills.port.js";
export { EffectiveSkills } from "../domain/component/effective-skills/effective-skills.js";
export type {
    EffectiveSkill,
    EffectiveSkillsInput,
} from "../domain/component/effective-skills/effective-skills.js";
export { SkillFrontMatter } from "../domain/component/skills/parse-skill-front-matter.js";
export { SkillFrontMatterValues } from "../domain/component/skills/with-skill-front-matter-values.js";
export { NewSkillDoc } from "../domain/component/skills/build-new-skill-doc.js";
export { SkillZip } from "../domain/component/skills/preview-skill-zip.js";
export type { SkillZipPreview } from "../domain/component/skills/preview-skill-zip.js";
export { SKILL_ENTRY_FILE } from "../domain/component/skills/skill-paths.js";
export type {
    SkillDomain,
    SkillSummary,
} from "../domain/model/skills/skill.schema.js";
export { skillFrontMatterSchema } from "../domain/model/skills/skill.schema.js";
// 归属例外（check-public-ownership）：skills 域概念，bootstrap 只是定义处。
export { BUILTIN_SKILL_NAMES } from "../bootstrap/skills/seed-builtin-skills.js";
export {
    SKILL_NAME_PATTERN,
    SkillName,
} from "../domain/model/skills/skill-name.js";
