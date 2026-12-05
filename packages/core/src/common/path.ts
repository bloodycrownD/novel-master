/**
 * 路径字符串纯原语（逻辑路径以 `/` 分隔；`hasPrefix` 额外兼容 `\`）。
 *
 * 只做字符串变换，不认识任何业务实体；域内的路径策略 / 诊断阈值留在各域。
 *
 * @module common/path
 */

import { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";

export const Path = {
    /**
   * 规范化为绝对 POSIX 路径：前导 `/`、无尾斜杠（`/` 除外）、消解 `.`/`..` 段。
   *
   * 只收绝对路径（统一路径模型下「相对路径补 `/`」的宽容入口已删除）。
   *
   * @returns 规范化路径；空串 / 非绝对路径 / 越过根时返回 `VFS_INVALID_PATH`
   */
    normalize(path: string): Result<string, AppError<"VFS_INVALID_PATH">> {
        if (typeof path !== "string" || path.length === 0) {
            const raw = String(path);
            return Result.err(new AppError("VFS_INVALID_PATH", { detail: `Invalid path ${raw}: path must be a non-empty string`, path: raw }));
        }

        const normalized = path.replace(/\\/g, "/");
        if (!normalized.startsWith("/")) {
            return Result.err(new AppError("VFS_INVALID_PATH", { detail: `Invalid path ${path}: path must start with /`, path }));
        }

        const segments = normalized.split("/");
        const stack: string[] = [];

        for (const segment of segments) {
            if (segment === "" || segment === ".") {
                continue;
            }
            if (segment === "..") {
                if (stack.length === 0) {
                    return Result.err(new AppError("VFS_INVALID_PATH", { detail: `Invalid path ${path}: path escapes above root`, path }));
                }
                stack.pop();
                continue;
            }
            stack.push(segment);
        }

        if (stack.length === 0) {
            return Result.ok("/");
        }

        return Result.ok(`/${stack.join("/")}`);
    },

    /** 末段名：忽略尾部斜杠；root `/` → `/`；无斜杠的裸名原样返回。 */
    basename: (path: string): string => {
        if (path === "/") {
            return "/";
        }
        const trimmed = path.replace(/\/+$/, "");
        const idx = trimmed.lastIndexOf("/");
        return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
    },

    /** 去掉尾斜杠（root `/` 保留；最多去掉一个）。 */
    stripTrailingSlash: (prefix: string): string => (prefix === "/" || !prefix.endsWith("/") ? prefix : prefix.slice(0, -1)),

    /** 把 `oldDir` 下的路径改挂到 `newDir` 下同一相对位置；不在其下原样返回。 */
    remapUnderDir: (path: string, oldDir: string, newDir: string): string => {
        const normalizedOld = Path.stripTrailingSlash(oldDir);
        const normalizedNew = Path.stripTrailingSlash(newDir);
        if (path === normalizedOld) {
            return normalizedNew;
        }
        const prefix = `${normalizedOld}/`;
        return path.startsWith(prefix) ? `${normalizedNew}${path.slice(normalizedOld.length)}` : path;
    },

    /** 路径是否落在 `prefix` 之下（空前缀 / `/` / `\` 恒真；自动忽略尾斜杠，兼容两种分隔符）。 */
    hasPrefix: (path: string, prefix: string): boolean => {
        if (prefix === "" || prefix === "/" || prefix === "\\") {
            return true;
        }
        const normalizedPrefix = prefix.endsWith("/") || prefix.endsWith("\\") ? prefix.slice(0, -1) : prefix;
        return path === normalizedPrefix || path.startsWith(`${normalizedPrefix}/`) || path.startsWith(`${normalizedPrefix}\\`);
    },

    /** 规范化路径前缀：trim 后非空则确保以 `/` 结尾（空串原样返回空串）。 */
    ensureTrailingSlash: (prefix: string): string => {
        const trimmed = prefix.trim();
        if (trimmed.length === 0) {
            return "";
        }
        return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
    },

    /**
   * 子树范围扫描（`path >= base AND path < 上界`）的上界：对「base + '/'」整体取
   * 末字节 +1（spec §3.1 后继公式）。`/ch` 的上界是 `/ch0`（`/` 的下一字节）而非
   * `/ci`，兄弟子树才不会误入区间；base 为根 `/` 时上界 = `'0'`（以 `/` 开头的
   * 路径全体落在 `['/', '0')` 内）。
   */
    subtreeRangeEnd: (base: string): string => {
        const upperSrc = base === "/" ? "/" : `${base}/`;
        return upperSrc.slice(0, -1) + String.fromCharCode(upperSrc.charCodeAt(upperSrc.length - 1) + 1);
    },
} as const;
