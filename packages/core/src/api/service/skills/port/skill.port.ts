/**
 * SkillService 能力契约：两域技能的清单 / 合并视图 / 文件读写 / 启停 / 复制删除。
 *
 * 数据类型（清单条目 / 读写参数等）在 `domain/model/skills/skill-service-types`。
 *
 * @module api/service/skills/port/skill.port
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

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { SkillFileContent, SkillInfoChanges, SkillListScope, SkillListItem, SkillLocation, SkillMoveTarget, SkillWriteParams } from "@/internal/domain/model/skills/skill-service-types.js";
export type { SkillZipPreview } from "@/api/model/skills/skill-zip-preview.js";
export type { SkillImportOutcome, SkillDocBodyVariant } from "@/api/model/skills/skill-import-outcome.js";

/**
 * 技能应用服务。
 *
 * @remarks 读写经单树 VfsService 落 `vfs_entry`（两域绝对前缀
 * `/meta/skills/{name}/` 与 `/projects/{pid}/meta/skills/{name}/`）；
 * 启停状态读写技能注册表 `skill_register`——纯「范围 + 技能名 → 是否启用」
 * 的开关表，只在用户拨开关时写入（无行 = 启用），与目录清单没有一致性
 * 维护逻辑；目录里消失的技能的行留作孤儿，由手动「数据清理」链的
 * skill-register-gc 低频清走。
 * 已知失败（校验不通过、技能不存在、builtin 保护、缺 projectId）走
 * `Result.err(AppError)`；未知异常（含事务回滚与 TdbcError 解包）仍走 throw。
 */
export interface SkillService {
    /**
   * 技能清单（含 files 相对路径、front matter 元数据、有效性、本范围是否启用）。
   *
   * 已知失败走返回值（五期门⑦）：清单读取的非 NOT_FOUND 失败（IO / DB 异常）
   * 收 `Outcome.failed`；技能根目录不存在不算失败，返回空数组。注册表关闭
   * 名单读失败时降级为全启用显示（不上抛）。`hooks.checkpoint` 在每个技能
   * 边界同步判停，命中返回 `Outcome.cancelled` / `Outcome.replaced`（中断不是
   * 错误），不返回半份清单。条目 `enabled` 只看本范围行。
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

    /**
   * 技能启停（注册表 `skill_register` 行的 enabled）：disabled=true 落关闭行、
   * false 置回启用。global 域传 `"global"`（全局页签开关）；project 域传
   * `{projectId}`（会话面板对 global 条目拨开关也写当前项目行——只在当前
   * 项目禁用，其他项目不受影响）。project 域 projectId 缺省/空串返回
   * `Result.err(SKILL_MISSING_PROJECT_ID)`。
   */
    setDisabled(
        scope: SkillListScope,
        name: string,
        disabled: boolean
    ): Promise<Result<void, AppError>>;

    /**
   * 整目录删除技能，连带清理注册表行（global 域清所有项目行，防孤儿行）。
   */
    deleteSkill(location: SkillLocation): Promise<Result<void, AppError>>;

    /**
   * 编辑技能信息（重命名 + 描述/展示名同一提交）：单事务完成校验门 →
   * 目录迁移（renamePrefix，entry_id / revision 历史跟随）→ front matter
   * 同步（SkillFrontMatter.parse 成功才重写；invalid 技能跳过重写）→
   * 注册表行迁移（改名只迁行、不改任何列值）。
   *
   * 校验门（撞错返回 `Result.err`）：newName 须过技能名窄正则校验；global
   * 域内置技能不可改名（`SKILL_BUILTIN_RENAME`，仅改描述/展示名放行）；
   * 目标名撞内置保留名且目标目录不存在拒（`SKILL_BUILTIN_NAME_RESERVED`）；
   * 域内已存在目标目录拒（`SKILL_ALREADY_EXISTS`，事务内重查，仍走 throw
   * 回滚通道）；displayName 须过展示名字符校验（`SKILL_INVALID_NAME`）且
   * 不与现存展示名重复（`SKILL_DISPLAY_NAME_DUPLICATE`，查重域 = 合并后
   * 仍可见条目）。仅改描述/展示名时不迁目录、不迁注册表行。
   */
    updateSkillInfo(
        location: SkillLocation,
        changes: SkillInfoChanges
    ): Promise<Result<void, AppError>>;

    /**
   * 跨范围移动技能（全局 ↔ 项目、项目 A → 项目 B）：技能目录整体
   * （含 SKILL.md 与附属文件）搬到目标技能根下，名字不变。
   *
   * 单事务完成目录迁移（renamePrefix，entry_id 连续）与注册表行迁移
   * （源范围行删除、目标范围行写入同样的 enabled；目标已有行时保留
   * 目标行——renameByName 同名迁行的既有口径）。已知失败走
   * `Result.err`：源目录不存在（`SKILL_NOT_FOUND`）、目标已有同名目录
   * （`SKILL_ALREADY_EXISTS`，文案为 move_target_exists）、project 域
   * 缺 projectId（`SKILL_MISSING_PROJECT_ID`）、非法技能名
   * （`SKILL_INVALID_NAME`）。源与目标同范围时为 no-op 成功。
   */
    moveSkill(from: SkillLocation, to: SkillMoveTarget): Promise<Result<void, AppError>>;

    /**
   * 技能 zip 预检（R2）：从导入 zip 字节中提取 SKILL.md 元数据（新建弹窗预填用）。
   * 仅只读预览——不落盘、不校验技能名合法性；`SkillZipPreview.skillMd == null`
   * 表示 zip 根缺少 SKILL.md（调用方 UI 拦截）。
   */
    previewSkillZip(bytes: Uint8Array): Promise<Result<SkillZipPreview, AppError>>;

    /**
   * 技能 zip 导入（R2 编排，核心一份）：域内查重 → 预检 → 保留名门（CR D-1）→
   * 技能根 join 技能名 → zip 整目录落盘 → 表单值与 zip 元数据不一致时重写
   * SKILL.md front matter（保留正文）。两端差异由参数承载：desktop 不传
   * displayName、mobile 传展示名；project 域须带 projectId。
   */
    importSkillZip(p: { domain: SkillDomain; projectId?: string; bytes: Uint8Array; name: string; displayName?: string; description: string }): Promise<Result<SkillImportOutcome, AppError>>;

    /**
   * 新建技能文档（R2 编排，核心一份）：域内查重 → SKILL.md 模板落盘（展示名与
   * 目录名不同才补 displayName 字段）。`bodyVariant` 缺省 desktop，mobile 传
   * `'mobile'`——两端正文文案差异由参数承载，行为不变。
   */
    createSkillDoc(p: { domain: SkillDomain; projectId?: string; name: string; displayName?: string; description: string; bodyVariant?: SkillDocBodyVariant }): Promise<Result<SkillImportOutcome, AppError>>;
}
