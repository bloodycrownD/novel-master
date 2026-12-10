/**
 * 统一 VFS IO 服务：按 format 分支的 import/export，批量协议转发三个内部协作管理器。
 *
 * 实现不重写任何既有链路——zip / 角色卡 / 批量三个 *Manager 协作对象（裁定五下沉，
 * 住 manager/vfs）保持原方法，本类只做分支、确认协议与体积闸先后口径（角色卡
 * 48MB 原始输入闸先于 needs-confirm；ZIP 解压后总量 / 条数闸在确认后的那次调用返回）。
 *
 * @module service/vfs/impl/vfs-io.service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CHARACTER_CARD_MAX_INPUT_BYTES } from "@/api/model/vfs/character-card-limits.js";
import type { ZipArchiveCheckDepth } from "@/api/model/vfs/zip-archive.js";
import type { VfsZipImportOutcome } from "@/api/model/vfs/vfs-zip-import-outcome.js";
import { VfsZipPath } from "@/internal/domain/component/vfs/vfs-zip-path.js";
import type {
    BatchApplyOptions,
    BatchApplyReport,
    BatchApplyWithWriterParams,
    BatchExportPlan,
    BatchIngestPlan,
    BatchIngestRawEntry,
    VfsExportRequest,
    VfsExportZipOfPathsRequest,
    VfsImportOutcome,
    VfsImportRequest,
    VfsIoService,
} from "@/api/service/vfs/port/vfs-io.port.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { VfsZipIoManager } from "@/internal/domain/manager/vfs/vfs-zip-io.manager.js";
import { VfsBatchIoManager } from "@/internal/domain/manager/vfs/vfs-batch-io.manager.js";
import { CharacterCardImportManager } from "@/internal/domain/manager/vfs/character-card-import.manager.js";
import type { VfsIoTestHook } from "@/internal/domain/manager/vfs/vfs-io-test-hook.manager.js";

type DefaultVfsIoServiceOptions = {
    readonly testHook?: VfsIoTestHook;
    /** 透传 zip / 角色卡协作对象的 baseline backfill 开关（缺省开启）。 */
    readonly backfillBaseline?: boolean;
    /** 缺省**不清空**提示词缓存——由工厂负责注入；测试可直接构造做故障注入。 */
    readonly sessionKkv?: SessionKkvService;
};

export class DefaultVfsIoService implements VfsIoService {
    private readonly zip: VfsZipIoManager;
    private readonly card: CharacterCardImportManager;
    private readonly batch: VfsBatchIoManager;

    constructor(conn: TdbcConnection, repo: VfsEntryRepository, options: DefaultVfsIoServiceOptions = {}) {
        this.zip = new VfsZipIoManager(conn, repo, {
            testHook: options.testHook,
            backfillBaseline: options.backfillBaseline,
            sessionKkv: options.sessionKkv,
        });
        this.card = new CharacterCardImportManager(conn, repo, {
            testHook: options.testHook,
            backfillBaseline: options.backfillBaseline,
            sessionKkv: options.sessionKkv,
        });
        this.batch = new VfsBatchIoManager(conn, repo, {testHook: options.testHook, sessionKkv: options.sessionKkv});
    }

    async import(req: VfsImportRequest): Promise<Result<VfsImportOutcome, AppError>> {
        const dirResult = VfsZipPath.resolveDirectoryPath(req.targetDir);
        if (!dirResult.ok) return Result.err(dirResult.error);
        // 单文件：plan → 有冲突且未确认回 needs-confirm{unit:'file'}；report.failed 非空回 err。
        if (req.format === "file") {
            const planned = await this.batch.planBatchIngest(dirResult.value, [{relativePath: req.fileName, kind: "file", bytes: req.bytes}]);
            if (!planned.ok) return Result.err(planned.error);
            const plan = planned.value;
            if (plan.conflicts.length > 0 && !req.overwriteConfirmed) {
                return Result.ok({kind: "needs-confirm", conflicts: plan.conflicts.map((c) => c.logicalPath), unit: "file"});
            }
            const applied = await this.batch.applyBatchIngest(dirResult.value, plan, {overwriteConfirmed: req.overwriteConfirmed});
            if (!applied.ok) return Result.err(applied.error);
            if (applied.value.failed.length > 0) {
                const first = applied.value.failed[0]!;
                if (typeof first.message === "string") return Result.err(new AppError("VFS_IMPORT_FAILED", {detail: first.message}));
                return Result.err(new AppError("VFS_IMPORT_FAILED", {descriptor: first.message}));
            }
            return Result.ok({kind: "done", written: applied.value.written.length, skipped: applied.value.skipped.length});
        }
        // 解析前能判的体积闸先于 needs-confirm（角色卡 48MB 原始输入）；ZIP 的
        // 32MB / 5000 条闸要解析才能判，留到确认后的那次调用（zip 分支内部）。
        if (req.format === "character-card" && req.bytes.length > CHARACTER_CARD_MAX_INPUT_BYTES) {
            const oversizedInput = {
                descriptor: {
                    key: "error.vfs.character_card_too_large.input" as const,
                    params: {size_bytes: req.bytes.length, limit_bytes: CHARACTER_CARD_MAX_INPUT_BYTES},
                },
            };
            return Result.err(new AppError("VFS_CHARACTER_CARD_TOO_LARGE", oversizedInput));
        }
        // 未确认无条件 needs-confirm，不解析字节（损坏字节也一样先回待确认）。
        if (!req.overwriteConfirmed) {
            return Result.ok({kind: "needs-confirm", conflicts: [], unit: "subtree"});
        }
        if (req.format === "zip") {
            const imported = await this.zip.import(req.bytes, {confirmed: true, directoryPath: dirResult.value});
            if (!imported.ok) return Result.err(imported.error);
            return Result.ok({kind: "done", written: imported.value.written, skipped: imported.value.skipped});
        }
        const imported = await this.card.importFromBytes(req.bytes, {confirmed: true, directoryPath: dirResult.value});
        if (!imported.ok) return Result.err(imported.error);
        return Result.ok({kind: "done", written: imported.value.written, skipped: imported.value.skipped});
    }

    async export(req: VfsExportRequest): Promise<Result<Uint8Array, AppError>> {
        if (req.format === "zip") {
            return this.zip.export({directoryPath: req.path});
        }
        // 单文件：plan 单条目 → 恰好一条文件 → UTF-8 字节（与逐明文写盘字节一致）。
        const planned = await this.batch.planBatchExport([req.path]);
        if (!planned.ok) return Result.err(planned.error);
        if (planned.value.files.length !== 1) {
            return Result.err(new AppError("VFS_SINGLE_FILE_EXPORT_TARGET_INVALID", {logicalPath: req.path}));
        }
        return Result.ok(new TextEncoder().encode(planned.value.files[0]!.content));
    }

    async exportZipOfPaths(req: VfsExportZipOfPathsRequest): Promise<Result<Uint8Array, AppError>> {
        return this.zip.exportZipOfPaths(req);
    }

    async planBatchIngest(targetDir: string, entries: readonly BatchIngestRawEntry[]): Promise<Result<BatchIngestPlan, AppError>> {
        return this.batch.planBatchIngest(targetDir, entries);
    }

    async applyBatchIngest(targetDir: string, plan: BatchIngestPlan, options: BatchApplyOptions): Promise<Result<BatchApplyReport, AppError>> {
        return this.batch.applyBatchIngest(targetDir, plan, options);
    }

    async applyBatchIngestWithWriter(p: BatchApplyWithWriterParams): Promise<Result<BatchApplyReport, AppError>> {
        return this.batch.applyBatchIngestWithWriter(p);
    }

    async planBatchExport(logicalPaths: readonly string[]): Promise<Result<BatchExportPlan, AppError>> {
        return this.batch.planBatchExport(logicalPaths);
    }

    async exportZipArchive(p: {path: string; fallbackName?: string; assertDepth: ZipArchiveCheckDepth}): Promise<Result<{bytes: Uint8Array; fileName: string}, AppError>> {
        return this.zip.exportZipArchive(p);
    }

    async importZipArchive(p: {bytes: Uint8Array; targetPath: string; assertDepth: ZipArchiveCheckDepth}): Promise<Result<VfsZipImportOutcome, AppError>> {
        return this.zip.importZipArchive(p);
    }
}
