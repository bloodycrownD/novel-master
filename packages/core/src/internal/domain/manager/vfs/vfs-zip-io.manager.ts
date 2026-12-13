/**
 * Default VFS ZIP IO: export scan + import transactional subtree replace.
 *
 * @module domain/manager/vfs/vfs-zip-io
 */

import { Concurrency } from "@/api/common/concurrency.js";
import { Path } from "@/api/common/path.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ParentDirs } from "@/internal/domain/manager/vfs/ensure-parent-dirs.manager.js";
import { VfsZipBuild } from "@/internal/domain/component/zip/vfs-zip-build.js";
import { VfsZipParse } from "@/internal/domain/component/zip/vfs-zip-parse.js";
import { VfsZipPath } from "@/internal/domain/component/vfs/vfs-zip-path.js";
import { VfsZipArchive } from "@/internal/domain/component/vfs/vfs-zip-archive.js";
import type { ZipArchiveCheckDepth } from "@/api/model/vfs/zip-archive.js";
import type { VfsZipImportOutcome } from "@/api/model/vfs/vfs-zip-import-outcome.js";
import { SqliteProjectRepository } from "@/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import { VfsZipValidate } from "@/internal/domain/component/zip/vfs-zip-validate.js";
import { LiveHeadRevisionSeeder } from "@/internal/domain/manager/vfs/seed-live-head-revisions.manager.js";
import { VfsTreeCopy } from "@/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { ImportTargetContext } from "@/internal/domain/component/vfs/import-target-context.js";
import { ImportTargetChecks } from "@/internal/domain/manager/vfs/import-target-checks.manager.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SessionPromptCaches } from "@/internal/domain/manager/vfs/clear-session-prompt-caches.manager.js";
import { VfsImportChunk, ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK } from "@/internal/domain/component/vfs/vfs-import-chunk.js";
import { ImportDirRuleEnsurer } from "@/internal/domain/manager/vfs/ensure-import-dir-rules.manager.js";
import { VfsImportMetrics } from "@/internal/domain/manager/vfs/vfs-import-metrics.manager.js";
import type { VfsIoTestHook } from "@/internal/domain/manager/vfs/vfs-io-test-hook.manager.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { ImportFailure } from "@/internal/domain/manager/vfs/import-failure.manager.js";
import { LogFactory } from "@/api/common/log/logger.js";
import type { VfsExportZipOfPathsRequest } from "@/internal/domain/model/vfs/vfs-io-service.js";

const log = LogFactory.create("vfs.zip-io");
/** @internal test hook for import transaction rollback verification；字段与 {@link VfsIoTestHook} 同源，缺字段时编译期报错 */
export type VfsZipImportTestHook = Pick<VfsIoTestHook, "throwOnInsertLogical" | "fixedShardSize" | "onBeforeDeletePrefix" | "disableFastPath" | "onFastPath" | "createWorkplaceRepo">;

/**
 * 本函数只在 `import` 段 B0 的 `repos.execute` 事务回调内调用：失败以返回值交还，
 * 调用方把它写成回调的失败分支触发整体回滚，import 链把失败包成 ImportFailure。
 */
async function ensureEmptyDirectoryRow(repo: VfsEntryRepository, logical: string): Promise<Result<void, AppError>> {
    if (logical === "/") {
        return Result.ok(undefined);
    }
    const parents = await ParentDirs.ensure(repo, `${logical}/__vfs_zip_placeholder`);
    if (!parents.ok) return Result.err(parents.error);
    const existing = await repo.findByPath(logical);
    if (!existing.ok) return Result.err(existing.error);
    if (existing.value == null) {
        const inserted = await repo.insertDirectory(logical);
        return inserted.ok ? Result.ok(undefined) : Result.err(inserted.error);
    }
    if (existing.value.entryKind !== "directory") {
        return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: logical, detail: `Not a directory: ${logical}` }));
    }
    return Result.ok(undefined);
}

/** ZIP 导入内部选项。 */
type ZipIoImportOptions = {
    readonly confirmed: boolean;
    readonly directoryPath?: string;
};

/** 内部协作对象：不再直接对外（VfsIoService 统一入口），旧方法签名保持。 */
export class VfsZipIoManager {
    // 对象装配拍板② + 红线「管理器不碰连接」：依赖在类内部、用的时候才取——开事务与
    // 事务外取仓储一律经内部行 repos（RepositoryManager），会话 KKV 经 CoreInternal 取
    // 内部行（不存和某一代绑定的实例）。构造参数整改：构造函数清空，登记内部行
    // vfsZipIoManager——测试缝 testHook 与 baseline 回填开关经可选条目取值属性取
    //（生产不装：hook undefined、开关缺省开启，与原构造 options 缺省口径一致）。
    private get repos() { return CoreInternal.get("repos"); }
    private get sessionKkv() { return CoreInternal.get("sessionKkv"); }

    /** 导入测试缝（可选条目 vfsIoTestHook；生产未装 = undefined，测试经登记表 register 注入）。 */
    private get testHook(): VfsZipImportTestHook | undefined { return CoreInternal.get("vfsIoTestHook"); }

    /** baseline 回填开关（可选条目 vfsIoBackfillBaseline；未装按缺省开启——原构造 options 缺省口径）。 */
    private get backfillBaselineOption(): boolean | undefined { return CoreInternal.get("vfsIoBackfillBaseline"); }

    async export(options?: {readonly directoryPath?: string}): Promise<Result<Uint8Array, AppError>> {
        const directoryPath = options?.directoryPath ?? "/";
        return this.exportZipOfPaths({baseDirectory: directoryPath, paths: [directoryPath]});
    }

    /**
   * 多路径 ZIP 导出：与目录导出完全同构——每个选中项做子树范围扫描，包内 entry 名
   * 按去掉 baseDirectory 前缀计算；目录项生成子树目录标记条目，选中的目录在多选
   * （去掉前缀后名字非空）时也写自身标记，选中的空目录由此保留。嵌套选中（目录
   * 与其子项同时选中）按先到先得去重，不重复打包；不存在的选中项静默跳过
   * （与目录导出对空前缀返回空 zip 同口径）。
   */
    async exportZipOfPaths(p: VfsExportZipOfPathsRequest): Promise<Result<Uint8Array, AppError>> {
        const baseResult = VfsZipPath.resolveDirectoryPath(p.baseDirectory);
        if (!baseResult.ok) return Result.err(baseResult.error);
        const base = baseResult.value;
        const dirCheck = await ImportTargetChecks.assertDirectoryPathNotFile(base, (p) => new AppError("VFS_ZIP_INVALID_PATH", { detail: `ZIP target path is a file, not a directory: ${p}` }));
        if (!dirCheck.ok) return Result.err(dirCheck.error);
        const zipFiles = new Map<string, string>();
        const directoryZipNames: string[] = [];
        const seenFiles = new Set<string>();
        const seenDirs = new Set<string>();
        for (const rawPath of p.paths) {
            const normalized = Path.normalize(rawPath);
            if (!normalized.ok) return Result.err(normalized.error);
            const existing = await this.repos.get(SqliteVfsEntryRepository).findByPath(normalized.value);
            if (!existing.ok) return Result.err(existing.error);
            if (existing.value == null) continue;
            if (existing.value.entryKind === "file") {
                const nameResult = VfsZipPath.entryNameRelativeToDirectory(normalized.value, base);
                if (!nameResult.ok) return Result.err(nameResult.error);
                if (nameResult.value.length > 0 && !seenFiles.has(nameResult.value)) {
                    seenFiles.add(nameResult.value);
                    zipFiles.set(nameResult.value, existing.value.content);
                }
                continue;
            }
            const rowsResult = await this.repos.get(SqliteVfsEntryRepository).scanContents(normalized.value);
            if (!rowsResult.ok) return Result.err(rowsResult.error);
            for (const row of rowsResult.value) {
                const entryNameResult = VfsZipPath.entryNameRelativeToDirectory(row.path, base);
                if (!entryNameResult.ok) return Result.err(entryNameResult.error);
                // 嵌套选中去重：目录扫描与单独选中的子文件撞相对路径时先到先得。
                if (entryNameResult.value.length === 0 || seenFiles.has(entryNameResult.value)) continue;
                seenFiles.add(entryNameResult.value);
                zipFiles.set(entryNameResult.value, row.content);
            }
            const entriesUnderScope = await this.repos.get(SqliteVfsEntryRepository).listEntriesUnderPrefix(normalized.value);
            for (const entry of entriesUnderScope) {
                if (entry.kind !== "directory" || entry.path === normalized.value) {
                    continue;
                }
                const directoryNameResult = VfsZipPath.directoryEntryNameRelativeToDirectory(entry.path, base);
                if (!directoryNameResult.ok) return Result.err(directoryNameResult.error);
                if (seenDirs.has(directoryNameResult.value)) continue;
                seenDirs.add(directoryNameResult.value);
                directoryZipNames.push(directoryNameResult.value);
            }
            // 选中目录自身的标记：单选（目录即基准）相对名为空、跳过，与目录导出一致；
            // 多选时目录名进包，选中的空目录由此保留目录标记条目。
            const selfNameResult = VfsZipPath.entryNameRelativeToDirectory(normalized.value, base);
            if (!selfNameResult.ok) return Result.err(selfNameResult.error);
            if (selfNameResult.value.length > 0 && !seenDirs.has(`${selfNameResult.value}/`)) {
                seenDirs.add(`${selfNameResult.value}/`);
                directoryZipNames.push(`${selfNameResult.value}/`);
            }
        }
        return Result.ok(VfsZipBuild.build(zipFiles, directoryZipNames));
    }

    async import(zipBytes: Uint8Array, options: ZipIoImportOptions): Promise<Result<{written: number; skipped: number}, AppError>> {
        // 五期业务抛点收编：confirmed 门闸在首个写之前、零副作用，走返回值通道
        //（本方法自四期起已是 Result 签名，段 B0 之前的路径全部 Result.err）。
        // 导入事务链（段 B0 起）仍按边界抛出，由 importFailure 收口。
        const directoryPathResult = ImportTargetContext.resolveDirectory(options, {
            notConfirmed: () => new AppError("VFS_ZIP_NOT_CONFIRMED", { detail: "import requires explicit confirmation (CLI --yes or mobile confirm dialog)" }),
            outsideLegalRoot: (directoryPath) => new AppError("VFS_INVALID_PATH", { path: directoryPath, detail: `ZIP import target must be within a legal root (meta/workplace/…): ${directoryPath}` }),
        });
        if (!directoryPathResult.ok) return Result.err(directoryPathResult.error);
        const directoryPath = directoryPathResult.value;
        const dirCheck = await ImportTargetChecks.assertDirectoryPathNotFile(directoryPath, (p) => new AppError("VFS_ZIP_INVALID_PATH", { detail: `ZIP target path is a file, not a directory: ${p}` }));
        if (!dirCheck.ok) return Result.err(dirCheck.error);
        // 会话上下文由 targetDir 前缀反推；规则补行按 targetDir 绝对路径直 upsert
        const session = VfsRoots.sessionContextOfPath(directoryPath);

        const parseStarted = Date.now();
        const rawEntriesResult = VfsZipParse.parse(zipBytes);
        if (!rawEntriesResult.ok) return Result.err(rawEntriesResult.error);
        VfsImportMetrics.parse({format: "zip", bytes: zipBytes.length, entries: rawEntriesResult.value.size, ms: Date.now() - parseStarted});
        // Phase A：路径/UTF-8/带域根前缀判定 — 任何 delete 之前
        const validated = VfsZipValidate.validateEntries(rawEntriesResult.value, directoryPath);
        if (!validated.ok) return Result.err(validated.error);
        const { files, directories } = validated.value;
        const fileEntries = [...files];

        // 段 B0（独立短事务）：删旧子树 + 目标目录行 + 全部显式目录行。
        const outcome = await this.repos.execute(async (tx) => {
            const repoTx = tx.get(SqliteVfsEntryRepository);
            this.testHook?.onBeforeDeletePrefix?.();
            await VfsTreeCopy.deletePrefix(repoTx, directoryPath);
            // WHY: 删前缀会删掉目标目录行；即使 ZIP 为空也要保证目录仍存在
            const ensuredPaths = [directoryPath, ...directories];
            for (const logical of ensuredPaths) {
                const ensured = await ensureEmptyDirectoryRow(repoTx, logical);
                if (!ensured.ok) return { kind: "failed", error: ensured.error };
            }
            return { kind: "completed", value: undefined };
        });
        if (outcome.kind !== "completed") {
            const failure = outcome.kind === "failed" ? outcome.error : new AppError("INFRA_UNEXPECTED_ERROR", { detail: `unexpected transaction outcome: ${outcome.kind}` });
            // 测试钩子直抛原形；其余（含事务内业务 AppError 与驱动层裸 Error）一律包成
            // VFS_IMPORT_FAILED——zip 侧业务错不透传，parentCheck 失败历来也落本码。
            if (failure.message === "test import failure") {
                // nm-throw: keep — 本项目的测试故障注入约定：调用方（导入链测试）按 "test import failure" 原文案直供抛回、用例断言该 message 与回滚，属测试通道非业务错误。
                throw failure;
            }
            return Result.err(ImportFailure.create(failure));
        }

        // 段 B0 提交后安排清理（§3.5 安排点①，replaceSubtree 替换链）：被替换掉的
        // 旧 blob 交 blob-gc 兜底回收，被替换路径挤出的无引用旧版本交 version-cleanup
        // 现算回收（blob 行的即时递减由触发器接管）。
        Maintenance.schedule("blob-gc", "version-cleanup");

        // 段 B1..Bk：每片 ≤200 个文件的独立短事务，片大小按上一片实测耗时自适应（预算 50ms）。
        // 补偿挂在**片失败的内层**——测试钩子直抛分支位于 IMPORT_FAILED 包装之前，
        // 只挂外层 catch 会被那条分支整个绕过，补偿永不执行。
        let committedShards = 0;
        const shards = VfsImportChunk.chunkAdaptive(fileEntries, ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK, this.testHook?.fixedShardSize);
        let shardStarted = Date.now();
        let lastShardMs = 0;
        for (let step = shards.next(); !step.done; step = shards.next(lastShardMs)) {
            const shard = step.value;
            shardStarted = Date.now();
            // 快路径：替换后片内路径恒为全新 entry；注入片与显式关闭时走逐条
            //（throwOnInsertLogical 挂在逐条循环里，含注入路径的片必须落到那里）。
            const slowShard = this.testHook?.disableFastPath === true || shard.some(([logical]) => logical === this.testHook?.throwOnInsertLogical);
            let shardViaFastPath = false;
            const outcome = await this.repos.execute(async (tx) => {
                const repoTx = tx.get(SqliteVfsEntryRepository);
                const revisionTx = tx.get(SqliteVfsRevisionRepository);
                if (!slowShard) {
                    const fast = await LiveHeadRevisionSeeder.insertFreshFilesBatch({
                        entryRepo: repoTx,
                        revisionRepo: revisionTx,
                        contentStore: tx.get(SqliteVfsContentStore),
                        targetDir: directoryPath,
                        files: shard.map(([logical, content]) => ({logicalPath: logical, content})),
                        source: "import",
                    });
                    if (fast.ok && fast.value === "seeded") {
                        this.testHook?.onFastPath?.();
                        shardViaFastPath = true;
                        return { kind: "completed", value: undefined };
                    }
                    if (!fast.ok) {
                        // 事务回调只写 Outcome 分支（事务写法定稿④）：快路径写失败按 failed 分支返回，入口回滚整片。
                        return { kind: "failed", error: fast.error };
                    }
                    // fallback：片内出现已存在 entry → 落到下面的逐条路径
                }
                for (const [logical, content] of shard) {
                    if (this.testHook?.throwOnInsertLogical === logical) {
                        // 测试钩子：注入未知失败让本片整体回滚（message 经 AppError detail 原样保留，测试按 instanceof Error 断言回滚）；这是注入点而非业务错误，不纳入 AppError 口径。
                        // nm-throw: keep — 本项目的测试故障注入约定：调用方（导入链测试）按 "test import failure" 原文案直供抛回、用例断言该 message 与回滚，属测试通道非业务错误。
                        return { kind: "failed", error: new AppError("INFRA_UNEXPECTED_ERROR", { detail: "test import failure" }) };
                    }
                    // 事务回调只写 Outcome 分支（事务写法定稿④）：已知失败按 failed 分支返回，入口整体回滚。
                    const ensured = await ParentDirs.ensure(repoTx, logical);
                    if (!ensured.ok) return { kind: "failed", error: ensured.error };
                    await LiveHeadRevisionSeeder.insertFileSeeding({ entryRepo: repoTx, revisionRepo: revisionTx, logicalPath: logical, content, source: "import" });
                }
                return { kind: "completed", value: undefined };
            });
            if (outcome.kind !== "completed") {
                // 补偿：把半棵新树清掉，让域回到「目标前缀为空」的可重试态。跑在**独立事务**里，
                // 整体吞错只记 warn——补偿失败不掩盖主错误；半途版本行的回收交 version-cleanup。
                const compensated = await this.repos.execute(async (tx) => {
                    await VfsTreeCopy.deletePrefix(tx.get(SqliteVfsEntryRepository), directoryPath);
                    return { kind: "completed", value: undefined };
                });
                if (compensated.kind === "failed") {
                    log.warn("import compensation failed", { error: compensated.error });
                }
                const failure = outcome.kind === "failed" ? outcome.error : new AppError("INFRA_UNEXPECTED_ERROR", { detail: `unexpected transaction outcome: ${outcome.kind}` });
                if (failure.message === "test import failure") {
                    // nm-throw: keep — 本项目的测试故障注入约定：调用方（导入链测试）按 "test import failure" 原文案直供抛回、用例断言该 message 与回滚，属测试通道非业务错误。
                    throw failure;
                }
                return Result.err(ImportFailure.create(failure, committedShards, committedShards + 1));
            }
            // 片耗时在事务提交后立刻取：打点与下一片的自适应都只看写库，不含之后的让步。
            committedShards += 1;
            lastShardMs = Date.now() - shardStarted;
            VfsImportMetrics.shard({index: committedShards, files: shard.length, ms: lastShardMs, fastPath: shardViaFastPath});
            // 让步只落在片与片之间，绝不落在事务回调内部。
            await Concurrency.yieldToEventLoop();
        }

        // 段 R（独立短事务）：补目录规则默认行 —— 必须**晚于全部片提交**。
        // 目录全集不是 plan 阶段算出来的，而是 `ensureImportDirRules` 内部在
        // 调用时从库里现扫（`listDirectoryPathsUnderPrefix`）；独立事务看不到
        // 未提交行 ⇒ 放进某一片会漏补后续片造出的目录。
        const dirRules = await this.repos.execute(async (tx) => {
            await ImportDirRuleEnsurer.ensure({
                vfsRepo: tx.get(SqliteVfsEntryRepository),
                // 必须喂**段 R 这条事务**的 tx：在事务回调里用外层连接会
                // 撞驱动层 AsyncMutex 不可重入——那是死锁不是报错。
                workplaceRepo: this.testHook?.createWorkplaceRepo ? this.testHook.createWorkplaceRepo(tx) : tx.get(SqliteWorkplaceRepository),
                directoryPath,
            });
            return { kind: "completed", value: undefined };
        });
        if (dirRules.kind === "failed") {
            // helper 自吞错、不阻断导入的既有语义保持不变；这里只是兜住
            // 「事务本身开不起来」这一层。
            log.warn("import dir rules failed", { error: dirRules.error });
        }

        // 段 C（独立短事务，只装补写语句）：session 目录导入完成后，给没有
        // checkpoint 的 message 补 baseline 快照。移出导入事务是为了不把
        // 「消息数 × 文件数」的行插塞进同一条写事务。
        if ((this.backfillBaselineOption ?? true) && session != null) {
            const backfilled = await this.repos.execute(async (tx) => {
                // ops 取内部行 backfillBaselineOps（构造参数整改：构造函数清空），段 C 这条
                // 事务的通道全部按回调 tx 取件组装进 deps 逐方法上传；
                // sessionKkv 在 backfill 路径不被读取，带上即可、零行为差异。
                await CoreInternal.get("backfillBaselineOps").backfill({
                    entryRepo: tx.get(SqliteVfsEntryRepository),
                    messageRepo: tx.get(SqliteMessageRepository),
                    checkpointRepo: tx.get(SqliteMessageCheckpointRepository),
                    sessionKkv: tx.get(SqliteSessionKkvRepository),
                    projectId: session.projectId,
                    sessionId: session.sessionId,
                });
                return { kind: "completed", value: undefined };
            });
            if (backfilled.kind === "failed") {
                // best-effort：与紧邻的 clearSessionPromptCaches 同一口径，且不得
                // 被包进 IMPORT_FAILED。语义等价：原实现在同一事务内读到的是
                // 「自己刚插入、尚未提交的 head」，与现在的「导入已提交的 live
                // head」内容相同（LiveHeadRevisionSeeder.insertFileSeeding 已把 head 与 revision
                // 同步落库）。
                log.warn("baseline checkpoint backfill failed", { error: backfilled.error });
            }
        }

        // 事务成功提交后再对齐提示词缓存；helper 自吞错（best-effort），不影响导入结果。
        if (this.sessionKkv && session != null) {
            await SessionPromptCaches.clear(session.sessionId);
        }
        return Result.ok({written: fileEntries.length, skipped: 0});
    }

    /**
   * ZIP 子树归档导出（R3 编排，核心一份）：路径归一 → zip 导出 → 归档断言
   * （`assertDepth` 承载两端既定差异：desktop `'magic'` / mobile `'complete'`，
   * 红线 R3）→ 命名链。命名链与 desktop 现链逐字对齐：精确项目根取项目名
   * （查不到项目回落 `fallbackName ?? 'workspace.zip'`，不落末段分支）→ 子树
   * 末段 → `fallbackName ?? 'workspace.zip'`；覆盖名（desktop `req.fileName` /
   * mobile 表单值）由调用方在拿到 `fileName` 后自行覆盖，不经本方法。
   */
    async exportZipArchive(p: {path: string; fallbackName?: string; assertDepth: ZipArchiveCheckDepth}): Promise<Result<{bytes: Uint8Array; fileName: string}, AppError>> {
        const dirResult = VfsZipPath.resolveDirectoryPath(p.path);
        if (!dirResult.ok) return Result.err(dirResult.error);
        const directoryPath = dirResult.value;
        const exported = await this.export({directoryPath});
        if (!exported.ok) return Result.err(exported.error);
        const archiveCheck = VfsZipArchive.assert(exported.value, p.assertDepth);
        if (!archiveCheck.ok) return Result.err(archiveCheck.error);
        const base = VfsZipPath.baseNameFromPath(directoryPath);
        const projectId = VfsRoots.projectIdOfPath(directoryPath);
        if (projectId != null && directoryPath === VfsRoots.projectRoot(projectId)) {
            let projectName: string | null = null;
            try {
                projectName = (await this.repos.get(SqliteProjectRepository).findById(projectId))?.name ?? null;
            } catch {
                projectName = null;
            }
            return Result.ok({bytes: exported.value, fileName: projectName != null ? `${projectName}.zip` : (p.fallbackName ?? "workspace.zip")});
        }
        if (base != null) {
            return Result.ok({bytes: exported.value, fileName: `${base}.zip`});
        }
        return Result.ok({bytes: exported.value, fileName: p.fallbackName ?? "workspace.zip"});
    }

    /**
   * ZIP 字节直写导入（R3 编排，核心一份）：归档断言（`assertDepth` 承载两端
   * 既定差异，红线 R3）→ 已确认子树整替换导入。确认协议不经本方法——desktop
   * handler 的「未确认映射回 `VFS_ZIP_NOT_CONFIRMED`」与 mobile hook 的确认
   * 弹窗各留两端；核心收到字节时确认已成立，故返回只有 done 形态。
   */
    async importZipArchive(p: {bytes: Uint8Array; targetPath: string; assertDepth: ZipArchiveCheckDepth}): Promise<Result<VfsZipImportOutcome, AppError>> {
        const archiveCheck = VfsZipArchive.assert(p.bytes, p.assertDepth);
        if (!archiveCheck.ok) return Result.err(archiveCheck.error);
        const dirResult = VfsZipPath.resolveDirectoryPath(p.targetPath);
        if (!dirResult.ok) return Result.err(dirResult.error);
        const imported = await this.import(p.bytes, {confirmed: true, directoryPath: dirResult.value});
        if (!imported.ok) return Result.err(imported.error);
        return Result.ok({kind: "done", written: imported.value.written, skipped: imported.value.skipped});
    }
}
