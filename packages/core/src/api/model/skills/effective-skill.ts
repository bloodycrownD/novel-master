import type { MessageLike } from "@/api/common/i18n/index.js";
import type { SkillDomain } from "./skill.schema.js";

/** 合并视图条目。 */
export interface EffectiveSkill {
    readonly name: string;
    readonly description: string | null;
    /** front matter 的展示名；未设置时为 null（展示侧回落 name）。 */
    readonly displayName: string | null;
    readonly domain: SkillDomain;
    /** project 副本覆盖同名 global 技能时为 true（仅 project 条目会标）。 */
    readonly overridden: boolean;
    /** 命中本条目范围的关闭名单时为 true（global 条目对两份名单并查）。 */
    readonly disabled: boolean;
    /** 该名字命中 global 关闭名单；仅对 global 条目有意义，project 条目恒为 false。 */
    readonly disabledByGlobal: boolean;
    readonly valid: boolean;
    readonly invalidReason?: MessageLike;
    /**
   * `valid && !disabled`——是否计入生效（提示词索引 / `$` 候选 / 启用统计）。
   * 无效技能保留在清单（管理界面展示原因），但不计入生效。
   */
    readonly effective: boolean;
}
