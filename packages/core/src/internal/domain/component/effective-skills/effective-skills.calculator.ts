/**
 * 技能合并视图（纯函数）：global ∪ project、同名覆盖、状态取各技能文件自身。
 *
 * 供索引预算 / `$` 候选 / 面板共用；不做任何 IO。
 *
 * @module domain/component/effective-skills/effective-skills.calculator
 */

import type { Skill } from "@/api/model/skills/skill.js";
import type { EffectiveSkill } from "@/api/model/skills/effective-skill.js";

/** 合并输入：两域清单。 */
export interface EffectiveSkillsInput {
    readonly global: readonly Skill[];
    readonly project: readonly Skill[];
}

export const EffectiveSkillsCalculator = {
    /**
   * 计算当前项目可见的技能合并视图。
   *
   * 规则：global ∪ project；同名时 project 副本覆盖 global 版（标
   * `overridden`，global 原件不出现在结果里）；禁用状态取自各技能自身的
   * `status` 字段；无效技能保留但 `effective=false`。结果按名称排序，输出稳定。
   */
    compute(input: EffectiveSkillsInput): EffectiveSkill[] {
        const projectNames = new Set(input.project.map((s) => s.name));
        const merged: readonly Skill[] = [...input.global.filter((s) => !projectNames.has(s.name)), ...input.project];

        return merged
            .map((s): EffectiveSkill => {
                const overridden = s.domain === "project" && input.global.some((g) => g.name === s.name);
                return {
                    name: s.name,
                    description: s.description,
                    displayName: s.displayName ?? null,
                    domain: s.domain,
                    overridden,
                    disabled: s.disabled,
                    disabledByGlobal: s.domain === "global" && s.disabled,
                    valid: s.valid,
                    ...(s.invalidReason != null ? { invalidReason: s.invalidReason } : {}),
                    effective: s.valid && !s.disabled,
                };
            })
            .sort((a, b) => a.name.localeCompare(b.name));
    },

    /**
   * 双名解析：`$` 引用与 skill 工具 load 的参数先按展示名
   * 精确匹配、再按 name 匹配，归一目标为身份 name（seen 去重键同键）。
   *
   * 展示名命中多个条目时按清单序取第一个（兜底）并标 `ambiguous`；
   * 两路都未命中返回 `name: null`——统一「技能不存在」口径，不区分
   * 名字非法与不存在。
   */
    resolveRef(skills: readonly EffectiveSkill[], ref: string): { readonly name: string | null; readonly ambiguous: boolean } {
        const byDisplay = skills.filter((s) => s.displayName != null && s.displayName === ref);
        const hit = byDisplay[0] ?? skills.find((s) => s.name === ref);
        return hit == null ? { name: null, ambiguous: false } : { name: hit.name, ambiguous: byDisplay.length > 1 };
    },
} as const;
