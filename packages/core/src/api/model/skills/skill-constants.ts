/**
 * 技能域常量：入口文件名与内置技能名名单。
 *
 * 内置技能名是「全局内置技能不可改名 / 移动」（skills 管理器）与内置技能 seed
 * （bootstrap/skills/seed-builtin-skills）补种判断的单一来源。
 * 名单内的技能新建与删除不拦：用户删掉后由 seed 补种；seed 只在技能缺失或
 * 版本落后时才写，用户自建的同名技能不会被覆盖。
 *
 * @module api/model/skills/skill-constants
 */

/** 技能入口文件名（技能目录根下的那一份）。 */
export const SKILL_ENTRY_FILE = "SKILL.md";

/** 内置技能名名单（改名拦截与 seed 补种判断共用）。 */
export const BUILTIN_SKILL_NAMES: ReadonlySet<string> = new Set(["agent-config"]);
