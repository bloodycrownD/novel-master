/**
 * SkillService 能力契约：两域技能查询 / 合并视图 / 新建 / 更新 / 删除 / 导出 ZIP。
 *
 * @module api/service/skills/port/skill.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

import type { Skill, SkillInsertParams, SkillLocation, SkillLocationFilter } from "@/api/model/skills/skill.js";
import type { SkillZipInfo } from "@/api/model/skills/skill-zip.js";

export interface SkillService {
    /** 按条件查技能实体。 */
    queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>>;

    /** 当前项目的有效技能合并视图（global ∪ project、同名项目覆盖）。 */
    queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>>;

    /** 新建技能：SKILL.md 由 skill 转出，连同附加文件落盘；域内同名查重。 */
    insert(params: SkillInsertParams): Promise<Result<void, AppError>>;

    /** 改技能：location 是技能现在的位置，skill 是改后的实体；位置变了搬目录，SKILL.md 整篇替换。 */
    updateByParams(location: SkillLocation, skill: Skill): Promise<Result<void, AppError>>;

    /** 删除整个技能目录。 */
    deleteByParams(location: SkillLocation): Promise<Result<void, AppError>>;

    /** 把技能目录打成 ZIP 字节（zip 根即技能目录）。 */
    exportZip(location: SkillLocation): Promise<Result<Uint8Array, AppError>>;

    /** 解析技能 ZIP 字节（导入表单预填用）；异步，期间发文件树导入的开始 / 结束事件。 */
    parseZip(bytes: Uint8Array): Promise<Result<SkillZipInfo, AppError>>;
}
