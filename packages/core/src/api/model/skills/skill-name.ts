/**
 * 技能两条名字口径（Agent Skills 规范双名：`name` 身份 + `displayName` 展示名）。
 *
 * - **窄正则**（`SKILL_ID_PATTERN`，`[a-z0-9-]{1,64}`）：身份 `name` = 技能
 *   目录名，新建校验 / 迁移校验 / 管理页改名走 `SkillName.validate`——消费方
 *   为技能服务（queryByLocation / insert / updateByParams / deleteByParams）、
 *   desktop shared/logic/skills.ts 的 validateSkillName 与 mobile 技能两处弹窗。
 * - **宽正则**（`SKILL_NAME_PATTERN`，原排除式口径原样保留）：只服务
 *   `$` token 的扫描过滤（attachment-scanner 逐 token test，中文等宽字符
 *   token 靠它放行）与对外导出（public/skills.ts、apps/desktop/shared/logic/
 *   skills.ts）——**身份校验不得改用它，扫描口径不得收窄**。
 *
 * @module domain/model/skills/skill-name
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** 身份 `name` 的窄字符集（无锚定源，供组合）。 */
export const SKILL_ID_PATTERN_SOURCE = "[a-z0-9-]";

/** 身份 `name` 完整校验（Agent Skills 规范）：小写字母 / 数字 / 连字符，1-64 字符。 */
export const SKILL_ID_PATTERN = new RegExp(`^${SKILL_ID_PATTERN_SOURCE}{1,64}$`);

/**
 * 技能名 token 源（无锚定）：首字符不得为 `.`，全体不得含空白与 `/`。
 *
 * 宽口径：仅供 `$` 引用的 token / 扫描正则组合使用（中文 token 靠它放行）；
 * 身份校验走 {@link SKILL_ID_PATTERN}，两口径勿混。
 */
export const SKILL_NAME_PATTERN_SOURCE = "[^\\s/.][^\\s/]*";

/** 锚定的完整技能名宽校验正则（`$` token 扫描口径，保留勿收窄）。 */
export const SKILL_NAME_PATTERN = new RegExp(`^(?:${SKILL_NAME_PATTERN_SOURCE})$`);

export const SkillName = {
    /**
   * 校验身份 `name`（窄正则）：失败返回带可翻译 descriptor 的 SKILL_INVALID_NAME。
   */
    validate(name: string): Result<void, AppError> {
        if (name.length === 0) {
            return Result.err(new AppError("SKILL_INVALID_NAME", { descriptor: { key: "error.skill.invalid_name.empty" }, skillName: name }));
        }
        if (!SKILL_ID_PATTERN.test(name)) {
            return Result.err(new AppError("SKILL_INVALID_NAME", { descriptor: { key: "error.skill.invalid_name.pattern" }, skillName: name }));
        }
        return Result.ok(undefined);
    },

    /**
   * 校验展示名（管理页保存口径，§3.4）：不得含 `/` 与空白、不得以 `.`
   * 开头——含分隔符的展示名在 `$` token 截断处永远无法被引用命中。
   * nm-style: keep-public — 与 validate 同族的名字口径单源：展示名字符集
   * （两条保存校验①的正则定义）收在本文件一处，防止第二份字符集正则漂移。
   */
    validateDisplayName(displayName: string, skillName = ""): Result<void, AppError> {
        if (displayName.length === 0 || displayName.startsWith(".") || /\s/.test(displayName) || displayName.includes("/")) {
            return Result.err(new AppError("SKILL_INVALID_NAME", { descriptor: { key: "error.skill.invalid_display_name" }, skillName }));
        }
        return Result.ok(undefined);
    },
} as const;
