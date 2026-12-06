/**
 * 技能合并视图（纯函数）：global ∪ project、同名覆盖、负清单过滤。
 *
 * 供索引预算 / `$` 候选 / 面板共用；不做任何 IO。
 *
 * @module domain/component/effective-skills/effective-skills
 */

import type { SkillDomain, SkillSummary } from "../../model/skills/skill.schema.js";
import type { MessageLike } from "@/common/i18n.js";

/** 合并输入：两域清单 + 当前项目的禁用名单。 */
export interface EffectiveSkillsInput {
    readonly global: readonly SkillSummary[];
    readonly project: readonly SkillSummary[];
    /**
   * 当前项目的禁用技能名（`skill_disabled_rule` 的 project 行）。
   *
   * 禁用判定 project 行优先：本期负清单只有 project 域写入路径
   * （全局域行预留、无 UI 写入），故直接以 project 行为准。
   */
    readonly disabledNames?: ReadonlySet<string> | readonly string[];
}

/** 合并视图条目。 */
export interface EffectiveSkill {
    readonly name: string;
    readonly description: string | null;
    /** front matter 的展示名；未设置时为 null（展示侧回落 name）。 */
    readonly displayName: string | null;
    readonly domain: SkillDomain;
    /** project 副本覆盖同名 global 技能时为 true（仅 project 条目会标）。 */
    readonly overridden: boolean;
    /** 命中当前项目负清单时为 true。 */
    readonly disabled: boolean;
    readonly valid: boolean;
    readonly invalidReason?: MessageLike;
    /**
   * `valid && !disabled`——是否计入生效（提示词索引 / `$` 候选 / 启用统计）。
   * 无效技能保留在清单（管理界面展示原因），但不计入生效。
   */
    readonly effective: boolean;
}

export const EffectiveSkills = {
    /**
   * 计算当前项目可见的技能合并视图。
   *
   * 规则：global ∪ project；同名时 project 副本覆盖 global 版（标
   * `overridden`，global 原件不出现在结果里）；命中负清单的标 `disabled`；
   * 无效技能保留但 `effective=false`。结果按名称排序，输出稳定。
   *
   * nm-style: keep-public — 技能索引 / `$` 候选 / 面板共用的唯一合并入口（public/skills.ts 导出）。
   */
    compute(input: EffectiveSkillsInput): EffectiveSkill[] {
        const disabled = new Set(input.disabledNames ?? []);

        const projectNames = new Set(input.project.map((s) => s.name));
        const merged: SkillSummary[] = [...input.global.filter((s) => !projectNames.has(s.name)), ...input.project];

        return merged
            .map((s): EffectiveSkill => {
                const isDisabled = disabled.has(s.name);
                const overridden = s.domain === "project" && input.global.some((g) => g.name === s.name);
                return {
                    name: s.name,
                    description: s.description,
                    displayName: s.displayName ?? null,
                    domain: s.domain,
                    overridden,
                    disabled: isDisabled,
                    valid: s.valid,
                    ...(s.invalidReason != null ? { invalidReason: s.invalidReason } : {}),
                    effective: s.valid && !isDisabled,
                };
            })
            .sort((a, b) => a.name.localeCompare(b.name));
    },

    /**
   * 双名解析（变更点 30）：`$` 引用与 skill 工具 load 的参数先按展示名
   * 精确匹配、再按 name 匹配，归一目标为身份 name（seen 去重键同键）。
   *
   * 展示名命中多个条目时按清单序取第一个（兜底）并标 `ambiguous`；
   * 两路都未命中返回 `name: null`——统一「技能不存在」口径，不区分
   * 名字非法与不存在（§3.4）。
   */
    resolveRef(skills: readonly EffectiveSkill[], ref: string): { readonly name: string | null; readonly ambiguous: boolean } {
        const byDisplay = skills.filter((s) => s.displayName != null && s.displayName === ref);
        const hit = byDisplay[0] ?? skills.find((s) => s.name === ref);
        return hit == null ? { name: null, ambiguous: false } : { name: hit.name, ambiguous: byDisplay.length > 1 };
    },
} as const;
