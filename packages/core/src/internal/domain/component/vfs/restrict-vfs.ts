/**
 * 按允许前缀集合过滤的 VFS 可见性闸（原 manager/vfs/filtering-vfs.manager.ts 的
 * 过滤壳对象，经负责人 2026-12-13 口径归位 component/vfs；2026-12-14 拆层：
 * 纯计算留本组件，包在外面的单树服务装饰壳挪进调用它的 run-agent-turn 编排
 * （`restrictVfs` 工厂，module service/agent/impl/run-agent-turn.service）——编排先
 * 过闸取到放行路径，再转调单树服务，并按本组件的过滤函数收窄读结果）。
 *
 * 语义（spec §3.3「可见性过滤是唯一实现点」，与拆分前逐字一致）：
 * - 单路径读（read/list/glob/grep）越界报 `VFS_FORBIDDEN`，宽口径（自身命中
 *   前缀 ∪ 祖先链）——父链目录可导航（spec §3.3 目录行细则）；祖先必为目录行，
 *   读落到祖先只会得到目录行 / VFS_IS_DIRECTORY，不泄漏文件内容；
 * - 单路径突变（write/mkdir/replace/delete/hardDelete/resetHeadToVersion/
 *   rename）越界报 `VFS_FORBIDDEN`，严格口径（只认自身命中前缀）——祖先链
 *   放行只服务读导航，不得落成突变入口：fs rm 对目录自动递归删除，祖先目录
 *   在 inner 没有「目录冲突」可兜，宽口径放行会让 `rm /projects` 把兄弟会话
 *   与项目整树删穿；
 * - list/glob/grep 的结果先过滤再返回——目录行在其自身命中前缀或其子树存在
 *   命中条目时保留（父节点可见），文件行按前缀严格过滤（叶子互不可见）；
 * - 前缀比对前先 `Path.normalize` 消解 `..` 段，逃逸路径按规范化结果判定。
 *
 * @module component/vfs/restrict-vfs
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import type { VfsGrepMatch } from "@/api/model/vfs/vfs-reading.js"
import type { VfsListEntry } from "@/api/model/vfs/vfs-list-entry.js";

/** 读口径可见性：自身命中任一前缀，或是任一前缀的祖先链（父节点可见，PRD「叶子互不可见，但都看得见父节点」）。根 `/` 是一切前缀的祖先，恒可见。只服务读导航；突变走严格口径（只认自身命中前缀）。 */
function isVisiblePath(allowedPaths: readonly string[], path: string): boolean {
    return allowedPaths.some((prefix) => Path.hasPrefix(path, prefix)) || allowedPaths.some((prefix) => Path.hasPrefix(prefix, path));
}

/** 允许前缀集合下的 VFS 可见性纯闸：路径过闸（normalize + 宽/严口径）与读结果过滤，输入是调用时已取到的路径与条目，输出是放行路径或过滤后的清单。 */
export const RestrictVfs = {

    /** 入参规范化 + 可见性闸：先 `Path.normalize` 消解 `..`（越根报 VFS_INVALID_PATH），规范化结果不在范围内报 `VFS_FORBIDDEN`。 */
    requireVisible(allowedPaths: readonly string[], rawPath: string): Result<string, AppError> {
        const resolved = Path.normalize(rawPath);
        if (!resolved.ok) return resolved;
        if (!isVisiblePath(allowedPaths, resolved.value)) {
            return Result.err(new AppError("VFS_FORBIDDEN", {path: resolved.value, detail: `Path outside allowed scope: ${resolved.value}`}));
        }
        return resolved;
    },

    /** 突变单路径闸：normalize + 严格口径，越界报 `VFS_FORBIDDEN`。突变只认自身命中任一前缀、祖先链不放行（见模块头注释的 rm 递归删除）。 */
    requireOwn(allowedPaths: readonly string[], rawPath: string): Result<string, AppError> {
        const resolved = Path.normalize(rawPath);
        if (!resolved.ok) return resolved;
        if (!allowedPaths.some((prefix) => Path.hasPrefix(resolved.value, prefix))) {
            return Result.err(new AppError("VFS_FORBIDDEN", {path: resolved.value, detail: `Path outside allowed scope: ${resolved.value}`}));
        }
        return resolved;
    },

    /** list 条目过滤（spec §3.3 目录行过滤细则）：目录行宽口径（isVisiblePath，父链可见），文件行按前缀严格过滤。 */
    filterListEntries(allowedPaths: readonly string[], entries: readonly VfsListEntry[]): VfsListEntry[] {
        return entries.filter((entry) => entry.kind === "directory" ? isVisiblePath(allowedPaths, entry.path) : allowedPaths.some((prefix) => Path.hasPrefix(entry.path, prefix)));
    },

    /** glob 结果过滤：结果含目录行（`**` 通配也命中目录行），按单路径宽口径。 */
    filterGlobPaths(allowedPaths: readonly string[], paths: readonly string[]): string[] {
        return paths.filter((entryPath) => isVisiblePath(allowedPaths, entryPath));
    },

    /** grep 命中过滤：命中行都来自文件内容，按文件行严格口径。 */
    filterGrepMatches(allowedPaths: readonly string[], matches: readonly VfsGrepMatch[]): VfsGrepMatch[] {
        return matches.filter((match) => allowedPaths.some((prefix) => Path.hasPrefix(match.path, prefix)));
    },
} as const;
