/**
 * 统一 VFS IO 服务：按 format 分支的 import/export，批量协议转发三个内部协作对象。
 *
 * 实现不重写任何既有链路——zip / 角色卡 / 批量三个 Default* 协作对象保持原方法，
 * 本类只做分支、确认协议与体积闸先后口径（角色卡 48MB 原始输入闸先于
 * needs-confirm；ZIP 解压后总量 / 条数闸在确认后的那次调用返回）。
 *
 * @module service/vfs/impl/vfs-io.service
 */

import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import { CHARACTER_CARD_MAX_INPUT_BYTES } from "@/domain/character-card/logic/character-card-limits.js";
import { VfsZipPath } from "@/domain/vfs/logic/vfs-zip-path.js";
import type { VfsScope } from "@/domain/vfs/logic/vfs-path-mapper.js";
import type {
    BatchApplyOptions,
    BatchApplyReport,
    BatchApplyWithWriterParams,
    BatchExportPlan,
    BatchIngestPlan,
    BatchIngestRawEntry,
    VfsExportRequest,
    VfsImportOutcome,
    VfsImportRequest,
    VfsIoService,
} from "@/domain/vfs/ports/vfs-io.port.js";
import type { SessionKkvService } from "@/service/session-kkv/session-kkv.port.js";
import type { WorkplaceRepository } from "@/domain/workplace/repositories/workplace.port.js";
import type { VfsEntryRepository } from "@/domain/vfs/repositories/vfs-entry.port.js";
import { DefaultVfsZipIoService } from "./vfs-zip-io.service.js";
import { DefaultVfsBatchIoService } from "./vfs-batch-io.service.js";
import { DefaultCharacterCardImportService } from "./character-card-import.service.js";

/** @internal 合并 zip / 批量 / 角色卡三组旧测试钩子；zip 与角色卡共用除 throwOnWriteLogical 外的字段。 */
export type VfsIoTestHook = {
    /** zip / 角色卡分片写故障注入（逐条路径；注入片强制走逐条以便命中） */
    readonly throwOnInsertLogical?: string;
    /** 批量 apply 通道故障注入 */
    readonly throwOnWriteLogical?: string;
    /** @internal 固定每片文件数：传了就每片恒为该值、不看实测耗时（需要确定片数的用例用） */
    readonly fixedShardSize?: number;
    /** @internal called immediately before deleteVfsPrefix in phase B */
    readonly onBeforeDeletePrefix?: () => void;
    /** @internal 快路径不可用注入：分片强制走逐条路径 */
    readonly disableFastPath?: boolean;
    /** @internal 快路径命中回调 */
    readonly onFastPath?: () => void;
    /**
   * @internal 替换事务内 workplace repo（故障注入：让补规则行语句真失败）。
   * 缺省时用 SqliteWorkplaceRepository(tx)。
   */
    readonly createWorkplaceRepo?: (conn: TdbcConnection) => WorkplaceRepository;
};

type DefaultVfsIoServiceOptions = {
    readonly testHook?: VfsIoTestHook;
    /** 透传 zip / 角色卡协作对象的 baseline backfill 开关（缺省开启）。 */
    readonly backfillBaseline?: boolean;
    /** 缺省**不清空**提示词缓存——由工厂负责注入；测试可直接构造做故障注入。 */
    readonly sessionKkv?: SessionKkvService;
};

export class DefaultVfsIoService implements VfsIoService {
    private readonly zip: DefaultVfsZipIoService;
    private readonly card: DefaultCharacterCardImportService;
    private readonly batch: DefaultVfsBatchIoService;

    constructor(conn: TdbcConnection, repo: VfsEntryRepository, options: DefaultVfsIoServiceOptions = {}) {
        this.zip = new DefaultVfsZipIoService(conn, repo, {
            testHook: options.testHook,
            backfillBaseline: options.backfillBaseline,
            sessionKkv: options.sessionKkv,
        });
        this.card = new DefaultCharacterCardImportService(conn, repo, {
            testHook: options.testHook,
            backfillBaseline: options.backfillBaseline,
            sessionKkv: options.sessionKkv,
        });
        this.batch = new DefaultVfsBatchIoService(conn, repo, {testHook: options.testHook, sessionKkv: options.sessionKkv});
    }

    async import(scope: VfsScope, req: VfsImportRequest): Promise<Result<VfsImportOutcome, AppError>> {
        const dirResult = VfsZipPath.resolveDirectoryPath(req.targetDir);
        if (!dirResult.ok) return Result.err(dirResult.error);
        // 单文件：plan → 有冲突且未确认回 needs-confirm{unit:'file'}；report.failed 非空回 err。
        if (req.format === "file") {
            const planned = await this.batch.planBatchIngest(scope, dirResult.value, [{relativePath: req.fileName, kind: "file", bytes: req.bytes}]);
            if (!planned.ok) return Result.err(planned.error);
            const plan = planned.value;
            if (plan.conflicts.length > 0 && !req.overwriteConfirmed) {
                return Result.ok({kind: "needs-confirm", conflicts: plan.conflicts.map((c) => c.logicalPath), unit: "file"});
            }
            const applied = await this.batch.applyBatchIngest(scope, dirResult.value, plan, {overwriteConfirmed: req.overwriteConfirmed});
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
            const imported = await this.zip.import(scope, req.bytes, {confirmed: true, directoryPath: dirResult.value});
            if (!imported.ok) return Result.err(imported.error);
            return Result.ok({kind: "done", written: imported.value.written, skipped: imported.value.skipped});
        }
        const imported = await this.card.importFromBytes(scope, req.bytes, {confirmed: true, directoryPath: dirResult.value});
        if (!imported.ok) return Result.err(imported.error);
        return Result.ok({kind: "done", written: imported.value.written, skipped: imported.value.skipped});
    }

    async export(scope: VfsScope, req: VfsExportRequest): Promise<Result<Uint8Array, AppError>> {
        if (req.format === "zip") {
            return this.zip.export(scope, {directoryPath: req.path});
        }
        // 单文件：plan 单条目 → 恰好一条文件 → UTF-8 字节（与逐明文写盘字节一致）。
        const planned = await this.batch.planBatchExport(scope, [req.path]);
        if (!planned.ok) return Result.err(planned.error);
        if (planned.value.files.length !== 1) {
            return Result.err(new AppError("VFS_SINGLE_FILE_EXPORT_TARGET_INVALID", {logicalPath: req.path}));
        }
        return Result.ok(new TextEncoder().encode(planned.value.files[0]!.content));
    }

    async planBatchIngest(scope: VfsScope, targetDir: string, entries: readonly BatchIngestRawEntry[]): Promise<Result<BatchIngestPlan, AppError>> {
        return this.batch.planBatchIngest(scope, targetDir, entries);
    }

    async applyBatchIngest(scope: VfsScope, targetDir: string, plan: BatchIngestPlan, options: BatchApplyOptions): Promise<Result<BatchApplyReport, AppError>> {
        return this.batch.applyBatchIngest(scope, targetDir, plan, options);
    }

    async applyBatchIngestWithWriter(p: BatchApplyWithWriterParams): Promise<Result<BatchApplyReport, AppError>> {
        return this.batch.applyBatchIngestWithWriter(p);
    }

    async planBatchExport(scope: VfsScope, logicalPaths: readonly string[]): Promise<Result<BatchExportPlan, AppError>> {
        return this.batch.planBatchExport(scope, logicalPaths);
    }
}
