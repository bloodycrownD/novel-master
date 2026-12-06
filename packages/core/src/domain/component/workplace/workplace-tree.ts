/**
 * Workplace virtual tree construction (VFS ∪ configured paths).
 *
 * 树构造以工作区根绝对路径（rootPath，变更点 35 后规则域无 scope 维度）为边界：
 * 祖先链止于 rootPath，rootPath 自身恒在集合中。
 *
 * @module domain/component/workplace/workplace-tree
 */

import { Path } from "@/common/path.js";
import { ParentDir } from "@/domain/component/vfs/parent-dir.js";
import type { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";

export const WorkplaceTree = {
    /**
   * 沿 ParentDir.orNull 把 `logicalPath` 的祖先目录逐级加入 `dirs`，止于 `root`。
   *
   * 父目录公式单源在 `domain/vfs/logic/parent-dir.ts`（root 在那一层收敛为 null）。
   * 入参在 {@link WorkplaceTree.buildDirSet} 内已过 Path.normalize，而 ParentDir.orNull
   * 对已规范化路径只在 root 处返回 null——与旧 `parentDirOf(logicalPath)` 的
   * `Ok(null)` 分支逐字等价，故不再有错误通道。
   */
    addParentChain(dirs: Set<string>, logicalPath: string, root: string): void {
        let current = ParentDir.orNull(logicalPath);
        while (current != null && current !== root) {
            dirs.add(current);
            current = ParentDir.orNull(current);
        }
        dirs.add(root);
    },

    /**
   * Builds the set of directory absolute paths for list/display traversal.
   *
   * nm-style: keep-public — workplace 树构造的唯一 domain 入口，由 workplace.service
   * 跨层单点调用；内联需把 addParentChain/ParentDir.orNull 的目录链逻辑一并搬进 service。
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
            WorkplaceTree.addParentChain(dirs, n, root);
            const parent = ParentDir.orNull(n);
            if (parent != null) {
                dirs.add(parent);
            }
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
            if (ParentDir.orNull(d) === normalized) {
                children.push(d);
            }
        }
        return Result.ok(children);
    },
} as const;
