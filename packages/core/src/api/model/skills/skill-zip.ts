/**
 * 技能 ZIP 纯解析（不涉及 IO）：从 ZIP 字节读根目录 SKILL.md 的元数据，
 * 供两端新建技能表单预填；由 app 在选完 zip 字节后直接调用。
 *
 * @module api/model/skills/skill-zip
 */

import { strFromU8 } from "fflate";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ZipParse } from "@/api/common/zip/zip-parse.js";
import { SkillFrontMatterParser } from "./skill-front-matter.js";

/** 技能 ZIP 解析结果；`skillMd == null` 表示 zip 根缺少 SKILL.md。 */
export interface SkillZipInfo {
    /** front matter 的 name（可空：缺失或 zip 无 SKILL.md）。 */
    readonly name: string | null;
    /** front matter 的 description（可空）。 */
    readonly description: string | null;
    /** SKILL.md 全文（zip 根缺 SKILL.md 时为 null）。 */
    readonly skillMd: string | null;
    /** zip 内文件数（不含目录标记条目）。 */
    readonly fileCount: number;
    /** front matter 是否合法。 */
    readonly valid: boolean;
}

export const SkillZip = {
    /** 解析 zip 字节；zip 不可读 / 超限返回 `VFS_ZIP_*` 错误，本函数不抛。 */
    parse(bytes: Uint8Array): Result<SkillZipInfo, AppError> {
        const parsed = ZipParse.parse(bytes);
        if (!parsed.ok) {
            return Result.err(parsed.error);
        }
        const entries = parsed.value;
        let fileCount = 0;
        for (const name of entries.keys()) {
            if (!name.endsWith("/")) {
                fileCount += 1;
            }
        }
        const skillMdBytes = entries.get("SKILL.md");
        if (skillMdBytes != null) {
            const skillMd = strFromU8(skillMdBytes);
            const parsedFm = SkillFrontMatterParser.parse(skillMd);
            return Result.ok({ name: parsedFm.name, description: parsedFm.description, skillMd, fileCount, valid: parsedFm.valid });
        }
        return Result.ok({ name: null, description: null, skillMd: null, fileCount, valid: false });
    },
} as const;
