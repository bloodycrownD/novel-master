/**
 * {@link SkillService} facade。
 *
 * 实现已整体沉没 manager/skills/skills.manager.ts（VfsService 注入依赖与
 * VfsTreeCopy/ParentDirs 随迁，manager:skills → manager:vfs 单向），本文件保留
 * 应用在调的全部 9 个端口方法转调管理器（desktop skills handler、mobile
 * skills.service、prompt-preview 均有应用调用，接口方法集不变）。
 *
 * @module service/skills/impl/skills.service
 */

import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import type { EffectiveSkill } from "@/internal/domain/component/effective-skills/effective-skills.js";
import type { SkillDomain } from "@/api/model/skills/skill.schema.js";
import type { SkillFileContent, SkillInfoChanges, SkillListScope, SkillListItem, SkillLocation, SkillMoveTarget, SkillWriteParams } from "@/internal/domain/model/skills/skill-service-types.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { SkillsManager } from "@/internal/domain/manager/skills/skills.manager.js";
import type { SkillService } from "../port/skill.port.js";

export class SkillsService implements SkillService {
    constructor(private readonly manager: SkillsManager) {}

    async listSkills(scope: SkillListScope, hooks?: LongTaskHooks): Promise<Outcome<SkillListItem[]>> {
        return this.manager.listSkills(scope, hooks);
    }

    async effectiveSkills(projectId: string): Promise<Result<EffectiveSkill[], AppError>> {
        return this.manager.effectiveSkills(projectId);
    }

    async readSkillFile(domain: SkillDomain | undefined, name: string, path?: string, projectId?: string): Promise<Result<SkillFileContent, AppError>> {
        return this.manager.readSkillFile(domain, name, path, projectId);
    }

    async writeSkillFile(p: SkillWriteParams): Promise<Result<{ version: number }, AppError>> {
        return this.manager.writeSkillFile(p);
    }

    async assertSkillNameNotReservedForCreate(domain: SkillDomain, name: string, projectId?: string): Promise<Result<void, AppError>> {
        return this.manager.assertSkillNameNotReservedForCreate(domain, name, projectId);
    }

    async setDisabled(scope: SkillListScope, name: string, disabled: boolean): Promise<Result<void, AppError>> {
        return this.manager.setDisabled(scope, name, disabled);
    }

    async deleteSkill(location: SkillLocation): Promise<Result<void, AppError>> {
        return this.manager.deleteSkill(location);
    }

    async updateSkillInfo(location: SkillLocation, changes: SkillInfoChanges): Promise<Result<void, AppError>> {
        return this.manager.updateSkillInfo(location, changes);
    }

    async moveSkill(from: SkillLocation, to: SkillMoveTarget): Promise<Result<void, AppError>> {
        return this.manager.moveSkill(from, to);
    }
}
