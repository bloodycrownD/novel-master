/**
 * 默认角色卡导入：confirmed 门闸 + Phase A 路径校验 + Phase B 子树替换（对齐 ZIP）。
 *
 * @module domain/manager/vfs/character-card-import
 */

import { Path } from "@/api/common/path.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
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
import {ImportTargetContextChecker} from "@/internal/domain/component/vfs/import-target-context-checker.js";
import {ImportTargetChecks} from "@/internal/domain/manager/vfs/import-target-checks.manager.js";
import {VfsRoots} from "@/api/model/vfs/vfs-roots.js";
import {VFS_ZIP_MAX_ENTRY_PATH_LEN} from "@/internal/domain/component/zip/vfs-zip-validate.js";
import {VfsZipPathCalculator} from "@/internal/domain/component/vfs/vfs-zip-path-calculator.js";
import {SessionPromptCaches} from "@/internal/domain/manager/vfs/clear-session-prompt-caches.manager.js";
import {VfsImportChunkCalculator, ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK} from "@/internal/domain/component/vfs/vfs-import-chunk-calculator.js";
import {VfsImportMetrics} from "@/internal/domain/manager/vfs/vfs-import-metrics.manager.js";
import type {VfsIoTestHook} from "@/internal/domain/manager/vfs/vfs-io-test-hook.manager.js";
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

/** 内部协作对象：不再直接对外（VfsIoPort 统一入口），旧方法签名保持。 */
export class CharacterCardImportManager extends BaseManager {
    protected readonly row = "characterCardImportManager";

    // 对象装配拍板② + 红线「管理器不碰连接」：依赖在类内部、用的时候才取——开事务与
    // 事务外取仓储一律经内部行 repos（RepositoryManager），会话 KKV 经容器取
    // 内部行；事务回调内的仓储一律以事务容器的取件口取
    //（外层连接在事务持有连接互斥锁期间不可用，tdbc 驱动 mutex 语义）。
    // 构造参数整改：构造函数清空，登记内部行 characterCardImportManager——测试缝
    // testHook 与 baseline 回填开关经可选条目取值属性取（生产不装：hook undefined、
    // 开关缺省开启，与原构造 options 缺省口径一致）。
    /** 导入测试缝（可选条目 vfsIoTestHook；生产未装 = undefined，测试经登记表 register 注入）。 */
    private get testHook(): CharacterCardImportTestHook | undefined { return this.container.get("vfsIoTestHook"); }


    async import(tree: MdTree, options: CardImportOptions): Promise<Result<{written: number; skipped: number}, AppError>> {
        const directoryPathResult = ImportTargetContextChecker.resolveDirectory(options, {
            notConfirmed: () => new AppError("VFS_CHARACTER_CARD_NOT_CONFIRMED", {detail: "import requires explicit confirmation (CLI --yes or confirm dialog)"}),
            outsideLegalRoot: (directoryPath) => new AppError("VFS_CHARACTER_CARD_INVALID_PATH", { detail: `character card import target must be within a legal root (meta/workplace/…): ${directoryPath}` }),
        });
        if (!directoryPathResult.ok) {
            return Result.err(directoryPathResult.error);
        }
        const directoryPath = directoryPathResult.value;
        // 业务 AppError 原形透传（不影响既有语义）。
        const dirCheck = await ImportTargetChecks.assertDirectoryPathNotFile(directoryPath, (p) => new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `character card target path is a file, not a directory: ${p}`}));
        if (!dirCheck.ok) {
            return Result.err(dirCheck.error);
        }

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

            const logicalResult = VfsZipPathCalculator.logicalFromEntryRelativeToDirectory(relativePath, directoryPath);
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
        const outcome = await this.transactional(async (self) => {
            const repoTx = self.container.get("vfsEntryRepository");
            this.testHook?.onBeforeDeletePrefix?.();
            const removed = await repoTx.deleteRecursiveIfAny(Path.stripTrailingSlash(directoryPath));
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            if (directoryPath !== "/") {
                const ensured = await self.container.get("vfsManager").ensureDir(directoryPath);
                if (!ensured.ok) {
                    return Result.err(ensured.error);
                }
                const found = await repoTx.findByPath(directoryPath);
                if (!found.ok) {
                    return Result.err(found.error);
                }
                const existing = found.value;
                if (existing == null) {
                    const inserted = await repoTx.insertDirectory(directoryPath);
                    if (!inserted.ok) {
                        return Result.err(inserted.error);
                    }
                } else if (existing.entryKind !== "directory") {
                    return Result.err(new AppError("VFS_CHARACTER_CARD_INVALID_PATH", {detail: `character card target path is a file, not a directory: ${directoryPath}`}));
                }
            }
            return Result.ok(undefined);
        });
        if (!outcome.ok) {
            const failure = outcome.error;
            // 测试钩子裸 Error（非域注入）维持直抛——测试按 instanceof Error 断言回滚；
            // AppError 原形进 Result.err（业务失败走返回值通道），其余（事务入口包的
            // INFRA，原错误挂 cause）包成 VFS_IMPORT_FAILED。
            if (failure.message === "test import failure") {
                // nm-throw: keep — 本项目的测试故障注入约定：调用方（导入链测试）按 "test import failure" 原文案直供抛回、用例断言该 message 与回滚，属测试通道非业务错误。
                throw failure;
            }
            if (AppErrorOps.is(failure) && failure.key !== "INFRA_UNEXPECTED_ERROR") {
                return Result.err(failure);
            }
            return Result.err(ImportFailure.create(failure));
        }

        // 段 B1..Bk：每片 ≤200 个文件的独立短事务，片大小按上一片实测耗时自适应（预算 50ms）；
        // 补偿挂在**片失败的内层**（测试钩子直抛分支位于 IMPORT_FAILED 包装之前，
        // 只挂外层 catch 会被绕过）。
        let committedShards = 0;
        const shards = VfsImportChunkCalculator.chunkAdaptive(fileEntries, ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK, this.testHook?.fixedShardSize);
        let shardStarted = Date.now();
        let lastShardMs = 0;
        for (let step = shards.next(); !step.done; step = shards.next(lastShardMs)) {
            const shard = step.value;
            shardStarted = Date.now();
            // 快路径：替换后片内路径恒为全新 entry；注入片与显式关闭时走逐条
            //（throwOnInsertLogical 挂在逐条循环里，含注入路径的片必须落到那里）。
            const slowShard = this.testHook?.disableFastPath === true || shard.some(([logical]) => logical === this.testHook?.throwOnInsertLogical);
            let shardViaFastPath = false;
            const outcome = await this.transactional(async (self) => {
                if (!slowShard) {
                    const fast = await self.container.get("liveHeadRevisionSeedManager").insertFreshFilesBatch({
                        files: shard.map(([logical, content]) => ({logicalPath: logical, content})),
                    });
                    if (fast.ok && fast.value === "seeded") {
                        this.testHook?.onFastPath?.();
                        shardViaFastPath = true;
                        return Result.ok(undefined);
                    }
                    if (!fast.ok) {
                        return Result.err(fast.error);
                    }
                    // fallback：片内出现已存在 entry → 落到下面的逐条路径
                }
                for (const [logical, content] of shard) {
                    if (this.testHook?.throwOnInsertLogical === logical) {
                        // 测试钩子：注入未知失败让本片整体回滚（message 经 AppError detail 原样保留，测试按 instanceof Error 断言回滚）；这是注入点而非业务错误，不纳入 AppError 口径。
                        // nm-throw: keep — 本项目的测试故障注入约定：调用方（导入链测试）按 "test import failure" 原文案直供抛回、用例断言该 message 与回滚，属测试通道非业务错误。
                        return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "test import failure" }));
                    }
                    const parent = Path.dirname(logical);
                    if (!parent.ok) {
                        return Result.err(parent.error);
                    }
                    const ensured = await self.container.get("vfsManager").ensureDir(parent.value);
                    if (!ensured.ok) {
                        return Result.err(ensured.error);
                    }
                    await self.container.get("liveHeadRevisionSeedManager").insertFileSeeding({ logicalPath: logical, content });
                }
                return Result.ok(undefined);
            });
            if (!outcome.ok) {
                // 补偿：把半棵新树清掉，让域回到「目标前缀为空」的可重试态，跑在**独立事务**里；
                // 半途版本行的回收交手动数据清理。
                const compensated = await this.transactional(async (self) => {
                    const removed = await self.container.get("vfsEntryRepository").deleteRecursiveIfAny(Path.stripTrailingSlash(directoryPath));
                    if (!removed.ok) {
                        return Result.err(removed.error);
                    }
                    return Result.ok(undefined);
                });
                if (!compensated.ok) {
                    log.warn("import compensation failed", {error: compensated.error});
                }
                const failure = outcome.error;
                // 钩子直抛优先于包装与透传（用例断言原始 message）。
                if (failure.message === "test import failure") {
                    // nm-throw: keep — 本项目的测试故障注入约定：调用方（导入链测试）按 "test import failure" 原文案直供抛回、用例断言该 message 与回滚，属测试通道非业务错误。
                    throw failure;
                }
                if (AppErrorOps.is(failure) && failure.key !== "INFRA_UNEXPECTED_ERROR") {
                    return Result.err(failure);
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

        // 段 R（独立短事务）：补目录规则默认行 —— 必须**晚于全部片提交**
        // （目录全集靠 `listDirectoryPathsUnderPrefix` 在调用时现扫）。
        const dirRules = await this.transactional(async (self) => {
            await self.container.get("importDirRuleEnsurer").ensure({ directoryPath });
            return Result.ok(undefined);
        });
        if (!dirRules.ok) {
            log.warn("import dir rules failed", {error: dirRules.error});
        }

        // 事务成功提交后再对齐提示词缓存；helper 自吞错（best-effort），不影响导入结果。
        if (this.container.get("sessionKkv") && session != null) {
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
        if (!parsed.ok) {
            return Result.err(parsed.error);
        }
        VfsImportMetrics.parse({format: "character-card", bytes: bytes.length, entries: parsed.value.size, ms: Date.now() - parseStarted});
        return this.import(parsed.value, options);
    }
}
