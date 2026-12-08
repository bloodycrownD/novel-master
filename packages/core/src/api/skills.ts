/**
 * Skills 能力的公开入口。
 *
 * 下游通过 `@novel-master/core/skills` 子路径消费本 barrel，
 * 收拢 SkillService 工厂、端口与 domain 层类型/常量导出。
 *
 * @module api/skills
 */

export type {
    SkillService,
    SkillListScope,
    SkillListItem,
    SkillLocation,
    SkillMoveTarget,
} from "./service/skills/port/skill.port.js";
export type { EffectiveSkill } from "../internal/domain/component/effective-skills/effective-skills.js";
export { SkillFrontMatterValues } from "../internal/domain/component/skills/with-skill-front-matter-values.js";
export { NewSkillDoc } from "../internal/domain/component/skills/build-new-skill-doc.js";
export { SkillZip } from "../internal/domain/component/skills/preview-skill-zip.js";
export type { SkillZipPreview } from "../internal/domain/component/skills/preview-skill-zip.js";
export { SKILL_ENTRY_FILE } from "../internal/domain/component/skills/skill-paths.js";
export type { SkillDomain } from "../internal/domain/model/skills/skill.schema.js";
// 归属例外（check-public-ownership）：skills 域概念，model 只是定义处。
export { BUILTIN_SKILL_NAMES } from "../internal/domain/model/skills/builtin-skill-names.js";
export {
    SKILL_NAME_PATTERN,
    SkillName,
} from "../internal/domain/model/skills/skill-name.js";
