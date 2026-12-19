/**
 * 数据库备份导入的替换/回滚事务（R10，双端单源）。
 *
 * 吸收两端各写一遍的整段事务语义（底账 mobile B-备份，注释互认同款）：
 * 来源校验 → 读服务商三表快照 → 暂停重开 → 关连接 → bak 副本 → 整库替换 →
 * 清 `-wal`/`-shm` → 短连接恢复三表 → 失败分流（已换代不回滚，报
 * `DB_BACKUP_REPLACE_INCOMPLETE`；未换代回滚 bak，回滚失败合并报错）。
 * 平台差异（连接重建、bak 路径、文件拷贝、来源校验的文件机制）全部经
 * {@link ImportDatabaseBackupDeps} 注入；错误文案走核心 i18n descriptor
 * （`error.db_backup.*`，两端 coreT 渲染同一 catalog）。
 *
 * 失败分流口径收敛为 `DB_BACKUP_*` 族：`DB_BACKUP_REPLACE_INCOMPLETE`
 * （已换代、三表未恢复）、`DB_BACKUP_IMPORT_FAILED`（回滚失败 / 回滚成功）。
 * desktop 原先的 `INFRA_UNEXPECTED_ERROR` 回滚分支并入同族——调用方判
 * 「关连接之后的失败必须重建 runtime」只看这两个键（mobile
 * importInvalidatedRuntime 契约不变）。
 *
 * @module domain/manager/maintenance/import-database-backup
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import {Interrupt, Completed, Failed, Outcome} from "@/api/common/errors/outcome.js";
import { createTranslator, type MessageLike } from "@/api/common/i18n/index.js";
import { CORE_CATALOGS } from "@/api/common/i18n/generated-catalog.js";
import { LogFactory } from "@/api/common/log/index.js";
import { Coerce } from "@/api/common/util/coerce.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { ProviderBackupTableName, ProviderTableSnapshot } from "@/api/model/backup/provider-tables.js";
import { SqliteBackupHeader } from "@/internal/infra/db-backup/sqlite-backup-header.js";

const log = LogFactory.create("core.maintenance.import");

/** core 文案 translator：与两端 coreT 同参（CORE_CATALOGS + 固定 zh-CN，provider-model-row.builder 同款先例）。 */
const coreT = createTranslator(CORE_CATALOGS, "zh-CN") as (message: MessageLike) => string;

/** 与 LlmProtocolKind 运行时枚举保持一致的单源。 */
const KNOWN_PROTOCOLS: ReadonlySet<LlmProtocolKind> = new Set(["openai", "anthropic", "gemini"]);

/** 导入链路的平台注入点（连接重建 / bak 路径 / 文件机制）。 */
export type ImportDatabaseBackupDeps = {
    /** 活动库路径解析：desktop `DesktopDbPath.resolve()` / mobile `MobileDatabaseFilePath.resolve()`。 */
    resolveDbPath: () => string | Promise<string>;
    /** 活动库连接获取（读快照用）：desktop `DesktopDb.get()` / mobile `MobileDb.getMobileConnection()`。 */
    getLiveConnection: () => Promise<TdbcConnection>;
    /** 库文件存在性探测（bak 副本与回滚预判）：desktop `access` / mobile `blobFs().exists`。 */
    exists: (path: string) => Promise<boolean>;
    /** 文件拷贝（bak 副本 / 整库替换 / 回滚）：desktop `copyFile` / mobile `blobFs().cp`。 */
    copyFile: (srcPath: string, destPath: string) => Promise<void>;
    /** 来源文件头 16 字节读取（`header` 校验模式，desktop 现行为；文件不存在原样 throw ENOENT）。 */
    readSourceHead: (srcPath: string) => Promise<Uint8Array>;
    /** 来源文件存在与体积探测（`existence` 校验模式，mobile 现行为：只查存在性 + 体积，不做魔数）。 */
    probeSource: (srcPath: string) => Promise<{ exists: boolean; size: number }>;
    /** 关连接危险期开始：mobile `MobileDb.pauseReopen()` / desktop `DesktopRuntimeSingleton.clearHandle()`。 */
    pauseReopen: () => void;
    /** 关连接危险期结束（与 pauseReopen 配对）：mobile `MobileDb.resumeReopen()` / desktop no-op（单例懒建自愈）。 */
    resumeReopen: () => void;
    /** 关闭活动库连接（WAL 下关闭才把 -wal 并回主文件）。 */
    closeConnection: () => Promise<void>;
    /** 删掉主库旁残留的 `-wal`/`-shm`（属于被覆盖前的旧库，留着会让新库按旧日志恢复）。 */
    removeJournalSidecars: (dbPath: string) => Promise<void>;
    /** 注册驱动并短连接打开 live DB（仅用于导入后恢复本机服务商三表，不跑 bootstrap）。 */
    openRestoreConnection: () => Promise<TdbcConnection>;
    /** 成功（含已换代）后是否删除 bak 副本：desktop `true`（finally 清理，失败留 log） / mobile `false`（从不删，用户可手工救回）。 */
    deleteBakOnSuccess: boolean;
    /** 删除文件（bak 清理用）：desktop `unlink` / mobile `blobFs().unlink`。 */
    removeFile: (path: string) => Promise<void>;
};

/** 来源校验模式：`header` = 读头 16 字节认 SQLite 魔数（desktop 现行为，缺省）；`existence` = 只查存在性 + 体积（mobile FromPath 现行为——魔数交给替换后 open，别为一致接上，那会改变失败分支）。 */
export type ImportSourceValidation = "header" | "existence";

/** 导入结果：如实回报「活动库文件是否已被替换」与「服务商三表是否已在本机恢复」。 */
export type DbImportOutcome = {
    /** 活动库文件是否已被替换（true ⇒ 调用方持有的 runtime/conn 一律作废，必须先重建再用）。 */
    databaseReplaced: boolean;
    /** 服务商三表是否已在本机恢复成功（false ⇒ 数据库已换但三表丢失，需 UI 提示）。 */
    providerTablesRestored: boolean;
};

/** `error instanceof Error ? error.message : String(error)`（两端 errorDetail 同款）。 */
function errorDetail(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * 数据库备份导入（校验 → 读快照 → 关连接 → 替换 → 恢复三表 → 失败分流）。
 * （原对象字面量补成类，对象装配「对象字面量补成类」口径，登记内部行
 * importDatabaseBackup；平台依赖 {@link ImportDatabaseBackupDeps} 是调用方
 * 逐次传入的数据参数，保持形参不变。）
 */
export class ImportDatabaseBackup {
    /**
     * 从本地快照文件导入数据库，无对话框与 rebootstrap。调用方须在
     * `databaseReplaced === true`（或 cancelled 之外的失败落在
     * `DB_BACKUP_REPLACE_INCOMPLETE` / `DB_BACKUP_IMPORT_FAILED`）时先重建
     * runtime，再记账、最后放互斥令牌。
     *
     * 错误处理口径（与 mobile 逐字同构，desktop 并入同族）：
     * - 文件级校验为已知失败，沿 failed 上行。
     * - 先关连接再拷 bak（WAL 下关闭才把 -wal 并回主文件）；替换步失败即进
     *   失败分流，回滚只覆盖「覆盖动作本身失败」这一段。
     * - 覆盖已成功后返回 `DB_BACKUP_REPLACE_INCOMPLETE`，**不回滚**（库已是
     *   新快照），bak 副本保留（用户仅存的救回凭据，路径写进错误文案）。
     * - 回滚失败不得静默：与原错误合并成一条可读信息（cause 双错误），保留 bak。
     * - 取消走 Outcome cancelled（取消不是错误）；入口检查点由调用方 scope 注入。
     */
    // nm-style: keep-public — R10 替换/回滚事务本体（唯一内部消费是 maintenance-long-tasks 的守卫+取消编排）：方法体是 databaseReplaced/rollbackFailed/keepBakForRecovery 三标志驱动的独立 IO 管线与失败分流状态机，内联进编排会把状态机拆散。
    async importToPath(params: { srcPath: string; deps: ImportDatabaseBackupDeps; validate?: ImportSourceValidation; checkpoint?: () => Interrupt | null }): Promise<Outcome<DbImportOutcome>> {
        const {srcPath, deps, checkpoint} = params;
        // 来源校验（事务前，失败不动库）：`existence` 模式查存在性 + 体积，`header`
        // 模式（缺省）经核心 `SqliteBackupHeader` 断言魔数——断言随 R10 迁入核心，
        // 位置与两端现状逐字对应。
        let checked: Result<void, AppError>;
        if ((params.validate ?? "header") === "existence") {
            const probe = await deps.probeSource(srcPath);
            if (!probe.exists) {
                checked = Result.err(new AppError("INFRA_VALIDATION_FAILED", {descriptor: {key: "error.db_backup.file_not_found", params: {path: srcPath}}, detail: coreT({key: "error.db_backup.file_not_found", params: {path: srcPath}})}));
            } else if (probe.size < 16) {
                checked = Result.err(new AppError("INFRA_VALIDATION_FAILED", {descriptor: {key: "error.db_backup.file_too_small"}, detail: coreT({key: "error.db_backup.file_too_small"})}));
            } else {
                checked = Result.ok(undefined);
            }
        } else {
            checked = SqliteBackupHeader.assert(await deps.readSourceHead(srcPath));
        }
        // nm-style: keep-branch — 纯传错判断（上一步错误原样交还），按 3.6 例外保留提前返回。
        if (!checked.ok) {
            return new Failed(checked.error);
        }

        const dbPath = await deps.resolveDbPath();
        const bakPath = `${dbPath}.nmbackup.bak`;
        const liveConn = await deps.getLiveConnection();
        const dumped = await CoreContainer.get("providerTableBackupManager").dump(liveConn);
        if (!dumped.ok) {
            return new Failed(dumped.error);
        }
        const providerSnapshot = dumped.value;

        const dbExists = await deps.exists(dbPath);
        let bakCreated = false;
        let databaseReplaced = false;
        let rollbackFailed = false;
        let keepBakForRecovery = false;
        deps.pauseReopen();
        try {
            const hit = checkpoint?.();
            if (hit != null) {
                return hit;
            }
            await deps.closeConnection();
            if (dbExists) {
                // 关连接之后才拷：WAL 下只有关闭（或 checkpoint）才会把 -wal 并回主文件。
                await deps.copyFile(dbPath, bakPath);
                bakCreated = true;
            }
            await deps.copyFile(srcPath, dbPath);
            await deps.removeJournalSidecars(dbPath);
            databaseReplaced = true;

            const restoreConn = await deps.openRestoreConnection();
            try {
                const validation = this.validateSnapshot(providerSnapshot);
                if (!validation.ok) {
                    // nm-throw: keep — restore 入口校验解包：调用方 db-backup 双端在本方法边界 catch 收编
                    // （DB_BACKUP_REPLACE_INCOMPLETE 链路），本层为事务前置的校验门（error-matrix-final W4 定性）。
                    throw validation.error;
                }
                const restored = await CoreContainer.get("providerTableBackupManager").restore(restoreConn, providerSnapshot);
                if (!restored.ok) {
                    keepBakForRecovery = true;
                    return this.replaceIncomplete(bakPath, bakCreated, restored.error);
                }
            } finally {
                await restoreConn.close();
            }
        } catch (error) {
            if (databaseReplaced) {
                // 库已是新快照：不回滚，只把「已换代 + 三表未恢复」如实报上去。
                // bak 是导入前那份完整旧库（含未同步本地改动），此刻是磁盘上唯一一份，
                // 删掉等于让用户无声丢失本地数据——保留并把路径写进错误文案。
                keepBakForRecovery = true;
                return this.replaceIncomplete(bakPath, bakCreated, error);
            }

            // 覆盖动作本身失败：库仍是旧库（或根本没换），回滚到备份。
            let rollbackError: unknown;
            if (bakCreated && (await deps.exists(bakPath))) {
                try {
                    await deps.copyFile(bakPath, dbPath);
                } catch (e) {
                    rollbackError = e;
                }
            }
            if (rollbackError != null) {
                rollbackFailed = true;
                return new Failed(new AppError("DB_BACKUP_IMPORT_FAILED", {descriptor: {key: "error.db_backup.rollback_failed", params: {path: bakPath, rollback_error: errorDetail(rollbackError), detail: errorDetail(error)}}, detail: coreT({key: "error.db_backup.rollback_failed", params: {path: bakPath, rollback_error: errorDetail(rollbackError), detail: errorDetail(error)}})}, {cause: [error, rollbackError]}));
            }
            // 覆盖动作失败但回滚已成功（库已恢复旧态）：统一出口 DB_BACKUP_IMPORT_FAILED
            // （原始错误进 cause），调用方据此重建 runtime。
            return new Failed(new AppError("DB_BACKUP_IMPORT_FAILED", {detail: coreT({key: "error.db_backup.import_failed", params: {detail: errorDetail(error)}})}, {cause: error}));
        } finally {
            deps.resumeReopen();
            if (deps.deleteBakOnSuccess && bakCreated && !rollbackFailed && !keepBakForRecovery) {
                await deps.removeFile(bakPath).catch((unlinkError: unknown) => {
                    log.error("清理回滚副本失败（不影响数据正确性）", {path: bakPath, error: unlinkError});
                });
            }
        }
        return new Completed({databaseReplaced: true, providerTablesRestored: true});
    }

    /** 库文件已换代但服务商三表未恢复的统一失败（保留 bak 供用户救回）。 */
    private replaceIncomplete(bakPath: string, bakCreated: boolean, error: unknown): Failed {
        const recoveryHint = bakCreated ? coreT({key: "error.db_backup.recovery_hint_kept", params: {path: bakPath}}) : "";
        const reason = errorDetail(error);
        return new Failed(new AppError("DB_BACKUP_REPLACE_INCOMPLETE", {detail: coreT({key: "error.db_backup.replace_incomplete", params: {reason, recovery_hint: recoveryHint}}), reason, recoveryHint, providerTablesRestored: false}, {cause: error}));
    }

    /**
     * 对即将写入主库的快照做整体校验：行级字段 + 跨表 FK 一致性。
     * 任一行非法即返回 `Err`（首错即止），调用方在事务外先校验，再决定是否进入
     * scrub + INSERT 流程（restore 的前置门；自 provider-table-snapshot 逐字搬入）。
     *
     * validate 是 db-backup 还原前对 provider 三表快照的 service 级校验。设计意图：
     * db-backup import / cloud-sync pull 这两条入口之前直接走 raw INSERT，完全绕过
     * service upsert。schema 层 CHECK 只能拦 protocol enum，对 display_name 空字符串、
     * saved_model FK 悬空、sksp_secrets 字段类型等都失防。这里把 service upsert
     * 路径里的运行时约束（requireNonEmptyDisplayName / protocol enum /
     * saved_model.provider_id 必须命中 provider 主键）抽出来作为统一校验入口。
     *
     * llm_provider 行与 SqliteProviderRepository.rowToProvider +
     * ProviderManager.requireNonEmptyDisplayName 对齐；llm_saved_model
     * 只校验两种 schema 都有的不变式（provider_id 命中、vendor_model_id /
     * settings_json 非空）；sksp_secrets 的 iv 允许 NULL，其余字段必填。
     */
    // nm-style: keep-local — 校验序列「首错即止」的错误优先级是既定行为（T-SC12 系列逐键钉住），内联进 importToPath 会把整段校验埋进替换/回滚状态机里拆散顺序不变量。
    private validateSnapshot(snapshot: ProviderTableSnapshot): Result<void, AppError> {
        for (const [rowIndex, row] of snapshot.llm_provider.entries()) {
            const table: ProviderBackupTableName = "llm_provider";
            const id = Coerce.nonEmptyText(row.id);
            if (id == null) {
                return Result.err(new AppError("DB_BACKUP_PROVIDER_ROW_ID_MISSING", { row_index: rowIndex, table }));
            }
            const protocol = Coerce.strictText(row.protocol);
            if (protocol == null || !KNOWN_PROTOCOLS.has(protocol as LlmProtocolKind)) {
                return Result.err(new AppError("DB_BACKUP_PROVIDER_ROW_PROTOCOL_INVALID", { row_index: rowIndex, protocol: String(row.protocol), table }));
            }
            if (Coerce.nonEmptyText(row.base_url) == null) {
                return Result.err(new AppError("DB_BACKUP_PROVIDER_ROW_BASE_URL_EMPTY", { row_index: rowIndex, id, table }));
            }
            if (Coerce.nonEmptyText(row.display_name) == null) {
                return Result.err(new AppError("DB_BACKUP_PROVIDER_ROW_DISPLAY_NAME_EMPTY", { row_index: rowIndex, id, table }));
            }
            if (Coerce.strictNumber(row.is_builtin) == null) {
                return Result.err(new AppError("DB_BACKUP_PROVIDER_ROW_IS_BUILTIN_NOT_NUMBER", { row_index: rowIndex, id, table }));
            }
            if (Coerce.strictNumber(row.created_at_ms) == null || Coerce.strictNumber(row.updated_at_ms) == null) {
                return Result.err(new AppError("DB_BACKUP_PROVIDER_ROW_TIMESTAMP_INVALID", { row_index: rowIndex, id, table }));
            }
        }
        const knownProviderIds = new Set(snapshot.llm_provider.map((row) => Coerce.nonEmptyText(row.id)).filter((id): id is string => id != null));
        for (const [rowIndex, row] of snapshot.llm_saved_model.entries()) {
            const table: ProviderBackupTableName = "llm_saved_model";
            const providerId = Coerce.nonEmptyText(row.provider_id);
            if (providerId == null) {
                return Result.err(new AppError("DB_BACKUP_SAVED_MODEL_ROW_PROVIDER_ID_EMPTY", { row_index: rowIndex, table }));
            }
            if (!knownProviderIds.has(providerId)) {
                return Result.err(new AppError("DB_BACKUP_DANGLING_SAVED_MODEL", { row_index: rowIndex, provider_id: providerId, table }));
            }
            if (Coerce.nonEmptyText(row.vendor_model_id) == null) {
                return Result.err(new AppError("DB_BACKUP_SAVED_MODEL_ROW_VENDOR_MODEL_ID_EMPTY", { row_index: rowIndex, provider_id: providerId, table }));
            }
            if (Coerce.strictText(row.settings_json) == null) {
                return Result.err(new AppError("DB_BACKUP_SAVED_MODEL_ROW_SETTINGS_JSON_MISSING", { row_index: rowIndex, provider_id: providerId, table }));
            }
        }
        for (const [rowIndex, row] of snapshot.sksp_secrets.entries()) {
            const table: ProviderBackupTableName = "sksp_secrets";
            const ref = Coerce.nonEmptyText(row.ref);
            if (ref == null) {
                return Result.err(new AppError("DB_BACKUP_SECRET_ROW_REF_MISSING", { row_index: rowIndex, table }));
            }
            if (row.ciphertext == null) {
                return Result.err(new AppError("DB_BACKUP_SECRET_ROW_CIPHERTEXT_MISSING", { row_index: rowIndex, ref, table }));
            }
            if (Coerce.nonEmptyText(row.algo) == null) {
                return Result.err(new AppError("DB_BACKUP_SECRET_ROW_ALGO_EMPTY", { row_index: rowIndex, ref, table }));
            }
            if (Coerce.strictNumber(row.version) == null) {
                return Result.err(new AppError("DB_BACKUP_SECRET_ROW_VERSION_NOT_NUMBER", { row_index: rowIndex, ref, table }));
            }
        }
        return Result.ok(undefined);
    }
}
