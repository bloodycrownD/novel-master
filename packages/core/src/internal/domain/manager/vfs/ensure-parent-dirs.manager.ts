/**
 * Ensures parent directory rows exist for a file path.
 *
 * 对象装配拍板②：原对象字面量补成类，登记内部行 parentDirs（构造零参）——
 * 依赖经取值属性取（事务外形态取内部行 repos 的环境连接，事务内形态用回调给的
 * 取件口），调用时才知道的值（路径）是方法参数。`ensure` 事务内外都有调用
 * （vfs.manager.write 事务外、其余调用方全在事务回调里）→ 公开形态 +
 * InTransaction 形态 + 二者共用的 private Via（D.1 第 3 条）；`ensureDir` 只在
 * 事务里被调用 → 只留 InTransaction 形态。
 *
 * @module domain/manager/vfs/ensure-parent-dirs
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";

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

export class ParentDirs {
    /** 事务外形态的取件口（内部行 repos 的环境连接，与调用方原直传 repo 同一取法）。 */
    private get repos() { return CoreContainer.get("repos"); }

    /**
   * Creates missing directory rows from root down to the file's parent.
   *
   * 统一路径模型下所有目录都是真实目录行（根 `/` 由 bootstrap 种子段补种），
   * 逐级建目录链在 `/` 处停止。
   *
   * @returns Result.err `VFS_NOT_A_DIRECTORY` when a parent is a file row
   */
    async ensure(filePath: string): Promise<Result<void, VfsParentDirectoryError>> {
        return this.ensureVia(this.repos, filePath);
    }

    /** nm-style: keep-public — 事务内形态：九个调用方在别人的 execute 回调里复用，经回调取件口取仓储，不内联。 */
    @Transactional
    async ensureInTransaction(repos: TxRepositories, filePath: string): Promise<Result<void, VfsParentDirectoryError>> {
        return this.ensureVia(repos, filePath);
    }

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
    @Transactional
    async ensureDirInTransaction(repos: TxRepositories, dirPath: string): Promise<Result<void, VfsParentDirectoryError>> {
        const chain = ancestorChain(dirPath);
        if (!chain.ok) return Result.err(chain.error);
        return this.ensureRowsVia(repos, [...chain.value, dirPath]);
    }

    /** ensure 事务内外两形态的共用体：取件那行在体内取（D.1 第 3 条 Via）。 */
    @Transactional
    private async ensureVia(repos: TxRepositories, filePath: string): Promise<Result<void, VfsParentDirectoryError>> {
        const chain = ancestorChain(filePath);
        if (!chain.ok) return Result.err(chain.error);
        return this.ensureRowsVia(repos, chain.value);
    }

    /** 逐级查插目录行（原 ensureRows 折回类）：目录行已存在且是文件行即 `VFS_NOT_A_DIRECTORY`。 */
    @Transactional
    private async ensureRowsVia(repos: TxRepositories, chain: readonly string[]): Promise<Result<void, VfsParentDirectoryError>> {
        const repo = repos.get(SqliteVfsEntryRepository);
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
    }
}
