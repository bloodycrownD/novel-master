/**
 * skills 域服务出口（`@novel-master/core/service/skills`）：技能服务端口与
 * 文档编写服务（layer-exports-plan §3.2 skills 行 svc + H1 §4-82~84）。
 * SkillFrontMatterValues / NewSkillDoc / SkillZip 三零件已收回核心，应用经
 * DefaultSkillDocService 转调（SkillZipPreview 描述符类型随端口转出）。
 * 数据契约走 `@novel-master/core/model/skills`。
 *
 * @module api/service/skills
 */

export type {
    SkillService,
    SkillListScope,
    SkillListItem,
    SkillLocation,
    SkillMoveTarget,
} from "./port/skill.port.js";
export type {
    SkillDocService,
    SkillFrontMatterValues,
    SkillDocBodyVariant,
    SkillZipPreview,
    SkillZipPreviewError,
} from "./port/skill-doc.port.js";
export { DefaultSkillDocService } from "./impl/skill-doc.service.js";
