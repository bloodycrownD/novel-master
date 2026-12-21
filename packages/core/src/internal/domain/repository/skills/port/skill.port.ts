/**
 * 技能仓储端口：按固定技能根查询 Skill 实体、按位置改 SKILL.md 正文。
 *
 * @module domain/repository/skills/port/skill.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Skill, SkillLocation, SkillLocationFilter } from "@/api/model/skills/skill.js";

/** 改 SKILL.md 正文：location 指明技能，source 是整篇新原文。 */
export interface SkillUpdateParams {
    readonly location: SkillLocation;
    readonly source: string;
}

export interface SkillPort {
    /** 按条件扫描技能：domain 必给；project 域带 projectId；name 给了只查该技能目录。 */
    queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>>;

    /** 覆盖某个技能 SKILL.md 的正文（内容寻址写 blob + 更新条目指针；版本由管理器随后 record）。 */
    updateByParams(params: SkillUpdateParams): Promise<Result<number, AppError>>;
}
