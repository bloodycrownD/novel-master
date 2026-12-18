/**
 * skills 域服务出口（`@novel-master/core/service/skills`）：技能服务端口
 * （layer-exports-plan §3.2 skills 行 svc）。文档编写服务（§4-82~84）已整体
 * 撤出——SkillFrontMatterRewriter / NewSkillDoc / SkillZipScanner 三纯零件改
 * `@novel-master/core/common` 直接导出（SkillZipPreview 描述符类型随零件转出）。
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
