/**
 * 维护域长任务编排（R11 + §二取消定案，双端单源）：备份导出 / 备份导入 /
 * 数据清理三个入口的 Agent 运行守卫与任务级取消句柄，以及两个取消成员。
 *
 * AGENT_BUSY 守卫（守卫搬家不换语义，红线 R4）：经构造注入的
 * {@link AgentActivityTracker}（manager 层类，装配点传核心
 * `agentActivityService` 同一实例）判 `isActive()`，错误键与触发条件不变，
 * 文案走核心 i18n descriptor（`error.db_backup.*_busy`，与两端原硬编码逐字同文）。
 *
 * 取消句柄（键空间不变，红线 R6）：`ABORT_KEY.backup(runId)` /
 * `ABORT_KEY.dbMaintenance(runId)` 的句柄由本类在成员内部创建与反注册；
 * 桌面 handler 差异语义（deadline、独占 claim、冲突错误）经
 * {@link LongTaskCancelParams} 数据参数承载，缺省 = 覆盖式登记、无 deadline
 * （手机端现行为）。`cancelBackup(runId)` 覆盖备份导出与导入，
 * `cancelDbMaintenance(runId)` 对应数据清理。
 *
 * @module domain/manager/maintenance/maintenance-long-tasks
 */

import type {AbortHandle} from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import {Interrupt, Completed, Failed, Outcome, Cancelled} from "@/api/common/errors/outcome.js";
import { createTranslator, type MessageLike } from "@/api/common/i18n/index.js";
import { CORE_CATALOGS } from "@/api/common/i18n/generated-catalog.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { DatabaseMaintenanceResult } from "@/internal/infra/db-maintenance/db-maintenance.port.js";
import type { DbImportOutcome, ImportDatabaseBackupDeps, ImportSourceValidation } from "@/internal/domain/manager/maintenance/import-database-backup.manager.js";
import type { ExportDatabaseBackupDeps } from "@/internal/domain/manager/maintenance/export-database-backup.manager.js";

/** core 文案 translator：与两端 coreT 同参（CORE_CATALOGS + 固定 zh-CN，model-row.builder 同款先例）。 */
const coreT = createTranslator(CORE_CATALOGS, "zh-CN") as (message: MessageLike) => string;

/** 桌面 handler 差异语义的数据参数（§二取消定案；缺省 = 覆盖式登记、无 deadline）。 */
export type LongTaskCancelParams = {
    /** 任务级 deadline；缺省不设（只提供手动取消）。 */
    timeoutMs?: number;
    /** true 走 `tryRegister` 独占 claim，缺省 `register` 覆盖语义。 */
    exclusive?: boolean;
    /** `exclusive` claim 失败时返回的业务错误；缺省 `PROVIDER_MODELS_IN_FLIGHT`。 */
    conflictError?: AppError;
    /**
     * 外部取消信号（T-S15「入口前已 abort」的注入通道）：单元入口监听该
     * 裸 signal（已 aborted 则立即按停本侧），中断落 `cancelled{reason:"user-stop"}`——
     * 入口检查点（登记之后、副作用之前）当轮命中返回。
     * 生产调用方不传（取消经 registry/cancel 成员事后中止），缺省 undefined。
     */
    signal?: AbortSignal;
};

/** 长任务入口的登记参数：runId 只在会展示取消按钮的调用方生成（缺省不登记）。 */
export type LongTaskRunParams = {
    runId?: string;
    cancel?: LongTaskCancelParams;
};

/** 备份导出 / 导入的取消成员（kind `backup`）与数据清理取消成员（kind `dbmaint`）的键域。 */
type LongTaskDomain = "backup" | "dbmaint";

const AGENT_BUSY_MESSAGE_KEYS = {
    export: "error.db_backup.export_busy",
    import: "error.db_backup.import_busy",
    maintenance: "error.db_backup.maintenance_busy",
} as const;

/**
 * 维护域长任务编排：守卫 + 取消句柄 + 委托各管理器本体。
 */
export class MaintenanceLongTasks {
    // nm-style: keep-local — registry 是三个入口共享的进程级取消登记表（取消成员中断的必须是入口登记的那一份），参数化会拆散配对不变量；公开只读供观测（ProjectManager.copyingIds 同款自有状态先例）。
    readonly registry = new Map<string, AbortHandle>();

    /** Agent 运行守卫读口：内部行 agentActivityTracker（常驻行，与 agent activity 服务同一实例）。 */
    private get tracker() { return CoreContainer.get("agentActivityTracker"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get databaseBackupExport() { return CoreContainer.get("databaseBackupExport"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get importDatabaseBackup() { return CoreContainer.get("importDatabaseBackup"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get dbMaintenance() { return CoreContainer.get("dbMaintenance"); }

    /** 取消在途的备份导出 / 导入（kind `backup`）：对未登记 runId 静默 no-op。 */
    cancelBackup(runId: string): void {
        this.registry.get(`backup:${runId}`)?.abort();
    }

    /** 取消在途的数据清理（kind `dbmaint`）：对未登记 runId 静默 no-op。 */
    // nm-style: keep-public — 数据清理取消成员：服务层 cancelDbMaintenance 转发调用，与 runMaintenance 共用同份取消登记表。
    cancelDbMaintenance(runId: string): void {
        this.registry.get(`dbmaint:${runId}`)?.abort();
    }

    /** 备份导出（checkpoint → 拷贝 → 清三表）：Agent 运行中拒绝；取消沿 Outcome 上行。 */
    async exportBackup(destPath: string, deps: ExportDatabaseBackupDeps, opts?: LongTaskRunParams): Promise<Outcome<void>> {
        const busy = this.agentBusyError(AGENT_BUSY_MESSAGE_KEYS.export);
        if (busy != null) {
            return new Failed(busy);
        }
        return this.inTaskScope("backup", opts, (checkpoint) => this.databaseBackupExport.toPath(destPath, deps, checkpoint));
    }

    /** 备份导入整段事务（R10）：Agent 运行中拒绝；取消只落在入口检查点，替换段不可中断。 */
    async importBackupToPath(params: { srcPath: string; deps: ImportDatabaseBackupDeps; validate?: ImportSourceValidation } & LongTaskRunParams): Promise<Outcome<DbImportOutcome>> {
        const busy = this.agentBusyError(AGENT_BUSY_MESSAGE_KEYS.import);
        if (busy != null) {
            return new Failed(busy);
        }
        const {srcPath, deps, validate, runId, cancel} = params;
        return this.inTaskScope("backup", {runId, cancel}, (checkpoint) => this.importDatabaseBackup.importToPath({srcPath, deps, validate, checkpoint}));
    }

    /** 数据清理链（GC → checkpoint → VACUUM）：Agent 运行中拒绝；VACUUM 同步段不可中断，取消只落在入口检查点。 */
    async runMaintenance(opts?: LongTaskRunParams): Promise<Outcome<DatabaseMaintenanceResult>> {
        const busy = this.agentBusyError(AGENT_BUSY_MESSAGE_KEYS.maintenance);
        if (busy != null) {
            return new Failed(busy);
        }
        return this.inTaskScope("dbmaint", opts, async () => {
            const maintained = await this.dbMaintenance.runDatabaseMaintenance();
            return maintained.ok ? new Completed(maintained.value) : new Failed(maintained.error);
        });
    }

    /** Agent 运行守卫：isActive 即 AGENT_BUSY（键与触发条件不变，红线 R4；文案经核心 i18n descriptor）。 */
    private agentBusyError(messageKey: (typeof AGENT_BUSY_MESSAGE_KEYS)[keyof typeof AGENT_BUSY_MESSAGE_KEYS]): AppError | null {
        if (!this.tracker.isActive()) {
            return null;
        }
        return new AppError("AGENT_BUSY", {descriptor: {key: messageKey}, detail: coreT({key: messageKey})});
    }

    /**
     * 建按停句柄 →（runId 给定时）登记 → 入口检查点 → doWork → finally 反注册 + 清理定时器与监听。
     *
     * 与桌面 RunScope.abortable 同机制：`exclusive` 的 claim 失败返回
     * `conflictError`（缺省 `PROVIDER_MODELS_IN_FLIGHT`）且不改动既有登记；
     * runId 缺省只建句柄 + 超时定时器、不注册（renderer 只在会展示取消按钮的
     * 任务上生成）。
     */
    private async inTaskScope<T>(domain: LongTaskDomain, opts: LongTaskRunParams | undefined, doWork: (checkpoint: () => Interrupt | null) => Promise<Outcome<T>>): Promise<Outcome<T>> {
        const cancel = opts?.cancel;
        let stopped = false;
        let timedOut = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const abort = (): void => {
            stopped = true;
        };
        const handle = { abort };
        const external = cancel?.signal;
        if (external?.aborted === true) {
            abort();
        } else {
            external?.addEventListener("abort", abort, { once: true });
        }
        if (!stopped && cancel?.timeoutMs !== undefined) {
            timer = setTimeout(() => {
                if (!stopped) {
                    timedOut = true;
                    abort();
                }
            }, cancel.timeoutMs);
        }
        const checkpoint = (): Interrupt | null => {
            if (!stopped) {
                return null;
            }
            return new Cancelled(timedOut ? "timeout" : "user-stop");
        };
        const cleanup = (): void => {
            clearTimeout(timer);
            external?.removeEventListener("abort", abort);
        };
        const runId = opts?.runId;
        let key: string | null = null;
        if (runId != null && runId !== "") {
            key = `${domain === "backup" ? "backup" : "dbmaint"}:${runId}`;
        }
        if (key != null && cancel?.exclusive === true) {
            if (this.registry.has(key)) {
                cleanup();
                return new Failed(cancel.conflictError ?? new AppError("PROVIDER_MODELS_IN_FLIGHT", {detail: key}));
            }
        } else if (key != null) {
            this.registry.set(key, handle);
        }
        try {
            const entry = checkpoint();
            if (entry != null) {
                return entry;
            }
            return await doWork(checkpoint);
        } finally {
            if (key != null) {
                if (this.registry.get(key) === handle) {
                this.registry.delete(key);
            }
            }
            cleanup();
        }
    }
}
