/**
 * Database backup IPC — export/import with rebootstrap on import.
 *
 * 取消（service-rules §二取消定案）：scope 创建、`ABORT_KEY.backup(runId)` 登记、
 * deadline 与入口检查点全部住核心 `MaintenanceService`（R10/R11），桌面差异语义
 * 由 `cancel` 数据参数逐字承载；handler 边界只剩 `RunScope.abortable` 三分派转码。
 * 两组策略：
 * - export：原生保存对话框 **resolve 之后**才进核心（对话框期间无取消面）；
 *   timeout 300s 只覆盖 copy 段；copyFile 前的检查点在核心导出编排内。
 * - import：cancel `{}`（覆盖式登记、无 deadline）；入口检查点随 R10 落核心，
 *   `close → 覆盖库文件 → restore` 整段不可中断，**禁止 race 早 settle**
 *   （补偿链必须与底层流程同生命周期）。库已换代时 rebootstrap 无条件执行，
 *   成功即按自然终态返回。
 */
import type { Outcome } from "@novel-master/core/common";
import { BrowserWindow } from "electron";
import type { BackupExportResult, BackupImportResult, IpcResult } from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { DbBackupService } from "../../services/db-backup.service.js";
import { maintenanceBusy } from "../../services/db-maintenance-busy.js";
import { FormatIpcError } from "../format-ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import { RunScope } from "../run-scope.js";
import { Completed, Failed } from "@novel-master/core/common";

/** 可选请求体：runId 只在会展示取消按钮的调用方生成。 */
export type BackupRunRequest = { readonly runId?: string };

export const Backup = {
    async handleExport(req?: BackupRunRequest): Promise<IpcResult<BackupExportResult>> {
        const built = await DesktopRuntimeSingleton.get();
        // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
        if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
        const rt = built.value;
        // 策略表：核心 scope（含 300s deadline）在原生保存对话框 resolve 后创建；对话框
        // 期间的 abort 不承诺生效，deadline 也不该消耗在模态窗口上。
        const picked = await DbBackupService.pickExportPath(BrowserWindow.getFocusedWindow());
        if (!picked.ok) return IpcResults.err(FormatIpcError.format(picked.error));
        if (picked.value == null) return IpcResults.ok("cancelled");
        const destPath = picked.value;
        // cancel 现值逐字（spec §二取消定案）：备份导出 {timeoutMs: 300_000}。
        // 核心编排 cancelled/replaced 原样透传，completed 收成 "saved"（IPC 终态字面量）。
        return RunScope.abortable(async (): Promise<Outcome<BackupExportResult>> => {
            const exported = await DbBackupService.exportToPath(rt, destPath, { runId: req?.runId, cancel: { timeoutMs: 300_000 } });
            return exported.kind === "completed" ? new Completed("saved") : exported;
        });
    },

    async handleImport(req?: BackupRunRequest): Promise<IpcResult<BackupImportResult>> {
        // ic-20 外层令牌：busy 为计数/令牌配对——底层 importBackupToPath
        // 已 acquire/release 自平衡；这里再持一枚，覆盖「库文件已替换、
        // rebootstrap 尚未完成」的重建窗口，release 严格在 rebootstrap 完成之后
        // （finally 兜底失败路径）。计数语义下与底层令牌互不提前清位。
        maintenanceBusy.acquire();
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            // cancel 现值逐字（spec §二取消定案）：备份导入 {}（覆盖式登记、无 deadline）。
            return await RunScope.abortable(async (): Promise<Outcome<BackupImportResult>> => {
                const result = await DbBackupService.importWithDialog(BrowserWindow.getFocusedWindow(), { runId: req?.runId, cancel: {} });
                if (!result.ok) return new Failed(result.error);
                if (result.value === "imported") {
                    const rebuilt = await DesktopRuntimeSingleton.rebootstrap();
                    if (!rebuilt.ok) return new Failed(rebuilt.error);
                }
                return new Completed(result.value);
            });
        } finally {
            maintenanceBusy.release();
        }
    },
} as const;
