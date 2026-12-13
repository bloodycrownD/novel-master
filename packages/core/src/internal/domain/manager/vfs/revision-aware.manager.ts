/**
 * VFS service wrapper that appends vfs_revision rows on file write/delete.
 *
 * 统一路径模型下实现 {@link VfsService}（入参即全树绝对路径，无 scope 维度）。
 * 版本层契约：全局发号（`SELECT MAX(version) + 1`）、来源
 * `source` 随版本行落库、rename 按 §3.2 契约发同内容新版本行（旧路径历史保留
 * 在旧 path 下）、ref_count 手工账本全删。
 *
 * 事务形态（对象装配「事务入口」定稿）：类不收构造参数、不存连接与协作对象——
 * inner 单树管理器经取值属性取内部行 vfsManager。写库方法各两个形态——
 * `<方法>InTransaction(tx, …)` 标 {@link Transactional}、只能被别人的
 * `repos.execute` 回调调用，方法体用回调给的取件口取仓储；接口形态（`VfsService`
 * 原签名）方法体一行包 `this.repos.execute`，按 Outcome 分支原样转回 Result——
 * 事务外调用方照旧调接口形态，零改动。版本行 source 是写 / 删方法的方法参数
 * （构造不再收通道身份）：缺省 `"user"`，rollback / system 等通道由调用方逐调用传。
 *
 * @module domain/manager/vfs/revision-aware-vfs.service
 */

import { EntryNameValidator } from "@/internal/domain/component/vfs/validate-entry-name.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { Path } from "@/api/common/path.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import type { WorkplaceRepository } from "@/internal/domain/repo/workplace/port/workplace.port.js";
import { ReplaceResult } from "@/internal/domain/component/vfs/compute-replace-result.js";
// WHY 同层引用：WriteWithRevision.write 是共享写路径（批量 ingest 复用同一条写
// 实现，见 domain/manager/vfs/write-with-revision.ts），本文件的写路径必须引用它。
import { WriteWithRevision } from "@/internal/domain/manager/vfs/write-with-revision.manager.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import type { VfsRevisionSource } from "@/internal/domain/model/vfs/vfs-revision.js";
import { assert } from "@/api/common/assert.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { ErrorGuards } from "@/api/common/errors/guards.js";
import { Result } from "@/api/common/errors/either.js";
import { Outcome } from "@/api/common/errors/outcome.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";

import type { VfsGrepMatch, VfsGrepOptions, VfsListEntry, VfsReadResult, VfsContentSize, VfsService, VfsListServiceOptions } from "@/internal/domain/model/vfs/vfs-service.js";

/** delete 的 options（cleanupRules：规则行与 VFS 行同一绝对路径坐标系，按被删路径前缀清理；source：墓碑版本行的写入通道身份，缺省 "user"；createWorkplaceRepo 是 delete 链测试缝——故障注入让规则清理语句真失败、验证删除整体回滚 vfs_entry 行不丢，缺省用 tx.get(SqliteWorkplaceRepository)）。 */
export type VfsDeleteOptions = { recursive?: boolean; cleanupRules?: boolean; source?: VfsRevisionSource; createWorkplaceRepo?: (repos: TxRepositories) => WorkplaceRepository };

/** Result → Outcome（事务回调用）：completed / failed 直转（本域方法不产生 cancelled / replaced）；Outcome → Result 的反向收口用现成的 Outcome.toResult。 */
function outcomeOf<T>(result: Result<T, AppError>): Outcome<T> {
    return result.ok ? { kind: "completed", value: result.value } : { kind: "failed", error: result.error };
}

/**
 * Appends revision history on file mutations（inner 单树管理器经取值属性取内部行 vfsManager，不存实例字段）.
 *
 * @remarks Directory mkdir/delete bypass revision storage (checkpoint captures files only).
 * 版本行 source 是写 / 删方法的方法参数（缺省 `"user"`）：rollback / system 等
 * 通道身份由调用方逐调用传，构造不再收装配配置；仓储取件不带 contentStore
 * 参数（默认装配 SqliteVfsContentStore(conn) 与生产同构）。
 */
export class RevisionAwareVfsService implements VfsService {
    /** inner 单树管理器（内部行 vfsManager）：类不存协作对象实例，每次经取值属性取。 */
    private get inner(): VfsManager { return CoreInternal.get("vfsManager"); }

    /** 事务入口（红线「管理器不碰连接」）：开事务经内部行 repos，仓储一律回调取件口取。 */
    private get repos() { return CoreInternal.get("repos"); }

    /**
   * 写入原语的提交后安排点（§3.5 安排点①）：写 / 删 / rename / 拨回成功后安排
   * blob-gc 与 version-cleanup——中间版本、墓碑与 rename 旧 head 在清理执行时
   * 现算引用后收走；调用本身 fire-and-forget（同名任务 in-flight 去重）。
   * InTransaction 形态里安排落在别人的事务回调内，setImmediate 的执行时点
   * 仍在该事务提交之后（提交是回调返回后的同步段）。
   */
    private scheduleMaintenance(): void {
        Maintenance.schedule("blob-gc", "version-cleanup");
    }

    list(dir: string, options?: VfsListServiceOptions): Promise<Result<VfsListEntry[], AppError>> {
        return this.inner.list(dir, options);
    }

    /** 纯转发：inner 单树服务已统一填 relativePath，本层不重填。 */
    relativePath(path: string, base: string): Result<string, AppError> {
        return Path.relative(base, path);
    }

    mkdir(path: string): Promise<Result<void, AppError>> {
        return this.inner.mkdir(path);
    }

    /** nm-style: keep-public — 事务内形态：restore 链（VfsRestorePort.mkdirInTransaction → VfsMove.mkdirIgnoreExistingDirectory）在别人的 execute 回调里复用，转发 inner 的事务形态（回调取件口取仓储），不内联。 */
    @Transactional
    async mkdirInTransaction(repos: TxRepositories, path: string): Promise<Result<void, AppError>> {
        return this.inner.mkdirInTransaction(repos, path);
    }

    read(path: string): Promise<Result<VfsReadResult, AppError>> {
        return this.inner.read(path);
    }

    /** nm-style: keep-public — 事务内形态：skills 改名链在别人的 execute 回调里复用，转发 inner 的事务形态（回调取件口取仓储），不内联。 */
    @Transactional
    async readInTransaction(repos: TxRepositories, path: string): Promise<Result<VfsReadResult, AppError>> {
        return this.inner.readInTransaction(repos, path);
    }

    findContentSize(path: string): Promise<Result<VfsContentSize | null, AppError>> {
        return this.inner.findContentSize(path);
    }

    /** 事务外形态（接口签名）：一行包事务，Outcome 分支经 Outcome.toResult 原样转回 Result；source 缺省 "user"。 */
    async write(path: string, content: string, source: VfsRevisionSource = "user"): Promise<Result<{ version: number }, AppError>> {
        return Outcome.toResult(await this.repos.execute(async (tx) => outcomeOf(await this.writeInTransaction(tx, path, content, source))));
    }

    /** nm-style: keep-public — 事务内形态（共享写路径）是 rollback-flow / skills / RestorePathOps 等事务回调调用方的接缝（@Transactional 双形态为主代理裁决的定稿），调用点在收口中的消息检查点域与技能域，不内联。仓储经回调取件口取，版本行 source 走方法参数（缺省 "user"）。 */
    @Transactional
    async writeInTransaction(repos: TxRepositories, path: string, content: string, source: VfsRevisionSource = "user"): Promise<Result<{ version: number }, AppError>> {
        const entryRepo = repos.get(SqliteVfsEntryRepository);
        const revisionRepo = repos.get(SqliteVfsRevisionRepository);
        const written = await WriteWithRevision.write({ entryRepo, revisionRepo, path, content, source });
        if (written.ok) {
            this.scheduleMaintenance();
        }
        return written;
    }

    async replace(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ version: number; replacements: number }, AppError>> {
        const current = await this.read(path);
        if (!current.ok) return Result.err(current.error);
        const computed = ReplaceResult.compute(path, current.value.content, oldString, newString, { replaceAll: options?.replaceAll });
        if (!computed.ok) return Result.err(computed.error);
        const { nextContent, replacements } = computed.value;

        const written = await this.write(path, nextContent);
        if (!written.ok) return Result.err(written.error);
        return Result.ok({ version: written.value.version, replacements });
    }

    glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>> {
        return this.inner.glob(pattern, options);
    }

    grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
        return this.inner.grep(pattern, options);
    }

    /** 事务外形态（接口签名）：一行包事务，Outcome 分支经 Outcome.toResult 原样转回 Result；墓碑 source 走 options.source（缺省 "user"）。 */
    async delete(path: string, options?: VfsDeleteOptions): Promise<Result<void, AppError>> {
        return Outcome.toResult(await this.repos.execute(async (tx) => outcomeOf(await this.deleteInTransaction(tx, path, options))));
    }

    /** nm-style: keep-public — 事务内形态是 rollback-flow（reconcileVfsPaths）等事务回调调用方的接缝（@Transactional 双形态为主代理裁决的定稿），不内联。
   * 事务内形态：本方法在别人的 execute 回调里跑，**不再自开事务**——失败一律
   * 收进 Err 返回（签名承诺 Result），调用方把失败写成 execute 回调的非完成
   * 分支时整体回滚，并按 `!r.ok` 容忍 VFS_NOT_FOUND
   * （四期迁移时实现侧漏改，裸 throw 会让 revive/restore 的容忍分支失效，RB4b
   * 暴露）。DIRECTORY_NOT_EMPTY 同为已知域失败（rmdir 非空目录），一并收 Err：
   * 域错误都按「已知的走返回值」处置，未识别的（非 AppError）保持 throw。
   */
    @Transactional
    async deleteInTransaction(repos: TxRepositories, path: string, options?: VfsDeleteOptions): Promise<Result<void, AppError>> {
        // 墓碑版本行的写入通道身份（options 方法参数，构造不再收）：缺省 "user"，
        // restore 链等通道由调用方逐调用传。
        const source = options?.source ?? "user";
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        if (normalized === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", { path, reason: "cannot delete root", detail: `Invalid path ${path}: cannot delete root` }));
        }

        try {
            const entryRepo = repos.get(SqliteVfsEntryRepository);
            const revisionRepo = repos.get(SqliteVfsRevisionRepository);
            const recursive = options?.recursive === true;
            // 规则清理放回调**开头**（照 zip 链先例用回调取件口取 workplace repo）：
            // 路径不存在 + recursive 的早退分支也清掉幽灵规则；规则行与 VFS 行
            // 同一绝对路径坐标系，按被删路径前缀清理，失败抛错整体回滚。
            // createWorkplaceRepo 是 delete 链测试缝（options 方法参数，构造不再收）。
            if (options?.cleanupRules === true) {
                const workplaceRepo = options.createWorkplaceRepo ? options.createWorkplaceRepo(repos) : repos.get(SqliteWorkplaceRepository);
                const settledResult = await workplaceRepo.deleteRulesUnderPrefix(normalized);
                if (!settledResult.ok) return Result.err(settledResult.error);
            }
            const entryResult = await entryRepo.findByPath(normalized);
            if (!entryResult.ok) return Result.err(entryResult.error);
            const entry = entryResult.value;
            if (entry == null) {
                if (!recursive) {
                    return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
                }
                // WHY: Worktree 可从子文件推断目录，但 vfs_entry 未必有 directory 行。
                const under = await entryRepo.listEntriesUnderPrefix(normalized);
                if (under.length === 0) {
                    return Result.ok(undefined);
                }
                await appendDeletedRevisionsForSubtree(revisionRepo, entryRepo, normalized, source);
                const settledResult = await entryRepo.delete(normalized, { recursive: true });
                if (!settledResult.ok) return Result.err(settledResult.error);
                return Result.ok(undefined);
            }
            if (entry.entryKind === "file") {
                // 墓碑 revision：全局发号新号，content_hash NULL（§3.2 删除也是版本）。
                const deletedVersion = (await revisionRepo.selectMaxVersion()) + 1;
                await revisionRepo.append({ version: deletedVersion, path: normalized, contentHash: null, status: "deleted", mtimeMs: Date.now(), source });
                const settledResult = await entryRepo.delete(normalized, { recursive: false });
                if (!settledResult.ok) return Result.err(settledResult.error);
                return Result.ok(undefined);
            }
            if (recursive) {
                await appendDeletedRevisionsForSubtree(revisionRepo, entryRepo, normalized, source);
                const settledResult = await entryRepo.delete(normalized, { recursive: true });
                if (!settledResult.ok) return Result.err(settledResult.error);
                return Result.ok(undefined);
            }
            const settledResult = await entryRepo.delete(normalized, { recursive: false });
            if (!settledResult.ok) return Result.err(settledResult.error);
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null) return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INF 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(infraFailure(cause));
        }
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }

    /** 事务外形态（接口签名）：一行包事务，Outcome 分支经 Outcome.toResult 原样转回 Result。 */
    async resetHeadToVersion(path: string, version: number): Promise<Result<void, AppError>> {
        return Outcome.toResult(await this.repos.execute(async (tx) => outcomeOf(await this.resetHeadToVersionInTransaction(tx, path, version))));
    }

    /** nm-style: keep-public — 事务内形态是 restore-path / restore-mutating-path-heads / RestorePathOps 等事务回调调用方的接缝（@Transactional 双形态为主代理裁决的定稿），不内联。
   * 事务内形态：本方法在别人的 execute 回调里跑，不再自开事务——失败收进 Err
   * 返回，调用方把失败写成 execute 回调的非完成分支时整体回滚；签名承诺 Result，restore 链
   * （restore-path / restore-mutating-path-heads）按 `!reset.ok` 消费并把失败并进聚合。
   */
    @Transactional
    async resetHeadToVersionInTransaction(repos: TxRepositories, path: string, version: number): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        try {
            const entryRepo = repos.get(SqliteVfsEntryRepository);
            const revisionRepo = repos.get(SqliteVfsRevisionRepository);

            const existingResult = await entryRepo.findByPath(normalized);
            if (!existingResult.ok) return notFoundOrInfra(existingResult.error);
            const existing = existingResult.value;
            // entry 缺失（已被 hardDelete）时直接抛 NOT_FOUND。
            if (existing == null) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `cannot resetHeadToVersion: entry missing for ${normalized}` }));
            }

            const revResult = await revisionRepo.findByPathAndVersion(normalized, version);
            if (!revResult.ok) return notFoundOrInfra(revResult.error);
            const rev = revResult.value;
            if (rev == null || rev.status === "deleted") {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `cannot resetHeadToVersion: revision missing or deleted for ${normalized}@${version}` }));
            }
            // 拨回不产新版本：head_version 指回所选全局版本行（§3.2 回滚/拨回语义）。
            assert(rev.contentHash != null, `[invariant] active revision without content hash: ${normalized}@${version}`);
            const settledResult = await entryRepo.setHeadContentHash(normalized, { version: rev.version, contentHash: rev.contentHash, mtimeMs: rev.mtimeMs });
            if (!settledResult.ok) return notFoundOrInfra(settledResult.error);
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null && domain.key === "VFS_NOT_FOUND") return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(infraFailure(cause));
        }
        // 拨回把原 head 版本挤出「当前」：安排 version-cleanup 现算引用后收走。
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }

    /** 事务外形态（接口签名）：一行包事务，Outcome 分支经 Outcome.toResult 原样转回 Result。 */
    async hardDelete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        return Outcome.toResult(await this.repos.execute(async (tx) => outcomeOf(await this.hardDeleteInTransaction(tx, path, options))));
    }

    /** nm-style: keep-public — 事务内形态是 restore-mutating-path-heads（R4 补偿链）等事务回调调用方的接缝（@Transactional 双形态为主代理裁决的定稿），不内联。
   * 事务内形态：本方法在别人的 execute 回调里跑，不再自开事务——失败收进 Err
   * 返回，调用方把失败写成 execute 回调的非完成分支时整体回滚；签名承诺 Result，restore 的
   * 容忍分支按 `wiped.error.key === "VFS_NOT_FOUND"` 容忍目标不存在。
   */
    @Transactional
    async hardDeleteInTransaction(repos: TxRepositories, path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        if (normalized === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", { path, reason: "cannot hardDelete root", detail: `Invalid path ${path}: cannot hardDelete root` }));
        }

        try {
            const entryRepo = repos.get(SqliteVfsEntryRepository);
            const revisionRepo = repos.get(SqliteVfsRevisionRepository);
            // 物理删 entry，故意不走 deleteWithRevision（禁止注水墓碑）。
            const settledResult = await entryRepo.delete(normalized, { recursive: options?.recursive === true });
            if (!settledResult.ok) return notFoundOrInfra(settledResult.error);
            // 删除语义「旧版本当场清掉」：同一事务内圈定该路径下全部版本行，减掉存活引用后删行。存活引用 =
            // 现有 entry 头 + 存活锚点检查点记录——版本行 path 与 entry.path 同
            // 坐标系，上一步删净后子树内已无任何 head；应用层减掉检查点引用集
            // （被存活锚点引用的版本保留，回滚按路径恢复仍可达，验收 prd.md:227），
            // deleteByVersions 语句内自带同口径 SQL 再验（非当前 ∧ 不被存活锚点
            // 引用）作第二道闸，blob 触发器在删行时递减、归零即回收。保留上限只数
            // 无引用版本（prd.md:154），清完后该路径无引用版本数为 0，与
            // version-cleanup 不冲突、无需改动。
            const referenced = await repos.get(SqliteMessageCheckpointRepository).listVersionsReferencedByAliveAnchors();
            const victims = (await revisionRepo.listVersionsUnderPrefix(normalized, Path.subtreeRangeEnd(normalized))).filter((version) => !referenced.has(version));
            if (victims.length > 0) {
                await revisionRepo.deleteByVersions(victims);
            }
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null && domain.key === "VFS_NOT_FOUND") return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(infraFailure(cause));
        }
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }

    /** 事务外形态（接口签名）：一行包事务，Outcome 分支经 Outcome.toResult 原样转回 Result。 */
    async renamePath(from: string, to: string, _options?: { overwrite?: boolean }): Promise<Result<void, AppError>> {
        return Outcome.toResult(await this.repos.execute(async (tx) => outcomeOf(await this.renamePathInTransaction(tx, from, to, _options))));
    }

    /** nm-style: keep-public — 事务内形态是 vfs-move / 两端 rename 通道在事务回调内的接缝（@Transactional 双形态为主代理裁决的定稿），不内联。
   * 事务内形态：本方法在别人的 execute 回调里跑，不再自开事务——失败收进 Err
   * 返回（缺源路径回 VFS_NOT_FOUND），调用方把失败写成 execute 回调的非完成
   * 分支时整体回滚（vfs-move / skills 的 rename 失败按 Result 消费）。
   */
    @Transactional
    async renamePathInTransaction(repos: TxRepositories, from: string, to: string, _options?: { overwrite?: boolean }): Promise<Result<void, AppError>> {
        const resolvedFrom = Path.normalize(from);
        if (!resolvedFrom.ok) return Result.err(resolvedFrom.error);
        const normalizedFrom = resolvedFrom.value;
        const resolvedTo = Path.normalize(to);
        if (!resolvedTo.ok) return Result.err(resolvedTo.error);
        const normalizedTo = resolvedTo.value;
        const nameCheck = EntryNameValidator.assertValid(normalizedTo);
        if (!nameCheck.ok) return nameCheck;
        try {
            const entryRepo = repos.get(SqliteVfsEntryRepository);
            const revisionRepo = repos.get(SqliteVfsRevisionRepository);
            // 改名的版本行契约（§3.2）：entry 行 path + parent_path 前缀改写 +
            // 受影响文件发同内容 active 版本行（source='rename'）+ head 推进；
            // 旧路径的历史版本行不改写（「改名视为新文件的开始」）。
            const foundResult = await entryRepo.findByPath(normalizedFrom);
            if (!foundResult.ok) return notFoundOrInfra(foundResult.error);
            const found = foundResult.value;
            if (found == null) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalizedFrom, detail: `Path not found: ${normalizedFrom}` }));
            }
            // head 的 content_hash 在改写**前**取（rename 后旧路径查不到）。
            let hash: string | null = null;
            if (found.entryKind === "file" && found.version > 0) {
                const headResult = await entryRepo.findContentHash(normalizedFrom);
                if (!headResult.ok) return notFoundOrInfra(headResult.error);
                hash = headResult.value;
            }
            assert(found.version <= 0 || found.entryKind !== "file" || hash != null, `[invariant] live file head without content hash: ${normalizedFrom}`);
            const settledResult = await entryRepo.renamePathInScope(normalizedFrom, normalizedTo);
            if (!settledResult.ok) return notFoundOrInfra(settledResult.error);
            if (hash != null) {
                const version = (await revisionRepo.selectMaxVersion()) + 1;
                const mtimeMs = Date.now();
                await revisionRepo.append({ version, path: normalizedTo, contentHash: hash, status: "active", mtimeMs, source: "rename" });
                const settledResult = await entryRepo.setHeadContentHash(normalizedTo, { version, contentHash: hash, mtimeMs });
                if (!settledResult.ok) return notFoundOrInfra(settledResult.error);
            }
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null && domain.key === "VFS_NOT_FOUND") return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(infraFailure(cause));
        }
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }

    /** 事务外形态（接口签名）：一行包事务，Outcome 分支经 Outcome.toResult 原样转回 Result。 */
    async renamePrefix(oldDir: string, newDir: string): Promise<Result<void, AppError>> {
        return Outcome.toResult(await this.repos.execute(async (tx) => outcomeOf(await this.renamePrefixInTransaction(tx, oldDir, newDir))));
    }

    /** nm-style: keep-public — 事务内形态是 skills（updateSkillInfo / moveSkill）等事务回调调用方的接缝（@Transactional 双形态为主代理裁决的定稿），不内联。
   * 事务内形态：本方法在别人的 execute 回调里跑，不再自开事务——失败收进 Err
   * 返回，调用方把失败写成 execute 回调的非完成分支时整体回滚（同 renamePath：
   * 调用方按 Result 消费失败）。
   */
    @Transactional
    async renamePrefixInTransaction(repos: TxRepositories, oldDir: string, newDir: string): Promise<Result<void, AppError>> {
        const resolvedOld = Path.normalize(oldDir);
        if (!resolvedOld.ok) return Result.err(resolvedOld.error);
        const normalizedOld = resolvedOld.value;
        const resolvedNew = Path.normalize(newDir);
        if (!resolvedNew.ok) return Result.err(resolvedNew.error);
        const normalizedNew = resolvedNew.value;
        const nameCheck = EntryNameValidator.assertValid(normalizedNew);
        if (!nameCheck.ok) return nameCheck;
        try {
            const entryRepo = repos.get(SqliteVfsEntryRepository);
            const revisionRepo = repos.get(SqliteVfsRevisionRepository);
            // 受影响文件在改写前圈定（path 改写后旧前缀查不到）；head_version=0
            // 的文件行无 head 可复用，rename 不发版本行（§3.2），仅随子树改写。
            const scannedResult = await entryRepo.scanFileEntriesWithMeta(normalizedOld);
            if (!scannedResult.ok) return notFoundOrInfra(scannedResult.error);
            const scanned = scannedResult.value;
            await entryRepo.renamePrefixInScope(normalizedOld, normalizedNew);
            const base = (await revisionRepo.selectMaxVersion()) + 1;
            const mtimeMs = Date.now();
            let version = base;
            for (const head of scanned) {
                if (head.headVersion <= 0 || head.contentHash == null) {
                    continue;
                }
                const newPath = `${normalizedNew}${head.path.slice(normalizedOld.length)}`;
                await revisionRepo.append({ version, path: newPath, contentHash: head.contentHash, status: "active", mtimeMs, source: "rename" });
                const settledResult = await entryRepo.setHeadContentHash(newPath, { version, contentHash: head.contentHash, mtimeMs });
                if (!settledResult.ok) return notFoundOrInfra(settledResult.error);
                version += 1;
            }
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null && domain.key === "VFS_NOT_FOUND") return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(infraFailure(cause));
        }
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }
}

/** 事务复用方法边界的基础设施失败包装：非域异常（DB 故障等）收进 INFRA，本层承诺 Result、不 reject。 */
function infraFailure(cause: unknown): AppError {
    return new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause });
}

/** 事务复用方法里仓储失败的返回口径：VFS_NOT_FOUND 原样交还（调用方按它容忍目标不存在），其余一律包成基础设施失败。 */
function notFoundOrInfra(error: AppError): Result<void, AppError> {
    if (error.key === "VFS_NOT_FOUND") return Result.err(error);
    return Result.err(infraFailure(error));
}

/**
 * 给子树里每个 live file head 追加一条 deleted revision（墓碑，全局发号）。
 *
 * 实现走批量圈定：{@link VfsEntryRepository.listFileHeadsUnderPrefix} 一次查出
 * 前缀下所有 live file head，再按「基准号 + 序数」连续取号逐条 append 墓碑行
 * （content_hash NULL，status='deleted'）；entry 行由调用方随后整树删除。
 * ref_count 手工账本已删——墓碑只承担「删除在文件历史可见」的记录职责（§3.2）。
 */
async function appendDeletedRevisionsForSubtree(revisionRepo: SqliteVfsRevisionRepository, entryRepo: VfsEntryRepository, path: string, source: VfsRevisionSource): Promise<void> {
    const heads = await entryRepo.listFileHeadsUnderPrefix(path);
    const liveHeads = heads.filter((h) => h.path !== path);
    if (liveHeads.length === 0) {
        return;
    }
    const base = (await revisionRepo.selectMaxVersion()) + 1;
    const mtimeMs = Date.now();
    let version = base;
    for (const head of liveHeads) {
        await revisionRepo.append({ version, path: head.path, contentHash: null, status: "deleted", mtimeMs, source });
        version += 1;
    }
}
