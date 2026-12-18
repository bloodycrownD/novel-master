/**
 * DefaultSkillService：两域技能读写 / 合并视图 / 启停 / 复制删除。
 *
 * 文件读写走单树 VfsManager（两域绝对前缀 `/meta/skills/{name}/` 与
 * `/projects/{pid}/meta/skills/{name}/`），整目录删除走 repo 层
 * `sweepRevisionsUnderScope`（同 project copy 的装配），启停状态走
 * `skill_register` 注册表 repository——纯「范围 + 技能名 → 是否启用」的
 * 开关表，只在用户拨开关时写入（无行 = 启用），没有任何同步/对账逻辑；
 * 目录里技能的出现与消失不需要行，残留的孤儿行由 skill-register-gc
 * 后台任务低频清理。
 *
 * @module domain/manager/skills/skills.manager
 */

import type { VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import { assert } from "@/api/common/util/assert.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { LogFactory } from "@/api/common/log/log-factory.js";

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { ZipParse } from "@/api/common/zip/zip-parse.js";
import { ZIP_MAX_ENTRY_PATH_LEN } from "@/api/common/zip/zip-limits.js";
import { VfsEntryNameValidator } from "@/internal/domain/component/vfs/vfs-entry-name.validator.js";
import {Outcome, Completed, Failed} from "@/api/common/errors/outcome.js";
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
import { SqliteSkillRegisterRepository } from "@/internal/domain/repository/skills/impl/sqlite-skill-register.repository.js";
import type { SkillRegisterPort } from "@/internal/domain/repository/skills/port/skill-register.port.js";
import type { SkillFileContent, SkillInfoChanges, SkillListItem, SkillListScope, SkillLocation, SkillMoveTarget, SkillWriteParams } from "@/internal/domain/model/skills/skill-service-types.js";

const log = LogFactory.create("skills");

/**
 * 把技能内相对路径解析为受控形态：缺省 SKILL.md，禁 `..` 段，
 * 归一化后必须仍在 `/meta/skills/{name}/` 内。
 *
 * 纯逻辑在 domain 层 `skill-paths.ts`（tool 层同路径串行化分类器共用
 * 同一内核），这里只包装成 `AppError(SKILL_INVALID_PATH)`。
 *
 * @returns Ok = 相对技能目录的归一化路径；Err = 路径非法（域校验，A 类）。
 */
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

/** 位置 → 技能目录绝对根（统一路径模型：路径本身编码域归属；project 域缺 projectId 返回 Err）。 */
function skillRootOfDomain(domain: SkillDomain, projectId?: string): Result<string, AppError> {
    if (domain === "global") {
        return Result.ok(SKILLS_ROOT);
    }
    if (projectId == null || projectId.length === 0) {
        return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: "" } }, skillName: "" }));
    }
    return Result.ok(VfsRoots.skillRoot("project", projectId));
}

/**
 * 位置 → 注册表 scopeKey。
 *
 * `skill_register` 行的 scopeKey 语义固定为 `'global'` 或 `project:{pid}`
 * （setDisabled / listSkills / effectiveSkills / 项目删除的 removeScope
 * 同源），与 VFS 重定位到 meta 域无关，不得跟随改写。
 */
function skillScopeKey(scope: SkillListScope): string {
    return scope === "global" ? "global" : `project:${scope.projectId}`;
}

/** 显式校验技能名（write/edit/copy 目标、delete 输入）；非法返回 Err(SKILL_INVALID_NAME)。 */
function assertValidSkillName(name: string): Result<void, AppError> {
    const reason = SkillName.validate(name);
    if (reason != null) {
        return Result.err(new AppError("SKILL_INVALID_NAME", { descriptor: reason, skillName: name }));
    }
    return Result.ok(undefined);
}

/** writeSkillFile 的返回通道（端口契约）。 */
type WriteSkillResult = Promise<Result<void, AppError>>;

/**
 * Default {@link SkillService}。
 */
export class SkillsManager extends BaseManager {
    protected readonly row = "skillsManager";

    /** 事务入口（红线「管理器不碰连接」）：开事务经 BaseManager.transactional，事务外取仓储经 get；单树 VFS 取 vfsManager 行（两域由绝对根 `/meta/skills` 与 `/projects/{pid}/meta/skills` 编码）。 */
    private get repos() { return this.container.get("repositoryManager"); }

    /** 单树 VFS（vfsManager 行）。 */
    private get vfs() { return this.container.get("vfsManager"); }

    /** 技能注册表仓储（经 repos 行按类取，事务外取件；同 SmartSortRuleManager.rules 先例收私有方法）。 */
    private register(): SkillRegisterPort {
        return this.repos.get(SqliteSkillRegisterRepository);
    }

    /** 域 → 技能目录绝对根（统一路径模型：路径编码域归属，project 域缺 projectId 报错）。 */
    private skillRootOf(domain: SkillDomain, projectId?: string): Result<string, AppError> {
        if (domain === "global") {
            return Result.ok(SKILLS_ROOT);
        }
        if (projectId == null || projectId.length === 0) {
            return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: "" } }, skillName: "" }));
        }
        return Result.ok(VfsRoots.skillRoot("project", projectId));
    }

    async listSkills(scope: SkillListScope, hooks?: LongTaskHooks): Promise<Outcome<SkillListItem[]>> {
        const domain: SkillDomain = scope === "global" ? "global" : "project";
        const root = this.skillRootOf(domain, scope === "global" ? undefined : scope.projectId);
        // nm-style: keep-branch — 纯传错判断（上一步错误原样交还），按 3.6 例外保留提前返回。
        if (!root.ok) {
            return new Failed(root.error);
        }
        const vfs = this.vfs;
        const listed = await vfs.tree(root.value);
        let entries: VfsEntryMeta[];
        if (listed.ok) {
            entries = listed.value;
        } else if (AppErrorOps.is(listed.error, "VFS_NOT_FOUND")) {
            // 技能根目录尚不存在 = 无技能（write 首个 SKILL.md 时才会建目录行）
            return new Completed([]);
        } else {
            // 其余清单读取失败沿返回值接力（五期门⑦），由调用方收口。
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
            if (slash < 0) {
                // 技能目录自身（或误放在技能根下的一级文件），不计入 files
                continue;
            }
            const skillName = rel.slice(0, slash);
            if (entry.kind !== "file") {
                continue;
            }
            const files = filesBySkill.get(skillName) ?? [];
            files.push(rel.slice(slash + 1));
            filesBySkill.set(skillName, files);
        }

        // 扫描条目先拼 front matter 元数据与有效性；enabled 由本范围的注册表关闭
        // 名单拼上（无行 = 启用），所以中间数组不带该字段。
        const items: Omit<SkillListItem, "enabled">[] = [];
        for (const [name, files] of filesBySkill) {
            // 每个技能一条同步检查点：命中即收成中断，不返回半份清单。
            const hit = hooks?.checkpoint?.();
            if (hit != null) {
                return hit;
            }
            // 读取 SKILL.md 解析 front matter，拼清单条目（读不到按无效处理）。
            let source: string | null = null;
            if (files.includes(SKILL_ENTRY_FILE)) {
                const read = await vfs.read(`${root.value}/${name}/${SKILL_ENTRY_FILE}`);
                if (read.ok) {
                    source = read.value.content;
                }
            }
            if (source == null) {
                items.push({
                    name,
                    description: null,
                    displayName: null,
                    domain,
                    valid: false,
                    invalidReason: { key: "error.skill.entry_file_missing" },
                    files: [...files].sort(),
                });
                continue;
            }
            const parsed = SkillFrontMatterParser.parse(source);
            // name 必须与所在目录名一致（PRD prd.md:122）：front
            // matter 本身有效但 name ≠ 目录名时标 invalid，不阻断其他技能。
            if (parsed.valid && parsed.name != null && parsed.name !== name) {
                items.push({
                    name,
                    description: parsed.description,
                    displayName: parsed.displayName,
                    domain,
                    valid: false,
                    invalidReason: { key: "error.skill.name_dir_mismatch", params: { fm_name: parsed.name, dir: name } },
                    files: [...files].sort(),
                });
                continue;
            }
            items.push({
                name,
                description: parsed.description,
                displayName: parsed.displayName,
                domain,
                valid: parsed.valid,
                ...(parsed.invalidReason != null ? { invalidReason: parsed.invalidReason } : {}),
                files: [...files].sort(),
            });
        }
        items.sort((a, b) => a.name.localeCompare(b.name));
        // 注册表只回答「本范围哪些名字被关了」（无行 = 启用）；读失败降级为空集
        //（按全启用显示，不上抛——listSkills 的既有契约是已知失败走 Outcome、方法主体不抛）。
        let disabledNames: ReadonlySet<string>;
        try {
            const listed = await this.register().listDisabledNames(skillScopeKey(scope));
            if (listed.ok) {
                disabledNames = new Set(listed.value);
            } else {
                log.warn("注册表关闭名单读取失败（按无行=启用显示）", { scopeKey: skillScopeKey(scope), error: listed.error });
                disabledNames = new Set<string>();
            }
        } catch (error) {
            log.warn("注册表关闭名单读取失败（按无行=启用显示）", { scopeKey: skillScopeKey(scope), error });
            disabledNames = new Set<string>();
        }
        return new Completed(items.map((item) => ({ ...item, enabled: !disabledNames.has(item.name) })));
    }

    async effectiveSkills(projectId: string): Promise<Result<EffectiveSkill[], AppError>> {
        // 四路并发；两份关闭名单不并集，判定按条目范围分走（EffectiveSkillsCalculator.compute）。
        const [global, project, globalDisabled, projectDisabled] = await Promise.all([this.listSkills("global"), this.listSkills({ projectId }), this.register().listDisabledNames("global"), this.register().listDisabledNames(skillScopeKey({ projectId }))]);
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
        // 本方法不注入 hooks，listSkills 不会产生中断；命中说明调用链被改动（不变量破坏）。
        assert(global.kind === "completed" && project.kind === "completed", "effectiveSkills 不注入 hooks，listSkills 不应产生中断");
        return Result.ok(EffectiveSkillsCalculator.compute({ global: global.value, project: project.value, globalDisabledNames: globalDisabled.value, projectDisabledNames: projectDisabled.value }));
    }

    /**
     * read 显式指定域却没找到时的报错语义已内联进 readSkillFile（单点调用）：
     * 文案点名「在该域不存在」，并附另一域的存在性（三态，与 writeSkillFile 内联的
     * 写侧探测同形：null = 无法确认）。读与写的提示语不同——写提示「可在该域新建」，
     * 读只提示「去另一域读」。
     */
    async readSkillFile(domain: SkillDomain | undefined, name: string, path?: string, projectId?: string): Promise<Result<SkillFileContent, AppError>> {
        // 技能名不得含 `/`（防路径拼接逃逸；read 等只做该项弱校验）。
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
            const rootRes = this.skillRootOf(candidate, projectId);
            if (!rootRes.ok) {
                return Result.err(rootRes.error);
            }
            const result = await this.vfs.read(`${rootRes.value}/${name}/${relPath}`);
            if (result.ok) {
                return Result.ok({
                    domain: candidate,
                    name,
                    path: relPath,
                    content: result.value.content,
                    version: result.value.version,
                });
            }
            if (AppErrorOps.is(result.error, "VFS_NOT_FOUND")) {
                continue;
            }
            return Result.err(result.error);
        }
        if (domain != null) {
            // read 显式指定域却没找到：文案点名「在该域不存在」，并附另一域的存在性
            // （三态：true/false = 存在/不存在，null = 无法确认——project 域缺 projectId
            // 时无从探测）。读与写的提示语不同——写提示「可在该域新建」，读只提示
            // 「去另一域读」。
            const otherDomain: SkillDomain = domain === "global" ? "project" : "global";
            const otherRoot = otherDomain === "project" && (projectId == null || projectId.length === 0) ? null : this.skillRootOf(otherDomain, projectId);
            let exists: boolean | null = null;
            if (otherRoot?.ok) {
                exists = (await this.vfs.read(`${otherRoot.value}/${name}/${relPath}`)).ok;
            }
            const hint = exists === false ? { key: "error.skill.not_found_in_domain_hint.read_neither_domain", params: { other_domain: otherDomain } } : { key: "error.skill.not_found_in_domain_hint.read_other_domain", params: { other_domain: otherDomain } };
            return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found_in_domain", params: { name, domain, path: relPath, hint } }, skillName: name, path: relPath, domain }));
        }
        return Result.err(new AppError("SKILL_NOT_FOUND", { detail: `Skill file not found: ${name}/${relPath}`, skillName: name, path: relPath }));
    }

    async writeSkillFile(p: SkillWriteParams): WriteSkillResult {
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
        const rootRes = this.skillRootOf(domain, projectId);
        if (!rootRes.ok) {
            return Result.err(rootRes.error);
        }
        // D2②：内置保留名 + 该域目录不存在 = 新建，拒绝（目录已存在 = 编辑
        // 内置本体或历史副本，放行）。seed 通道带 builtinSeed 豁免首次种入；
        // 判定逻辑抽至 assertSkillNameNotReservedForCreate（ZIP 导入等第二条
        // 新建通道复用同一道门）。
        if (BUILTIN_SKILL_NAMES.has(name) && builtinSeed !== true) {
            const reserved = await this.assertSkillNameNotReservedForCreate(domain, name, projectId);
            if (!reserved.ok) {
                return Result.err(reserved.error);
            }
        }
        // write 对不存在的文件会自动补父目录——新建技能即向新目录写 SKILL.md。
        // 版本比对已从 VFS 底层移除：last-write-wins。
        const written = await this.vfs.write(`${rootRes.value}/${name}/${rel.value}`, content);
        if (written.ok) {
            return Result.ok(undefined);
        }
        // 非「文件不存在」的写失败原样交回（只加工 VFS_NOT_FOUND）。
        if (!AppErrorOps.is(written.error, "VFS_NOT_FOUND")) {
            return Result.err(written.error);
        }
        // 写路径 NOT_FOUND 转可操作文案（原 toWriteNotFoundError 内联；read 侧同语义
        // 已内联进 readSkillFile）：edit/write 的域由调用方显式给，失败通常是「域选错」
        // 而非「技能不存在」——裸 VfsError 会把 `Path not found: /meta/skills/...` 抛给
        // 调用方，既泄漏内部逻辑路径，也看不出该补 domain 参数，模型据此无法自我修复。
        // 另一域探测是三态：`true/false` = 存在/不存在；`null` = **无法确认**（project
        // 域缺 projectId 时无从探测）。把「查不了」说成「没有」会误导调用方去错误的
        // 方向新建，所以三态不可并成两态。
        const otherDomain: SkillDomain = domain === "global" ? "project" : "global";
        let exists: boolean | null;
        if (otherDomain === "project" && (projectId == null || projectId.length === 0)) {
            exists = null;
        } else {
            // 错误通道迁移四期适配：vfs.read 已改返回 Result、不再以 throw 报 NOT_FOUND——
            // 旧的 try/catch 判定会永远走 return true（探测恒真），错误提示「切另一域」。
            const otherRoot = this.skillRootOf(otherDomain, projectId);
            exists = otherRoot.ok ? (await this.vfs.read(`${otherRoot.value}/${name}/${rel.value}`)).ok : null;
        }
        // 写失败文案必须带命中域与另一域存在性（hint 嵌套 descriptor，spec G1.4）：
        // 裸 VFS 的 `Path not found: /meta/skills/...` 既认不出是域选错，也无从知道
        // 该补什么。exists: null 表示**无法确认**另一域（如未提供 projectId），
        // 此时不得断言该域没有该技能 → probe_failed hint。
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
        // project 域空 projectId 在构造 scopeKey 之前拦截：空串会拼出 scope_key='project:'
        // 脏行，而 purge 按真实 pid 清 scope，该脏行没有任何按 scope 的清理通道
        //（与 skillRootOfDomain 同款校验分层：skillScopeKey 保持纯构造）。
        if (scope !== "global" && (scope.projectId == null || scope.projectId.length === 0)) {
            return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: name } }, skillName: name }));
        }
        const written = await this.register().setEnabled(skillScopeKey(scope), name, !disabled);
        if (!written.ok) {
            return Result.err(written.error);
        }
        return Result.ok(undefined);
    }

    async deleteSkill(location: SkillLocation): Promise<Result<void, AppError>> {
        const nameOk = assertValidSkillName(location.name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        // 内置名不可删门已拆：任何通道删除都不拦，内置技能
        // 删掉后由 seed 快路径「agent-config 目录缺失时补种」在下次启动兜回；
        // 新建门与改名门仍是管理页口径，不受此影响。
        // VFS 删除用技能目录绝对前缀；注册表行的 scopeKey 仍是 project:{pid} / 'global'。
        const rootRes = skillRootOfDomain(location.domain, location.projectId);
        if (!rootRes.ok) {
            return Result.err(rootRes.error);
        }
        const prefix = `${rootRes.value}/${location.name}`;

        // 存在性检查放事务外（避免错误被事务包装器包裹）。
        const dirOk = await this.assertSkillDirExists(prefix, rootRes.value);
        if (!dirOk.ok) {
            return Result.err(dirOk.error);
        }

        const removed = await this.transactional(async (self) => {
            // 整目录删 entry（内部行 vfsTreeManager 的事务内形态，仓储在体内经取件口取）；
            // 旧版本行是技能文件的文件历史，回收统一交手动数据清理。
            const treeRemoved = await self.container.get("vfsEntryRepository").deleteRecursiveIfAny(Path.stripTrailingSlash(prefix));
            if (!treeRemoved.ok) {
                return Result.err(treeRemoved.error);
            }

            // 连带清理注册表行：project 域只清本项目行；global 域清所有项目行，
            // 否则会留下指向不存在技能的孤儿行。
            const register = self.container.get("repositoryManager").get(SqliteSkillRegisterRepository);
            if (location.domain === "project") {
                if (location.projectId == null || location.projectId.length === 0) {
                    return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: location.name } }, skillName: location.name }));
                }
                const removedRow = await register.removeRow(skillScopeKey({ projectId: location.projectId }), location.name);
                if (!removedRow.ok) {
                    return Result.err(removedRow.error);
                }
            } else {
                const removedRows = await register.removeAllScopesByName(location.name);
                if (!removedRows.ok) {
                    return Result.err(removedRows.error);
                }
            }
            return Result.ok(undefined);
        });
        if (!removed.ok) {
            return removed;
        }

        return Result.ok(undefined);
    }

    /**
   * 编辑技能信息（重命名 + 描述同一提交）：单事务（方案 A，deleteSkill
   * 同层先例）完成校验门 → 目录迁移 → front matter 同步 → 注册表行迁移。
   *
   * 事务内的 VFS 操作用 tx 连接新建 scoped vfs（message-rollback 的嵌套
   * 先例）：vfs 内部 runInTransactionOrConn 对 TransactionalConnection 的
   * transaction 立即抛 NESTED_TRANSACTION 后复用 tx 直通，不经 mutex 排队
   * （若用捕获原 conn 的 deps 工厂，会与外层事务的 mutex 互等死锁）。
   *
   * 事务与错误通道形态（定稿事务入口 execute）：回调内已知失败写 failed Outcome
   * 整体回滚并原样交还（驱动事务只认抛错回滚，非 completed 分支由入口包信号抛出
   * 驱动 ROLLBACK、catch 沿 cause 链解出原样交还），基础设施失败由入口 catch 收口
   * 包 INFRA_UNEXPECTED_ERROR（事务回滚 + 包装是平台边界，D 类）。
   */
    async updateSkillInfo(location: SkillLocation, changes: SkillInfoChanges): Promise<Result<void, AppError>> {
        const { newName, description, displayName } = changes;
        if (newName == null && description == null && displayName == null) {
            return Result.ok(undefined); // 无变更提交，防御性 no-op
        }
        // 改名提交 = 提交了与现名不同的 newName；同值提交语义上是仅改描述
        const renaming = newName != null && newName !== location.name;

        // 校验链 1：技能名校验（仅提交 newName 时；同值提交校验无害）
        if (newName != null) {
            const nameOk = assertValidSkillName(newName);
            if (!nameOk.ok) {
                return Result.err(nameOk.error);
            }
        }
        // 校验链 1b：展示名字符校验（§3.4 保存校验①：不得含 `/`、空白与 `.` 开头）
        // 与查重（§3.4 保存校验②）：比对生效展示名（displayName 缺省回落
        // name），查重域 = 合并后仍可见的条目——即 EffectiveSkillsCalculator.compute 的
        // 合并形态（global ∪ project 同名覆盖；被覆盖副本不参与，因其本不生效）。
            // 另一域需 projectId 才可达，缺失时查重域退化为 global 清单。运行时歧义
            // 由 EffectiveSkillsCalculator.resolveRef 兜底，保存面直接拒绝重名。查重只关心合并
            // 后的条目，与关闭名单无关——两份名单传空集。
            if (displayName != null) {
                const displayOk = SkillName.validateDisplayName(displayName);
                if (displayOk != null) {
                    return Result.err(new AppError("SKILL_INVALID_NAME", { descriptor: displayOk, skillName: location.name }));
                }
                const globalList = await this.listSkills("global");
                if (globalList.kind === "failed") {
                    return Result.err(globalList.error);
                }
                const projectList = location.projectId != null && location.projectId.length > 0 ? await this.listSkills({ projectId: location.projectId }) : new Completed([]);
                if (projectList.kind === "failed") {
                    return Result.err(projectList.error);
                }
                // 两处 listSkills 均不注入 hooks，cancelled/replaced 不可达（不变量破坏）。
                assert(globalList.kind === "completed" && projectList.kind === "completed", "listSkills 不注入 hooks，不应产生中断");
                const merged = EffectiveSkillsCalculator.compute({ global: globalList.value, project: projectList.value, globalDisabledNames: [], projectDisabledNames: [] });
            const conflict = merged.find((s) => s.name !== location.name && (s.displayName ?? s.name) === displayName);
            if (conflict != null) {
                return Result.err(new AppError("SKILL_DISPLAY_NAME_DUPLICATE", { descriptor: { key: "error.skill.display_name_duplicate", params: { skill_name: conflict.name } }, skillName: conflict.name }));
            }
        }
        // 校验链 2：内置源门（仅改名提交时）：global 域内置技能不可改名；
        // 仅改描述（含 newName 同值提交）放行，T-S2⑨ 防回归
        if (renaming && location.domain === "global" && BUILTIN_SKILL_NAMES.has(location.name)) {
            return Result.err(new AppError("SKILL_BUILTIN_RENAME", { descriptor: { key: "error.skill.builtin_rename_forbidden", params: { skill_name: location.name } }, skillName: location.name }));
        }
        // 校验链 3：目标保留名门（仅改名提交时）：目标名撞内置名且目标目录
        // 不存在（= 新建语义）拒；目录已存在（历史同名副本）由查重门接管
        if (renaming) {
            const reserved = await this.assertSkillNameNotReservedForCreate(location.domain, newName!, location.projectId);
            if (!reserved.ok) {
                return Result.err(reserved.error);
            }
        }

        // 技能目录绝对前缀；project 域 projectId 校验同源
        const rootRes = skillRootOfDomain(location.domain, location.projectId);
        if (!rootRes.ok) {
            return Result.err(rootRes.error);
        }
        const oldPrefix = `${rootRes.value}/${location.name}`;
        const newPrefix = renaming ? `${rootRes.value}/${newName}` : oldPrefix;

        // 存在性检查放事务外（deleteSkill 先例：避免错误被事务包装器包裹）
        const dirOk = await this.assertSkillDirExists(oldPrefix, rootRes.value);
        if (!dirOk.ok) {
            return Result.err(dirOk.error);
        }

        return this.transactional(async (self) => {
            const register = self.container.get("repositoryManager").get(SqliteSkillRegisterRepository);
            // 校验链 4：域内查重（事务内重查，收口 TOCTOU；目标目录=自身时
            // 是同值提交，不算撞名）
            if (renaming) {
                const conflict = await self.skillDirExists(newPrefix);
                if (!conflict.ok) {
                    return Result.err(conflict.error);
                }
                if (conflict.value) {
                    return Result.err(new AppError("SKILL_ALREADY_EXISTS", { descriptor: { key: "error.skill.already_exists", params: { skill_name: newName! } }, skillName: newName! }));
                }
            }

            // 事务内单树 vfs：从事务范围容器取事务内实例（绑定事务连接）。
            const vfs = self.container.get("vfsManager");

            // 校验链 5：目录迁移（entry_id / revision 历史自动跟随；
            // mv 的目标存在检查由上一步事务内查重保证）
            if (renaming) {
                const renamed = await vfs.mv(oldPrefix, newPrefix);
                if (!renamed.ok) {
                    return Result.err(renamed.error);
                }
            }

            // 校验链 6：front matter 同步——解析成功才重写（bump version +
            // 写 revision）；invalid（含缺 SKILL.md）跳过，避免改名顺手
            // 「治好」无效技能的行为歧义
            const entryPath = `${newPrefix}/${SKILL_ENTRY_FILE}`;
            let source: string | null = null;
            const entryRead = await vfs.read(entryPath);
            if (entryRead.ok) {
                source = entryRead.value.content;
            } else if (!AppErrorOps.is(entryRead.error, "VFS_NOT_FOUND")) {
                return Result.err(entryRead.error);
            }
            if (source != null && SkillFrontMatterParser.parse(source).valid) {
                const written = await vfs.write(entryPath, SkillFrontMatterRewriter.rewrite(source, { ...(newName != null ? { name: newName } : {}), ...(description != null ? { description } : {}), ...(displayName != null ? { displayName } : {}) }));
                // 写失败必须回滚（目录已迁移，吞错会留半写状态）。
                if (!written.ok) {
                    return Result.err(written.error);
                }
            }

            // 校验链 7：注册表行迁移（仅改名时）——project 域迁本项目单行；
            // global 域迁所有 scope 同名行（镜像 deleteSkill 连带口径）。
            // 已知边界（文档化不处理）：global X 与 project P 的 X 并存且
            // (P,X) 被关闭时改 global X 名，(P,X) 一并迁移但 P 实际生效的
            // 是本地副本 X，行成孤儿；低频组合接受。
            if (renaming) {
                if (location.domain === "project") {
                    const renamedRow = await register.renameByName(skillScopeKey({ projectId: location.projectId! }), location.name, newName!);
                    if (!renamedRow.ok) {
                        return Result.err(renamedRow.error);
                    }
                } else {
                    const renamedRows = await register.renameByName(null, location.name, newName!);
                    if (!renamedRows.ok) {
                        return Result.err(renamedRows.error);
                    }
                }
            }
            return Result.ok(undefined);
        });
    }

    /**
   * 跨范围移动技能（全局 ↔ 项目、项目 A → 项目 B）：单事务（updateSkillInfo
   * 同层先例）完成源存在性门 → 目标查重门 → 目录迁移 → 注册表行迁移。
   *
   * VFS 是单树（统一路径模型，域归属由路径前缀编码），两域技能根只是同一棵
   * 树上的不同前缀——整目录搬移复用 renamePrefix 跨根改写 entry 的
   * path/parent_path（updateSkillInfo 改名的同一原语），entry_id 连续；受影响
   * 文件按改名契约发同内容 active 版本行（source='rename'），旧路径的历史
   * 版本行留在原地（「改名视为新文件的开始」），文件历史不随迁移重写。
   *
   * 注册表行迁移走 moveRow（跨范围迁一行，enabled 随行带）：源范围行删除、
   * 目标范围行写入同样的 enabled；目标范围已有同名行时保留目标行及其
   * enabled、丢弃源行（与 renameByName 改名迁移同一撞行口径，目标残留行
   * 只可能来自 agent 直改留下的孤儿行）。
   *
   * 事务与错误通道形态同 updateSkillInfo（定稿事务入口 execute）：事务内用 tx
   * 现造 scoped vfs 与注册表仓储（复用捕获根 conn 的仓储会与外层事务互等死锁）；
   * 回调内已知失败写 failed Outcome 整体回滚并原样交还——任何一步失败整体
   * 回滚，不会留下半个技能。
   *
   * nm-style: keep-public — 实现 SkillService.moveSkill 端口方法：唯一生产
   * 调用方是桌面 IPC 边界（Skills.move），搬移编排（事务 + renamePrefix +
   * moveRow）按分层归 service，内联会把事务边界搬进 handler。
   */
    async moveSkill(from: SkillLocation, to: SkillMoveTarget): Promise<Result<void, AppError>> {
        const nameOk = assertValidSkillName(from.name);
        if (!nameOk.ok) {
            return Result.err(nameOk.error);
        }
        // 两端根的 projectId 校验同源（project 域缺 projectId 返回 SKILL_MISSING_PROJECT_ID）
        const fromRoot = skillRootOfDomain(from.domain, from.projectId);
        if (!fromRoot.ok) {
            return Result.err(fromRoot.error);
        }
        const toRoot = skillRootOfDomain(to.domain, to.projectId);
        if (!toRoot.ok) {
            return Result.err(toRoot.error);
        }
        // 同范围（同域同项目）无路可搬：no-op 成功（目标查重会撞源自身，先行短路）
        if (from.domain === to.domain && (to.domain === "global" || from.projectId === to.projectId)) {
            return Result.ok(undefined);
        }
        const fromPrefix = `${fromRoot.value}/${from.name}`;
        const toPrefix = `${toRoot.value}/${from.name}`;

        // 存在性检查放事务外（deleteSkill 先例：避免错误被事务包装器包裹）
        const dirOk = await this.assertSkillDirExists(fromPrefix, fromRoot.value);
        if (!dirOk.ok) {
            return Result.err(dirOk.error);
        }

        return this.transactional(async (self) => {
            // 目标同名目录查重（事务内重查，收口 TOCTOU；updateSkillInfo 校验链 4 同形态）
            const conflict = await self.skillDirExists(toPrefix);
            if (!conflict.ok) {
                return Result.err(conflict.error);
            }
            if (conflict.value) {
                return Result.err(new AppError("SKILL_ALREADY_EXISTS", { descriptor: { key: "error.skill.move_target_exists", params: { skill_name: from.name } }, skillName: from.name }));
            }
            // 移动前只保证目标的父目录存在，目标目录本身由 mv 带过去。
            const toParent = Path.dirname(toPrefix);
            if (!toParent.ok) {
                return Result.err(toParent.error);
            }
            const ensured = await self.container.get("vfsManager").ensureDir(toParent.value);
            if (!ensured.ok) {
                return Result.err(ensured.error);
            }
            // 事务内单树 vfs：从事务范围容器取事务内实例（绑定事务连接）；
            // mv 无目标存在检查，由上一步查重保证
            const vfs = self.container.get("vfsManager");
            const moved = await vfs.mv(fromPrefix, toPrefix);
            if (!moved.ok) {
                return Result.err(moved.error);
            }
            // 注册表行迁移：跨范围迁一行（enabled 随行带；目标范围已有行时
            // 保留目标行——moveRow 的撞行口径与 renameByName 一致）
            const register = self.container.get("repositoryManager").get(SqliteSkillRegisterRepository);
            const movedRow = await register.moveRow(skillScopeKey(from.domain === "global" ? "global" : { projectId: from.projectId! }), skillScopeKey(to.domain === "global" ? "global" : { projectId: to.projectId! }), from.name);
            if (!movedRow.ok) {
                return Result.err(movedRow.error);
            }
            return Result.ok(undefined);
        });
    }

    /**
   * 新建语义的内置保留名门（D2②，writeSkillFile 同源判定独立暴露）：
   *
   * 名单外直接放行；名单内且该域技能目录不存在（= 新建语义）返回
   * `Result.err(SKILL_BUILTIN_NAME_RESERVED)`（中文文案）；目录已存在
   * （编辑内置本体或历史副本）放行。ZIP 导入等不经 writeSkillFile 的
   * 新建通道，落盘前须先过这道门（CR D-1）。project 域须带 projectId
   * （缺失返回 `Result.err(SKILL_MISSING_PROJECT_ID)`）。
   */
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

    /** 技能目录存在性判定（目录行或其下任一 entry 存在即视为存在）。 */
    private async skillDirExists(prefix: string): Promise<Result<boolean, AppError>> {
        const entries = await this.repos.get(SqliteVfsEntryRepository).listEntryMetaUnderPrefix(prefix);
        if (!entries.ok) {
            return Result.err(entries.error);
        }
        return Result.ok(entries.value.some((entry) => entry.path === prefix || entry.path.startsWith(`${prefix}/`)));
    }

    /** 新建语义的域内查重（importSkillZip / createSkillDoc 共用；同名技能已存在时拒绝，错误沿 Result 接力）。 */
    private async assertSkillNameFreeForCreate(domain: SkillDomain, name: string, projectId?: string): Promise<Result<void, AppError>> {
        // project 域缺 projectId 先于查重拦截（与保留名门同款守卫，spec R2：缺省报 SKILL_MISSING_PROJECT_ID）。
        let scope: SkillListScope | null = "global";
        if (domain !== "global") {
            scope = projectId != null && projectId.length > 0 ? {projectId} : null;
        }
        if (scope == null) {
            return Result.err(new AppError("SKILL_MISSING_PROJECT_ID", { descriptor: { key: "error.skill.missing_project_id", params: { skill_name: name } }, skillName: name }));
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

    /** 技能 zip 预检（R2，`SkillZipScanner.preview` 转调；返回契约住 `@/api/model/skills`）。 */
    async previewSkillZip(bytes: Uint8Array): Promise<Result<SkillZipPreview, AppError>> {
        return SkillZipScanner.preview(bytes);
    }

    /**
   * 技能 zip 导入（R2 编排：域内查重 → 预检 → 保留名门 → 技能根 join → zip 落盘 →
   * front matter 重写）。表单值与 zip 元数据不一致时重写刚落盘的 SKILL.md（保留正文；
   * 展示名相对预填基线有变才写 displayName 字段）。两端差异由参数承载：desktop 不传
   * displayName、project 域须带 projectId（缺省报 `SKILL_MISSING_PROJECT_ID`）。
   */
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
        // ZIP 是第二条新建通道（不经 writeSkillFile 的 D2② 门）：落盘前先过保留名校验，拒绝时不落盘（CR D-1）。
        const reserved = await this.assertSkillNameNotReservedForCreate(p.domain, p.name, p.projectId);
        if (!reserved.ok) {
            return Result.err(reserved.error);
        }
        const root = this.skillRootOf(p.domain, p.projectId);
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
                const valid = VfsEntryNameValidator.validate(segment);
                if (!valid.ok) {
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
        const imported = await this.container.get("vfsImportManager").replaceSubtree({ targetPath: dirPath.value, files, directoryPaths: [...directoryPaths] });
        if (!imported.ok) {
            return Result.err(imported.error);
        }
        const rewriteValues = {
            ...(preview.name !== p.name ? {name: p.name} : {}),
            ...(preview.description !== p.description ? {description: p.description} : {}),
            ...(p.displayName != null && p.displayName !== (preview.name ?? "") ? {displayName: p.displayName} : {}),
        };
        if (Object.keys(rewriteValues).length > 0) {
            const rewritten = await this.writeSkillFile({domain: p.domain, name: p.name, projectId: p.projectId, content: SkillFrontMatterRewriter.rewrite(preview.skillMd, rewriteValues)});
            if (!rewritten.ok) {
                return Result.err(rewritten.error);
            }
        }
        return Result.ok({written: imported.value, skipped: 0});
    }

    /**
   * 新建技能文档（R2 编排：域内查重 → SKILL.md 模板落盘；展示名与目录名不同才补
   * displayName 字段）。`bodyVariant` 缺省取 desktop——两端差异由参数承载。
   */
    async createSkillDoc(p: { domain: SkillDomain; projectId?: string; name: string; displayName?: string; description: string; bodyVariant?: SkillDocBodyVariant }): Promise<Result<SkillImportOutcome, AppError>> {
        const dup = await this.assertSkillNameFreeForCreate(p.domain, p.name, p.projectId);
        if (!dup.ok) {
            return Result.err(dup.error);
        }
        let doc = NewSkillDoc.build(p.name, p.description, p.bodyVariant ?? "desktop");
        if (p.displayName != null && p.displayName !== p.name) {
            doc = SkillFrontMatterRewriter.rewrite(doc, {displayName: p.displayName});
        }
        const written = await this.writeSkillFile({domain: p.domain, name: p.name, projectId: p.projectId, content: doc});
        if (!written.ok) {
            return Result.err(written.error);
        }
        return Result.ok({written: 1, skipped: 0});
    }
    /** 技能目录不存在时返回 Err(SKILL_NOT_FOUND)（存在性判定与 writeSkillFile 新建拦截同源；调用点全在事务外）。 */
    private async assertSkillDirExists(prefix: string, root: string): Promise<Result<void, AppError>> {
        const exists = await this.skillDirExists(prefix);
        if (!exists.ok) {
            return Result.err(exists.error);
        }
        if (!exists.value) {
            return Result.err(new AppError("SKILL_NOT_FOUND", { detail: `Skill not found: ${prefix.slice(root.length + 1)}`, skillName: prefix.slice(root.length + 1) }));
        }
        return Result.ok(undefined);
    }
}
