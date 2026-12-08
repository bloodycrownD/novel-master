/**
 * 提示词路径「已出现」集合：规范化与短提示工具。
 *
 * @module domain/component/chat/attachment/prompt-path-seen
 */

import { Path } from "@/api/common/path.js";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/either.js";

/** 提示词 seen 路径命名空间（无实例状态）。 */
export const promptPathSeen = {
    /** 目录 token：规范化前看尾部 `/` 或 `\`。 */
    isDirToken(path: string): boolean {
        const trimmed = path.trim();
        return trimmed.endsWith("/") || trimmed.endsWith("\\");
    },

    /** 提示词 token / 附件链的路径解析：相对写法（`notes/a.md`）补前导 `/` 后规范化。
     * 正文手输 `@path` 与显式附件路径列表都是无参照系的 token 形态，落库一律带前导 `/`；
     * 与 VFS 文件工具的「只收绝对路径」收紧（spec §3.6）是两条链，这里的宽容是 chat 域契约。
     */
    resolve(path: string): Result<string, AppError> {
        const trimmed = path.trim();
        if (trimmed === "") {
            return Result.err(new AppError("VFS_INVALID_PATH", { detail: `Invalid path ${path}: path must be a non-empty string`, path }));
        }
        return Path.normalize(trimmed.startsWith("/") ? trimmed : `/${trimmed}`);
    },

    /** 落库 / 短提示 XML 用 path：一律带前导 `/`；目录可选保留尾 `/`。
     * 失败（`VFS_INVALID_PATH`）走返回值通道，由调用方接力决定（错误通道迁移四期门：throw x.error 清零）。
     */
    normalizeStore(path: string, options?: { readonly keepDirTrailingSlash?: boolean }): Result<string, AppError> {
        const keepSlash = options?.keepDirTrailingSlash === true;
        const isDir = this.isDirToken(path);
        const seen = this.resolve(path);
        if (!seen.ok) return seen;
        if (keepSlash && isDir && seen.value !== "/") {
            return Result.ok(`${seen.value}/`);
        }
        return Result.ok(seen.value);
    },

    /** 尝试规范化；非法 path 返回 `null`（不抛）。 */
    tryNormalize(path: string): string | null {
        if (path.trim() === "") {
            return null;
        }
        const seen = this.resolve(path);
        return seen.ok ? seen.value : null;
    },

    /** 由初始前缀 path 列表构造可变 seen 集合。 */
    createSet(initialPaths?: readonly string[]): Set<string> {
        const set = new Set<string>();
        if (initialPaths == null) {
            return set;
        }
        for (const path of initialPaths) {
            const key = this.tryNormalize(path);
            if (key != null) {
                set.add(key);
            }
        }
        return set;
    },
};
