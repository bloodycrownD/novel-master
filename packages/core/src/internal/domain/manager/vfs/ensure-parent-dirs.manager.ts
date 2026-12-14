/**
 * Ensures parent directory rows exist for a file path.
 *
 * 对象装配拍板②：原对象字面量补成类，登记内部行 parentDirs（构造零参）——
 * 依赖经取值属性取（事务外形态取内部行 repos 的环境连接，事务内形态用回调给的
 * 取件口），调用时才知道的值（路径）是方法参数。`ensure` 事务内外都有调用
 * （vfs.manager.write 事务外、其余调用方全在事务回调里）→ 公开形态 +
 * InTransaction 形态 + 二者共用的 private Via（D.1 第 3 条）。
 *
 * 行在事务范围名单里（CORE_SCOPE_KEYS）：execute 回调里按行名取到的事务内实例，
 * 取件口是事务范围容器，`ensureDirs`（一组目录路径）不带事务参数就落进事务；事务外实例
 * 上调它是普通语句。`ensureDirInTransaction` 留给尚未迁到范围容器的调用方（按参数
 * 收取件口）。
 *
 * @module domain/manager/vfs/ensure-parent-dirs
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";
import { ManagerBase } from "@/internal/domain/manager/common/manager-base.manager.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";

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

export class ParentDirs extends ManagerBase {
    /** 取件口：事务外实例是核心容器（repos 行的环境连接），事务内实例是事务范围容器。 */
    private get repos() { return this.container.get("repos"); }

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
    async ensureDirs(dirPaths: readonly string[]): Promise<Result<void, VfsParentDirectoryError>> {
        const chain = this.dirChain(dirPaths);
        if (!chain.ok) return Result.err(chain.error);
        return this.ensureRowsVia(this.repos, chain.value);
    }

    /** 按参数收取件口的形态：调用方尚未迁到事务范围容器时用（建目录树 / 会话工作区初始化 / 复制与回填链）。 */
    async ensureDirInTransaction(repos: TxRepositories, dirPath: string): Promise<Result<void, VfsParentDirectoryError>> {
        const chain = this.dirChain([dirPath]);
        if (!chain.ok) return Result.err(chain.error);
        return this.ensureRowsVia(repos, chain.value);
    }

    /** 几个目录路径连同各自父链排成一条待建链：父在子前，重复路径只留第一次出现的那处。 */
    private dirChain(dirPaths: readonly string[]): Result<string[], VfsParentDirectoryError> {
        const chain: string[] = [];
        for (const dirPath of dirPaths) {
            const ancestors = ancestorChain(dirPath);
            if (!ancestors.ok) return Result.err(ancestors.error);
            for (const path of [...ancestors.value, dirPath]) if (!chain.includes(path)) chain.push(path);
        }
        return Result.ok(chain);
    }

    /** ensure 事务内外两形态的共用体：取件那行在体内取（D.1 第 3 条 Via）。 */
    private async ensureVia(repos: TxRepositories, filePath: string): Promise<Result<void, VfsParentDirectoryError>> {
        const chain = ancestorChain(filePath);
        if (!chain.ok) return Result.err(chain.error);
        return this.ensureRowsVia(repos, chain.value);
    }

    /** 逐级查插目录行（原 ensureRows 折回类）：目录行已存在且是文件行即 `VFS_NOT_A_DIRECTORY`。 */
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
