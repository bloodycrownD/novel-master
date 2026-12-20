/**
 * 技能管理器：固定技能根下查 Skill 实体、合并视图、新建（模板 / ZIP）、
 * 改技能（描述 / 展示名 / 启停 / 改名 / 移动 / SKILL.md 原文）与删除。
 *
 * 启停状态存于 SKILL.md front matter 的 status（恰好 disabled 才禁用）；
 * 改开关由本管理器经 SkillRepository 只更新正文内容寻址，不记版本历史。
 *
 * @module domain/manager/skills/skills.manager
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Completed, Cancelled, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { ZipParse } from "@/api/common/zip/zip-parse.js";
import { ZIP_MAX_ENTRY_PATH_LEN } from "@/api/common/zip/zip-limits.js";
import { BUILTIN_SKILL_NAMES } from "@/api/model/skills/builtin-skill-names.js";
import type { EffectiveSkill } from "@/api/model/skills/effective-skill.js";
import { SKILL_ENTRY_FILE } from "@/api/model/skills/skill-entry-file.js";
import { SkillFrontMatterParser } from "@/api/model/skills/skill-front-matter.js";
import { SkillName } from "@/api/model/skills/skill-name.js";
import { SkillZip } from "@/api/model/skills/skill-zip.js";
import type { SkillDomain } from "@/api/model/skills/skill.schema.js";
import {
    Skill,
    type SkillChanges,
    type SkillInsertParams,
    type SkillLocation,
    type SkillQueryParams,
} from "@/api/model/skills/skill.js";
import { SKILLS_ROOT, VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { EffectiveSkillsCalculator } from "@/internal/domain/component/effective-skills/effective-skills.calculator.js";
import { SkillFrontMatterRewriter } from "@/internal/domain/component/skills/skill-front-matter.rewriter.js";
import { VfsEntryNameValidator } from "@/internal/domain/component/vfs/vfs-entry-name.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** 技能根绝对路径；project 域缺 projectId 报 SKILL_MISSING_PROJECT_ID。 */
function skillRootOfDomain(domain: SkillDomain, projectId?: string): Result<string, AppError> {
    if (domain === "global") {
        return Result.ok(SKILLS_ROOT);
    }
    if (projectId == null || projectId.length === 0) {
        return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: "" } }, skillName: "" }));
    }
    return Result.ok(VfsRoots.skillRoot("project", projectId));
}

/** 窄口径名称校验（失败带前端可翻 descriptor）。 */
function assertValidSkillName(name: string): Result<void, AppError> {
    const invalid = SkillName.validate(name);
    if (invalid != null) {
        const error = new AppError("SKILL_INVALID_NAME", { descriptor: invalid, skillName: name });
        return Result.err(error);
    }
    return Result.ok(undefined);
}

export class SkillsManager extends BaseManager {
    protected readonly row = "skillsManager";

    private get vfsManager() { return this.container.get("vfsManager"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsImportManager() { return this.container.get("vfsImportManager"); }
    private get skillRepository() { return this.container.get("skillRepository"); }

    /** 按条件查技能；返回在途请求，取消走 Outcome 的 Cancelled 分支。 */
    queryByParams(params: SkillQueryParams): InFlightRequest<Skill[]> {
        let aborted = false;
        const run = async (): Promise<Outcome<Skill[]>> => {
            if (params.name != null) {
                const nameOk = assertValidSkillName(params.name);
                if (!nameOk.ok) {
                    return new Failed(nameOk.error);
                }
            }
            const found = await this.skillRepository.queryByParams(params);
            return aborted ? new Cancelled("user-stop") : found.ok ? new Completed(found.value) : new Failed(found.error);
        };
        const result = run();
        return {
            result,
            abort: () => {
                aborted = true;
            },
        };
    }

    /** 当前项目的有效技能合并视图（global ∪ project、同名覆盖）。 */
    async queryValidSkillByProjectId(projectId: string): Promise<Result<EffectiveSkill[], AppError>> {
        const [global, project] = await Promise.all([
            this.skillRepository.queryByParams({ domain: "global" }),
            this.skillRepository.queryByParams({ domain: "project", projectId }),
        ]);
        if (!global.ok) {
            return Result.err(global.error);
        }
        if (!project.ok) {
            return Result.err(project.error);
        }
        return Result.ok(EffectiveSkillsCalculator.compute({ global: global.value, project: project.value }));
    }

    /** 新建技能：模板文档或 ZIP 导入；域内查重与内置名保留校验后落盘。 */
    async insert(params: SkillInsertParams): Promise<Result<void, AppError>> {
        const { location, description, displayName, source } = params;
        const nameOk = assertValidSkillName(location.name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        const dup = await this.assertSkillNameFreeForCreate(location.domain, location.name, location.projectId);
        if (!dup.ok) {
            return Result.err(dup.error);
        }
        const reserved = await this.assertSkillNameNotReservedForCreate(location.domain, location.name, location.projectId);
        if (!reserved.ok) {
            return Result.err(reserved.error);
        }
        const root = skillRootOfDomain(location.domain, location.projectId);
        if (!root.ok) {
            return Result.err(root.error);
        }
        if (source.kind === "doc") {
            const variant = source.bodyVariant ?? "desktop";
            const frontMatter = ["---", `name: ${JSON.stringify(location.name)}`, `description: ${JSON.stringify(description)}`, "---", ""];
            let body: string[];
            if (variant === "mobile") {
                body = [`# ${location.name}`, "", description, "", "## 使用说明", "", "- 这里描述技能的用途、触发时机与使用方式，模型会据此决定是否使用本技能。", "- 辅助文件可放在本目录或子目录（如 `references/notes.md`），", "  由模型经技能工具按需读取；正文无需内联全文。", ""];
            } else {
                body = [`# ${location.name}`, "", description, "", "<!-- 在这里编写技能说明。可添加辅助文件（如 references/x.md），模型会经 skill 工具按需读取。 -->", ""];
            }
            let doc = [...frontMatter, ...body].join("\n");
            if (displayName != null && displayName !== location.name) {
                doc = SkillFrontMatterRewriter.rewrite(doc, { displayName });
            }
            const dirPath = Path.join(root.value, location.name);
            if (!dirPath.ok) {
                return Result.err(dirPath.error);
            }
            const entryPath = Path.join(dirPath.value, SKILL_ENTRY_FILE);
            if (!entryPath.ok) {
                return Result.err(entryPath.error);
            }
            const written = await this.vfsManager.write(entryPath.value, doc);
            return written.ok ? Result.ok(undefined) : Result.err(written.error);
        }

        const bytes = source.bytes;
        const previewResult = SkillZip.parse(bytes);
        if (!previewResult.ok) {
            return Result.err(previewResult.error);
        }
        const preview = previewResult.value;
        if (preview.skillMd == null) {
            return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: "zip root has no SKILL.md" }));
        }
        const dirPath = Path.join(root.value, location.name);
        if (!dirPath.ok) {
            return Result.err(dirPath.error);
        }
        const parsedZip = ZipParse.parse(bytes);
        if (!parsedZip.ok) {
            return Result.err(parsedZip.error);
        }
        const files = new Map<string, string>();
        const directoryPaths = new Set<string>();
        const seenPaths = new Set<string>();
        for (const [entryName, entryBytes] of parsedZip.value) {
            const lowerName = entryName.toLowerCase();
            if (lowerName === "__macosx" || lowerName.startsWith("__macosx/") || lowerName === ".ds_store" || lowerName.endsWith("/.ds_store")) {
                continue;
            }
            if (entryName.length > ZIP_MAX_ENTRY_PATH_LEN) {
                return Result.err(new AppError("VFS_ZIP_PAYLOAD_TOO_LARGE", { detail: `ZIP entry path exceeds ${ZIP_MAX_ENTRY_PATH_LEN} characters: ${entryName}` }));
            }
            if (entryName.startsWith("/") || entryName.includes("..")) {
                return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: `invalid ZIP entry path: ${entryName}` }));
            }
            const isDirectory = entryName.endsWith("/");
            const relative = entryName.replace(/\/+$/, "");
            if (relative.length === 0) {
                continue;
            }
            if (relative.toLowerCase().startsWith("projects/")) {
                return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: `cross-domain path prefix in ZIP entry: ${entryName}` }));
            }
            for (const segment of relative.split("/")) {
                if (!VfsEntryNameValidator.validate(segment).ok) {
                    return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: `invalid ZIP entry path: ${entryName}` }));
                }
            }
            const joined = Path.join(dirPath.value, relative);
            if (!joined.ok) {
                return Result.err(joined.error);
            }
            if (seenPaths.has(joined.value)) {
                return Result.err(new AppError("VFS_ZIP_DUPLICATE_PATH", { detail: `duplicate logical path: ${joined.value}` }));
            }
            seenPaths.add(joined.value);
            if (isDirectory) {
                if (entryBytes.byteLength > 0) {
                    return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: `ZIP directory entry "${entryName}" must be empty (${entryBytes.byteLength} bytes)` }));
                }
                directoryPaths.add(joined.value);
                continue;
            }
            let payload = entryBytes;
            if (entryBytes.length >= 3 && entryBytes[0] === 0xef && entryBytes[1] === 0xbb && entryBytes[2] === 0xbf) {
                payload = entryBytes.subarray(3);
            }
            const decoded = new TextDecoder("utf-8").decode(payload);
            const roundTrip = new TextEncoder().encode(decoded);
            let same = payload.length === roundTrip.length;
            for (let index = 0; same && index < payload.length; index += 1) {
                same = payload[index] === roundTrip[index];
            }
            if (!same) {
                return Result.err(new AppError("VFS_ZIP_INVALID_UTF8", { detail: `ZIP entry "${entryName}" is not valid UTF-8 text (${entryBytes.byteLength} bytes)` }));
            }
            files.set(joined.value, decoded);
        }
        const imported = await this.vfsImportManager.replaceSubtree({ targetPath: dirPath.value, files, directoryPaths: [...directoryPaths] });
        if (!imported.ok) {
            return Result.err(imported.error);
        }
        const rewriteValues = {
            ...(preview.name !== location.name ? { name: location.name } : {}),
            ...(preview.description !== description ? { description } : {}),
            ...(displayName != null && displayName !== (preview.name ?? "") ? { displayName } : {}),
        };
        if (Object.keys(rewriteValues).length > 0) {
            const rewritten = SkillFrontMatterRewriter.rewrite(preview.skillMd, rewriteValues);
            const updated = await this.skillRepository.updateByParams({ location, source: rewritten });
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            if (updated.value === 0) {
                return Result.err(new AppError("SKILL_NOT_FOUND", { detail: `Skill file not found: ${location.name}/${SKILL_ENTRY_FILE}`, skillName: location.name, path: SKILL_ENTRY_FILE, domain: location.domain }));
            }
        }
        return Result.ok(undefined);
    }

    /** 改技能：改名 / 移动 / 描述 / 展示名 / 启停 / SKILL.md 原文，按传入字段原地更新。 */
    async updateByParams(changes: SkillChanges): Promise<Result<void, AppError>> {
        const { location, newName, description, displayName, disabled, moveTo, source } = changes;
        // nm-style: keep-branch — 空变更直接返回成功，更新主体保持平铺。
        if (newName == null && description == null && displayName == null && disabled == null && moveTo == null && source == null) {
            return Result.ok(undefined);
        }
        const nameOk = assertValidSkillName(location.name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        const currentRoot = skillRootOfDomain(location.domain, location.projectId);
        if (!currentRoot.ok) {
            return Result.err(currentRoot.error);
        }
        const found = await this.skillRepository.queryByParams({ domain: location.domain, projectId: location.projectId, name: location.name });
        if (!found.ok) {
            return Result.err(found.error);
        }
        const current = found.value[0] ?? null;
        // nm-style: keep-branch — 技能不存在直接返回错误，校验与更新主体保持平铺。
        if (current == null) {
            return Result.err(new AppError("SKILL_NOT_FOUND", { detail: `Skill not found: ${location.name}`, skillName: location.name }));
        }
        const renaming = newName != null && newName !== location.name;
        if (newName != null) {
            const newNameOk = assertValidSkillName(newName);
            if (!newNameOk.ok) {
                return Result.err(newNameOk.error);
            }
        }
        if (renaming && location.domain === "global" && BUILTIN_SKILL_NAMES.has(location.name)) {
            return Result.err(new AppError("SKILL_BUILTIN_RENAME", { descriptor: { key: "error.skill.builtin_rename_forbidden", params: { skill_name: location.name } }, skillName: location.name }));
        }
        let finalDomain = location.domain;
        let finalProjectId = location.projectId;
        if (moveTo != null) {
            finalDomain = moveTo.domain;
            finalProjectId = moveTo.projectId;
            const targetRoot = skillRootOfDomain(finalDomain, finalProjectId);
            if (!targetRoot.ok) {
                return Result.err(targetRoot.error);
            }
        }
        const finalName = newName ?? location.name;
        if (displayName != null) {
            const displayInvalid = SkillName.validateDisplayName(displayName);
            if (displayInvalid != null) {
                return Result.err(new AppError("SKILL_INVALID_NAME", { descriptor: displayInvalid, skillName: location.name }));
            }
            const [globalList, projectList] = await Promise.all([
                this.skillRepository.queryByParams({ domain: "global" }),
                finalDomain === "project" && finalProjectId != null && finalProjectId.length !== 0
                    ? this.skillRepository.queryByParams({ domain: "project", projectId: finalProjectId })
                    : Promise.resolve(Result.ok([] as Skill[])),
            ]);
            if (!globalList.ok) {
                return Result.err(globalList.error);
            }
            if (!projectList.ok) {
                return Result.err(projectList.error);
            }
            const merged = EffectiveSkillsCalculator.compute({ global: globalList.value, project: projectList.value });
            const conflict = merged.find((entry) => entry.name !== location.name && (entry.displayName ?? entry.name) === displayName);
            if (conflict != null) {
                return Result.err(new AppError("SKILL_DISPLAY_NAME_DUPLICATE", { descriptor: { key: "error.skill.display_name_duplicate", params: { skill_name: conflict.name } }, skillName: conflict.name }));
            }
        }
        // nm-style: keep-branch — 无效技能禁止启停，校验错误提前返回，更新主体保持平铺。
        if (disabled != null && !current.valid) {
            return Result.err(new AppError("SKILL_INVALID", { descriptor: { key: "error.skill.invalid", params: { skill_name: location.name } }, skillName: location.name }));
        }
        if (renaming) {
            const reserved = await this.assertSkillNameNotReservedForCreate(finalDomain, finalName, finalProjectId);
            if (!reserved.ok) {
                return Result.err(reserved.error);
            }
        }

        const baseSource = source ?? current.source;
        let nextSource = baseSource;
        let writeSource = source != null;
        if (baseSource != null) {
            const parsedBase = SkillFrontMatterParser.parse(baseSource);
            if (disabled != null && !parsedBase.valid) {
                return Result.err(new AppError("SKILL_INVALID", { descriptor: { key: "error.skill.invalid", params: { skill_name: location.name } }, skillName: location.name }));
            }
            const rewriteValues = {
                ...(newName != null ? { name: newName } : {}),
                ...(description != null ? { description } : {}),
                ...(displayName != null ? { displayName } : {}),
                ...(disabled != null && (source != null || current.disabled !== disabled) ? { status: disabled ? "disabled" as const : "enabled" as const } : {}),
            };
            if (Object.keys(rewriteValues).length > 0 && parsedBase.valid) {
                nextSource = SkillFrontMatterRewriter.rewrite(baseSource, rewriteValues);
                writeSource = true;
            }
        } else if (source != null) {
            nextSource = source;
            writeSource = true;
        }

        let finalLocation: SkillLocation;
        if (finalDomain === "project") {
            finalLocation = { domain: "project", projectId: finalProjectId!, name: finalName };
        } else {
            finalLocation = { domain: "global", name: finalName };
        }
        const oldPrefix = `${currentRoot.value}/${location.name}`;
        let finalRoot: Result<string, AppError>;
        if (finalDomain === location.domain && (finalDomain === "global" || finalProjectId === location.projectId)) {
            finalRoot = currentRoot;
        } else {
            finalRoot = skillRootOfDomain(finalDomain, finalProjectId);
        }
        if (!finalRoot.ok) {
            return Result.err(finalRoot.error);
        }
        const newPrefix = `${finalRoot.value}/${finalName}`;
        const pathChanged = oldPrefix !== newPrefix;
        const dirOk = await this.assertSkillDirExists(oldPrefix, currentRoot.value);
        if (!dirOk.ok) {
            return Result.err(dirOk.error);
        }

        return this.transactional(async (self) => {
            if (pathChanged) {
                const conflict = await self.skillDirExists(newPrefix);
                if (!conflict.ok) {
                    return Result.err(conflict.error);
                }
                if (conflict.value) {
                    let descriptor: CoreMessageDescriptor;
                    if (moveTo != null) {
                        descriptor = { key: "error.skill.move_target_exists", params: { skill_name: finalName } };
                    } else {
                        descriptor = { key: "error.skill.already_exists", params: { skill_name: finalName } };
                    }
                    return Result.err(new AppError("SKILL_ALREADY_EXISTS", { descriptor, skillName: finalName }));
                }
                const parent = Path.dirname(newPrefix);
                if (!parent.ok) {
                    return Result.err(parent.error);
                }
                const ensured = await self.vfsManager.ensureDir(parent.value);
                if (!ensured.ok) {
                    return Result.err(ensured.error);
                }
                const moved = await self.vfsManager.mv(oldPrefix, newPrefix);
                if (!moved.ok) {
                    return Result.err(moved.error);
                }
            }
            if (writeSource && nextSource != null) {
                const updated = await self.skillRepository.updateByParams({ location: finalLocation, source: nextSource });
                if (!updated.ok) {
                    return Result.err(updated.error);
                }
                if (updated.value === 0) {
                    return Result.err(new AppError("SKILL_NOT_FOUND", { detail: `Skill file not found: ${finalName}/${SKILL_ENTRY_FILE}`, skillName: finalName, path: SKILL_ENTRY_FILE, domain: finalLocation.domain }));
                }
            }
            return Result.ok(undefined);
        });
    }

    /** 删除整个技能目录（VFS 子树）。 */
    async deleteByParams(location: SkillLocation): Promise<Result<void, AppError>> {
        const nameOk = assertValidSkillName(location.name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        const root = skillRootOfDomain(location.domain, location.projectId);
        if (!root.ok) {
            return Result.err(root.error);
        }
        const prefix = `${root.value}/${location.name}`;
        const dirOk = await this.assertSkillDirExists(prefix, root.value);
        if (!dirOk.ok) {
            return Result.err(dirOk.error);
        }
        return this.transactional(async (self) => {
            const removed = await self.vfsEntryRepository.deleteByParams({ pathPrefix: Path.stripTrailingSlash(prefix) });
            return removed.ok ? Result.ok(undefined) : Result.err(removed.error);
        });
    }

    /** 新建语义的内置名保留校验：目标目录不存在时拒绝占用内置名。 */
    async assertSkillNameNotReservedForCreate(domain: SkillDomain, name: string, projectId?: string): Promise<Result<void, AppError>> {
        if (!BUILTIN_SKILL_NAMES.has(name)) {
            return Result.ok(undefined);
        }
        if (domain === "project" && (projectId == null || projectId.length === 0)) {
            return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: name } }, skillName: name }));
        }
        const dirPath = Path.join(VfsRoots.skillRoot(domain, projectId), name);
        if (!dirPath.ok) {
            return Result.err(dirPath.error);
        }
        const dirExists = await this.skillDirExists(dirPath.value);
        if (!dirExists.ok) {
            return Result.err(dirExists.error);
        }
        if (!dirExists.value) {
            return Result.err(new AppError("SKILL_BUILTIN_NAME_RESERVED", { descriptor: { key: "error.skill.builtin_name_reserved", params: { skill_name: name } }, skillName: name }));
        }
        return Result.ok(undefined);
    }

    /** 技能目录存在性：目录行本身或它下面任一 entry 存在都算（排除仅前缀相近的兄弟路径）。 */
    private async skillDirExists(prefix: string): Promise<Result<boolean, AppError>> {
        const entries = await this.vfsEntryRepository.queryByPrefix(prefix);
        if (!entries.ok) {
            return Result.err(entries.error);
        }
        return Result.ok(entries.value.some((entry) => entry.path === prefix || entry.path.startsWith(`${prefix}/`)));
    }

    /** 目录不存在时返回 SKILL_NOT_FOUND。 */
    private async assertSkillDirExists(prefix: string, root: string): Promise<Result<void, AppError>> {
        const exists = await this.skillDirExists(prefix);
        if (!exists.ok) {
            return Result.err(exists.error);
        }
        if (!exists.value) {
            const name = prefix.slice(root.length + 1);
            return Result.err(new AppError("SKILL_NOT_FOUND", { detail: `Skill not found: ${name}`, skillName: name }));
        }
        return Result.ok(undefined);
    }

    /** 新建语义的域内查重：同名技能已存在时拒绝。 */
    private async assertSkillNameFreeForCreate(domain: SkillDomain, name: string, projectId?: string): Promise<Result<void, AppError>> {
        // nm-style: keep-branch — 项目技能缺 projectId 直接返回错误，查重主体保持平铺。
        if (domain === "project" && (projectId == null || projectId.length === 0)) {
            return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: name } }, skillName: name }));
        }
        const listed = await this.skillRepository.queryByParams(domain === "global" ? { domain: "global", name } : { domain: "project", projectId, name });
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        if (listed.value.length > 0) {
            return Result.err(new AppError("SKILL_ALREADY_EXISTS", { descriptor: { key: "error.skill.already_exists", params: { skill_name: name } }, skillName: name }));
        }
        return Result.ok(undefined);
    }
}
