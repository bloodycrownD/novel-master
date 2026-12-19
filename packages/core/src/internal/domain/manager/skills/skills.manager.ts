/**
 * SkillsManager：两域（全局 / 项目）技能的清单、合并视图、文件读写、启停、改名、移动、删除与 ZIP 导入。
 *
 * 技能文件走单树 VfsManager，两域由绝对前缀 `/meta/skills/{name}/` 与
 * `/projects/{pid}/meta/skills/{name}/` 区分；整目录删除直接删 vfs_entry 子树。
 * 启停状态存 `skill_register` 注册表（范围 + 技能名 → 是否启用，无行 = 启用），
 * 只在用户拨开关时写入；目录里消失的技能留下的孤儿行由 skill-register-gc 后台清理。
 * 对外方法与 SkillService 端口一一对应，事务内的读写经事务范围容器取得（skillsManager 在 CORE_SCOPE_KEYS）。
 *
 * @module domain/manager/skills/skills.manager
 */

import type { VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import { assert } from "@/api/common/util/assert.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { ZipParse } from "@/api/common/zip/zip-parse.js";
import { ZIP_MAX_ENTRY_PATH_LEN } from "@/api/common/zip/zip-limits.js";
import { VfsEntryNameValidator } from "@/internal/domain/component/vfs/vfs-entry-name.validator.js";
import { Outcome, Completed, Failed } from "@/api/common/errors/outcome.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import { BUILTIN_SKILL_NAMES } from "@/api/model/skills/builtin-skill-names.js";
import { SkillFrontMatterParser } from "@/internal/domain/component/skills/skill-front-matter.parser.js";
import { SkillPathsResolver } from "@/internal/domain/component/skills/skill-paths.resolver.js";
import { SKILL_ENTRY_FILE } from "@/api/model/skills/skill-entry-file.js";
import { SKILLS_ROOT, VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { SkillFrontMatterRewriter } from "@/internal/domain/component/skills/skill-front-matter.rewriter.js";
import { SkillZipScanner } from "@/internal/domain/component/skills/skill-zip.scanner.js";
import { NewSkillDoc } from "@/internal/domain/component/skills/new-skill-doc-builder.js";
import type { SkillZipPreview } from "@/api/model/skills/skill-zip-preview.js";
import type { SkillImportOutcome, SkillDocBodyVariant } from "@/api/model/skills/skill-import-outcome.js";
import { EffectiveSkillsCalculator } from "@/internal/domain/component/effective-skills/effective-skills.calculator.js";
import type { EffectiveSkill } from "@/api/model/skills/effective-skill.js";
import type { SkillDomain } from "@/api/model/skills/skill.schema.js";
import { SkillName } from "@/api/model/skills/skill-name.js";
import type { SkillFileContent, SkillInfoChanges, SkillListItem, SkillListScope, SkillLocation, SkillMoveTarget, SkillWriteParams } from "@/internal/domain/model/skills/skill-service-types.js";

const log = LogFactory.create("skills");

/** 把技能内相对路径解析为受控形态：缺省 SKILL.md，禁 `..` 段，归一化后必须仍在技能目录内。 */
function resolveSkillRelPath(name: string, path: string | undefined): Result<string, AppError> {
    const resolved = SkillPathsResolver.resolveRelPathCore(name, path);
    if (resolved.ok) {
        return Result.ok(resolved.rel);
    }
    if (resolved.reason === "cross_root") {
        return Result.err(resolved.error);
    }
    const reason: CoreMessageDescriptor = { key: `error.skill.invalid_path.${resolved.reason}` };
    return Result.err(new AppError("SKILL_INVALID_PATH", { descriptor: reason, path: String(path ?? SKILL_ENTRY_FILE) }));
}

/** 域 → 技能目录绝对根；project 域缺 projectId 返回 Err。 */
function skillRootOfDomain(domain: SkillDomain, projectId?: string): Result<string, AppError> {
    if (domain === "global") {
        return Result.ok(SKILLS_ROOT);
    }
    if (projectId == null || projectId.length === 0) {
        return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: "" } }, skillName: "" }));
    }
    return Result.ok(VfsRoots.skillRoot("project", projectId));
}

/** 范围 → 注册表 scopeKey（固定 `'global'` 或 `project:{pid}`，与技能路径前缀无关）。 */
function skillScopeKey(scope: SkillListScope): string {
    return scope === "global" ? "global" : `project:${scope.projectId}`;
}

/** 显式校验技能名；非法返回 SKILL_INVALID_NAME。 */
function assertValidSkillName(name: string): Result<void, AppError> {
    const reason = SkillName.validate(name);
    return reason != null ? Result.err(new AppError("SKILL_INVALID_NAME", { descriptor: reason, skillName: name })) : Result.ok(undefined);
}

export class SkillsManager extends BaseManager {
    protected readonly row = "skillsManager";

    private get vfsManager() { return this.container.get("vfsManager"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    // nm-style: keep-public — 依赖统一写成私有取值属性，单点引用也保留。
    private get vfsImportManager() { return this.container.get("vfsImportManager"); }
    private get skillRegisterRepository() { return this.container.get("skillRegisterRepository"); }

    async listSkills(scope: SkillListScope, hooks?: LongTaskHooks): Promise<Outcome<SkillListItem[]>> {
        const domain: SkillDomain = scope === "global" ? "global" : "project";
        const root = skillRootOfDomain(domain, scope === "global" ? undefined : scope.projectId);
        if (!root.ok) {
            return new Failed(root.error);
        }
        const listed = await this.vfsManager.tree(root.value);
        let entries: VfsEntryMeta[];
        if (listed.ok) {
            entries = listed.value;
        } else if (AppErrorOps.is(listed.error, "VFS_NOT_FOUND")) {
            return new Completed([]);
        } else {
            return new Failed(listed.error);
        }

        const rootPrefix = `${root.value}/`;
        const filesBySkill = new Map<string, string[]>();
        for (const entry of entries) {
            if (!entry.path.startsWith(rootPrefix)) {
                continue;
            }
            const rel = entry.path.slice(rootPrefix.length);
            const slash = rel.indexOf("/");
            if (slash < 0 || entry.kind !== "file") {
                continue;
            }
            const skillName = rel.slice(0, slash);
            const files = filesBySkill.get(skillName) ?? [];
            files.push(rel.slice(slash + 1));
            filesBySkill.set(skillName, files);
        }

        const items: Omit<SkillListItem, "enabled">[] = [];
        for (const [name, files] of filesBySkill) {
            const hit = hooks?.checkpoint?.();
            if (hit != null) {
                return hit;
            }
            let source: string | null = null;
            if (files.includes(SKILL_ENTRY_FILE)) {
                const read = await this.vfsManager.read(`${root.value}/${name}/${SKILL_ENTRY_FILE}`);
                if (read.ok) {
                    source = read.value.content;
                }
            }
            const sortedFiles = [...files].sort();
            let description: string | null = null;
            let displayName: string | null = null;
            let valid = false;
            let invalidReason: SkillListItem["invalidReason"];
            if (source == null) {
                invalidReason = { key: "error.skill.entry_file_missing" };
            } else {
                const parsed = SkillFrontMatterParser.parse(source);
                description = parsed.description;
                displayName = parsed.displayName;
                if (parsed.valid && parsed.name != null && parsed.name !== name) {
                    invalidReason = { key: "error.skill.name_dir_mismatch", params: { fm_name: parsed.name, dir: name } };
                } else {
                    valid = parsed.valid;
                    invalidReason = parsed.invalidReason;
                }
            }
            items.push({
                name,
                description,
                displayName,
                domain,
                valid,
                ...(invalidReason != null ? { invalidReason } : {}),
                files: sortedFiles,
            });
        }
        items.sort((a, b) => a.name.localeCompare(b.name));

        const scopeKey = skillScopeKey(scope);
        let disabledNames: ReadonlySet<string> = new Set();
        try {
            const listed = await this.skillRegisterRepository.listDisabledNames(scopeKey);
            if (listed.ok) {
                disabledNames = new Set(listed.value);
            } else {
                log.warn("注册表关闭名单读取失败（按无行=启用显示）", { scopeKey, error: listed.error });
            }
        } catch (error) {
            log.warn("注册表关闭名单读取失败（按无行=启用显示）", { scopeKey, error });
        }
        return new Completed(items.map((item) => ({ ...item, enabled: !disabledNames.has(item.name) })));
    }

    async effectiveSkills(projectId: string): Promise<Result<EffectiveSkill[], AppError>> {
        const [global, project, globalDisabled, projectDisabled] = await Promise.all([this.listSkills("global"), this.listSkills({ projectId }), this.skillRegisterRepository.listDisabledNames("global"), this.skillRegisterRepository.listDisabledNames(skillScopeKey({ projectId }))]);
        if (global.kind === "failed") {
            return Result.err(global.error);
        }
        if (project.kind === "failed") {
            return Result.err(project.error);
        }
        if (!globalDisabled.ok) {
            return Result.err(globalDisabled.error);
        }
        if (!projectDisabled.ok) {
            return Result.err(projectDisabled.error);
        }
        assert(global.kind === "completed" && project.kind === "completed", "effectiveSkills 不注入 hooks，listSkills 不应产生中断");
        return Result.ok(EffectiveSkillsCalculator.compute({ global: global.value, project: project.value, globalDisabledNames: globalDisabled.value, projectDisabledNames: projectDisabled.value }));
    }

    async readSkillFile(domain: SkillDomain | undefined, name: string, path?: string, projectId?: string): Promise<Result<SkillFileContent, AppError>> {
        if (name.includes("/")) {
            return Result.err(new AppError("SKILL_INVALID_NAME", { descriptor: { key: "error.skill.invalid_name.slash" }, skillName: name }));
        }
        const rel = resolveSkillRelPath(name, path);
        if (!rel.ok) {
            return Result.err(rel.error);
        }
        const relPath = rel.value;
        let candidates: SkillDomain[];
        if (domain != null) {
            candidates = [domain];
        } else if (projectId != null && projectId.length > 0) {
            candidates = ["project", "global"];
        } else {
            candidates = ["global"];
        }
        for (const candidate of candidates) {
            const root = skillRootOfDomain(candidate, projectId);
            if (!root.ok) {
                return Result.err(root.error);
            }
            const result = await this.vfsManager.read(`${root.value}/${name}/${relPath}`);
            if (result.ok) {
                return Result.ok({ domain: candidate, name, path: relPath, content: result.value.content, version: result.value.version });
            }
            if (!AppErrorOps.is(result.error, "VFS_NOT_FOUND")) {
                return Result.err(result.error);
            }
        }
        if (domain != null) {
            const otherDomain: SkillDomain = domain === "global" ? "project" : "global";
            const exists = await this.otherDomainHasFile(otherDomain, name, relPath, projectId);
            let hint: CoreMessageDescriptor;
            if (exists === false) {
                hint = { key: "error.skill.not_found_in_domain_hint.read_neither_domain", params: { other_domain: otherDomain } };
            } else {
                hint = { key: "error.skill.not_found_in_domain_hint.read_other_domain", params: { other_domain: otherDomain } };
            }
            return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found_in_domain", params: { name, domain, path: relPath, hint } }, skillName: name, path: relPath, domain }));
        }
        return Result.err(new AppError("SKILL_NOT_FOUND", { detail: `Skill file not found: ${name}/${relPath}`, skillName: name, path: relPath }));
    }

    async writeSkillFile(p: SkillWriteParams): Promise<Result<void, AppError>> {
        const { domain, name, path, content, projectId, builtinSeed } = p;
        if (domain == null) {
            return Result.err(new AppError("SKILL_MISSING_DOMAIN", { descriptor: { key: "error.skill.missing_domain", params: { skill_name: name } }, skillName: name }));
        }
        const nameOk = assertValidSkillName(name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        const rel = resolveSkillRelPath(name, path);
        if (!rel.ok) {
            return Result.err(rel.error);
        }
        const root = skillRootOfDomain(domain, projectId);
        if (!root.ok) {
            return Result.err(root.error);
        }
        if (BUILTIN_SKILL_NAMES.has(name) && builtinSeed !== true) {
            const reserved = await this.assertSkillNameNotReservedForCreate(domain, name, projectId);
            if (!reserved.ok) {
                return Result.err(reserved.error);
            }
        }
        const written = await this.vfsManager.write(`${root.value}/${name}/${rel.value}`, content);
        if (written.ok) {
            return Result.ok(undefined);
        }
        if (!AppErrorOps.is(written.error, "VFS_NOT_FOUND")) {
            return Result.err(written.error);
        }
        const otherDomain: SkillDomain = domain === "global" ? "project" : "global";
        const exists = await this.otherDomainHasFile(otherDomain, name, rel.value, projectId);
        let hint: CoreMessageDescriptor;
        if (exists === true) {
            hint = { key: "error.skill.not_found_in_domain_hint.other_domain", params: { other_domain: otherDomain } };
        } else if (exists === false) {
            hint = { key: "error.skill.not_found_in_domain_hint.neither_domain", params: { domain, other_domain: otherDomain } };
        } else {
            hint = { key: "error.skill.not_found_in_domain_hint.probe_failed", params: { other_domain: otherDomain } };
        }
        return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found_in_domain", params: { name, domain, path: rel.value, hint } }, skillName: name, path: rel.value, domain }));
    }

    async setDisabled(scope: SkillListScope, name: string, disabled: boolean): Promise<Result<void, AppError>> {
        const nameOk = assertValidSkillName(name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        if (scope !== "global" && (scope.projectId == null || scope.projectId.length === 0)) {
            return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: name } }, skillName: name }));
        }
        return this.skillRegisterRepository.setEnabled(skillScopeKey(scope), name, !disabled);
    }

    async deleteSkill(location: SkillLocation): Promise<Result<void, AppError>> {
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
            const treeRemoved = await self.vfsEntryRepository.deleteByParams({ pathPrefix: Path.stripTrailingSlash(prefix) });
            if (!treeRemoved.ok) {
                return Result.err(treeRemoved.error);
            }
            if (location.domain === "project") {
                return self.skillRegisterRepository.removeRow(skillScopeKey({ projectId: location.projectId! }), location.name);
            }
            return self.skillRegisterRepository.removeAllScopesByName(location.name);
        });
    }

    async updateSkillInfo(location: SkillLocation, changes: SkillInfoChanges): Promise<Result<void, AppError>> {
        const { newName, description, displayName } = changes;
        if (newName == null && description == null && displayName == null) {
            return Result.ok(undefined);
        }
        const renaming = newName != null && newName !== location.name;

        if (newName != null) {
            const nameOk = assertValidSkillName(newName);
            if (!nameOk.ok) {
                return Result.err(nameOk.error);
            }
        }
        if (displayName != null) {
            const displayInvalid = SkillName.validateDisplayName(displayName);
            if (displayInvalid != null) {
                return Result.err(new AppError("SKILL_INVALID_NAME", { descriptor: displayInvalid, skillName: location.name }));
            }
            const globalList = await this.listSkills("global");
            if (globalList.kind === "failed") {
                return Result.err(globalList.error);
            }
            let projectList: Outcome<SkillListItem[]>;
            if (location.projectId != null && location.projectId.length > 0) {
                projectList = await this.listSkills({ projectId: location.projectId });
            } else {
                projectList = new Completed([]);
            }
            if (projectList.kind === "failed") {
                return Result.err(projectList.error);
            }
            assert(globalList.kind === "completed" && projectList.kind === "completed", "listSkills 不注入 hooks，不应产生中断");
            const merged = EffectiveSkillsCalculator.compute({ global: globalList.value, project: projectList.value, globalDisabledNames: [], projectDisabledNames: [] });
            const conflict = merged.find((s) => s.name !== location.name && (s.displayName ?? s.name) === displayName);
            if (conflict != null) {
                return Result.err(new AppError("SKILL_DISPLAY_NAME_DUPLICATE", { descriptor: { key: "error.skill.display_name_duplicate", params: { skill_name: conflict.name } }, skillName: conflict.name }));
            }
        }
        if (renaming && location.domain === "global" && BUILTIN_SKILL_NAMES.has(location.name)) {
            return Result.err(new AppError("SKILL_BUILTIN_RENAME", { descriptor: { key: "error.skill.builtin_rename_forbidden", params: { skill_name: location.name } }, skillName: location.name }));
        }
        if (renaming) {
            const reserved = await this.assertSkillNameNotReservedForCreate(location.domain, newName!, location.projectId);
            if (!reserved.ok) {
                return Result.err(reserved.error);
            }
        }

        const root = skillRootOfDomain(location.domain, location.projectId);
        if (!root.ok) {
            return Result.err(root.error);
        }
        const oldPrefix = `${root.value}/${location.name}`;
        const newPrefix = renaming ? `${root.value}/${newName}` : oldPrefix;
        const dirOk = await this.assertSkillDirExists(oldPrefix, root.value);
        if (!dirOk.ok) {
            return Result.err(dirOk.error);
        }

        return this.transactional(async (self) => {
            if (renaming) {
                const conflict = await self.skillDirExists(newPrefix);
                if (!conflict.ok) {
                    return Result.err(conflict.error);
                }
                if (conflict.value) {
                    return Result.err(new AppError("SKILL_ALREADY_EXISTS", { descriptor: { key: "error.skill.already_exists", params: { skill_name: newName! } }, skillName: newName! }));
                }
                const renamed = await self.vfsManager.mv(oldPrefix, newPrefix);
                if (!renamed.ok) {
                    return Result.err(renamed.error);
                }
            }

            const entryPath = `${newPrefix}/${SKILL_ENTRY_FILE}`;
            let source: string | null = null;
            const entryRead = await self.vfsManager.read(entryPath);
            if (entryRead.ok) {
                source = entryRead.value.content;
            } else if (!AppErrorOps.is(entryRead.error, "VFS_NOT_FOUND")) {
                return Result.err(entryRead.error);
            }
            if (source != null && SkillFrontMatterParser.parse(source).valid) {
                const rewriteValues = { ...(newName != null ? { name: newName } : {}), ...(description != null ? { description } : {}), ...(displayName != null ? { displayName } : {}) };
                const written = await self.vfsManager.write(entryPath, SkillFrontMatterRewriter.rewrite(source, rewriteValues));
                if (!written.ok) {
                    return Result.err(written.error);
                }
            }

            if (renaming) {
                const scopeKey = location.domain === "project" ? skillScopeKey({ projectId: location.projectId! }) : null;
                return self.skillRegisterRepository.renameByName(scopeKey, location.name, newName!);
            }
            return Result.ok(undefined);
        });
    }

    async moveSkill(from: SkillLocation, to: SkillMoveTarget): Promise<Result<void, AppError>> {
        const nameOk = assertValidSkillName(from.name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        const fromRoot = skillRootOfDomain(from.domain, from.projectId);
        if (!fromRoot.ok) {
            return Result.err(fromRoot.error);
        }
        const toRoot = skillRootOfDomain(to.domain, to.projectId);
        if (!toRoot.ok) {
            return Result.err(toRoot.error);
        }
        if (from.domain === to.domain && (to.domain === "global" || from.projectId === to.projectId)) {
            return Result.ok(undefined);
        }
        const fromPrefix = `${fromRoot.value}/${from.name}`;
        const toPrefix = `${toRoot.value}/${from.name}`;
        const dirOk = await this.assertSkillDirExists(fromPrefix, fromRoot.value);
        if (!dirOk.ok) {
            return Result.err(dirOk.error);
        }

        return this.transactional(async (self) => {
            const conflict = await self.skillDirExists(toPrefix);
            if (!conflict.ok) {
                return Result.err(conflict.error);
            }
            if (conflict.value) {
                return Result.err(new AppError("SKILL_ALREADY_EXISTS", { descriptor: { key: "error.skill.move_target_exists", params: { skill_name: from.name } }, skillName: from.name }));
            }
            const toParent = Path.dirname(toPrefix);
            if (!toParent.ok) {
                return Result.err(toParent.error);
            }
            const ensured = await self.vfsManager.ensureDir(toParent.value);
            if (!ensured.ok) {
                return Result.err(ensured.error);
            }
            const moved = await self.vfsManager.mv(fromPrefix, toPrefix);
            if (!moved.ok) {
                return Result.err(moved.error);
            }
            return self.skillRegisterRepository.moveRow(skillScopeKey(from.domain === "global" ? "global" : { projectId: from.projectId! }), skillScopeKey(to.domain === "global" ? "global" : { projectId: to.projectId! }), from.name);
        });
    }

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

    async previewSkillZip(bytes: Uint8Array): Promise<Result<SkillZipPreview, AppError>> {
        return SkillZipScanner.preview(bytes);
    }

    async importSkillZip(p: { domain: SkillDomain; projectId?: string; bytes: Uint8Array; name: string; displayName?: string; description: string }): Promise<Result<SkillImportOutcome, AppError>> {
        const dup = await this.assertSkillNameFreeForCreate(p.domain, p.name, p.projectId);
        if (!dup.ok) {
            return Result.err(dup.error);
        }
        const previewResult = SkillZipScanner.preview(p.bytes);
        if (!previewResult.ok) {
            return Result.err(previewResult.error);
        }
        const preview = previewResult.value;
        if (preview.skillMd == null) {
            return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: "zip root has no SKILL.md" }));
        }
        const reserved = await this.assertSkillNameNotReservedForCreate(p.domain, p.name, p.projectId);
        if (!reserved.ok) {
            return Result.err(reserved.error);
        }
        const root = skillRootOfDomain(p.domain, p.projectId);
        if (!root.ok) {
            return Result.err(root.error);
        }
        const dirPath = Path.join(root.value, p.name);
        if (!dirPath.ok) {
            return Result.err(dirPath.error);
        }
        const parsedZip = ZipParse.parse(p.bytes);
        if (!parsedZip.ok) {
            return Result.err(parsedZip.error);
        }
        const files = new Map<string, string>();
        const directoryPaths = new Set<string>();
        const seenPaths = new Set<string>();
        for (const [entryName, bytes] of parsedZip.value) {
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
                if (bytes.byteLength > 0) {
                    return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: `ZIP directory entry "${entryName}" must be empty (${bytes.byteLength} bytes)` }));
                }
                directoryPaths.add(joined.value);
                continue;
            }
            const payload = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
            const decoded = new TextDecoder("utf-8").decode(payload);
            const roundTrip = new TextEncoder().encode(decoded);
            let same = payload.length === roundTrip.length;
            for (let i = 0; same && i < payload.length; i += 1) {
                same = payload[i] === roundTrip[i];
            }
            if (!same) {
                return Result.err(new AppError("VFS_ZIP_INVALID_UTF8", { detail: `ZIP entry "${entryName}" is not valid UTF-8 text (${bytes.byteLength} bytes)` }));
            }
            files.set(joined.value, decoded);
        }
        const imported = await this.vfsImportManager.replaceSubtree({ targetPath: dirPath.value, files, directoryPaths: [...directoryPaths] });
        if (!imported.ok) {
            return Result.err(imported.error);
        }
        const rewriteValues = {
            ...(preview.name !== p.name ? { name: p.name } : {}),
            ...(preview.description !== p.description ? { description: p.description } : {}),
            ...(p.displayName != null && p.displayName !== (preview.name ?? "") ? { displayName: p.displayName } : {}),
        };
        if (Object.keys(rewriteValues).length > 0) {
            const rewritten = await this.writeSkillFile({ domain: p.domain, name: p.name, projectId: p.projectId, content: SkillFrontMatterRewriter.rewrite(preview.skillMd, rewriteValues) });
            if (!rewritten.ok) {
                return Result.err(rewritten.error);
            }
        }
        return Result.ok({ written: imported.value, skipped: 0 });
    }

    async createSkillDoc(p: { domain: SkillDomain; projectId?: string; name: string; displayName?: string; description: string; bodyVariant?: SkillDocBodyVariant }): Promise<Result<SkillImportOutcome, AppError>> {
        const dup = await this.assertSkillNameFreeForCreate(p.domain, p.name, p.projectId);
        if (!dup.ok) {
            return Result.err(dup.error);
        }
        let doc = NewSkillDoc.build(p.name, p.description, p.bodyVariant ?? "desktop");
        if (p.displayName != null && p.displayName !== p.name) {
            doc = SkillFrontMatterRewriter.rewrite(doc, { displayName: p.displayName });
        }
        const written = await this.writeSkillFile({ domain: p.domain, name: p.name, projectId: p.projectId, content: doc });
        if (!written.ok) {
            return Result.err(written.error);
        }
        return Result.ok({ written: 1, skipped: 0 });
    }

    /** 另一域是否存在同名技能文件；`null` = 无法探测（project 域缺 projectId）。 */
    private async otherDomainHasFile(otherDomain: SkillDomain, name: string, relPath: string, projectId?: string): Promise<boolean | null> {
        if (otherDomain !== "project" || (projectId != null && projectId.length > 0)) {
            const root = skillRootOfDomain(otherDomain, projectId);
            return root.ok ? (await this.vfsManager.read(`${root.value}/${name}/${relPath}`)).ok : null;
        }
        return null;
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
        let scope: SkillListScope = "global";
        if (domain !== "global") {
            if (projectId == null || projectId.length === 0) {
                return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: name } }, skillName: name }));
            }
            scope = { projectId };
        }
        const listed = await this.listSkills(scope);
        if (listed.kind === "failed") {
            return Result.err(listed.error);
        }
        assert(listed.kind === "completed", "[invariant] listSkills without hooks cannot cancel");
        if (listed.value.some((entry) => entry.name === name)) {
            return Result.err(new AppError("SKILL_ALREADY_EXISTS", { descriptor: { key: "error.skill.already_exists", params: { skill_name: name } }, skillName: name }));
        }
        return Result.ok(undefined);
    }
}
