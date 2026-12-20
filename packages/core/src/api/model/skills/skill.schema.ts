/**
 * 技能 front matter zod schema 与领域类型。
 *
 * `meta/skills/{name}/SKILL.md` 的 front matter 需含 `name` 与 `description`
 * （照 agent-definition.schema.ts 的 strict object 模式，拒绝未知键）。
 * 解析失败不抛领域错误，而是由 parse-skill-front-matter 产出有效性标记
 * 与无效原因——无效技能在管理界面正常展示并可修复。
 *
 * @module domain/model/skills/skill.schema
 */

import { z } from "zod";

/** 技能归属域。 */
export type SkillDomain = "global" | "project";

/** SKILL.md front matter 的严格 schema（name / description 必填，displayName 可选展示名）。 */
export const skillFrontMatterSchema = z.object({ name: z.string().min(1), description: z.string().min(1), displayName: z.string().min(1).optional(), status: z.unknown().optional() }).strict();
