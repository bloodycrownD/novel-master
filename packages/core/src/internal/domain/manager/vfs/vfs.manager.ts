/**
 * Default VFS application service implementation（统一路径模型的唯一树服务）。
 *
 * 实现 {@link VfsPort}（入参即全树绝对路径）；`resetHeadToVersion` 维持
 * unsupported 失败（无 revision 层），生产 wiring 走 RevisionAwareVfsManager；
 * `hardDelete` 维持走 `delete`；`renamePath` / `renamePrefix` 失败 unsupported。
 *
 * 事务形态（对象装配「事务入口」定稿）：类不收构造参数、不存仓储。本管理器的
 * 方法只在事务外被调，仓储一律经内部行 repos 取件口直取（`repos.get`，不开事务，
 * 与原构造期注入的事务外仓储行为一致）；`read` / `mkdir` 另有事务回调消费方
 * （skills 改名链的正文读、restore 链的父目录链重建），带事务取件口参数的复用
 * 形态标 {@link Transactional} 供回调调用（方法体必须用参数 tx 取仓储），事务外
 * 形态传 `this.repos` 复用同一实现——事务外的 `repos.get` 拿的是外连接仓储，
 * 不在事务里跑，不会死锁。
 *
 * @module domain/manager/vfs/vfs.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { EntryNameValidator } from "@/internal/domain/component/vfs/validate-entry-name.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { VfsContentSize } from "@/internal/domain/model/vfs/vfs-content-size.js";
import { ReplaceResult } from "@/internal/domain/component/vfs/compute-replace-result.js";
import { Path } from "@/api/common/path.js";
import { GlobMatch } from "@/internal/domain/component/vfs/glob-match.js";
import type { VfsGrepMatch, VfsGrepOptions, VfsReadResult, VfsListPortOptions } from "@/api/model/vfs/vfs-reading.js";
import type { VfsListEntry } from "@/api/model/vfs/vfs-list-entry.js";
import { VfsGrep } from "@/internal/domain/component/vfs/vfs-grep.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";

/**
 * Virtual file system capability (read/write/list/glob/grep/delete/mkdir).
 *
 * 单树服务：入参即全树绝对路径（`/projects/{pid}/sessions/{sid}/workplace/…`）。
 * 管理器层的原子能力接口（自原 model/vfs/vfs-service.ts 归位）：实现方是本文件
 * 的 {@link VfsManager} 与版本包装 RevisionAwareVfsManager（行 `vfs` 的产物）；
 * 消费方经 R3 已登记的跨管理器边或 api/service 取用。
 * 错误通道迁移四期：路径解析失败走返回值通道（`Result<T, AppError>`）；
 * 业务错（VFS_NOT_FOUND / VFS_IS_DIRECTORY / VFS_OPERATION_UNSUPPORTED 等）仍按边界抛出。
 */
export interface VfsPort {
    list(dir: string, options?: VfsListPortOptions): Promise<Result<VfsListEntry[], AppError>>;

    /**
   * `path` 相对 `base` 的展示用相对路径（同步纯方法，无 IO；`Path.relative` 的
   * 服务入口）。`path` 不在 `base` 之下报路径错误；`path === base` 返回空串。
   */
    relativePath(path: string, base: string): Result<string, AppError>;

    mkdir(path: string): Promise<Result<void, AppError>>;

    read(path: string): Promise<Result<VfsReadResult, AppError>>;

    /**
   * 按路径轻量探测文件 content 大小（不解正文）。
   *
   * @remarks 供读取侧降级闸门使用：超大文件不进 `read` 全文读取，避免后动
   * 历史毒数据（巨型角色卡导入产物）在组装/渲染链上触发原生 OOM。
   * 目录行 / 路径不存在等无法探测的情形返回 `null`，由调用方回退。
   */
    findContentSize(path: string): Promise<Result<VfsContentSize | null, AppError>>;

    write(path: string, content: string): Promise<Result<{ version: number }, AppError>>;

    replace(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ version: number; replacements: number }, AppError>>;

    glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>>;

    grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>>;

    /**
   * 删除路径（文件单删，目录按 `recursive` 整树删）。
   *
   * @param options.cleanupRules 传入 `true` 时，规则清理（workplace 纳入/目录规则按
   *   被删路径前缀删，规则行与 VFS 行同一绝对路径坐标系，无 scope 键）
   *   与本删除落在同一事务：一起提交或一起回滚。
   */
    delete(path: string, options?: { recursive?: boolean; cleanupRules?: boolean }): Promise<Result<void, AppError>>;

    /**
   * 失败补偿：将 live head 拨回指定 revision，不 append、不 bump。
   *
   * @remarks
   * revision 缺失或 `status='deleted'` 时明确抛错。
   * live entry 不存在时按该 revision 重建（含父目录），禁止走 `write` 注水。
   */
    resetHeadToVersion(path: string, version: number): Promise<Result<void, AppError>>;

    /**
   * 失败补偿：物理删除 entry（及约定子树），不 append `deleted` 墓碑 revision。
   */
    hardDelete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>>;

    /**
   * 单文件重命名/移动（单事务 UPDATE path + parent_path，版本行契约见 revision-aware）。
   *
   * @remarks
   * 是 rename 还是目录内部移动由服务端实现根据路径前缀判断：
   * 同目录改名 = rename；跨目录移动 = rename + 路径前缀变更。
   * 底层统一走 `renameVfsEntry` 原语，entry_id 不变。
   *
   * @throws 目标路径已存在时抛 ALREADY_EXISTS（需调用方先校验或传 options.overwrite）
   * @throws 未接 revision 层的实现抛 unsupported
   */
    renamePath(from: string, to: string, options?: { overwrite?: boolean }): Promise<Result<void, AppError>>;

    /**
   * 目录前缀批量重命名（单事务 UPDATE 全部子路径的 path + parent_path，含目录行自身）。
   *
   * @remarks
   * 底层统一走 `renamePrefixInScope` 原语，范围含被改目录行自身与所有子孙。
   * 调用方保证 oldDir 和 newDir 归一化（无尾斜杠）。
   *
   * @throws 旧目录不存在时抛 NOT_FOUND
   * @throws 未接 revision 层的实现抛 unsupported
   */
    renamePrefix(oldDir: string, newDir: string): Promise<Result<void, AppError>>;
}

/**
 * VFS service delegating persistence to the entry repository（仓储经内部行 repos 取件口按连接现造缓存，不存实例字段）。
 */
export class VfsManager implements VfsPort {
    /** 事务外取件口（红线「管理器不碰连接」）：仓储一律经内部行 repos 取，不存字段、不自开事务。 */
    private get repos() { return CoreContainer.get("repos"); }

    async list(dir: string, options?: VfsListPortOptions): Promise<Result<VfsListEntry[], AppError>> {
        const repo = this.repos.get(SqliteVfsEntryRepository);
        const resolved = Path.normalize(dir);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const entries = await repo.list(normalized, options);
        if (!entries.ok) return entries;
        // 统一路径模型下除根 `/` 外每层都是真实目录行（根行由 bootstrap 种子段 /
        // 迁移体补种）：非根目录无行且无子项即不存在。
        if (normalized !== "/") {
            const entry = await repo.findByPath(normalized);
            if (!entry.ok) return Result.err(entry.error);
            if (entry.value == null && entries.value.length === 0) {
                return Result.err(new AppError("VFS_NOT_FOUND", {path: normalized, detail: `Path not found: ${normalized}`}));
            }
        }
        // relativePath 参照点：缺省 = dir（仓储已按 dir 填）；显式 relativeTo ≠ dir 时重算。
        const relativeTo = options?.relativeTo;
        if (relativeTo == null || relativeTo === normalized) {
            return Result.ok(entries.value);
        }
        const base = Path.normalize(relativeTo);
        if (!base.ok) return Result.err(base.error);
        const remapped: VfsListEntry[] = [];
        for (const entry of entries.value) {
            const relative = Path.relative(base.value, entry.path);
            if (!relative.ok) return Result.err(relative.error);
            remapped.push({...entry, relativePath: relative.value});
        }
        return Result.ok(remapped);
    }

    relativePath(path: string, base: string): Result<string, AppError> {
        return Path.relative(base, path);
    }

    async mkdir(path: string): Promise<Result<void, AppError>> {
        return this.mkdirInTransaction(this.repos, path);
    }

    /** nm-style: keep-public — 事务内形态：restore 链（VfsRestorePort.mkdirInTransaction → VfsMove.mkdirIgnoreExistingDirectory）在别人的 execute 回调里复用，方法体必须用回调给的 tx 取仓储（事务外取法死锁），不内联。 */
    @Transactional
    async mkdirInTransaction(repos: TxRepositories, path: string): Promise<Result<void, AppError>> {
        const repo = repos.get(SqliteVfsEntryRepository);
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        if (normalized === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", {path, reason: "cannot mkdir root", detail: `Invalid path ${path}: cannot mkdir root`}));
        }
        const nameCheck = EntryNameValidator.assertValid(normalized);
        if (!nameCheck.ok) return nameCheck;

        const existing = await repo.findByPath(normalized);
        if (!existing.ok) return Result.err(existing.error);
        if (existing.value != null) {
            return Result.err(new AppError("VFS_ALREADY_EXISTS", {path: normalized, detail: `Path already exists: ${normalized}`}));
        }

        const parent = Path.dirname(normalized);
        if (!parent.ok) return Result.err(parent.error);
        // 根 `/` 自身无前置目录行校验（根行由种子段 / 迁移体补种）
        if (parent.value !== "/") {
            const parentEntry = await repo.findByPath(parent.value);
            if (!parentEntry.ok) return Result.err(parentEntry.error);
            if (parentEntry.value == null) {
                return Result.err(new AppError("VFS_PARENT_NOT_FOUND", {path: parent.value, detail: `Parent not found: ${parent.value}`}));
            }
            if (parentEntry.value.entryKind !== "directory") {
                return Result.err(new AppError("VFS_NOT_A_DIRECTORY", {path: parent.value, detail: `Not a directory: ${parent.value}`}));
            }
        }

        const inserted = await repo.insertDirectory(normalized);
        if (!inserted.ok) return inserted;
        return Result.ok(undefined);
    }

    async read(path: string): Promise<Result<VfsReadResult, AppError>> {
        return this.readInTransaction(this.repos, path);
    }

    /** nm-style: keep-public — 事务内形态：skills 改名链在别人的 execute 回调里经 RevisionAwareVfsManager.readInTransaction 复用（@Transactional 双形态定稿），方法体用回调给的 tx 取仓储，不内联。 */
    @Transactional
    async readInTransaction(repos: TxRepositories, path: string): Promise<Result<VfsReadResult, AppError>> {
        const repo = repos.get(SqliteVfsEntryRepository);
        const entry = await repo.findByPath(path);
        if (!entry.ok) return Result.err(entry.error);
        if (entry.value == null) {
            return Result.err(new AppError("VFS_NOT_FOUND", {path, detail: `Path not found: ${path}`}));
        }
        if (entry.value.entryKind === "directory") {
            return Result.err(new AppError("VFS_IS_DIRECTORY", {path, detail: `Path is a directory: ${path}`}));
        }
        return Result.ok({
            path: entry.value.path,
            content: entry.value.content,
            version: entry.value.version,
            mtimeMs: entry.value.mtimeMs,
        });
    }

    async findContentSize(path: string): Promise<Result<VfsContentSize | null, AppError>> {
        return this.repos.get(SqliteVfsEntryRepository).findContentSizeByPath(path);
    }

    async write(path: string, content: string): Promise<Result<{ version: number }, AppError>> {
        const repo = this.repos.get(SqliteVfsEntryRepository);
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const existing = await repo.findByPath(normalized);
        if (!existing.ok) return Result.err(existing.error);
        if (existing.value?.entryKind === "directory") {
            return Result.err(new AppError("VFS_IS_DIRECTORY", {path: normalized, detail: `Path is a directory: ${normalized}`}));
        }
        if (existing.value == null) {
            // 只拦「创建」：存量条目（含 zip 导入的历史名）内容更新不重新审判名字
            const nameCheck = EntryNameValidator.assertValid(normalized);
            if (!nameCheck.ok) return Result.err(nameCheck.error);
            const parentCheck = await CoreContainer.get("parentDirs").ensure(normalized);
            if (!parentCheck.ok) return Result.err(parentCheck.error);
            return repo.insert(normalized, content);
        }
        return repo.update(normalized, content, existing.value.version + 1);
    }

    async replace(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ version: number; replacements: number }, AppError>> {
        const repo = this.repos.get(SqliteVfsEntryRepository);
        const current = await this.read(path);
        if (!current.ok) return Result.err(current.error);
        const computed = ReplaceResult.compute(path, current.value.content, oldString, newString, { replaceAll: options?.replaceAll });
        if (!computed.ok) return Result.err(computed.error);
        const { nextContent, replacements } = computed.value;

        const result = await repo.update(path, nextContent, current.value.version + 1);
        if (!result.ok) return Result.err(result.error);
        return Result.ok({ version: result.value.version, replacements });
    }

    async glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>> {
        // glob 内核：repo 全量路径 → cwd 子树过滤 → 模式匹配 → 排序（Result 包装在本方法收口）。
        const paths = await this.repos.get(SqliteVfsEntryRepository).listAllPaths();
        const cwd = options?.cwd;
        const matched = paths.filter((entryPath) => {
            if (cwd != null && cwd !== "/" && entryPath !== cwd && !entryPath.startsWith(`${cwd}/`)) {
                return false;
            }
            return GlobMatch.match(pattern, entryPath);
        });
        matched.sort();
        return Result.ok(matched);
    }

    async grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
        const rows = await this.repos.get(SqliteVfsEntryRepository).scanContents(options?.pathPrefix);
        if (!rows.ok) return Result.err(rows.error);
        const filtered = options?.pathGlob != null ? rows.value.filter((row) => GlobMatch.match(options.pathGlob!, row.path)) : rows.value;
        const matches = VfsGrep.grepContents(filtered, pattern, options);
        if (!matches.ok) return matches;
        return Result.ok(matches.value);
    }

    async delete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        const repo = this.repos.get(SqliteVfsEntryRepository);
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        if (normalized === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", {path, reason: "cannot delete root", detail: `Invalid path ${path}: cannot delete root`}));
        }
        // repo.delete 的已知域失败（VFS_NOT_FOUND / VFS_DIRECTORY_NOT_EMPTY）沿
        // Result 接力——端口契约「命中 0 行返回 Err」由本层透传给调用方。
        const deleted = await repo.delete(normalized, {
            recursive: options?.recursive === true,
        });
        if (!deleted.ok) return Result.err(deleted.error);
        return Result.ok(undefined);
    }

    async resetHeadToVersion(path: string, _version: number): Promise<Result<void, AppError>> {
        // 无 revision 层：补偿合同依赖 revision，禁止静默 no-op
        return Result.err(new AppError("VFS_OPERATION_UNSUPPORTED", { detail: `resetHeadToVersion is unsupported without revision history: ${path}` }));
    }

    /** nm-style: keep-public — VfsPort 端口方法；无 revision 层时与物理 delete 等价。 */
    hardDelete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        // 无墓碑可 append 时与物理 delete 一致
        return this.delete(path, options);
    }

    async renamePath(from: string, _to: string, _options?: { overwrite?: boolean }): Promise<Result<void, AppError>> {
        // rename 原语依赖事务 + repo，本服务只拿 repo 不在事务里跑；
        // 生产 wiring 走 RevisionAwareVfsManager，不会命中此分支。
        return Result.err(new AppError("VFS_OPERATION_UNSUPPORTED", { detail: `renamePath is unsupported without revision history: ${from}` }));
    }

    async renamePrefix(oldDir: string, _newDir: string): Promise<Result<void, AppError>> {
        return Result.err(new AppError("VFS_OPERATION_UNSUPPORTED", { detail: `renamePrefix is unsupported without revision history: ${oldDir}` }));
    }
}
