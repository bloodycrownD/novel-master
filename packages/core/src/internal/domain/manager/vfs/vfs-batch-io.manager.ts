/**
 * VFS 批量 ingest/export：plan + 非 session 事务 apply + session writer apply。
 *
 * @module domain/manager/vfs/vfs-batch-io
 */

import { Concurrency } from "@/api/common/concurrency.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { ParentDirs } from "@/internal/domain/manager/vfs/ensure-parent-dirs.manager.js";
import { VfsBatchPath } from "@/internal/domain/component/vfs/vfs-batch-path.js";
import { WriteWithRevision } from "@/internal/domain/manager/vfs/write-with-revision.manager.js";
import { ImportTargetContext } from "@/internal/domain/component/vfs/import-target-context.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import { SessionPromptCaches } from "@/internal/domain/manager/vfs/clear-session-prompt-caches.manager.js";
import { Path } from "@/api/common/path.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { VfsImportChunk, ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK } from "@/internal/domain/component/vfs/vfs-import-chunk.js";
import type { VfsIoTestHook } from "@/internal/domain/manager/vfs/vfs-io-test-hook.manager.js";
import type {
    BatchApplyOptions,
    BatchApplyReport,
    BatchApplyWithWriterParams,
    BatchConflict,
    BatchExportPlan,
    BatchExportSkip,
    BatchIngestPlan,
    BatchIngestPlanEntry,
    BatchIngestRawEntry,
    VfsIoService,
} from "@/internal/domain/repo/vfs/port/vfs-io.port.js";

/** @internal 单测钩子：事务写入中途失败以验证整批回滚；字段与 {@link VfsIoTestHook} 同源，缺字段时编译期报错 */
export type VfsBatchImportTestHook = Pick<VfsIoTestHook, "throwOnWriteLogical" | "fixedShardSize">;

function emptyReport(skipped: string[] = [], failed: BatchApplyReport["failed"] = []): BatchApplyReport {
    return { written: [], skipped, failed: [...failed] };
}

/**
 * 多选导出相对路径：单选时相对该锚点；多选时带顶层 basename，避免摊平冲突。
 */
function exportRelativePath(childLogical: string, anchorLogical: string, selectionCount: number): Result<string, AppError> {
    const underResult = VfsBatchPath.relativePathUnderAnchor(childLogical, anchorLogical);
    if (!underResult.ok) return Result.err(underResult.error);
    const under = underResult.value;
    if (selectionCount <= 1) {
        return Result.ok(under);
    }
    const anchorResult = Path.normalize(anchorLogical);
    if (!anchorResult.ok) return anchorResult;
    const anchorPath = anchorResult.value;
    const rootName = anchorPath === "/" ? "" : anchorPath.slice(anchorPath.lastIndexOf("/") + 1);
    if (rootName.length === 0) {
        return Result.ok(under);
    }
    return Result.ok(under.length === 0 ? rootName : `${rootName}/${under}`);
}

type VfsBatchIoManagerOptions = {
    /** @internal 回滚单测专用 */
    readonly testHook?: VfsBatchImportTestHook;
    /**
   * session scope 导入事务提交后清空提示词缓存用。
   * 缺省**不清空**——由工厂负责注入；测试可直接构造 Default 验证旧行为或做故障注入。
   */
    readonly sessionKkv?: SessionKkvService;
};

/** 内部协作对象：批量协议四成员签名随 {@link VfsIoService} 的迁入成员锁定。 */
export class VfsBatchIoManager implements Pick<VfsIoService, "planBatchIngest" | "applyBatchIngest" | "applyBatchIngestWithWriter" | "planBatchExport"> {
    private readonly testHook?: VfsBatchImportTestHook;
    private readonly sessionKkv?: SessionKkvService;

    constructor(private readonly conn: TdbcConnection, private readonly repo: VfsEntryRepository, options: VfsBatchIoManagerOptions = {}) {
        this.testHook = options.testHook;
        this.sessionKkv = options.sessionKkv;
    }

    async planBatchIngest(targetDir: string, entries: readonly BatchIngestRawEntry[]): Promise<Result<BatchIngestPlan, AppError>> {
        const resolvedTarget = Path.normalize(targetDir);
        if (!resolvedTarget.ok) return Result.err(resolvedTarget.error);
        const target = resolvedTarget.value;
        // 六根白名单（变更点 17 / §3.6）：targetDir 必须落在六个合法根之一内。
        if (!ImportTargetContext.withinLegalImportRoot(target)) {
            return Result.err(new AppError("VFS_INVALID_PATH", { path: target, detail: `batch ingest target must be within a legal root (meta/workplace/…): ${target}` }));
        }

        const writes: BatchIngestPlanEntry[] = [];
        const mkdirPaths: string[] = [];
        const conflicts: BatchConflict[] = [];
        const skippedBinary: string[] = [];
        const typeConflicts: Array<{ logicalPath: string; message: string }> = [];
        const seenLogical = new Set<string>();
        const pathKind = new Map<string, "file" | "directory">();

        for (const entry of entries) {
            const rel = VfsBatchPath.normalizeRelativePath(entry.relativePath);
            if (rel == null) {
                skippedBinary.push(entry.relativePath);
                continue;
            }

            const kind = entry.kind === "directory" ? "directory" : "file";
            const existingKind = pathKind.get(rel);
            let typeConflict = existingKind != null && existingKind !== kind ? `path cannot be both file and directory: ${rel}` : null;
            const parts = rel.split("/").filter(Boolean);
            for (let i = 1; i < parts.length && typeConflict == null; i++) {
                const prefix = parts.slice(0, i).join("/");
                if (pathKind.get(prefix) === "file") {
                    typeConflict = `cannot place ${kind} under file: ${prefix}`;
                }
            }
            if (typeConflict == null) {
                for (const [p, k] of pathKind) {
                    if (k === "file" && p.startsWith(`${rel}/`)) {
                        typeConflict = kind === "file" ? `cannot place file under file: ${rel}` : `cannot create directory over nested file: ${p}`;
                        break;
                    }
                }
            }
            if (typeConflict != null) {
                const logicalResult = VfsBatchPath.joinTargetLogicalPath(target, rel);
                if (!logicalResult.ok) return Result.err(logicalResult.error);
                typeConflicts.push({ logicalPath: logicalResult.value, message: typeConflict });
                continue;
            }
            pathKind.set(rel, kind);

            if (entry.kind === "directory") {
                const logicalResult = VfsBatchPath.joinTargetLogicalPath(target, rel);
                if (!logicalResult.ok) return Result.err(logicalResult.error);
                const logical = logicalResult.value;
                if (!seenLogical.has(logical)) {
                    seenLogical.add(logical);
                    mkdirPaths.push(logical);
                }
                continue;
            }

            // 与 ZIP 校验一致：round-trip，Hermes 与 Node 行为对齐；BOM 先剥再比对。
            const payload = entry.bytes.length >= 3 && entry.bytes[0] === 0xef && entry.bytes[1] === 0xbb && entry.bytes[2] === 0xbf ? entry.bytes.subarray(3) : entry.bytes;
            const decoded = new TextDecoder("utf-8").decode(payload);
            const roundTrip = new TextEncoder().encode(decoded);
            if (payload.length !== roundTrip.length || payload.some((byte, i) => byte !== roundTrip[i])) {
                skippedBinary.push(rel);
                continue;
            }

            const logicalResult = VfsBatchPath.joinTargetLogicalPath(target, rel);
            if (!logicalResult.ok) return Result.err(logicalResult.error);
            const logical = logicalResult.value;
            if (seenLogical.has(logical)) {
                continue;
            }
            seenLogical.add(logical);

            const existing = await this.repo.findByPath(logical);
            if (!existing.ok) return Result.err(existing.error);
            if (existing.value != null && existing.value.entryKind === "file") {
                conflicts.push({ logicalPath: logical, reason: "exists" });
            }

            writes.push({ relativePath: rel, content: decoded });
        }

        return Result.ok({ writes, mkdirPaths, conflicts, skippedBinary, typeConflicts });
    }

    async applyBatchIngest(targetDir: string, plan: BatchIngestPlan, options: BatchApplyOptions): Promise<Result<BatchApplyReport, AppError>> {
        const skippedBase = [...plan.skippedBinary];

        if (plan.typeConflicts.length > 0) {
            const typeFailures = plan.typeConflicts.map((c) => ({ path: c.logicalPath, message: c.message }));
            return Result.ok(emptyReport(skippedBase, typeFailures));
        }

        if (plan.conflicts.length > 0 && !options.overwriteConfirmed) {
            return Result.ok(emptyReport([...skippedBase, ...plan.conflicts.map((c) => c.logicalPath)]));
        }

        const resolvedTarget = Path.normalize(targetDir);
        if (!resolvedTarget.ok) return Result.err(resolvedTarget.error);
        const target = resolvedTarget.value;
        // 六根白名单（变更点 17 / §3.6）：与 plan 同口径，防绕过 plan 直调 apply。
        if (!ImportTargetContext.withinLegalImportRoot(target)) {
            return Result.err(new AppError("VFS_INVALID_PATH", { path: target, detail: `batch ingest target must be within a legal root (meta/workplace/…): ${target}` }));
        }
        const writtenLogical: string[] = [];

        // 分片提交（CS-05）：段 B0 = mkdir 行独立短事务；段 B1..Bk = 每片 ≤200 个
        // write 各一条短事务。失败片回滚、已提交片保留 ⇒ `written` 如实列出已提交
        // 分片（分片前 `written` 恒为空，是因为整批只有一条事务）。
        let failedPath: string | null = null;
        let failureMessage: string | null = null;
        let committedShards = 0;

        // 段 B0：mkdir 行独立一条短事务（plan.writes 为空时这就是唯一一条）。
        if (plan.mkdirPaths.length > 0) {
            try {
                await this.conn.transaction(async (tx) => {
                    const repoTx = new SqliteVfsEntryRepository(tx);
                    for (const dirLogical of plan.mkdirPaths) {
                        // 事务回调内解包走 unwrapOrRollback（总纲 §五例外 2）：失败靠抛错回滚。
                        TdbcTransaction.unwrapOrRollback(await ParentDirs.ensure(repoTx, `${dirLogical}/__vfs_batch_placeholder`));
                        const existing = TdbcTransaction.unwrapOrRollback(await repoTx.findByPath(dirLogical));
                        if (existing == null) {
                            TdbcTransaction.unwrapOrRollback(await repoTx.insertDirectory(dirLogical));
                        } else if (existing.entryKind === "file") {
                            throw new AppError("VFS_NOT_A_DIRECTORY", { detail: `path is a file, not a directory: ${dirLogical}`, path: dirLogical });
                        }
                    }
                });
                committedShards += 1;
            } catch (error) {
                failedPath = plan.mkdirPaths[0]!;
                failureMessage = error instanceof Error ? error.message : "batch ingest transaction failed";
            }
        }

        // 段 B1..Bk：逐片提交，片大小按上一片实测耗时自适应（预算 50ms）。`written` 只在
        // 片**提交后**并入——回调内 push 会把回滚片的内容也算进报告。
        if (failedPath == null) {
            const shards = VfsImportChunk.chunkAdaptive(plan.writes, ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK, this.testHook?.fixedShardSize);
            let shardStarted = Date.now();
            let lastShardMs = 0;
            for (let step = shards.next(); !step.done; step = shards.next(lastShardMs)) {
                const shard = step.value;
                shardStarted = Date.now();
                const shardWritten: string[] = [];
                try {
                    await this.conn.transaction(async (tx) => {
                        const repoTx = new SqliteVfsEntryRepository(tx);
                        const revisionTx = new SqliteVfsRevisionRepository(tx);
                        for (const write of shard) {
                            // 解包走 unwrapOrRollback（事务回调，总纲 §五例外 2）：失败靠抛错回滚。
                            const logical = TdbcTransaction.unwrapOrRollback(VfsBatchPath.joinTargetLogicalPath(target, write.relativePath));
                            if (this.testHook?.throwOnWriteLogical === logical) {
                                // 测试钩子：故意抛裸 Error 模拟事务内失败，测试按 instanceof Error 断言回滚；这是注入点而非业务错误，不纳入 AppError 口径。
                                // nm-throw: keep — 本项目的测试故障注入约定：测试故意裸抛模拟事务内未知失败（失败 message 进批次报告，批次 IO 契约依赖可区分未知失败），属测试通道非业务错误。
                                throw new Error("test batch ingest failure");
                            }
                            // WHY 外面保底父链：WriteWithRevision.write 只在**新建**分支调 ParentDirs.ensure，
                            // 而批量 ingest 允许覆盖已有路径 ⇒ 已有路径的父链不由它兜。
                            TdbcTransaction.unwrapOrRollback(await ParentDirs.ensure(repoTx, logical));
                            // skipNameValidation=true：批量 ingest 是 zip 导入的创建通道，输入是**外部
                            // 文件名**；`validate-entry-name.ts` 的 JSDoc 明确导入链路不走名校验
                            // （外部文件名可先导入再用改名纠正）。传 false 会把「以前能导入的外部文件名」
                            // 变成「导入失败」，改变一条已拍板的导入语义。
                            TdbcTransaction.unwrapOrRollback(await WriteWithRevision.write({ entryRepo: repoTx, revisionRepo: revisionTx, path: logical, content: write.content, skipNameValidation: true, source: "import" }));
                            shardWritten.push(logical);
                        }
                    });
                    writtenLogical.push(...shardWritten);
                    // 片耗时在事务提交后立刻取：下一片的自适应只看写库，不含之后的让步。
                    committedShards += 1;
                    lastShardMs = Date.now() - shardStarted;
                } catch (error) {
                    const failedPathResult = VfsBatchPath.joinTargetLogicalPath(target, shard[0]!.relativePath);
                    failedPath = failedPathResult.ok ? failedPathResult.value : failedPathResult.error.message;
                    failureMessage = error instanceof Error ? error.message : "batch ingest transaction failed";
                    break;
                }
                // 让步只落在片与片之间，绝不落在事务回调内部。
                await Concurrency.yieldToEventLoop();
            }
        }

        // WHY 清理排在 failedPath 早退**之前**：跨片失败时前几片已真实落库，下一轮
        // 提示词必须按新文件重评（否则拿旧文件重评 = 用户看到过期内容）。
        // 门闸按 `writtenLogical.length > 0` 判定 ⇒ 分片失败只要有已提交分片就清，
        // 同片失败（零写入）与下面两条早退（typeConflicts / 冲突未确认，走在分片之前
        // 直接 return，压根到不了这里）保持不清。
        // 会话判据由 targetDir 前缀反推（变更点 12 过渡形态，§3.6 口径）：
        // WHY 清理排在 failedPath 早退**之前**：跨片失败时前几片已真实落库，下一轮
        // 提示词必须按新文件重评（否则拿旧文件重评 = 用户看到过期内容）。
        // 门闸按 `writtenLogical.length > 0` 判定 ⇒ 分片失败只要有已提交分片就清，
        // 同片失败（零写入）与下面两条早退（typeConflicts / 冲突未确认，走在分片之前
        // 直接 return，压根到不了这里）保持不清。
        const applySession = VfsRoots.sessionContextOfPath(target);
        await this.alignPromptCachesAfterWrite(applySession?.sessionId, writtenLogical.length);

        // §3.5 安排点①：本链直调写入原语 WriteWithRevision.write（绕过 revision-aware
        // 服务的统一安排），覆盖写把被挤出的无引用旧版本行与旧 blob 留在库里——提交后
        // 安排 blob-gc + version-cleanup，与 zip / 角色卡导入链同款。门闸与上面同一口径：
        // 有已提交分片才安排（失败早退与零写入不安排，幂等任务漏一轮无实害）。
        if (writtenLogical.length > 0) {
            Maintenance.schedule(this.conn, "blob-gc", "version-cleanup");
        }

        if (failedPath != null) {
            return Result.ok({
                written: [...writtenLogical],
                skipped: skippedBase,
                failed: [
                    {
                        path: failedPath,
                        // 组合站点（spec G2）：失败原因与分片进度拆 batch_ingest_partial 单 key
                        message: { key: "error.vfs.batch_ingest_partial", params: { reason: failureMessage ?? "batch ingest failed", committed: committedShards, failed_shard: committedShards + 1 } },
                    },
                ],
            });
        }

        return Result.ok({
            written: writtenLogical,
            skipped: skippedBase,
            failed: [],
        });
    }

    /** nm-style: keep-public — VfsBatchIoService 端口方法；desktop session 通道经 IPC 单点消费，内联会拆散跨层契约。 */
    async applyBatchIngestWithWriter(p: BatchApplyWithWriterParams): Promise<Result<BatchApplyReport, AppError>> {
        const { sessionId, targetDir, plan, options, writer } = p;
        const skipped: string[] = [...plan.skippedBinary];

        if (plan.typeConflicts.length > 0) {
            return Result.ok({
                written: [],
                skipped,
                failed: plan.typeConflicts.map((c) => ({
                    path: c.logicalPath,
                    message: c.message,
                })),
            });
        }

        if (plan.conflicts.length > 0 && !options.overwriteConfirmed) {
            for (const c of plan.conflicts) {
                if (!skipped.includes(c.logicalPath)) {
                    skipped.push(c.logicalPath);
                }
            }
            return Result.ok({ written: [], skipped, failed: [] });
        }

        const resolvedTarget = Path.normalize(targetDir);
        if (!resolvedTarget.ok) return Result.err(resolvedTarget.error);
        const target = resolvedTarget.value;
        // 六根白名单（变更点 17 / §3.6）：与 plan / apply 同口径。
        if (!ImportTargetContext.withinLegalImportRoot(target)) {
            return Result.err(new AppError("VFS_INVALID_PATH", { path: target, detail: `batch ingest target must be within a legal root (meta/workplace/…): ${target}` }));
        }
        const written: string[] = [];
        const failed: Array<{ path: string; message: string }> = [];

        for (const dirLogical of plan.mkdirPaths) {
            try {
                const made = await writer.mkdir(dirLogical);
                // 已知失败沿 Result 到达（错误通道迁移七期），与未知异常同落 Report.failed。
                if (!made.ok) failed.push({ path: dirLogical, message: made.error.message });
            } catch (error) {
                const message = error instanceof Error ? error.message : "mkdir failed";
                failed.push({ path: dirLogical, message });
            }
        }

        for (const write of plan.writes) {
            const logicalResult = VfsBatchPath.joinTargetLogicalPath(target, write.relativePath);
            if (!logicalResult.ok) {
                failed.push({ path: write.relativePath, message: logicalResult.error.message });
                continue;
            }
            const logical = logicalResult.value;
            try {
                const writtenOne = await writer.writeFile(logical, write.content);
                if (writtenOne.ok) {
                    written.push(logical);
                } else {
                    failed.push({ path: logical, message: writtenOne.error.message });
                }
            } catch (error) {
                const message = error instanceof Error ? error.message : "write failed";
                failed.push({ path: logical, message });
            }
        }

        // 与 applyBatchIngest 同一门闸（收敛到 alignPromptCachesAfterWrite，口径改一处即可）。
        // WHY 这里也必须自己清：这条链（session + user-vfs-turn 统一工具轮）自身不清缓存
        // ——vfs write 工具反而会 upsert 单条 file_cache，不清 rule_snapshot、不失效
        // token cache，所以「上层已保证一致性」不成立。
        await this.alignPromptCachesAfterWrite(sessionId, written.length);

        return Result.ok({ written, skipped, failed });
    }

    /**
   * 写入后对齐 session 提示词缓存（`rule_snapshot` + `file_cache` 两域 + token/用量）。
   *
   * 口径「有成功写入才清」——`writtenCount === 0` 是**零写入**早退（typeConflicts /
   * 冲突未确认 / 同片失败），没写成东西不该让会话提示词缓存失效；非空则清，
   * **包括分片失败但已有已提交分片的情形**（那部分是真落库了）。
   * best-effort：helper 自带 try/catch + warn，清理失败不影响导入结果。
   * ⚠️ **有意不补 backfillBaseline**（zip 的段 C 有、这里没有）：批量 ingest 走
   * `WriteWithRevision.write`，它自带 head 与 revision 对齐（`LiveHeadRevisionSeeder.insertFileSeeding`
   * 把 head 同步落库），与 zip「整树导入后给历史 message 补 checkpoint 快照」
   * 是两件事——这里没有需要补的 baseline 写点。
   */
    private async alignPromptCachesAfterWrite(sessionId: string | undefined, writtenCount: number): Promise<void> {
        if (writtenCount > 0 && this.sessionKkv && sessionId != null) {
            await SessionPromptCaches.clear(sessionId, this.sessionKkv);
        }
    }

    async planBatchExport(logicalPaths: readonly string[]): Promise<Result<BatchExportPlan, AppError>> {
        const files: Array<{ relativePath: string; content: string }> = [];
        const mkdirPaths: string[] = [];
        const skipped: BatchExportSkip[] = [];
        const seenFileRels = new Set<string>();
        const seenDirRels = new Set<string>();
        const selectionCount = logicalPaths.length;

        for (const raw of logicalPaths) {
            const resolved = Path.normalize(raw);
            if (!resolved.ok) return Result.err(resolved.error);
            const logical = resolved.value;
            const existing = await this.repo.findByPath(logical);
            if (!existing.ok) return Result.err(existing.error);

            if (existing.value != null && existing.value.entryKind === "file") {
                // 锚点取**父目录**：多选时带一层父目录名，避免同名文件（中文工程常见
                // 「同名卷章」）被 `seenFileRels` 静默丢弃。单选时与旧的 basename 形态一致。
                // ⚠️ 锚点绝不能用 `logical` 自身：`VfsBatchPath.relativePathUnderAnchor(p, p)` 按定义返回空串，调用方会整个跳过。
                const anchorPathResult = Path.normalize(logical);
                if (!anchorPathResult.ok) return Result.err(anchorPathResult.error);
                const anchorPath = anchorPathResult.value;
                const anchorI = anchorPath.lastIndexOf("/");
                const fileRelResult = exportRelativePath(logical, anchorI <= 0 ? "/" : anchorPath.slice(0, anchorI), selectionCount);
                if (!fileRelResult.ok) return Result.err(fileRelResult.error);
                const fileRel = fileRelResult.value;
                if (fileRel.length > 0 && !seenFileRels.has(fileRel)) {
                    seenFileRels.add(fileRel);
                    files.push({ relativePath: fileRel, content: existing.value.content });
                } else if (fileRel.length > 0) {
                    // 撞名：报告而不是静默丢（锚点改父目录消不掉「文件与目录同选」那一类碰撞）
                    skipped.push({
                        logicalPath: logical,
                        reason: "DUPLICATE_RELATIVE_PATH",
                    });
                }
                continue;
            }

            // 目录或隐式前缀：递归文件 + 显式空目录
            const rowsResult = await this.repo.scanContents(logical);
            if (!rowsResult.ok) return Result.err(rowsResult.error);
            const rows = rowsResult.value;
            for (const row of rows) {
                const childLogical = row.path;
                const relResult = exportRelativePath(childLogical, logical, selectionCount);
                if (!relResult.ok) return Result.err(relResult.error);
                const rel = relResult.value;
                if (rel.length === 0) {
                    continue;
                }
                if (seenFileRels.has(rel)) {
                    skipped.push({
                        logicalPath: childLogical,
                        reason: "DUPLICATE_RELATIVE_PATH",
                    });
                    continue;
                }
                seenFileRels.add(rel);
                files.push({ relativePath: rel, content: row.content });
            }

            const entriesUnder = await this.repo.listEntriesUnderPrefix(logical);
            for (const entry of entriesUnder) {
                if (entry.kind !== "directory") {
                    continue;
                }
                const childLogical = entry.path;
                const relResult = exportRelativePath(childLogical, logical, selectionCount);
                if (!relResult.ok) return Result.err(relResult.error);
                const rel = relResult.value;
                if (rel.length === 0 || seenDirRels.has(rel)) {
                    continue;
                }
                seenDirRels.add(rel);
                mkdirPaths.push(rel);
            }
        }

        const filteredMkdirs = mkdirPaths
            .filter((dir) => {
                const prefix = `${dir}/`;
                return !Array.from(seenFileRels).some((f) => f === dir || f.startsWith(prefix));
            })
            .sort();

        return Result.ok({ files, mkdirPaths: filteredMkdirs, skipped });
    }
}
