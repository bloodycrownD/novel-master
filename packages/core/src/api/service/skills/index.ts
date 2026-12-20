/**
 * skills 域服务出口（`@novel-master/core/service/skills`）：技能服务端口与实体类型。
 *
 * @module api/service/skills
 */

export type { SkillService } from "./port/skill.port.js";
export type { Skill, SkillChanges, SkillInsertParams, SkillLocation, SkillMoveTarget, SkillQueryParams } from "@/api/model/skills/skill.js";
