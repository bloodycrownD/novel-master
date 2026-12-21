/**
 * {@link SkillService} facade：薄转调内部行 skillsManager。
 *
 * @module service/skills/impl/skills.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

import type { Skill, SkillInsertParams, SkillLocation, SkillLocationFilter } from "@/api/model/skills/skill.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { SkillService } from "../port/skill.port.js";

export class SkillsService implements SkillService {
    private get manager() { return CoreContainer.get("skillsManager"); }

    async queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>> {
        return this.manager.queryByLocation(location);
    }

    async queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>> {
        return this.manager.queryValidSkillByProjectId(projectId);
    }

    async insert(params: SkillInsertParams): Promise<Result<void, AppError>> {
        return this.manager.insert(params);
    }

    async updateByParams(location: SkillLocation, skill: Skill): Promise<Result<void, AppError>> {
        return this.manager.updateByParams(location, skill);
    }

    async deleteByParams(location: SkillLocation): Promise<Result<void, AppError>> {
        return this.manager.deleteByParams(location);
    }
}
