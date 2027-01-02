/**
 * 技能管理器：固定技能根下查 Skill 实体、合并视图、新建、改技能与删除。
 *
 * 写回一律是整篇替换：调用方交来改后的 Skill 实体，经 SkillText 转成 SKILL.md，
 * 由 SkillRepository 更新正文内容寻址，再经 vfsVersionManager.record 给 SKILL.md 记一版。
 *
 * @module domain/manager/skills/skill.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { SKILL_ENTRY_FILE } from "@/api/model/skills/skill-constants.js";
import { SkillName } from "@/api/model/skills/skill-name.js";
import { Skill, type SkillInsertParams, type SkillLocation, type SkillLocationFilter } from "@/api/model/skills/skill.js";
import { SkillText } from "@/api/model/skills/skill-text.js";
import { EVENT_VFS_EXPORT_FINISHED, EVENT_VFS_EXPORT_STARTED } from "@/api/model/events/event-types.js";
import { EffectiveSkillsCalculator } from "@/internal/domain/component/effective-skills/effective-skills.calculator.js";
import { SkillLocationValidator } from "@/internal/domain/component/skills/skill-location.validator.js";
import { SkillPathsResolver } from "@/internal/domain/component/skills/skill-paths.resolver.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class SkillManager extends BaseManager {
    protected readonly row = "skillManager";

    private get vfsManager() { return this.container.get("vfsManager"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsImportManager() { return this.container.get("vfsImportManager"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    private get skillRepository() { return this.container.get("skillRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get eventBus() { return this.container.get("eventBus"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsExportManager() { return this.container.get("vfsExportManager"); }

    /** 按位置查技能实体；location 不带 name 时列出整个域。 */
    async queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>> {
        if (location.name != null) {
            const nameOk = SkillName.validate(location.name);
            if (!nameOk.ok) {
                return Result.err(nameOk.error);
            }
        }
        return this.skillRepository.queryByLocation(location);
    }

    /** 当前项目的有效技能合并视图（global ∪ project、同名覆盖）。 */
    async queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>> {
        const [global, project] = await Promise.all([
            this.skillRepository.queryByLocation({ domain: "global" }),
            this.skillRepository.queryByLocation({ domain: "project", projectId }),
        ]);
        if (!global.ok) {
            return Result.err(global.error);
        }
        if (!project.ok) {
            return Result.err(project.error);
        }
        return Result.ok(EffectiveSkillsCalculator.compute({ global: global.value, project: project.value }));
    }

    /** 新建技能：SKILL.md 由 skill 转出，连同附加文件落进新技能目录；域内已有同名技能则拒绝。 */
    async insert(params: SkillInsertParams): Promise<Result<void, AppError>> {
        const { skill, files = [] } = params;
        const nameOk = SkillName.validate(skill.name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        const taken = await this.queryByLocation({ domain: skill.domain, projectId: skill.projectId ?? undefined, name: skill.name });
        if (!taken.ok) {
            return Result.err(taken.error);
        }
        if (taken.value.length > 0) {
            return Result.err(new AppError("SKILL_ALREADY_EXISTS", { descriptor: { key: "error.skill.already_exists", params: { skill_name: skill.name } }, skillName: skill.name }));
        }
        const root = SkillLocationValidator.rootOfDomain(skill.domain, skill.projectId ?? undefined);
        if (!root.ok) {
            return Result.err(root.error);
        }
        const targets = new Map<string, string>([[`${root.value}/${skill.name}/${SKILL_ENTRY_FILE}`, SkillText.from(skill) ?? ""]]);
        for (const file of files) {
            const relative = SkillPathsResolver.resolveRelPath(skill.name, file.path);
            if (!relative.ok) {
                return Result.err(relative.error);
            }
            targets.set(`${root.value}/${skill.name}/${relative.value}`, file.content);
        }
        const imported = await this.vfsImportManager.replaceSubtree({ targetPath: `${root.value}/${skill.name}`, files: targets, directoryPaths: [] });
        return imported.ok ? Result.ok(undefined) : Result.err(imported.error);
    }

    /** 改技能：skill 是改后的实体，location 是它现在的位置；位置变了就搬目录，然后整篇替换 SKILL.md。 */
    async updateByParams(location: SkillLocation, skill: Skill): Promise<Result<void, AppError>> {
        const nameOk = SkillName.validate(skill.name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        const currentRoot = SkillLocationValidator.rootOfDomain(location.domain, location.projectId);
        if (!currentRoot.ok) {
            return Result.err(currentRoot.error);
        }
        const root = SkillLocationValidator.rootOfDomain(skill.domain, skill.projectId ?? undefined);
        if (!root.ok) {
            return Result.err(root.error);
        }
        const oldDir = `${currentRoot.value}/${location.name}`;
        const newDir = `${root.value}/${skill.name}`;
        if (newDir !== oldDir) {
            const taken = await this.queryByLocation({ domain: skill.domain, projectId: skill.projectId ?? undefined, name: skill.name });
            if (!taken.ok) {
                return Result.err(taken.error);
            }
            if (taken.value.length > 0) {
                return Result.err(new AppError("SKILL_ALREADY_EXISTS", { descriptor: { key: "error.skill.move_target_exists", params: { skill_name: skill.name } }, skillName: skill.name }));
            }
        }
        const source = SkillText.from(skill);
        return this.transactional(async (self) => {
            if (newDir !== oldDir) {
                const parent = Path.dirname(newDir);
                if (!parent.ok) {
                    return Result.err(parent.error);
                }
                const ensured = await self.vfsManager.ensureDir(parent.value);
                if (!ensured.ok) {
                    return Result.err(ensured.error);
                }
                const moved = await self.vfsManager.mv(oldDir, newDir);
                if (!moved.ok) {
                    return Result.err(moved.error);
                }
            }
            // nm-style: keep-branch — 缺 SKILL.md 的技能只搬目录不写正文，主体保持平铺。
            if (source == null) {
                return Result.ok(undefined);
            }
            const updated = await self.skillRepository.updateByParams({ location: { domain: skill.domain, projectId: skill.projectId ?? undefined, name: skill.name }, source });
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            // 正文已替换：给 SKILL.md 记一版（内容没变不会多出版本，head_version 一起推进）。
            const recorded = await self.vfsVersionManager.record([`${newDir}/${SKILL_ENTRY_FILE}`], "user", "valid");
            return recorded.ok ? Result.ok(undefined) : Result.err(recorded.error);
        });
    }


    /** 删除整个技能目录（VFS 子树）。 */
    async deleteByParams(location: SkillLocation): Promise<Result<void, AppError>> {
        const nameOk = SkillName.validate(location.name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        const root = SkillLocationValidator.rootOfDomain(location.domain, location.projectId);
        if (!root.ok) {
            return Result.err(root.error);
        }
        const found = await this.queryByLocation({ domain: location.domain, projectId: location.projectId, name: location.name });
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value.length === 0) {
            return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found", params: { skill_name: location.name } }, skillName: location.name }));
        }
        const removed = await this.vfsEntryRepository.deleteByParams({ pathPrefix: Path.stripTrailingSlash(`${root.value}/${location.name}`) });
        return removed.ok ? Result.ok(undefined) : Result.err(removed.error);
    }

    /** 把技能目录打成 ZIP（zip 根即技能目录）：算出目录路径后交给文件树导出；导出的开始 / 结束事件在这里发，全局进度提示靠它。 */
    async exportZip(location: SkillLocation): Promise<Result<Uint8Array, AppError>> {
        const root = SkillLocationValidator.rootOfDomain(location.domain, location.projectId);
        if (!root.ok) {
            return Result.err(root.error);
        }
        const dir = `${root.value}/${location.name}`;
        this.eventBus.publish(EVENT_VFS_EXPORT_STARTED, { path: dir });
        try {
            return await this.vfsExportManager.exportZip({ baseDirectory: dir, paths: [dir] });
        } finally {
            this.eventBus.publish(EVENT_VFS_EXPORT_FINISHED, { path: dir });
        }
    }
}
