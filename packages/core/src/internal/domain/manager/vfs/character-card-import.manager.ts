/**
 * 默认角色卡导入：confirmed 门闸 + Phase A 路径校验 + Phase B 子树替换（对齐 ZIP）。
 *
 * @module domain/manager/vfs/character-card-import
 */

import {LiveHeadRevisionSeeder} from "@/internal/domain/manager/vfs/seed-live-head-revisions.manager.js";
import {VfsTreeCopy} from "@/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import {Maintenance} from "@/internal/infra/task-scheduler/maintenance-registry.js";
import {SqliteVfsEntryRepository} from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {SqliteVfsRevisionRepository} from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import {SqliteVfsContentStore} from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import type {MdTree} from "@/internal/domain/model/character-card/character-card.js";
import {CharacterCardToMdTree} from "@/internal/domain/component/character-card/character-card-to-md-tree.js";
import {
    CHARACTER_CARD_MAX_FILE_COUNT,
    CHARACTER_CARD_MAX_INPUT_BYTES,
    CHARACTER_CARD_MAX_SINGLE_FILE_BYTES,
    CHARACTER_CARD_MAX_TOTAL_CONTENT_BYTES,
} from "@/api/model/vfs/character-card-limits.js";
import {AppError, AppErrorOps} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/either.js";
import {Encoding} from "@/api/common/encoding.js";
import {Concurrency} from "@/api/common/concurrency.js";
import {CoreInternal} from "@/api/registry/core-internal.js";
import {ParentDirs} from "@/internal/domain/manager/vfs/ensure-parent-dirs.manager.js";
import {ImportTargetContext} from "@/internal/domain/component/vfs/import-target-context.js";
import {ImportTargetChecks} from "@/internal/domain/manager/vfs/import-target-checks.manager.js";
import {VfsRoots} from "@/api/model/vfs/vfs-roots.js";
import {VFS_ZIP_MAX_ENTRY_PATH_LEN} from "@/internal/domain/component/zip/vfs-zip-validate.js";
import {VfsZipPath} from "@/internal/domain/component/vfs/vfs-zip-path.js";
import {SqliteMessageRepository} from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {
    SqliteMessageCheckpointRepository
} from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {SqliteSessionKkvRepository} from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import {SessionPromptCaches} from "@/internal/domain/manager/vfs/clear-session-prompt-caches.manager.js";
import {VfsImportChunk, ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK} from "@/internal/domain/component/vfs/vfs-import-chunk.js";
import {ImportDirRuleEnsurer} from "@/internal/domain/manager/vfs/ensure-import-dir-rules.manager.js";
import {VfsImportMetrics} from "@/internal/domain/manager/vfs/vfs-import-metrics.manager.js";
import type {VfsIoTestHook} from "@/internal/domain/manager/vfs/vfs-io-test-hook.manager.js";
import {SqliteWorkplaceRepository} from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import {ImportFailure} from "@/internal/domain/manager/vfs/import-failure.manager.js";
import {LogFactory} from "@/api/common/log/logger.js";

const log = LogFactory.create("vfs.character-card-import");
const WINDOWS_DRIVE_PATH = /^[a-zA-Z]:[\\/]/;

/** @internal 导入事务回滚单测钩子；字段与 {@link VfsIoTestHook} 同源，缺字段时编译期报错 */
export type CharacterCardImportTestHook = Pick<VfsIoTestHook, "throwOnInsertLogical" | "fixedShardSize" | "onBeforeDeletePrefix" | "disableFastPath" | "onFastPath" | "createWorkplaceRepo">;

/** 角色卡导入内部选项。 */
type CardImportOptions = {
    readonly confirmed: boolean;
    readonly directoryPath?: string;
};

/** 内部协作对象：不再直接对外（VfsIoService 统一入口），旧方法签名保持。 */
export class CharacterCardImportManager {
    // 对象装配拍板② + 红线「管理器不碰连接」：依赖在类内部、用的时候才取——开事务与
    // 事务外取仓储一律经内部行 repos（RepositoryManager），会话 KKV 经 CoreInternal 取
    // 内部行；事务回调内的仓储一律以回调给的 tx 取件
    //（外层连接在事务持有连接互斥锁期间不可用，tdbc 驱动 mutex 语义）。
    // 构造参数整改：构造函数清空，登记内部行 characterCardImportManager——测试缝
    // testHook 与 baseline 回填开关经可选条目取值属性取（生产不装：hook undefined、
    // 开关缺省开启，与原构造 options 缺省口径一致）。
    private get repos() { return CoreInternal.get("repos"); }
    private get sessionKkv() { return CoreInternal.get("sessionKkv"); }

    /** 导入测试缝（可选条目 vfsIoTestHook；生产未装 = undefined，测试经登记表 register 注入）。 */
    private get testHook(): CharacterCardImportTestHook | undefined { return CoreInternal.get("vfsIoTestHook"); }

    /** baseline 回填开关（可选条目 vfsIoBackfillBaseline；未装按缺省开启——原构造 options 缺省口径）。 */
    private get backfillBaselineOption(): boolean | undefined { return CoreInternal.get("vfsIoBackfillBaseline"); }

    async import(tree: MdTree, options: CardImportOptions): Promise<Result<{written: number; skipped: number}, AppError>> {
        const directoryPathResult = ImportTargetContext.resolveDirectory(options, {
            notConfirmed: () => new AppError("VFS_CHARACTER_CARD_NOT_CONFIRMED", {detail: "import requires explicit confirmation (CLI --yes or confirm dialog)"}),
            outsideLegalRoot: (directoryPath) => new AppError("VFS_CHARACTER_CARD_INVALID_PATH", { detail: `character card import target must be within a legal root (meta/workplace/…): ${directoryPath}` }),
        });
        if (!directoryPathResult.ok) return Result.err(directoryPathResult.error);
        const directoryPath = directoryPathResult.value;
        // 业务 AppError 原形透传（不影响既有语义）。
        const dirCheck = await ImportTargetChecks.assertDirectoryPathNotFile(directoryPath, (p) => new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `character card target path is a file, not a directory: ${p}`}));
        if (!dirCheck.ok) return Result.err(dirCheck.error);

        // Phase A + 体积闸门：路径校验、逻辑路径拼装、条目/体积检查一次扫完；
        // 任何 delete 之前失败，保证零写库。
        const files = new Map<string, string>();
        let totalBytes = 0;
        for (const [relativePath, content] of tree) {
            if (relativePath.length === 0) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: "empty relative path in md tree"}));
            }
            if (relativePath.startsWith("/")) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `leading slash in md tree path: ${relativePath}`}));
            }
            if (relativePath.includes("\\")) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `backslash in md tree path: ${relativePath}`}));
            }
            if (relativePath.length > VFS_ZIP_MAX_ENTRY_PATH_LEN) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `md tree path exceeds ${VFS_ZIP_MAX_ENTRY_PATH_LEN} characters: ${relativePath}`}));
            }
            if (WINDOWS_DRIVE_PATH.test(relativePath)) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `absolute Windows path in md tree: ${relativePath}`}));
            }
            for (const segment of relativePath.split("/")) {
                if (segment.length === 0) {
                    return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `empty segment in md tree path: ${relativePath}`}));
                }
                if (segment === "..") {
                    return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `parent segment in md tree path: ${relativePath}`}));
                }
            }

            const logicalResult = VfsZipPath.logicalFromEntryRelativeToDirectory(relativePath, directoryPath);
            if (!logicalResult.ok) {
                return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: logicalResult.error.message}));
            }
            const logical = logicalResult.value;

            const sizeBytes = Encoding.utf8ByteLength(content);
            if (sizeBytes > CHARACTER_CARD_MAX_SINGLE_FILE_BYTES) {
                const singleFile = {
                    descriptor: {
                        key: "error.vfs.character_card_too_large.single_file" as const,
                        params: {logical, size_bytes: sizeBytes, limit_bytes: CHARACTER_CARD_MAX_SINGLE_FILE_BYTES}
                    },
                };
                return Result.err(new AppError("VFS_CHARACTER_CARD_TOO_LARGE", singleFile));
            }
            totalBytes += sizeBytes;
            // 超限即失败，避免对后续条目做无谓的编码累计
            if (totalBytes > CHARACTER_CARD_MAX_TOTAL_CONTENT_BYTES) {
                const totalContent = {
                    descriptor: {
                        key: "error.vfs.character_card_too_large.total_content" as const,
                        params: {total_bytes: totalBytes, limit_bytes: CHARACTER_CARD_MAX_TOTAL_CONTENT_BYTES}
                    },
                };
                return Result.err(new AppError("VFS_CHARACTER_CARD_TOO_LARGE", totalContent));
            }
            files.set(logical, content);
        }
        if (files.size > CHARACTER_CARD_MAX_FILE_COUNT) {
            const fileCount = {
                descriptor: {
                    key: "error.vfs.character_card_too_large.file_count" as const,
                    params: {count: files.size, limit: CHARACTER_CARD_MAX_FILE_COUNT}
                }
            };
            return Result.err(new AppError("VFS_CHARACTER_CARD_TOO_LARGE", fileCount));
        }
        // 会话上下文由 targetDir 前缀反推；规则补行按 targetDir 绝对路径直 upsert
        const session = VfsRoots.sessionContextOfPath(directoryPath);
        const fileEntries = [...files];

        // 段 B0（独立短事务）：删旧子树 + 目标目录行。
        const outcome = await this.repos.execute(async (tx) => {
            const repoTx = tx.get(SqliteVfsEntryRepository);
            this.testHook?.onBeforeDeletePrefix?.();
            await VfsTreeCopy.deletePrefix(repoTx, directoryPath);
            if (directoryPath !== "/") {
                // 事务回调只写 Outcome 分支（事务写法定稿④）：已知失败按 failed 分支返回，入口整体回滚。
                const ensured = await ParentDirs.ensure(repoTx, `${directoryPath}/__vfs_card_placeholder`);
                if (!ensured.ok) return { kind: "failed", error: ensured.error };
                const found = await repoTx.findByPath(directoryPath);
                if (!found.ok) return { kind: "failed", error: found.error };
                const existing = found.value;
                if (existing == null) {
                    const inserted = await repoTx.insertDirectory(directoryPath);
                    if (!inserted.ok) return { kind: "failed", error: inserted.error };
                } else if (existing.entryKind !== "directory") {
                    return { kind: "failed", error: new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `character card target path is a file, not a directory: ${directoryPath}`}) };
                }
            }
            return { kind: "completed", value: undefined };
        });
        if (outcome.kind !== "completed") {
            const failure = outcome.kind === "failed" ? outcome.error : new AppError("INFRA_UNEXPECTED_ERROR", { detail: `unexpected transaction outcome: ${outcome.kind}` });
            // 测试钩子裸 Error（非域注入）维持直抛——测试按 instanceof Error 断言回滚；
            // AppError 原形进 Result.err（业务失败走返回值通道），其余（事务入口包的
            // INFRA，原错误挂 cause）包成 VFS_IMPORT_FAILED。
            if (failure.message === "test import failure") {
                // nm-throw: keep — 本项目的测试故障注入约定：调用方（导入链测试）按 "test import failure" 原文案直供抛回、用例断言该 message 与回滚，属测试通道非业务错误。
                throw failure;
            }
            if (AppErrorOps.is(failure) && failure.key !== "INFRA_UNEXPECTED_ERROR") return Result.err(failure);
            return Result.err(ImportFailure.create(failure));
        }

        // 段 B0 提交后安排清理（§3.5 安排点①，replaceSubtree 替换链，与 ZIP 导入同款）：
        // 被替换掉的旧 blob 交 blob-gc 兜底回收，被替换路径挤出的无引用旧版本交
        // version-cleanup 现算回收。
        Maintenance.schedule("blob-gc", "version-cleanup");

        // 段 B1..Bk：每片 ≤200 个文件的独立短事务，片大小按上一片实测耗时自适应（预算 50ms）；
        // 补偿挂在**片失败的内层**（测试钩子直抛分支位于 IMPORT_FAILED 包装之前，
        // 只挂外层 catch 会被绕过）。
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
                // 补偿：把半棵新树清掉，让域回到「目标前缀为空」的可重试态，跑在**独立事务**里；
                // 半途版本行的回收交 version-cleanup。
                const compensated = await this.repos.execute(async (tx) => {
                    await VfsTreeCopy.deletePrefix(tx.get(SqliteVfsEntryRepository), directoryPath);
                    return { kind: "completed", value: undefined };
                });
                if (compensated.kind === "failed") {
                    log.warn("import compensation failed", {error: compensated.error});
                }
                const failure = outcome.kind === "failed" ? outcome.error : new AppError("INFRA_UNEXPECTED_ERROR", { detail: `unexpected transaction outcome: ${outcome.kind}` });
                // 钩子直抛优先于包装与透传（用例断言原始 message）。
                if (failure.message === "test import failure") {
                    // nm-throw: keep — 本项目的测试故障注入约定：调用方（导入链测试）按 "test import failure" 原文案直供抛回、用例断言该 message 与回滚，属测试通道非业务错误。
                    throw failure;
                }
                if (AppErrorOps.is(failure) && failure.key !== "INFRA_UNEXPECTED_ERROR") return Result.err(failure);
                return Result.err(ImportFailure.create(failure, committedShards, committedShards + 1));
            }
            // 片耗时在事务提交后立刻取：打点与下一片的自适应都只看写库，不含之后的让步。
            committedShards += 1;
            lastShardMs = Date.now() - shardStarted;
            VfsImportMetrics.shard({index: committedShards, files: shard.length, ms: lastShardMs, fastPath: shardViaFastPath});
            // 让步只落在片与片之间，绝不落在事务回调内部。
            await Concurrency.yieldToEventLoop();
        }

        // 段 R（独立短事务）：补目录规则默认行 —— 必须**晚于全部片提交**
        // （目录全集靠 `listDirectoryPathsUnderPrefix` 在调用时现扫）。
        const dirRules = await this.repos.execute(async (tx) => {
            await ImportDirRuleEnsurer.ensure({
                vfsRepo: tx.get(SqliteVfsEntryRepository),
                // 必须喂**段 R 这条事务**的 tx：在事务回调里用外层连接会撞
                // 驱动层 AsyncMutex 不可重入——那是死锁不是报错。
                workplaceRepo: this.testHook?.createWorkplaceRepo ? this.testHook.createWorkplaceRepo(tx) : tx.get(SqliteWorkplaceRepository),
                directoryPath,
            });
            return { kind: "completed", value: undefined };
        });
        if (dirRules.kind === "failed") {
            log.warn("import dir rules failed", {error: dirRules.error});
        }

        // 段 C（独立短事务，只装补写语句）：session 目录导入完成后，给没有
        // checkpoint 的 message 补 baseline 快照，让回滚有正确的基线可对齐。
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
                // best-effort：与紧邻的 clearSessionPromptCaches 同一口径，不包进 IMPORT_FAILED。
                log.warn("baseline checkpoint backfill failed", {error: backfilled.error});
            }
        }

        // 事务成功提交后再对齐提示词缓存；helper 自吞错（best-effort），不影响导入结果。
        if (this.sessionKkv && session != null) {
            await SessionPromptCaches.clear(session.sessionId);
        }
        return Result.ok({written: files.size, skipped: 0});
    }

    /**
     * 便捷：bytes → 解析 → import；confirmed / 体积闸门、解析失败与导入链失败
     * 全走返回值通道，零写库。
     */
    async importFromBytes(bytes: Uint8Array, options: CardImportOptions): Promise<Result<{written: number; skipped: number}, AppError>> {
        // 解析在 confirmed 门闸之后、delete 之前；解析失败零写库
        if (!options.confirmed) {
            return Result.err(new AppError("VFS_CHARACTER_CARD_NOT_CONFIRMED", {detail: "import requires explicit confirmation (CLI --yes or confirm dialog)"}));
        }
        // 输入闸门 — 解析之前拦截：巨型输入在解码链上会产生多份全尺寸拷贝
        // （base64 → latin1 → JSON），这里用纯长度比对直接拒绝，不进解析。
        if (bytes.length > CHARACTER_CARD_MAX_INPUT_BYTES) {
            const oversizedInput = {
                descriptor: {
                    key: "error.vfs.character_card_too_large.input" as const,
                    params: {size_bytes: bytes.length, limit_bytes: CHARACTER_CARD_MAX_INPUT_BYTES}
                }
            };
            return Result.err(new AppError("VFS_CHARACTER_CARD_TOO_LARGE", oversizedInput));
        }
        const parseStarted = Date.now();
        const parsed = CharacterCardToMdTree.parse(bytes);
        if (!parsed.ok) return Result.err(parsed.error);
        VfsImportMetrics.parse({format: "character-card", bytes: bytes.length, entries: parsed.value.size, ms: Date.now() - parseStarted});
        return this.import(parsed.value, options);
    }
}
