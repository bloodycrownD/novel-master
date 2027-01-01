/**
 * 技能 front matter 的 wire 格式与领域类型。
 *
 * `meta/skills/{name}/SKILL.md` 的 front matter 需含 `name` 与 `description`；
 * 只读认识的字段，其余键（含弱字段 `status`）一律忽略，不因未知键拒载。
 * 解析失败不抛领域错误，而是由 parse-skill-front-matter 产出有效性标记
 * 与无效原因——无效技能在管理界面正常展示并可修复。
 *
 * @module domain/model/skills/skill.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";

/** 技能归属域。 */
export type SkillDomain = "global" | "project";

/** front matter 里认识的字段。 */
interface SkillFrontMatterDocument {
    readonly name: string;
    readonly description: string;
    readonly displayName?: string;
}

/** SKILL.md front matter 的解码器（name / description 必填，displayName 可选展示名）。 */
export const skillFrontMatterSchema = {
    decode(raw: unknown): Result<SkillFrontMatterDocument, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `expected object`}));
        }
        if (!Guards.isNonEmptyString(raw.name)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `name: expected non-empty string`}));
        }
        if (!Guards.isNonEmptyString(raw.description)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `description: expected non-empty string`}));
        }
        if (raw.displayName !== undefined && !Guards.isNonEmptyString(raw.displayName)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `displayName: expected non-empty string`}));
        }
        return Result.ok({
            name: raw.name,
            description: raw.description,
            ...(typeof raw.displayName === "string" ? { displayName: raw.displayName } : {}),
        });
    },
} as const;
