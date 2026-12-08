/**
 * 内置技能名名单（领域常量，model 层）。
 *
 * 新建拦截（skills 管理器）与内置技能 seed（bootstrap/skills/seed-builtin-skills）
 * 共用的单一来源——领域常量不是种子逻辑，住 model（先例：BUILTIN_PROVIDER_ROWS
 * 住 model/provider，seed 只管写入）。
 *
 * @module domain/model/skills/builtin-skill-names
 */

/**
 * 内置技能名名单（新建拦截与 seed 共用的单一来源）。
 *
 * 语义见 skills 管理器的新建门：两域名单内且目录不存在 = 新建，拒绝。
 * 删除不拦（M1-37）：名单内技能可被删，缺失由 bootstrap 的内置技能 seed 补种兜回。
 */
export const BUILTIN_SKILL_NAMES: ReadonlySet<string> = new Set(["agent-config"]);
