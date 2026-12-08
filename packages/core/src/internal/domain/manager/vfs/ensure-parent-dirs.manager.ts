/**
 * Ensures parent directory rows exist for a file path.
 *
 * @module domain/manager/vfs/ensure-parent-dirs
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { VfsEntryRepository } from "../../repo/vfs/port/vfs-entry.port.js";
import { Path } from "@/api/common/path.js";

/** ParentDirs 两个入口的失败载荷：`VFS_NOT_A_DIRECTORY` + 仓储 / 路径归一化透传。 */
type VfsParentDirectoryError = AppError;

/** 反转后的父→根祖先链（`/` 自身不入链；统一路径模型下逐级建目录链在 `/` 处停止）。 */
const ancestorChain = (path: string): Result<string[], AppError> => {
    const chain: string[] = [];
    let current = Path.dirname(path);
    while (current.ok && current.value !== "/") {
        chain.push(current.value);
        current = Path.dirname(current.value);
    }
    if (!current.ok) return Result.err(current.error);
    return Result.ok(chain.reverse());
};

const ensureRows = async (repo: VfsEntryRepository, chain: readonly string[]): Promise<Result<void, VfsParentDirectoryError>> => {
    for (const dirPath of chain) {
        const existing = await repo.findByPath(dirPath);
        if (!existing.ok) return Result.err(existing.error);
        if (existing.value != null) {
            if (existing.value.entryKind === "file") {
                return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { detail: `Not a directory: ${dirPath}`, path: dirPath }));
            }
            continue;
        }
        const inserted = await repo.insertDirectory(dirPath);
        if (!inserted.ok) return Result.err(inserted.error);
    }
    return Result.ok(undefined);
};

export const ParentDirs = {
    /**
   * Creates missing directory rows from root down to the file's parent.
   *
   * 统一路径模型下所有目录都是真实目录行（根 `/` 由 bootstrap 种子段补种），
   * 逐级建目录链在 `/` 处停止。
   *
   * @returns Result.err `VFS_NOT_A_DIRECTORY` when a parent is a file row
   */
    ensure: async (repo: VfsEntryRepository, filePath: string): Promise<Result<void, VfsParentDirectoryError>> => {
        const chain = ancestorChain(filePath);
        if (!chain.ok) return Result.err(chain.error);
        return ensureRows(repo, chain.value);
    },

    /**
   * 目录路径自身也落成真实目录行（含自身与父链，已有行跳过——幂等）。
   *
   * fork/copy 链用：copyTree 的目录段跳过源根自身，目标子树根与会话根行
   * 不由复制建出，须由链尾执行点显式补行（spec §3.1 各级真实目录行）。
   *
   * nm-style: keep-public — 目录行建树与 ensure 共享祖先链/逐行查插两个私有
   * helper，逻辑认识 vfs entry 仓储、归属 vfs 域；内联进 chat 域的
   * fork-copy-seeder 会把域逻辑复制一份（replaceSubtree 链同族缺行是候选消费方）。
   *
   * @returns Result.err `VFS_NOT_A_DIRECTORY` when the dir itself or a parent is a file row
   */
    ensureDir: async (repo: VfsEntryRepository, dirPath: string): Promise<Result<void, VfsParentDirectoryError>> => {
        const chain = ancestorChain(dirPath);
        if (!chain.ok) return Result.err(chain.error);
        return ensureRows(repo, [...chain.value, dirPath]);
    },
} as const;
