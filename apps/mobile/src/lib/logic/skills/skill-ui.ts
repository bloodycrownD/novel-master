/**
 * 技能 UI 共享小件：域徽标文案。
 *
 * 面板、管理页、详情页三处共用，文案与口径收敛在这里，避免漂移。
 * 本地薄壳：front matter 重写 / 新建模板零件已随 R2 收进核心编排
 * （SkillsService.importSkillZip / createSkillDoc），不再经此处再导出。
 */

import type {SkillDomain} from '@novel-master/core/model/skills';
import {coreT} from '@/lib/utils/i18n/core';

export const SkillUi = {
    /** 域徽标三态：全局 / 项目 / 项目 · 覆盖全局。 */
    domainBadgeLabel(domain: SkillDomain, overridden: boolean): string {
        if (domain === 'global') {
            return coreT({key: "ui.skills.domain_tag_global"});
        }
        return overridden ? coreT({key: "ui.skills.domain_tag_overridden"}) : coreT({key: "ui.skills.domain_tag_project"});
    },

    /** 域徽标前景色（区分两域；覆盖态沿用项目色 + 文案区分）。 */
    domainBadgeColor(domain: SkillDomain, tokens: {primary: string; textSecondary: string}): string {
        return domain === 'global' ? tokens.textSecondary : tokens.primary;
    },
} as const;
