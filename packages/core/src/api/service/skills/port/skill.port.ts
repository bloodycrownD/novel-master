/**
 * SkillService 能力契约：两域技能查询 / 合并视图 / 新建 / 更新 / 删除。
 *
 * @module api/service/skills/port/skill.port
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { EffectiveSkill } from "@/api/model/skills/effective-skill.js";
import type { Skill, SkillChanges, SkillInsertParams, SkillLocation, SkillQueryParams } from "@/api/model/skills/skill.js";

export interface SkillService {
    /** 按条件查技能实体；返回在途请求，await `.result` 取 Outcome，取消调 `abort()`。 */
    queryByParams(params: SkillQueryParams): InFlightRequest<Skill[]>;

    /** 当前项目的有效技能合并视图（global ∪ project、同名项目覆盖）。 */
    queryValidSkillByProjectId(projectId: string): Promise<Result<EffectiveSkill[], AppError>>;

    /** 新建技能：模板文档 / ZIP 导入；域内查重与内置名保留校验后落盘。 */
    insert(params: SkillInsertParams): Promise<Result<void, AppError>>;

    /** 改技能：改名 / 移动 / 描述 / 展示名 / 启停 / SKILL.md 原文，按传入字段更新。 */
    updateByParams(changes: SkillChanges): Promise<Result<void, AppError>>;

    /** 删除整个技能目录。 */
    deleteByParams(location: SkillLocation): Promise<Result<void, AppError>>;
}
