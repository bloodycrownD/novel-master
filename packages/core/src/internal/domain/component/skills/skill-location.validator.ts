/**
 * 技能位置校验：按域解析技能根目录，project 域必须有项目编号。
 *
 * @module domain/component/skills/skill-location.validator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SkillDomain } from "@/api/model/skills/skill.schema.js";
import { SKILLS_ROOT, VfsRoots } from "@/api/model/vfs/vfs-roots.js";

export const SkillLocationValidator = {
    /** 技能根绝对路径；project 域缺 projectId 报 SKILL_MISSING_PROJECT_ID。 */
    rootOfDomain(domain: SkillDomain, projectId?: string): Result<string, AppError> {
        if (domain === "global") {
            return Result.ok(SKILLS_ROOT);
        }
        if (projectId == null || projectId.length === 0) {
            return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: "" } }, skillName: "" }));
        }
        return Result.ok(VfsRoots.skillRoot("project", projectId));
    },
} as const;
