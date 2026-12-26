/**
 * 技能 ZIP 纯解析（不涉及 IO）：把 ZIP 字节读成一组「相对路径 + UTF-8 文本」文件，
 * 并解析根 SKILL.md 的元数据。两端表单选完 zip 直接调用：元数据预填表单，
 * 文件原样（或在改了 name / description / displayName 后替换 SKILL.md 那条）交给 `insert`。
 *
 * @module api/model/skills/skill-zip
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ZipParse } from "@/api/common/zip/zip-parse.js";
import { ZIP_MAX_ENTRY_PATH_LEN } from "@/api/common/zip/zip-limits.js";
import { SkillFrontMatterParser } from "./skill-front-matter.js";
import { SKILL_ENTRY_FILE } from "./skill-constants.js";
import type { SkillFile } from "./skill.js";

/** 每解析这么多条目让出一次线程。 */
const SKILL_ZIP_YIELD_EVERY = 64;

/** 让出一次线程：排到下一轮宏任务再继续，期间的界面刷新与事件得以处理。 */
function yieldToHost(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/** 技能 ZIP 解析结果；`skillMd == null` 表示 zip 根缺少 SKILL.md。 */
export interface SkillZipInfo {
    /** front matter 的 name（可空：缺失或 zip 无 SKILL.md）。 */
    readonly name: string | null;
    /** front matter 的 description（可空）。 */
    readonly description: string | null;
    /** SKILL.md 全文（zip 根缺 SKILL.md 时为 null）。 */
    readonly skillMd: string | null;
    /** zip 内全部文件（路径相对技能目录，不含目录标记条目与 __MACOSX / .DS_Store）。 */
    readonly files: readonly SkillFile[];
    /** front matter 是否合法。 */
    readonly valid: boolean;
}

export const SkillZip = {
    /**
     * 解析 zip 字节；zip 不可读 / 超限 / 含非 UTF-8 文本返回 `VFS_ZIP_*` 错误，本函数不抛。
     * 动手前和每 {@link SKILL_ZIP_YIELD_EVERY} 个条目后让出一次线程，调用方 await 期间界面不被占住。
     */
    async parse(bytes: Uint8Array): Promise<Result<SkillZipInfo, AppError>> {
        await yieldToHost();
        const parsed = ZipParse.parse(bytes);
        if (!parsed.ok) {
            return Result.err(parsed.error);
        }
        const files: SkillFile[] = [];
        const seen = new Set<string>();
        let sinceYield = 0;
        for (const [entryName, entryBytes] of parsed.value) {
            sinceYield += 1;
            if (sinceYield >= SKILL_ZIP_YIELD_EVERY) {
                sinceYield = 0;
                await yieldToHost();
            }
            const lowerName = entryName.toLowerCase();
            if (lowerName === "__macosx" || lowerName.startsWith("__macosx/") || lowerName === ".ds_store" || lowerName.endsWith("/.ds_store")) {
                continue;
            }
            if (entryName.length > ZIP_MAX_ENTRY_PATH_LEN) {
                return Result.err(new AppError("VFS_ZIP_PAYLOAD_TOO_LARGE", { detail: `ZIP entry path exceeds ${ZIP_MAX_ENTRY_PATH_LEN} characters: ${entryName}` }));
            }
            const relative = entryName.replace(/\/+$/, "");
            if (relative.length === 0) {
                continue;
            }
            const segments = relative.split("/");
            if (entryName.startsWith("/") || segments.includes("..") || segments.some((segment) => segment.length === 0)) {
                return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { path: entryName, detail: `invalid ZIP entry path: ${entryName}` }));
            }
            if (entryName.endsWith("/")) {
                if (entryBytes.byteLength > 0) {
                    return Result.err(new AppError("VFS_ZIP_INVALID_ARCHIVE", { detail: `ZIP directory entry "${entryName}" must be empty (${entryBytes.byteLength} bytes)` }));
                }
                continue;
            }
            if (seen.has(relative)) {
                return Result.err(new AppError("VFS_ZIP_DUPLICATE_PATH", { path: relative, detail: `duplicate logical path: ${relative}` }));
            }
            seen.add(relative);
            let payload = entryBytes;
            if (entryBytes.length >= 3 && entryBytes[0] === 0xef && entryBytes[1] === 0xbb && entryBytes[2] === 0xbf) {
                payload = entryBytes.subarray(3);
            }
            const content = new TextDecoder("utf-8").decode(payload);
            const roundTrip = new TextEncoder().encode(content);
            let same = payload.length === roundTrip.length;
            for (let index = 0; same && index < payload.length; index += 1) {
                same = payload[index] === roundTrip[index];
            }
            if (!same) {
                return Result.err(new AppError("VFS_ZIP_INVALID_UTF8", { detail: `ZIP entry "${entryName}" is not valid UTF-8 text (${entryBytes.byteLength} bytes)` }));
            }
            files.push({ path: relative, content });
        }
        const skillMd = files.find((file) => file.path === SKILL_ENTRY_FILE)?.content ?? null;
        const parsedFm = skillMd == null ? null : SkillFrontMatterParser.parse(skillMd);
        return Result.ok({ name: parsedFm?.name ?? null, description: parsedFm?.description ?? null, skillMd, files, valid: parsedFm?.valid ?? false });
    },
} as const;
