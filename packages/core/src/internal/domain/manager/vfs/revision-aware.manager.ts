/**
 * VFS service wrapper that appends vfs_revision rows on file write/delete.
 *
 * 统一路径模型下实现 {@link VfsService}（入参即全树绝对路径，无 scope 维度）。
 * 版本层契约（变更点 14/15）：全局发号（`SELECT MAX(version) + 1`）、来源
 * `source` 随版本行落库、rename 按 §3.2 契约发同内容新版本行（旧路径历史保留
 * 在旧 path 下）、ref_count 手工账本全删。
 *
 * @module domain/manager/vfs/revision-aware-vfs.service
 */

import { EntryNameValidator } from "@/internal/domain/component/vfs/validate-entry-name.js";
import type { VfsContentStore } from "@/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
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
import { AppError } from "@/api/common/errors/app-error.js";
import { ErrorGuards } from "@/api/common/errors/guards.js";
import { Result } from "@/api/common/errors/either.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";

import type { VfsGrepMatch, VfsGrepOptions, VfsListEntry, VfsReadResult, VfsContentSize, VfsService, VfsListServiceOptions } from "@/internal/domain/model/vfs/vfs-service.js";

/** delete 链测试钩子（照 zip / 角色卡链的 createWorkplaceRepo 先例）。 */
export type VfsDeleteTestHook = {
    /**
   * @internal 替换事务内 workplace repo（故障注入：让规则清理语句真失败，
   * 验证删除整体回滚、vfs_entry 行不丢）。缺省时用 SqliteWorkplaceRepository(tx)。
   */
    readonly createWorkplaceRepo?: (conn: TdbcConnection) => WorkplaceRepository;
};

/** delete 的 options（cleanupRules：规则行与 VFS 行同一绝对路径坐标系，按被删路径前缀清理）。 */
export type VfsDeleteOptions = { recursive?: boolean; cleanupRules?: boolean };

/**
 * Decorates an inner {@link VfsService} so file mutations append revision history.
 *
 * @remarks Directory mkdir/delete bypass revision storage (checkpoint captures files only).
 * `options.source` 声明本实例的写入通道身份（落版本行 source；缺省 `"user"`）——
 * 智能体文件工具链在装配点传 `"agent"`（FilteringVfsService / 两端 runtime，
 * Step 8 / 14 / 15），界面编辑器与管理页通道用缺省。
 * `options.contentStore` 透传给事务内构造的 revision 仓储（append 的 put 通道），
 * 缺省用 SqliteVfsContentStore——G-9 窗口（pack 读侧保留至 Step 18/20）下，无
 * pack 表的新装库须注入绕开 pack member 语句的 store。
 */
export class RevisionAwareVfsService implements VfsService {
    private readonly writeSource: VfsRevisionSource;
    private readonly testHook?: VfsDeleteTestHook;
    private readonly contentStore?: VfsContentStore;

    constructor(private readonly conn: TdbcConnection, private readonly inner: VfsService, options: { readonly testHook?: VfsDeleteTestHook; readonly source?: VfsRevisionSource; readonly contentStore?: VfsContentStore } = {}) {
        this.writeSource = options.source ?? "user";
        this.testHook = options.testHook;
        this.contentStore = options.contentStore;
    }

    /**
   * 写入原语的提交后安排点（§3.5 安排点①）：写 / 删 / rename / 拨回成功后安排
   * blob-gc 与 version-cleanup——中间版本、墓碑与 rename 旧 head 在清理执行时
   * 现算引用后收走；调用本身 fire-and-forget（同名任务 in-flight 去重）。
   * 本类内部 runInTransactionOrConn 已提交事务，setImmediate 落在提交之后。
   */
    private scheduleMaintenance(): void {
        Maintenance.schedule(this.conn, "blob-gc", "version-cleanup");
    }

    list(dir: string, options?: VfsListServiceOptions): Promise<Result<VfsListEntry[], AppError>> {
        return this.inner.list(dir, options);
    }

    /** 纯转发：inner（DefaultVfsService）已统一填 relativePath，本层不重填。 */
    relativePath(path: string, base: string): Result<string, AppError> {
        return Path.relative(base, path);
    }

    mkdir(path: string): Promise<Result<void, AppError>> {
        return this.inner.mkdir(path);
    }

    read(path: string): Promise<Result<VfsReadResult, AppError>> {
        return this.inner.read(path);
    }

    findContentSize(path: string): Promise<Result<VfsContentSize | null, AppError>> {
        return this.inner.findContentSize(path);
    }

    async write(path: string, content: string): Promise<Result<{ version: number }, AppError>> {
        const written = await TdbcTransaction.runInTransactionOrConn(this.conn, async (tx) => {
            const entryRepo = new SqliteVfsEntryRepository(tx, this.contentStore);
            const revisionRepo = new SqliteVfsRevisionRepository(tx, this.contentStore);
            return WriteWithRevision.write({ entryRepo, revisionRepo, path, content, source: this.writeSource });
        });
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

    async delete(path: string, options?: VfsDeleteOptions): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        if (normalized === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", { path, reason: "cannot delete root", detail: `Invalid path ${path}: cannot delete root` }));
        }

        // 事务回调内仍按「失败靠抛错回滚」抛；到本方法边界把**域失败**收进 Err——
        // 签名承诺 Result，调用方按 `!r.ok` 容忍 VFS_NOT_FOUND（四期迁移时实现侧
        // 漏改，裸 throw 会让 revive/restore 的容忍分支失效，RB4b 暴露）。
        // DIRECTORY_NOT_EMPTY 同为已知域失败（rmdir 非空目录），一并收 Err：
        // 域错误都按「已知的走返回值」处置，未识别的（非 AppError）保持 throw。
        try {
            await TdbcTransaction.runInTransactionOrConn(this.conn, async (tx) => {
                const entryRepo = new SqliteVfsEntryRepository(tx, this.contentStore);
                const revisionRepo = new SqliteVfsRevisionRepository(tx, this.contentStore);
                const recursive = options?.recursive === true;
                // 规则清理放回调**开头**（照 zip 链先例用 tx 构造 workplace repo）：
                // 路径不存在 + recursive 的早退分支也清掉幽灵规则；规则行与 VFS 行
                // 同一绝对路径坐标系，按被删路径前缀清理（变更点 35），失败抛错整体回滚。
                if (options?.cleanupRules === true) {
                    const workplaceRepo = this.testHook?.createWorkplaceRepo ? this.testHook.createWorkplaceRepo(tx) : new SqliteWorkplaceRepository(tx);
                    TdbcTransaction.unwrapOrRollback(await workplaceRepo.deleteRulesUnderPrefix(normalized));
                }
                // 本回调内的 repo 解包走 unwrapOrRollback（事务回调，总纲 §五例外 2）：失败靠抛错回滚。
                const entry = TdbcTransaction.unwrapOrRollback(await entryRepo.findByPath(normalized));
                if (entry == null) {
                    if (!recursive) {
                        // nm-throw: keep — 本项目 tdbc 驱动的事务约定：conn.transaction 回调内失败靠抛错回滚（无 Result 形态），域失败由方法边界 catch（unwrapTxDomainError）收进 Result.err。
                        throw new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` });
                    }
                    // WHY: Worktree 可从子文件推断目录，但 vfs_entry 未必有 directory 行。
                    const under = await entryRepo.listEntriesUnderPrefix(normalized);
                    if (under.length === 0) {
                        return;
                    }
                    await appendDeletedRevisionsForSubtree(revisionRepo, entryRepo, normalized, this.writeSource);
                    TdbcTransaction.unwrapOrRollback(await entryRepo.delete(normalized, { recursive: true }));
                    return;
                }
                if (entry.entryKind === "file") {
                    // 墓碑 revision：全局发号新号，content_hash NULL（§3.2 删除也是版本）。
                    const deletedVersion = (await revisionRepo.selectMaxVersion()) + 1;
                    await revisionRepo.append({ version: deletedVersion, path: normalized, contentHash: null, status: "deleted", mtimeMs: Date.now(), source: this.writeSource });
                    TdbcTransaction.unwrapOrRollback(await entryRepo.delete(normalized, { recursive: false }));
                    return;
                }
                if (recursive) {
                    await appendDeletedRevisionsForSubtree(revisionRepo, entryRepo, normalized, this.writeSource);
                    TdbcTransaction.unwrapOrRollback(await entryRepo.delete(normalized, { recursive: true }));
                    return;
                }
                TdbcTransaction.unwrapOrRollback(await entryRepo.delete(normalized, { recursive: false }));
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null) return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }

    async resetHeadToVersion(path: string, version: number): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        // 事务回调内仍按「失败靠抛错回滚」抛；到本方法边界把**域失败**收进 Err——
        // 签名承诺 Result，restore 链（restore-path / restore-mutating-path-heads）按
        // `!reset.ok` 消费并把失败并进聚合。
        try {
            await TdbcTransaction.runInTransactionOrConn(this.conn, async (tx) => {
                const entryRepo = new SqliteVfsEntryRepository(tx, this.contentStore);
                const revisionRepo = new SqliteVfsRevisionRepository(tx, this.contentStore);

                // 本回调内的 repo 解包走 unwrapOrRollback（事务回调，总纲 §五例外 2）：失败靠抛错回滚。
                const existing = TdbcTransaction.unwrapOrRollback(await entryRepo.findByPath(normalized));
                // entry 缺失（已被 hardDelete）时直接抛 NOT_FOUND。
                if (existing == null) {
                    // nm-throw: keep — 本项目 tdbc 驱动的事务约定：conn.transaction 回调内抛错驱动回滚（无 Result 形态），域失败由方法边界 catch（unwrapTxDomainError）收进 Result.err。
                    throw new AppError("VFS_NOT_FOUND", { path: normalized, detail: `cannot resetHeadToVersion: entry missing for ${normalized}` });
                }

                const rev = TdbcTransaction.unwrapOrRollback(await revisionRepo.findByPathAndVersion(normalized, version));
                if (rev == null || rev.status === "deleted") {
                    // nm-throw: keep — 本项目 tdbc 驱动的事务约定：conn.transaction 回调内抛错驱动回滚（无 Result 形态），域失败由方法边界 catch（unwrapTxDomainError）收进 Result.err。
                    throw new AppError("VFS_NOT_FOUND", { path: normalized, detail: `cannot resetHeadToVersion: revision missing or deleted for ${normalized}@${version}` });
                }
                // 拨回不产新版本：head_version 指回所选全局版本行（§3.2 回滚/拨回语义）。
                assert(rev.contentHash != null, `[invariant] active revision without content hash: ${normalized}@${version}`);
                TdbcTransaction.unwrapOrRollback(await entryRepo.setHeadContentHash(normalized, { version: rev.version, contentHash: rev.contentHash, mtimeMs: rev.mtimeMs }));
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null && domain.key === "VFS_NOT_FOUND") return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        // 拨回把原 head 版本挤出「当前」：安排 version-cleanup 现算引用后收走。
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }

    async hardDelete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        if (normalized === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", { path, reason: "cannot hardDelete root", detail: `Invalid path ${path}: cannot hardDelete root` }));
        }

        // 事务回调内仍按「失败靠抛错回滚」抛；到本方法边界把**域失败**收进 Err——
        // 签名承诺 Result，restore 的容忍分支按 `wiped.error.key === "VFS_NOT_FOUND"`
        // 容忍目标不存在。
        try {
            await TdbcTransaction.runInTransactionOrConn(this.conn, async (tx) => {
                const entryRepo = new SqliteVfsEntryRepository(tx, this.contentStore);
                const revisionRepo = new SqliteVfsRevisionRepository(tx, this.contentStore);
                // 物理删 entry，故意不走 deleteWithRevision（禁止注水墓碑）。
                TdbcTransaction.unwrapOrRollback(await entryRepo.delete(normalized, { recursive: options?.recursive === true }));
                // 变更点 15 字面口径（2026-12-05 用户拍板「删除文件时旧版本当场清掉」）：
                // 同一事务内圈定该路径下全部版本行，减掉存活引用后删行。存活引用 =
                // 现有 entry 头 + 存活锚点检查点记录——版本行 path 与 entry.path 同
                // 坐标系，上一步删净后子树内已无任何 head；应用层减掉检查点引用集
                // （被存活锚点引用的版本保留，回滚按路径恢复仍可达，验收 prd.md:227），
                // deleteByVersions 语句内自带同口径 SQL 再验（非当前 ∧ 不被存活锚点
                // 引用）作第二道闸，blob 触发器在删行时递减、归零即回收。保留上限只数
                // 无引用版本（prd.md:154），清完后该路径无引用版本数为 0，与
                // version-cleanup 不冲突、无需改动。
                const referenced = await new SqliteMessageCheckpointRepository(tx).listVersionsReferencedByAliveAnchors();
                const victims = (await revisionRepo.listVersionsUnderPrefix(normalized, Path.subtreeRangeEnd(normalized))).filter((version) => !referenced.has(version));
                if (victims.length > 0) {
                    await revisionRepo.deleteByVersions(victims);
                }
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null && domain.key === "VFS_NOT_FOUND") return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }

    async renamePath(from: string, to: string, _options?: { overwrite?: boolean }): Promise<Result<void, AppError>> {
        const resolvedFrom = Path.normalize(from);
        if (!resolvedFrom.ok) return Result.err(resolvedFrom.error);
        const normalizedFrom = resolvedFrom.value;
        const resolvedTo = Path.normalize(to);
        if (!resolvedTo.ok) return Result.err(resolvedTo.error);
        const normalizedTo = resolvedTo.value;
        const nameCheck = EntryNameValidator.assertValid(normalizedTo);
        if (!nameCheck.ok) return nameCheck;
        // 事务回调内失败靠抛错回滚（缺源路径由本链抛 VFS_NOT_FOUND）；到方法
        // 边界把域失败收进 Err（vfs-move / skills 的 rename 失败按 Result 消费，
        // 裸 throw 会穿透它们的 Result 通道）。
        try {
            await TdbcTransaction.runInTransactionOrConn(this.conn, async (tx) => {
                const entryRepo = new SqliteVfsEntryRepository(tx, this.contentStore);
                const revisionRepo = new SqliteVfsRevisionRepository(tx, this.contentStore);
                // 改名的版本行契约（§3.2）：entry 行 path + parent_path 前缀改写 +
                // 受影响文件发同内容 active 版本行（source='rename'）+ head 推进；
                // 旧路径的历史版本行不改写（「改名视为新文件的开始」）。
                const found = TdbcTransaction.unwrapOrRollback(await entryRepo.findByPath(normalizedFrom));
                if (found == null) {
                    // nm-throw: keep — 本项目 tdbc 驱动的事务约定：conn.transaction 回调内抛错驱动回滚（无 Result 形态），域失败由方法边界 catch（unwrapTxDomainError）收进 Result.err。
                    throw new AppError("VFS_NOT_FOUND", { path: normalizedFrom, detail: `Path not found: ${normalizedFrom}` });
                }
                // head 的 content_hash 在改写**前**取（rename 后旧路径查不到）。
                const hash = found.entryKind === "file" && found.version > 0 ? TdbcTransaction.unwrapOrRollback(await entryRepo.findContentHash(normalizedFrom)) : null;
                assert(found.version <= 0 || found.entryKind !== "file" || hash != null, `[invariant] live file head without content hash: ${normalizedFrom}`);
                TdbcTransaction.unwrapOrRollback(await entryRepo.renamePathInScope(tx, normalizedFrom, normalizedTo));
                if (hash != null) {
                    const version = (await revisionRepo.selectMaxVersion()) + 1;
                    const mtimeMs = Date.now();
                    await revisionRepo.append({ version, path: normalizedTo, contentHash: hash, status: "active", mtimeMs, source: "rename" });
                    TdbcTransaction.unwrapOrRollback(await entryRepo.setHeadContentHash(normalizedTo, { version, contentHash: hash, mtimeMs }));
                }
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null && domain.key === "VFS_NOT_FOUND") return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }

    async renamePrefix(oldDir: string, newDir: string): Promise<Result<void, AppError>> {
        const resolvedOld = Path.normalize(oldDir);
        if (!resolvedOld.ok) return Result.err(resolvedOld.error);
        const normalizedOld = resolvedOld.value;
        const resolvedNew = Path.normalize(newDir);
        if (!resolvedNew.ok) return Result.err(resolvedNew.error);
        const normalizedNew = resolvedNew.value;
        const nameCheck = EntryNameValidator.assertValid(normalizedNew);
        if (!nameCheck.ok) return nameCheck;
        // 事务回调内失败靠抛错回滚（幽灵目录由 repo 抛 VFS_NOT_FOUND）；到方法边界
        // 把域失败收进 Err（同 renamePath：调用方按 Result 消费失败）。
        try {
            await TdbcTransaction.runInTransactionOrConn(this.conn, async (tx) => {
                const entryRepo = new SqliteVfsEntryRepository(tx, this.contentStore);
                const revisionRepo = new SqliteVfsRevisionRepository(tx, this.contentStore);
                // 受影响文件在改写前圈定（path 改写后旧前缀查不到）；head_version=0
                // 的文件行无 head 可复用，rename 不发版本行（§3.2），仅随子树改写。
                const scanned = TdbcTransaction.unwrapOrRollback(await entryRepo.scanFileEntriesWithMeta(normalizedOld));
                await entryRepo.renamePrefixInScope(tx, normalizedOld, normalizedNew);
                const base = (await revisionRepo.selectMaxVersion()) + 1;
                const mtimeMs = Date.now();
                let version = base;
                for (const head of scanned) {
                    if (head.headVersion <= 0 || head.contentHash == null) {
                        continue;
                    }
                    const newPath = `${normalizedNew}${head.path.slice(normalizedOld.length)}`;
                    await revisionRepo.append({ version, path: newPath, contentHash: head.contentHash, status: "active", mtimeMs, source: "rename" });
                    TdbcTransaction.unwrapOrRollback(await entryRepo.setHeadContentHash(newPath, { version, contentHash: head.contentHash, mtimeMs }));
                    version += 1;
                }
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null && domain.key === "VFS_NOT_FOUND") return Result.err(domain);
            // 非域异常（DB 故障等基础设施失败）包 INFRA 收进 Err：本方法承诺 Result，不再 reject。
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        this.scheduleMaintenance();
        return Result.ok(undefined);
    }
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
