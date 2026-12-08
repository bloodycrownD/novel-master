/**
 * SkillService 数据类型（变更点 4 契约搬家：接口在 service/skills/port/skill.port，数据类型归 model）。
 *
 * @module domain/model/skills/skill-service-types
 */

import type { SkillDomain, SkillSummary } from "@/api/model/skills/skill.schema.js";

/** 技能清单查询域：global 全局域，或某个项目域。 */
export type SkillListScope = "global" | { readonly projectId: string };

/** 技能清单条目：front matter 元数据 + 有效性 + 是否启用 + 技能目录内文件列表。 */
export interface SkillListItem extends SkillSummary {
    /**
   * 该范围内此技能是否启用（注册表 `skill_register` 的 enabled；无行 = 启用）。
   * 只看本范围行：global 条目不并入项目名单。供列表页行尾开关直供。
   */
    readonly enabled: boolean;
    /** 相对技能目录的文件路径（含 SKILL.md，若有），按字典序稳定。 */
    readonly files: readonly string[];
}

/** 技能文件读取结果。`domain` 是实际命中的域（生效副本解析后）。 */
export interface SkillFileContent {
    readonly domain: SkillDomain;
    readonly name: string;
    /** 相对技能目录的路径（缺省读取时为 SKILL.md）。 */
    readonly path: string;
    readonly content: string;
    readonly version: number;
}

/** 技能位置（deleteSkill 的入参形态）。 */
export interface SkillLocation {
    readonly domain: SkillDomain;
    /** project 域必带；global 域缺省。 */
    readonly projectId?: string;
    readonly name: string;
}

/** moveSkill 的目标范围：域 + 定位（名字不变，不随移动携带）。 */
export interface SkillMoveTarget {
    readonly domain: SkillDomain;
    /** project 域必带；global 域缺省。 */
    readonly projectId?: string;
}

/**
 * writeSkillFile 参数：显式域 + 定位（技能名/相对路径，path 缺省写 SKILL.md）
 * + 整文件内容；projectId 仅 project 域需要；builtinSeed 仅供 core 内置技能
 * seed 通道（bootstrap）使用——绕过内置保留名的新建拦截完成首次种入，
 * 用户路径（UI / IPC / LLM 工具）一律不传。
 */
export interface SkillWriteParams {
    readonly domain?: SkillDomain;
    readonly name: string;
    readonly path?: string;
    readonly content: string;
    readonly projectId?: string;
    readonly builtinSeed?: boolean;
}

/** updateSkillInfo 的变更字段：至少一项，未提交字段不动。 */
export interface SkillInfoChanges {
    /** 新技能名（= 目录迁移）；缺省表示不改名。 */
    readonly newName?: string;
    /** 新描述（重写 SKILL.md front matter）；缺省表示不改描述。 */
    readonly description?: string;
    /**
   * 新展示名（重写 SKILL.md front matter 的 displayName）；缺省表示不改。
   * 保存校验（§3.4）：不得含 `/`、空白与 `.` 开头；不得与现存展示名重复
   * （查重域 = 合并后仍可见条目，被覆盖副本不参与）。
   */
    readonly displayName?: string;
}
