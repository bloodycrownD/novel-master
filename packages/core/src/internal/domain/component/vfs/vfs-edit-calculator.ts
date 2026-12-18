/**
 * VFS 文本替换的计算与未命中诊断（纯函数）。
 *
 * 归一化只用于定位，切片与拼接全部走原文，未替换段的引号形态原样保留。
 * 未命中时构造带最长公共子串与预览的诊断错误。
 *
 * @module domain/component/vfs/vfs-edit-calculator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Text } from "@/api/common/util/text.js";

/** 预览时最多取的码点数，避免错误信息过长。 */
const MAX_PREVIEW_CHARS = 100;

/** 低于此长度的公共子串视为「几乎无匹配」。 */
export const MIN_LCS_LENGTH = 4;

/** LLM / 用户可见 snippet 展示上限。 */
export const MAX_LCS_SNIPPET_CHARS = 200;

/** 引号族 + 全角空格 → 直引号 + 半角空格（全部为单字符 1:1 映射，码元坐标可直接通用）。 */
const QUOTE_MAP: ReadonlyMap<string, string> = new Map<string, string>([
    ["\u2018", "'"],
    ["\u2019", "'"],
    ["\u201C", '"'],
    ["\u201D", '"'],
    ["\u300C", '"'],
    ["\u300D", '"'],
    ["\u300E", "'"],
    ["\u300F", "'"],
    ["\u3000", " "],
]);

/** REPLACE_NOT_FOUND 的诊断字段；oldStringPreview / fileHintPreview 是原始文本预览。 */
export interface VfsReplaceNotFoundDetails {
    readonly oldStringLength: number;
    readonly longestCommonSubstring: string;
    readonly lcsLength: number;
    readonly lcsOccurrences: number;
    readonly oldStringPreview?: string;
    readonly fileHintPreview?: string;
}

/** VfsEditCalculator.calculate 的可选参数；path 只用于错误诊断。 */
interface VfsEditOptions {
    readonly replaceAll?: boolean;
    readonly path?: string;
}

/** 归一化只用于 indexOf 定位，落盘内容必须走原文。 */
function normalizeForMatch(input: string): string {
    let result = "";
    for (const ch of Array.from(input)) {
        result += QUOTE_MAP.get(ch) ?? ch;
    }
    return result;
}

function replaceNotFoundError(path: string, fileContent: string, oldString: string): AppError<"VFS_REPLACE_NOT_FOUND"> {
    const lcs = Text.longestCommonSubstring(oldString, fileContent);
    const occurrences = lcs.length > 0 ? Text.countOccurrences(fileContent, lcs.substring) : 0;
    const lcsIndex = lcs.substring.length > 0 ? fileContent.indexOf(lcs.substring) : -1;
    const details: VfsReplaceNotFoundDetails = {
        oldStringLength: oldString.length,
        longestCommonSubstring: lcs.substring,
        lcsLength: lcs.length,
        lcsOccurrences: occurrences,
        oldStringPreview: Text.sliceChars(oldString, MAX_PREVIEW_CHARS),
        fileHintPreview: Text.sliceChars(lcsIndex >= 0 ? fileContent.slice(lcsIndex) : fileContent, MAX_PREVIEW_CHARS),
    };
    const detail = path.length === 0 ? "Replace string not found" : `Replace string not found in ${path}`;
    return new AppError("VFS_REPLACE_NOT_FOUND", { path, ...details, detail });
}

export const VfsEditCalculator = {
    /**
     * 在 content 上按 oldString/newString 计算替换结果；oldString 空串或未命中返回带诊断的 VFS_REPLACE_NOT_FOUND。
     */
    // nm-style: keep-public — 替换计算组件本体，VfsManager.edit 唯一生产调用点；替换归一化/诊断是独立纯计算件，不内联进管理器。
    calculate(content: string, oldString: string, newString: string, options?: VfsEditOptions): Result<{ content: string; replacements: number }, AppError> {
        const path = options?.path ?? "";
        // nm-style: keep-branch — 空串守卫必须在归一化前短路，后续整段替换主体保持平铺。
        if (oldString.length === 0) {
            return Result.err(replaceNotFoundError(path, content, oldString));
        }
        const normalizedContent = normalizeForMatch(content);
        const normalizedOld = normalizeForMatch(oldString);

        if (options?.replaceAll === true) {
            const positions: Array<{ start: number; end: number }> = [];
            let searchFrom = 0;
            while (true) {
                const idx = normalizedContent.indexOf(normalizedOld, searchFrom);
                if (idx === -1) break;
                positions.push({ start: idx, end: idx + oldString.length });
                searchFrom = idx + normalizedOld.length;
            }
            if (positions.length > 0) {
                let result = "";
                let cursor = 0;
                for (const pos of positions) {
                    result += content.slice(cursor, pos.start);
                    result += newString;
                    cursor = pos.end;
                }
                result += content.slice(cursor);
                return Result.ok({ content: result, replacements: positions.length });
            }
            return Result.err(replaceNotFoundError(path, content, oldString));
        }

        const index = normalizedContent.indexOf(normalizedOld);
        return index === -1
            ? Result.err(replaceNotFoundError(path, content, oldString))
            : Result.ok({ content: content.slice(0, index) + newString + content.slice(index + oldString.length), replacements: 1 });
    },
} as const;
