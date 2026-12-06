/**
 * SkillService 能力契约：两域技能的清单 / 合并视图 / 文件读写 / 启停 / 复制删除。
 *
 * 数据类型（清单条目 / 读写参数等）在 `domain/model/skills/skill-service-types`。
 *
 * @module service/skills/port/skills.port
 */

import type { LongTaskHooks } from "@/domain/component/abort/abort-scope.js";
import type { EffectiveSkill } from "@/domain/component/effective-skills/effective-skills.js";
import type { SkillDomain } from "@/domain/model/skills/skill.schema.js";
import type { SkillFileContent, SkillInfoChanges, SkillListScope, SkillListItem, SkillLocation, SkillWriteParams } from "@/domain/model/skills/skill-service-types.js";
import type { AppError } from "@/errors/app-error.js";
import type { Result } from "@/errors/either.js";
import type { Outcome } from "@/errors/outcome.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { SkillFileContent, SkillInfoChanges, SkillListScope, SkillListItem, SkillLocation, SkillWriteParams } from "@/domain/model/skills/skill-service-types.js";

/**
 * 技能应用服务。
 *
 * @remarks 读写经单树 VfsService 落 `vfs_entry`（两域绝对前缀
 * `/meta/skills/{name}/` 与 `/projects/{pid}/meta/skills/{name}/`）；
 * 负清单读写 `skill_disabled_rule`。
 * 已知失败（校验不通过、技能不存在、builtin 保护、缺 projectId）走
 * `Result.err(AppError)`；未知异常（含事务回滚与 TdbcError 解包）仍走 throw。
 */
export interface SkillService {
    /**
   * 技能清单（含 files 相对路径、front matter 元数据、有效性）。
   *
   * 已知失败走返回值（五期门⑦）：清单读取的非 NOT_FOUND 失败（IO / DB 异常）
   * 收 `Outcome.failed`；技能根目录不存在不算失败，返回空数组。
   * `hooks.checkpoint` 在每个技能边界同步判停，命中返回 `Outcome.cancelled` /
   * `Outcome.replaced`（中断不是错误），不返回半份清单。
   */
    listSkills(scope: SkillListScope, hooks?: LongTaskHooks): Promise<Outcome<SkillListItem[]>>;

    /**
   * 当前项目的合并视图（global ∪ project、同名项目覆盖、禁用过滤），
   * 供索引预算 / `$` 候选 / 面板共用。两域清单读取失败沿 `Result.err` 接力。
   */
    effectiveSkills(projectId: string): Promise<Result<EffectiveSkill[], AppError>>;

    /**
   * 读取技能文件。
   *
   * `path` 缺省读 SKILL.md；`domain` 缺省按生效副本解析（同名项目副本
   * 优先，无项目副本回落 global，此时 `projectId` 提供解析上下文）；
   * 显式传 `domain` 时读对应域原件。
   */
    readSkillFile(
        domain: SkillDomain | undefined,
        name: string,
        path?: string,
        projectId?: string
    ): Promise<Result<SkillFileContent, AppError>>;

    /**
   * 写技能文件（整文件覆盖）。
   *
   * 须显式域（缺域返回 `Result.err(SKILL_MISSING_DOMAIN)`）；新建技能 = 向新
   * 目录写 SKILL.md，技能名须过 SKILL_NAME_PATTERN 校验。内置保留名在
   * 目录不存在（= 新建）时返回 `Result.err(SKILL_BUILTIN_NAME_RESERVED)`；
   * 目录已存在（内置本体 / 历史副本）的编辑放行；seed 通道传
   * `builtinSeed: true` 豁免新建拦截。
   */
    writeSkillFile(p: SkillWriteParams): Promise<Result<{ version: number }, AppError>>;

    /**
   * 新建语义的内置保留名校验（D2② 门独立暴露，供 ZIP 导入等不经
   * writeSkillFile 的新建通道复用）：名单外放行；名单内且该域技能目录
   * 不存在（= 新建）返回 `Result.err(SKILL_BUILTIN_NAME_RESERVED)`；
   * 目录已存在（内置本体 / 历史副本）放行。project 域须带 projectId。
   */
    assertSkillNameNotReservedForCreate(
        domain: SkillDomain,
        name: string,
        projectId?: string
    ): Promise<Result<void, AppError>>;

    /** 负清单读写：disabled=true 落行、false 删行（只影响当前项目）。 */
    setDisabled(
        projectId: string,
        name: string,
        disabled: boolean
    ): Promise<Result<void, AppError>>;

    /**
   * 整目录删除技能，连带清理负清单行（global 域清所有项目行）。
   */
    deleteSkill(location: SkillLocation): Promise<Result<void, AppError>>;

    /**
   * 编辑技能信息（重命名 + 描述/展示名同一提交）：单事务完成校验门 →
   * 目录迁移（renamePrefix，entry_id / revision 历史跟随）→ front matter
   * 同步（SkillFrontMatter.parse 成功才重写；invalid 技能跳过重写）→
   * 负清单行迁移。
   *
   * 校验门（撞错返回 `Result.err`）：newName 须过技能名窄正则校验；global
   * 域内置技能不可改名（`SKILL_BUILTIN_RENAME`，仅改描述/展示名放行）；
   * 目标名撞内置保留名且目标目录不存在拒（`SKILL_BUILTIN_NAME_RESERVED`）；
   * 域内已存在目标目录拒（`SKILL_ALREADY_EXISTS`，事务内重查，仍走 throw
   * 回滚通道）；displayName 须过展示名字符校验（`SKILL_INVALID_NAME`）且
   * 不与现存展示名重复（`SKILL_DISPLAY_NAME_DUPLICATE`，查重域 = 合并后
   * 仍可见条目）。仅改描述/展示名时不迁目录、不迁负清单。
   */
    updateSkillInfo(
        location: SkillLocation,
        changes: SkillInfoChanges
    ): Promise<Result<void, AppError>>;
}
