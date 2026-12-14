/**
 * {@link SkillService} facade。
 *
 * 实现已整体沉没 manager/skills/skills.manager.ts（VfsPort 注入依赖与
 * VfsTreeCopyManager/ParentDirs 随迁，manager:skills → manager:vfs 单向），本文件保留
 * 应用在调的全部 9 个端口方法转调管理器（desktop skills handler、mobile
 * skills.service、prompt-preview 均有应用调用，接口方法集不变）。
 *
 * @module service/skills/impl/skills.service
 */

import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import type { EffectiveSkill } from "@/api/model/skills/effective-skill.js";
import type { SkillDomain } from "@/api/model/skills/skill.schema.js";
import type { SkillZipPreview } from "@/api/model/skills/skill-zip-preview.js";
import type { SkillImportOutcome, SkillDocBodyVariant } from "@/api/model/skills/skill-import-outcome.js";
import type { SkillFileContent, SkillInfoChanges, SkillListScope, SkillListItem, SkillLocation, SkillMoveTarget, SkillWriteParams } from "@/internal/domain/model/skills/skill-service-types.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { SkillService } from "../port/skill.port.js";

/** 技能服务门面：编排住内部行 skillsManager（conn 行间取、单树 VFS 经 vfs 函数行现造、注册表仓储按连接现造都在管理器类内取值属性自取，行为不变）。 */
export class SkillsService implements SkillService {
    private get manager() { return CoreContainer.get("skillsManager"); }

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

    async previewSkillZip(bytes: Uint8Array): Promise<Result<SkillZipPreview, AppError>> {
        return this.manager.previewSkillZip(bytes);
    }

    async importSkillZip(p: { domain: SkillDomain; projectId?: string; bytes: Uint8Array; name: string; displayName?: string; description: string }): Promise<Result<SkillImportOutcome, AppError>> {
        return this.manager.importSkillZip(p);
    }

    async createSkillDoc(p: { domain: SkillDomain; projectId?: string; name: string; displayName?: string; description: string; bodyVariant?: SkillDocBodyVariant }): Promise<Result<SkillImportOutcome, AppError>> {
        return this.manager.createSkillDoc(p);
    }
}
