/**
 * 路径字符串纯原语（逻辑路径以 `/` 分隔；`hasPrefix` 额外兼容 `\`）。
 *
 * 只做字符串变换，不认识任何业务实体；域内的路径策略 / 诊断阈值留在各域。
 *
 * @module api/common/util/path
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

export const Path = {
    /**
     * 这条路径的每一级祖先目录（不含自身）：从浅到深、同深按字典序，根 `/` 排在最前。
     *
     * @returns 规范化后的祖先目录；根路径 `/` 没有祖先，返回空数组；空串 / 非绝对路径 / 越过根时返回 `VFS_INVALID_PATH`
     */
    ancestorDirectories(path: string): Result<string[], AppError<"VFS_INVALID_PATH">> {
        const normalized = Path.normalize(path);
        if (!normalized.ok) {
            return Result.err(normalized.error);
        }
        if (normalized.value === "/") {
            return Result.ok([]);
        }
        const segments = normalized.value.slice(1).split("/");
        const directories: string[] = ["/"];
        for (let count = 1; count < segments.length; count += 1) {
            directories.push(`/${segments.slice(0, count).join("/")}`);
        }
        return Result.ok(directories);
    },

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

    /**
   * 拼接绝对 `base` 与相对片段（对齐 Node `path.join` 的「根 + 相对段」场景）：
   * 片段可带或不带前导 `/`，反斜杠按分隔符处理；拼接后规范化。
   *
   * 与 Node 的差异：任何会逃出 `base` 的 `..` 段直接报错，不向上钻。
   */
    join(base: string, ...segments: string[]): Result<string, AppError<"VFS_INVALID_PATH">> {
        const resolvedBase = Path.normalize(base);
        if (!resolvedBase.ok) return resolvedBase;
        // base 段是不可回溯的地板：工作栈（base 之上新增的段）弹空再遇 `..` 即逃出 base。
        const baseSegments = resolvedBase.value === "/" ? [] : resolvedBase.value.slice(1).split("/");
        const extra: string[] = [];
        for (const segment of segments) {
            for (const part of segment.replace(/\\/g, "/").split("/")) {
                if (part === "" || part === ".") {
                    continue;
                }
                if (part === "..") {
                    if (extra.length === 0) {
                        return Result.err(new AppError("VFS_INVALID_PATH", { detail: `Invalid path join(${base}, ${segments.join("/")}): segment escapes base ${resolvedBase.value}`, path: base }));
                    }
                    extra.pop();
                    continue;
                }
                extra.push(part);
            }
        }
        const all = [...baseSegments, ...extra];
        return Result.ok(all.length === 0 ? "/" : `/${all.join("/")}`);
    },

    /**
   * `to` 相对 `from` 的路径（对齐 Node `path.relative` 的「之下才合法」场景）。
   *
   * 与 Node 的差异：`to === from` 返回**空串**（调用方靠 `length === 0` 跳过自身，
   * 不是 Node 的 `"."`）；`to` 不在 `from` 之下报错（现有调用方没有一个需要 `../`）。
   */
    relative(from: string, to: string): Result<string, AppError<"VFS_INVALID_PATH">> {
        const resolvedFrom = Path.normalize(from);
        if (!resolvedFrom.ok) return resolvedFrom;
        const resolvedTo = Path.normalize(to);
        if (!resolvedTo.ok) return resolvedTo;
        const fromPath = resolvedFrom.value;
        const toPath = resolvedTo.value;
        if (fromPath === toPath) {
            return Result.ok("");
        }
        if (fromPath === "/") {
            return Result.ok(toPath.slice(1));
        }
        const prefix = `${fromPath}/`;
        if (!toPath.startsWith(prefix)) {
            return Result.err(new AppError("VFS_INVALID_PATH", { detail: `Invalid path ${toPath}: not under ${fromPath}`, path: toPath }));
        }
        return Result.ok(toPath.slice(prefix.length));
    },

    /** 父目录（对齐 Node `path.dirname`）：内部先 normalize（保留非法路径错误通道）；根返回自身。 */
    dirname(path: string): Result<string, AppError<"VFS_INVALID_PATH">> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return resolved;
        if (resolved.value === "/") {
            return resolved;
        }
        const idx = resolved.value.lastIndexOf("/");
        return Result.ok(idx <= 0 ? "/" : resolved.value.slice(0, idx));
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
