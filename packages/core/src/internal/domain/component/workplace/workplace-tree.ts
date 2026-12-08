/**
 * Workplace virtual tree construction (VFS ∪ configured paths).
 *
 * 树构造以工作区根绝对路径（rootPath，变更点 35 后规则域无 scope 维度）为边界：
 * 祖先链止于 rootPath，rootPath 自身恒在集合中。
 *
 * @module domain/component/workplace/workplace-tree
 */

import { Path } from "@/api/common/path.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

export const WorkplaceTree = {
    /**
   * 沿 `Path.dirname` 把 `logicalPath` 的祖先目录逐级加入 `dirs`，止于 `root`。
   *
   * 父目录公式单源在 `@novel-master/core/common` 的 `Path.dirname`（根返回自身）。
   * 入参在 {@link WorkplaceTree.buildDirSet} 内已过 Path.normalize；循环终止条件
   * 是「抵达 root 或抵达根 `/`」（dirname 在根处返回自身，不再有 null 通道）。
   */
    addParentChain(dirs: Set<string>, logicalPath: string, root: string): void {
        let parent = Path.dirname(logicalPath);
        while (parent.ok && parent.value !== root && parent.value !== "/") {
            dirs.add(parent.value);
            parent = Path.dirname(parent.value);
        }
        dirs.add(root);
    },

    /**
   * Builds the set of directory absolute paths for list/display traversal.
   *
   * nm-style: keep-public — workplace 树构造的唯一 domain 入口，由 workplace.service
   * 跨层单点调用；内联需把 addParentChain/Path.dirname 的目录链逻辑一并搬进 service。
   */
    buildDirSet(params: { readonly rootPath: string; readonly filePaths: readonly string[]; readonly configuredPaths: readonly string[] }): Result<Set<string>, AppError> {
        const root = params.rootPath;
        const dirs = new Set<string>([root]);
        for (const p of params.filePaths) {
            const resolved = Path.normalize(p);
            if (!resolved.ok) return Result.err(resolved.error);
            WorkplaceTree.addParentChain(dirs, resolved.value, root);
        }
        for (const p of params.configuredPaths) {
            const resolved = Path.normalize(p);
            if (!resolved.ok) return Result.err(resolved.error);
            const n = resolved.value;
            if (n === root) {
                dirs.add(root);
                continue;
            }
            // addParentChain 自 n 的父目录起逐级入集（止于 root 或根），直接父目录已覆盖。
            WorkplaceTree.addParentChain(dirs, n, root);
        }
        return Result.ok(dirs);
    },

    /** Direct child directories of `dir` within `allDirs`. */
    directChildDirs(dir: string, allDirs: ReadonlySet<string>): Result<string[], AppError> {
        const resolved = Path.normalize(dir);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const children: string[] = [];
        for (const d of allDirs) {
            if (d === normalized) {
                continue;
            }
            const parent = Path.dirname(d);
            if (parent.ok && parent.value === normalized) {
                children.push(d);
            }
        }
        return Result.ok(children);
    },
} as const;
