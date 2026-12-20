/**
 * {@link SkillService} facade：薄转调内部行 skillsManager。
 *
 * @module service/skills/impl/skills.service
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { EffectiveSkill } from "@/api/model/skills/effective-skill.js";
import type { Skill, SkillChanges, SkillInsertParams, SkillLocation, SkillQueryParams } from "@/api/model/skills/skill.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { SkillService } from "../port/skill.port.js";

export class SkillsService implements SkillService {
    private get manager() { return CoreContainer.get("skillsManager"); }

    queryByParams(params: SkillQueryParams): InFlightRequest<Skill[]> {
        return this.manager.queryByParams(params);
    }

    async queryValidSkillByProjectId(projectId: string): Promise<Result<EffectiveSkill[], AppError>> {
        return this.manager.queryValidSkillByProjectId(projectId);
    }

    async insert(params: SkillInsertParams): Promise<Result<void, AppError>> {
        return this.manager.insert(params);
    }

    async updateByParams(changes: SkillChanges): Promise<Result<void, AppError>> {
        return this.manager.updateByParams(changes);
    }

    async deleteByParams(location: SkillLocation): Promise<Result<void, AppError>> {
        return this.manager.deleteByParams(location);
    }
}
