/**
 * 内置技能名名单（领域常量，model 层）。
 *
 * 内置技能改名拦截（skills 管理器）与内置技能 seed（bootstrap/skills/seed-builtin-skills）
 * 共用的单一来源——领域常量不是种子逻辑，住 model（先例：BUILTIN_PROVIDER_ROWS
 * 住 model/provider，seed 只管写入）。
 *
 * @module domain/model/skills/builtin-skill-names
 */

/**
 * 内置技能名名单（改名拦截与 seed 补种判断共用的单一来源）。
 *
 * 名单内的全局技能不支持改名 / 移动（seed 按名字定位补种）。新建与删除不拦：
 * 用户删掉后由 seed 补种；seed 只在技能缺失或版本落后时才写，用户自建的同名技能不会被覆盖。
 */
export const BUILTIN_SKILL_NAMES: ReadonlySet<string> = new Set(["agent-config"]);
