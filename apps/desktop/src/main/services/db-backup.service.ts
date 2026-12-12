/**
 * 全量 SQLite 数据库导出/导入（文件级拷贝 + 服务商表隔离）。
 *
 * 调用链契约（两端一致）：**换库 → 重建 runtime → 用新 runtime 记账 → 再放互斥令牌**。
 * 导入函数只负责前两步的库面动作，并如实回报「库文件是否已被替换」
 * （{@link DbImportOutcome.databaseReplaced}）；调用方据此决定是否重建 runtime，
 * 记账必须排在重建之后，互斥令牌必须排在记账之后。
 *
 * R10/R11 缩壳：来源校验 → 读三表快照 → 关连接 → bak → 替换 → 清 `-wal`/`-shm`
 * → 恢复三表 → 失败分流的整段事务、AGENT_BUSY 守卫与取消 scope 登记都住核心
 * `MaintenanceService`（exportBackup / importBackupToPath）；本壳只保留 desktop
 * 的 busy 计数、平台注入点与对话框编排（mobile 同款壳形态）。
 *
 * @module services/db-backup
 */
import { access, copyFile, open as openFileHandle, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dialog, type BrowserWindow } from "electron";
import { CoreServices } from "@novel-master/core/registry";
import type { DbImportOutcome, ImportDatabaseBackupDeps, LongTaskRunParams } from "@novel-master/core/service/maintenance";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import { AppError, type Outcome } from "@novel-master/core/common";
import { Result } from "@novel-master/core/common";
import { AbortError } from "@novel-master/core/common";
import { BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { DesktopDb } from "../runtime/desktop-runtime-singleton.js";
import { DesktopRuntimeSingleton } from "../runtime/desktop-runtime-singleton.js";
import { DesktopDbPath } from "../runtime/desktop-runtime-singleton.js";
import { maintenanceBusy } from "./db-maintenance-busy.js";
import type { DesktopNovelMasterRuntime } from "../runtime/desktop-runtime-singleton.js";

const SQLITE_HEADER_BYTES = 16;

/**
 * fs 操作的可注入缝。
 *
 * desktop 测试基座是 node:test 零 mock 设施（`mock.module`/`jest.mock`/`vi.mock`
 * 对 apps/desktop/test 全零命中，唯一既有缝是改对象属性），ESM 具名导入无法
 * monkey-patch ⇒ 需要观测 copyFile/unlink/open 行为时走这个缝，
 * 测试在 finally 里恢复原实现。
 */
const fsOps: {
    copyFile: typeof copyFile;
    unlink: typeof unlink;
    open: typeof openFileHandle;
} = {
    copyFile,
    unlink,
    open: openFileHandle,
};

/** 核心 Outcome → port Result：known 失败沿 err；cancelled/replaced 按「取消不是错误」以 AbortError 上行（mobile db-backup.service 同款映射）。 */
function outcomeToImportResult(outcome: Outcome<DbImportOutcome>): Result<DbImportOutcome, AppError> {
    if (outcome.kind === "completed") return Result.ok(outcome.value);
    if (outcome.kind === "failed") return Result.err(outcome.error);
    // nm-throw: keep — 本项目约定——importFromPath 返回 Result、无取消控制流通道，取消（不是错误）只能以 AbortError 上行；desktop 导入链路无 timeout、入口检查点同步执行且整段替换不设检查点，此分支实际不可达，与 mobile outcomeToImportResult 同语义兜底
    throw AbortError.create();
}

/** 导入链路的 desktop 平台注入点（连接重建 / bak 路径 / 文件机制；R10 随事务语义一并交核心编排）。 */
const desktopImportDeps: ImportDatabaseBackupDeps = {
    resolveDbPath: DesktopDbPath.resolve,
    getLiveConnection: () => DesktopDb.get(),
    exists: async (path) => {
        try {
            await access(path);
            return true;
        } catch {
            return false;
        }
    },
    copyFile: (srcPath, destPath) => fsOps.copyFile(srcPath, destPath),
    readSourceHead: async (srcPath) => {
        const handle = await fsOps.open(srcPath, "r");
        try {
            const buf = Buffer.alloc(SQLITE_HEADER_BYTES);
            const { bytesRead } = await handle.read(buf, 0, SQLITE_HEADER_BYTES, 0);
            return new Uint8Array(buf.subarray(0, bytesRead));
        } finally {
            await handle.close();
        }
    },
    // header 校验模式（desktop 现行为，缺省）不消费 probeSource；按依赖类型如实给 stat 探测。
    probeSource: async (srcPath) => {
        try {
            const info = await stat(srcPath);
            return { exists: true, size: info.size };
        } catch {
            return { exists: false, size: 0 };
        }
    },
    pauseReopen: () => DesktopRuntimeSingleton.clearHandle(),
    resumeReopen: () => undefined,
    closeConnection: () => DesktopDb.close(),
    // 删掉主库旁残留的 `-wal`/`-shm`：它们属于被覆盖前的旧库，留着会让新库按旧日志恢复。
    removeJournalSidecars: async (dbPath) => {
        for (const suffix of ["-wal", "-shm"]) {
            try {
                await fsOps.unlink(`${dbPath}${suffix}`);
            } catch (error) {
                const enoent = typeof error === "object" && error != null && "code" in error && error.code === "ENOENT";
                // ENOENT = 本来就没有这个 sidecar，不算失败。
                // nm-throw: keep — 本项目导入链路约定——非 ENOENT 的删除失败必须中断导入链路（残留 -wal 会让新库按旧日志恢复）；removeJournalSidecars 返回类型无 Result 通道，错误只有 throw 一条通道送进核心替换事务的失败分流。
                if (!enoent) throw error;
            }
        }
    },
    openRestoreConnection: async () => {
        BetterSqlite3Register.register();
        return TdbcOpen.open(`tdbc:sqlite:file:${resolve(DesktopDbPath.resolve())}`, { driver: "better-sqlite3" });
    },
    deleteBakOnSuccess: true,
    removeFile: (path) => fsOps.unlink(path),
};

export const DbBackupService = {
    /** 测试缝：替换 fs 操作实现。测试负责在 finally 恢复原实现。 */
    setFsOpsForTest(ops: Partial<typeof fsOps> | null): void {
        fsOps.copyFile = ops?.copyFile ?? copyFile;
        fsOps.unlink = ops?.unlink ?? unlink;
        fsOps.open = ops?.open ?? openFileHandle;
    },

    /**
   * 将数据库导出到指定路径（checkpoint → 拷贝 → 清除服务商三表），无文件对话框。
   * Agent 守卫与取消 scope 在核心 exportBackup 入口（R11）；本壳只保留 desktop 的
   * busy 计数与平台注入点。
   *
   * ic-20：busy 为计数/令牌配对——底层入口 acquire、出口 finally release
   * 自平衡（云同步等直接调底层的路径「期间 true、结束后 false」天然成立）；
   * 最外层流程（备份导入 / 云同步 pull）另持一枚令牌、在 rebootstrap 完成
   * 之后 release，含重建窗口的完整互斥。计数语义下嵌套调用互不提前清位。
   */
    async exportToPath(runtime: DesktopNovelMasterRuntime, destPath: string, runParams?: LongTaskRunParams): Promise<Outcome<void>> {
        maintenanceBusy.acquire();
        try {
            // return await（非裸 return）：async try-finally 里裸 return promise 的 finally 先于 settle 执行，release 会提前放行 busy。
            // 平台 deps 注入活动连接（DesktopDb.get 单例，与 import 链 getLiveConnection 同口径）：
            // 核心管理器不取 conn 条目（拍板⑨「管理器不碰连接」），本壳只传平台 deps。
            return await runtime.maintenance.exportBackup(destPath, { getConnection: () => DesktopDb.get(), checkpointDatabase: DesktopDb.checkpoint, resolveDbPath: DesktopDbPath.resolve, copyFile }, runParams);
        } finally {
            maintenanceBusy.release();
        }
    },

    /**
   * 从本地快照文件导入数据库（路径级校验 → close → cp 替换 → restore），无对话框与 rebootstrap。
   * 调用方须在 `databaseReplaced === true` 时执行 rebootstrap，再记账、最后放互斥令牌。
   *
   * ic-20：busy 为计数/令牌配对——底层 acquire/release 自平衡，覆盖「关连接
   * + 覆盖库文件」窗口；最外层流程在 rebootstrap 完成之后 release（见
   * backup.ts / cloud-sync.ts 调用路径），含重建窗口的完整互斥。
   */
    async importFromPath(srcPath: string, runParams?: LongTaskRunParams): Promise<Result<DbImportOutcome, AppError>> {
        maintenanceBusy.acquire();
        try {
            // 导入链路运行在换库窗口（连接被替换、runtime 句柄已清），取不到 runtime
            // 契约字段，改经登记表常驻行 maintenance 取（install 换代不清缓存，与原
            // 模块级单例同代同实例，行为不变）。
            return outcomeToImportResult(await CoreServices.get("maintenance").importBackupToPath({ srcPath, deps: desktopImportDeps, ...runParams }));
        } finally {
            maintenanceBusy.release();
        }
    },

    /**
   * 从内存中的备份字节导入数据库（落盘临时文件 → 路径级 cp 替换 → restore），无对话框与 rebootstrap。
   * 调用方须在 `databaseReplaced === true` 时执行 rebootstrap，再记账、最后放互斥令牌。
   *
   * ic-20：busy 为计数/令牌配对——同 {@link DbBackupService.importFromPath}；
   * 落盘临时文件不占互斥（mobile 同款壳口径），互斥只包核心导入事务。
   */
    // nm-style: keep-local — db-backup-busy.test 直引断言字节导入的互斥令牌语义（3 个调用点）；内联会破坏测试锁名。
    async importFromBytes(bytes: Uint8Array, runParams?: LongTaskRunParams): Promise<Result<DbImportOutcome, AppError>> {
        const tmpPath = join(tmpdir(), `nm-db-import-${Date.now()}.nmbackup`);
        try {
            // 内存态先整包落盘：禁止整包 base64 / 跨卷 writeFile 直写库文件——替换动作
            // 统一走核心的路径级 cp（R10 单源），魔数校验（header 模式）随事务进核心。
            await writeFile(tmpPath, bytes);
            maintenanceBusy.acquire();
            try {
                return outcomeToImportResult(await CoreServices.get("maintenance").importBackupToPath({ srcPath: tmpPath, validate: "header", deps: desktopImportDeps, ...runParams }));
            } finally {
                maintenanceBusy.release();
            }
        } finally {
            await unlink(tmpPath).catch(() => undefined);
        }
    },

    /**
   * 只负责「原生保存对话框」：返回目标路径（用户取消返回 `null`）。
   *
   * 单独拆出是取消策略表的硬要求：备份导出的取消 scope **必须在对话框 resolve
   * 之后才创建**（对话框期间的 abort 不承诺生效），300s deadline 也只覆盖 copy 段。
   * Agent 守卫随 R11 进核心 exportBackup 入口（选择器窗口先于守卫）。
   */
    async pickExportPath(parentWindow?: BrowserWindow | null): Promise<Result<string | null, AppError>> {
        const fileName = "nmbackup.db";
        const win = parentWindow ?? undefined;

        const dialogOptions: Electron.SaveDialogOptions = { defaultPath: fileName, filters: [{ name: "Novel Master Backup", extensions: ["db", "nmbackup"] }] };
        const result = win ? await dialog.showSaveDialog(win, dialogOptions) : await dialog.showSaveDialog(dialogOptions);
        if (result.canceled || result.filePath == null) {
            return Result.ok(null);
        }
        return Result.ok(result.filePath);
    },

    // nm-style: keep-local — db-backup-export-dialog.test 直引断言导出对话框编排（3 个调用点）；内联会破坏测试锁名。
    async exportWithDialog(runtime: DesktopNovelMasterRuntime, parentWindow?: BrowserWindow | null): Promise<Result<"saved" | "cancelled", AppError>> {
        const picked = await DbBackupService.pickExportPath(parentWindow);
        if (!picked.ok) return Result.err(picked.error);
        if (picked.value == null) return Result.ok("cancelled");

        const exported = await DbBackupService.exportToPath(runtime, picked.value);
        if (exported.kind === "failed") return Result.err(exported.error);
        return Result.ok(exported.kind === "completed" ? "saved" : "cancelled");
    },

    async importWithDialog(parentWindow?: BrowserWindow | null, runParams?: LongTaskRunParams): Promise<Result<"imported" | "cancelled", AppError>> {
        const win = parentWindow ?? undefined;
        const dialogOptions: Electron.OpenDialogOptions = { filters: [{ name: "Novel Master Backup", extensions: ["nmbackup", "db"] }], properties: ["openFile"] };
        const result = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions);
        if (result.canceled || result.filePaths.length === 0) {
            return Result.ok("cancelled");
        }

        const pickedPath = result.filePaths[0]!;
        // 走路径级导入：整包 readFile 会把 200MB 级备份拉进 Node 堆，
        // 且与 mobile（pick 到本地路径 → FromPath）的形态不一致。
        // 返回类型不变（Result："imported" | "cancelled"），调用方 handlers/backup.ts 同步适配。
        const imported = await DbBackupService.importFromPath(pickedPath, runParams);
        if (!imported.ok) return Result.err(imported.error);
        return Result.ok("imported");
    },
} as const;
