/**
 * VFS IPC handlers — read/write/mkdir/delete/rename over the single unified tree.
 *
 * @module ipc/handlers/vfs
 */
import type {
    IpcResult,
    VfsBatchClearStagingRequest,
    VfsBatchExportStageRequest,
    VfsBatchExportStageResult,
    VfsBatchIngestFromPathsRequest,
    VfsBatchIngestFromPathsResult,
    VfsDeleteRequest,
    VfsMkdirRequest,
    VfsMoveBatchRequest,
    VfsMoveBatchResponse,
    VfsReadRequest,
    VfsReadResultDto,
    VfsRenameRequest,
    VfsWriteRequest,
    VfsCharacterCardImportRequest,
    VfsCharacterCardImportResult,
    VfsFileExportRequest,
    VfsFileExportResult,
    VfsFilePickResult,
    VfsZipExportResult,
    VfsZipImportResult,
    VfsZipPickResult,
    VfsZipBytesImportRequest,
    VfsZipRequest,
} from "../../../../shared/ipc-types.js";
import { AppError, AppErrorOps, LogFactory, Path, Result } from "@novel-master/core/common";
import { assert } from "@novel-master/core/common";
import type { VfsImportFileEntry } from "@novel-master/core/service/vfs";
import { VfsRoots } from "@novel-master/core/model/vfs";
import type { VfsBatchMoveOutcome } from "@novel-master/core/model/vfs";
import { BrowserWindow, dialog } from "electron";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../../runtime/desktop-runtime-singleton.js";
import { UserVfsTurnExecuteService } from "../../services/user-vfs-turn-execute.service.js";
import { VfsBatchService } from "../../services/vfs-batch.service.js";
import { VfsCharacterCardService } from "../../services/vfs-character-card.service.js";
import { WorkspaceMutatedForwarder } from "../forward-workspace-mutated.js";
import { FormatIpcError } from "../format-ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import { CoreServices } from "@novel-master/core/registry";

/** VFS 带依赖零件（保存基线 / entry 操作，登记表常驻行 vfsService，即文件树服务）。 */
const VfsService = CoreServices.get("vfsService");

const log = LogFactory.create("desktop.ipc.vfs-import");

/** 根目录 / 项目根导出的备用名：项目名查不到或导出根无末段时使用（原 vfs-zip.service 内联携带）。 */
const WORKSPACE_FALLBACK_ZIP_NAME = "workspace.zip";

/**
 * changedDirs 推导：输入都是刚被 core 接受的路径，dirname 的 Err 属编程错误，
 * 走断言通道。算法单源在 core 的 `Path.dirname`，这里只做边界解包。
 */
function dirnameOf(path: string): string {
    const dir = Path.dirname(path);
    assert(dir.ok, `[invariant] dirname failed for ${path}`);
    return dir.value;
}

function focusedWindow(): BrowserWindow | undefined {
    return BrowserWindow.getFocusedWindow() ?? undefined;
}

/**
   * 弹框选 zip 并读字节（zip 导入首段 + 技能新建预检用）；用户取消返回 `Result.ok(null)`。
   * pick 不再做归档魔数预检：导入链的完整性校验由核心 `importZip` 承载，
   * 技能预检由 skills 域解析链承载——与 mobile pick 同款定案。
   */
async function pickZipBytesWithDialog(parentWindow?: BrowserWindow | null): Promise<Result<Uint8Array | null, AppError>> {
    const win = parentWindow ?? undefined;
    const openDialogOptions: Electron.OpenDialogOptions = { filters: [{ name: "ZIP Archive", extensions: ["zip"] }], properties: ["openFile"] };
    const result = win ? await dialog.showOpenDialog(win, openDialogOptions) : await dialog.showOpenDialog(openDialogOptions);
    if (result.canceled || result.filePaths.length === 0) {
        return Result.ok(null);
    }
    return Result.ok(new Uint8Array(await readFile(result.filePaths[0]!)));
}

/** VFS 变更成功后通知 renderer 刷新 Explorer（消费方 ①）：载荷为受影响目录集合。 */
function pushWorkspaceMutated(changedDirs: readonly string[]): void {
    WorkspaceMutatedForwarder.notify({ changedDirs });
}

/**
 * 覆盖确认框：核心导入返回 needs-confirm 时弹出，说明目标目录下已有的文件会被覆盖或删除。
 * 用户选「继续导入」返回 true，取消返回 false。
 */
async function confirmImportOverwrite(parentWindow: BrowserWindow | undefined, conflicts: readonly string[]): Promise<boolean> {
    const messageBoxOptions = {
        type: "warning" as const,
        title: "确认覆盖导入",
        message: "目标目录下已有 " + conflicts.length + " 个文件，继续导入会覆盖或删除这些文件。是否继续？",
        detail: conflicts.slice(0, 10).join("\n"),
        buttons: ["继续导入", "取消"],
        defaultId: 0,
        cancelId: 1,
    };
    const shown = parentWindow ? await dialog.showMessageBox(parentWindow, messageBoxOptions) : await dialog.showMessageBox(messageBoxOptions);
    return shown.response === 0;
}

/** 导入成功后的收尾：目标目录落在会话工作区子树下时清该会话的提示词缓存，清理失败只记日志。 */
async function clearPromptCachesIfInSessionWorkplace(rt: DesktopNovelMasterRuntime, targetPath: string): Promise<void> {
    const session = VfsRoots.sessionContextOfPath(targetPath);
    if (session != null && Path.hasPrefix(targetPath, VfsRoots.sessionWorkplace(session.projectId, session.sessionId))) {
        const cleared = await rt.userVfsTurn.clearPromptCaches(session.sessionId);
        if (!cleared.ok) {
            log.warn("clear prompt caches after import failed", { targetPath, code: cleared.error.code });
        }
    }
}

/**
 * zip 整树导入：核心报 needs-confirm 时弹覆盖确认框，确认后带 overwriteConfirmed 重调，取消则静默结束；
 * 成功后清目标会话的提示词缓存。
 */
async function importZipWithOverwriteConfirm(rt: DesktopNovelMasterRuntime, bytes: Uint8Array, targetPath: string): Promise<Result<"imported" | "cancelled", AppError>> {
    const imported = await rt.vfsIo().importZip({ bytes, targetPath });
    if (!imported.ok) {
        return Result.err(imported.error);
    }
    if (imported.value.status === "needs-confirm") {
        const confirmed = await confirmImportOverwrite(focusedWindow(), imported.value.conflicts);
        if (!confirmed) {
            return Result.ok("cancelled");
        }
        const retried = await rt.vfsIo().importZip({ bytes, targetPath, overwriteConfirmed: true });
        if (!retried.ok) {
            return Result.err(retried.error);
        }
    }
    await clearPromptCachesIfInSessionWorkplace(rt, targetPath);
    return Result.ok("imported");
}

type IngestOptions = {
    targetDir: string;
    hostPaths: readonly string[];
    overwriteConfirmed: boolean;
};

/**
   * 单棵目录树递归展开进 entries：只 push 不重绑，数组引用传参即保共享；空目录显式记 directory。
   *
   * nm-style: keep-local — 递归函数（自引用即「唯一调用点」的计数假象），不可内联。
   */
async function walkDir(entries: VfsImportFileEntry[], absDir: string, relativePrefix: string): Promise<void> {
    const children = await readdir(absDir, { withFileTypes: true });
    if (children.length === 0) {
        entries.push({ relativePath: relativePrefix, kind: "directory" });
        return;
    }
    let hasFileOrNonEmpty = false;
    for (const child of children) {
        const childAbs = join(absDir, child.name);
        const childRel = relativePrefix ? `${relativePrefix}/${child.name}` : child.name;
        if (child.isDirectory()) {
            await walkDir(entries, childAbs, childRel);
            hasFileOrNonEmpty = true;
        } else if (child.isFile()) {
            const bytes = new Uint8Array(await readFile(childAbs));
            entries.push({ relativePath: childRel, kind: "file", bytes });
            hasFileOrNonEmpty = true;
        }
    }
    if (!hasFileOrNonEmpty) {
        entries.push({ relativePath: relativePrefix, kind: "directory" });
    }
}

/**
   * 批量摄取完整一跳：本机路径树展开（顶层文件→basename、顶层目录→以目录名为根保留相对结构）→ core importFiles（两段式 needs_confirm 协议）。
   *
   * nm-style: keep-local — 独立 IO 管线（宿主目录展开 → importFiles），
   * 内联进 handler 会把两段式协议编排与 IPC 边界耦成一段。
   */
async function ingestBatch(rt: DesktopNovelMasterRuntime, options: IngestOptions): Promise<Result<VfsBatchIngestFromPathsResult, AppError>> {
    const targetDir = options.targetDir;
    if (options.hostPaths.length === 0) {
        return Result.ok({
            status: "applied",
            report: { written: [], skipped: [], failed: [] },
            skippedBinary: [],
        });
    }

    const entries: VfsImportFileEntry[] = [];
    for (const hostPath of options.hostPaths) {
        const info = await stat(hostPath);
        const topName = basename(hostPath);
        if (info.isDirectory()) {
            await walkDir(entries, hostPath, topName);
        } else if (info.isFile()) {
            const bytes = new Uint8Array(await readFile(hostPath));
            entries.push({ relativePath: topName, kind: "file", bytes });
        }
    }

    const imported = await rt.vfsIo().importFiles({ targetDir, entries, overwriteConfirmed: options.overwriteConfirmed });
    if (!imported.ok) {
        return Result.err(imported.error);
    }
    const outcome = imported.value;

    if (outcome.kind === "needs-confirm") {
        return Result.ok({
            status: "needs_confirm",
            conflicts: outcome.conflicts.map((logicalPath) => ({ logicalPath, reason: "exists" as const })),
            skippedBinary: [],
        });
    }

    return Result.ok({
        status: "applied",
        report: { written: outcome.written, skipped: [], failed: [] },
        skippedBinary: outcome.skippedBinary,
    });
}


export const Vfs = {
    async read(req: VfsReadRequest): Promise<IpcResult<VfsReadResultDto>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const result = await built.value.vfs().read(req.path);
            if (!result.ok) return IpcResults.err(FormatIpcError.format(result.error));
            return {
                ok: true,
                data: {
                    content: result.value.content,
                    version: result.value.version,
                    mtimeMs: result.value.mtimeMs,
                },
            };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async write(req: VfsWriteRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const vfs = rt.vfs();

            // 统一 tool turn 旗标经核心服务成员读（§一表 31：旗标单例只经该服务触达）。
            const session = rt.userVfsTurn.isUnifiedToolTurnEnabled() ? VfsRoots.sessionContextOfPath(req.path) : null;
            if (session != null) {
                const exec = await rt.userVfsTurn.save(session.sessionId, { path: req.path, fileContentAtSave: req.content });
                if (exec != null && !exec.ok) return IpcResults.err(FormatIpcError.format(exec.error));
                pushWorkspaceMutated([dirnameOf(req.path)]);
                return { ok: true, data: undefined };
            }

            const written = await vfs.write(req.path, req.content);
            if (written.ok) {
                pushWorkspaceMutated([dirnameOf(req.path)]);
                return { ok: true, data: undefined };
            }
            return IpcResults.err(FormatIpcError.format(written.error));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async mkdir(req: VfsMkdirRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;

            // 统一 tool turn 旗标经核心服务成员读（§一表 31：旗标单例只经该服务触达）。
            const session = rt.userVfsTurn.isUnifiedToolTurnEnabled() ? VfsRoots.sessionContextOfPath(req.path) : null;
            if (session != null) {
                const exec = await UserVfsTurnExecuteService.executeSessionOp(session.sessionId, () => rt.userVfsTurn.mkdir(session.sessionId, req.path));
                if (!exec.ok) return IpcResults.err(FormatIpcError.format(exec.error));
                pushWorkspaceMutated([dirnameOf(req.path)]);
                return { ok: true, data: undefined };
            }

            const created = await rt.vfs().mkdir(req.path);
            if (created.ok) {
                pushWorkspaceMutated([dirnameOf(req.path)]);
                return { ok: true, data: undefined };
            }
            return IpcResults.err(FormatIpcError.format(created.error));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async remove(req: VfsDeleteRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const recursive = req.recursive ?? true;

            // 统一 tool turn 旗标经核心服务成员读（§一表 31：旗标单例只经该服务触达）。
            const session = rt.userVfsTurn.isUnifiedToolTurnEnabled() ? VfsRoots.sessionContextOfPath(req.path) : null;
            if (session != null) {
                const exec = await rt.userVfsTurn.delete(session.sessionId, req.path, recursive);
                if (!exec.ok) return IpcResults.err(FormatIpcError.format(exec.error));
            } else {
                const removed = await VfsService.rm(req.path, { recursive });
                if (!removed.ok) return IpcResults.err(FormatIpcError.format(removed.error));
            }

            pushWorkspaceMutated([dirnameOf(req.path)]);
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async rename(req: VfsRenameRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const session = rt.userVfsTurn.isUnifiedToolTurnEnabled() ? VfsRoots.sessionContextOfPath(req.oldPath) : null;
            let moved: Result<void, AppError>;
            if (session != null) {
                const exec = await UserVfsTurnExecuteService.executeSessionOp(session.sessionId, () => rt.userVfsTurn.rename(session.sessionId, req.oldPath, req.newPath));
                if (exec.ok) {
                    moved = Result.ok(undefined);
                } else {
                    // executeSessionOp 的错误侧是 unknown（user-vfs-turn port 异构形态），归一为 AppError：原样透传，其余包 INFRA_UNEXPECTED_ERROR。
                    moved = Result.err(AppErrorOps.is(exec.error) ? exec.error : new AppError("INFRA_UNEXPECTED_ERROR", { detail: exec.error instanceof Error ? exec.error.message : String(exec.error) }, { cause: exec.error }));
                }
            } else {
                moved = await rt.vfs().mv(req.oldPath, req.newPath);
            }
            if (!moved.ok) return IpcResults.err(FormatIpcError.format(moved.error));
            pushWorkspaceMutated([dirnameOf(req.oldPath), dirnameOf(req.newPath)]);
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** 批量移动：会话上下文走会话通道一次调用（这一轮记进会话），否则走文件树批量重载；目标已存在或源不存在算跳过，其余错误整批返回。 */
    async moveBatch(req: VfsMoveBatchRequest): Promise<IpcResult<VfsMoveBatchResponse>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;

            // 统一 tool turn 旗标经核心服务成员读（§一表 31：旗标单例只经该服务触达）。
            const session = rt.userVfsTurn.isUnifiedToolTurnEnabled() ? VfsRoots.sessionContextOfPath(req.targetDir) : null;
            let moveOutcome: VfsBatchMoveOutcome;
            if (session != null) {
                const exec = await rt.userVfsTurn.moveBatch(session.sessionId, req.sourcePaths, req.targetDir);
                if (!exec.ok) return IpcResults.err(FormatIpcError.format(exec.error));
                moveOutcome = { moved: exec.batchMove?.moved ?? 0, skipped: exec.batchMove?.skipped ?? 0, movedPaths: exec.batchMove?.movedPaths ?? [] };
            } else {
                const batch = await rt.vfs().mv(req.sourcePaths, req.targetDir);
                if (!batch.ok) return IpcResults.err(FormatIpcError.format(batch.error));
                moveOutcome = batch.value;
            }
            if (moveOutcome.moved > 0) {
                const changedDirs = new Set<string>([req.targetDir]);
                for (const sourcePath of moveOutcome.movedPaths) {
                    const sourceParent = Path.dirname(sourcePath);
                    if (sourceParent.ok) {
                        changedDirs.add(sourceParent.value);
                    }
                }
                pushWorkspaceMutated([...changedDirs]);
            }
            return { ok: true, data: { moved: moveOutcome.moved, skipped: moveOutcome.skipped } };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async exportZip(req: VfsZipRequest): Promise<IpcResult<VfsZipExportResult>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            // 导出 VFS 子树为 ZIP（目录归一 → zip 导出 → 命名链：精确项目根取项目名
            // > 子目录末段 > 备用名）；覆盖名（req.fileName）仅作保存框默认值，用户可改。
            const trimmedDirectory = req.directoryPath.trim();
            const normalizedDirectory = Path.normalize(trimmedDirectory === "" ? "/" : trimmedDirectory);
            const directoryPath = normalizedDirectory.ok ? normalizedDirectory.value : req.directoryPath;
            const exported = await rt.vfsIo().exportZip({ baseDirectory: directoryPath, paths: [directoryPath] });
            if (!exported.ok) {
                return IpcResults.err(FormatIpcError.format(exported.error));
            }
            let zipName = WORKSPACE_FALLBACK_ZIP_NAME;
            const projectId = VfsRoots.projectIdOfPath(directoryPath);
            if (projectId != null && directoryPath === VfsRoots.projectRoot(projectId)) {
                const foundProject = await rt.projects.getById(projectId);
                if (foundProject.ok) {
                    zipName = `${foundProject.value.name}.zip`;
                }
            } else {
                const base = Path.basename(directoryPath);
                if (base !== "/") {
                    zipName = `${base}.zip`;
                }
            }
            const defaultPath = req.fileName ?? zipName;

            const win = focusedWindow();
            const saveDialogOptions: Electron.SaveDialogOptions = {
                defaultPath,
                filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
            };
            const saved = win ? await dialog.showSaveDialog(win, saveDialogOptions) : await dialog.showSaveDialog(saveDialogOptions);
            if (saved.canceled || saved.filePath == null) {
                return IpcResults.ok("cancelled");
            }
            await writeFile(saved.filePath, exported.value);
            return IpcResults.ok("saved");
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async importZip(req: VfsZipRequest): Promise<IpcResult<VfsZipImportResult>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            // 弹框选 zip → 字节直写导入；归档完整性与解析由核心 importZip 统一校验，
            // 目标目录已有文件时由核心报 needs-confirm，这里弹覆盖确认框。
            const picked = await pickZipBytesWithDialog(focusedWindow());
            if (!picked.ok) return { ok: false, error: FormatIpcError.format(picked.error) };
            if (picked.value == null) {
                return { ok: true, data: "cancelled" };
            }
            const imported = await importZipWithOverwriteConfirm(rt, picked.value, req.directoryPath);
            if (!imported.ok) {
                return IpcResults.err(FormatIpcError.format(imported.error));
            }
            if (imported.value === "cancelled") {
                return { ok: true, data: "cancelled" };
            }
            return { ok: true, data: "imported" };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** 弹框选 zip 读字节：技能新建弹窗预检用，预检（previewSkillZip）在 Renderer。 */
    async pickZip(): Promise<IpcResult<VfsZipPickResult>> {
        try {
            const picked = await pickZipBytesWithDialog(focusedWindow());
            if (!picked.ok) return { ok: false, error: FormatIpcError.format(picked.error) };
            return { ok: true, data: picked.value };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** 字节直写导入（不弹框）：新建弹窗创建时整包落入技能目录。 */
    async importZipBytes(req: VfsZipBytesImportRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const imported = await importZipWithOverwriteConfirm(rt, req.bytes, req.directoryPath);
            if (!imported.ok) {
                return IpcResults.err(FormatIpcError.format(imported.error));
            }
            if (imported.value === "cancelled") {
                return { ok: true, data: undefined };
            }
            pushWorkspaceMutated([req.directoryPath]);
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async characterCardImport(req: VfsCharacterCardImportRequest): Promise<IpcResult<VfsCharacterCardImportResult>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            // 选文件在服务里；核心报 needs-confirm 时在这里弹覆盖确认框，确认后带 overwriteConfirmed 重调。
            const imported = await VfsCharacterCardService.importWithDialog(rt, { directoryPath: req.directoryPath }, focusedWindow());
            if (!imported.ok) return IpcResults.err(FormatIpcError.format(imported.error));
            if (imported.value === "cancelled") {
                return { ok: true, data: "cancelled" };
            }
            const progress = imported.value;
            if (progress.status === "needs-confirm") {
                const confirmed = await confirmImportOverwrite(focusedWindow(), progress.conflicts);
                if (!confirmed) {
                    return { ok: true, data: "cancelled" };
                }
                const retried = await rt.vfsIo().importCharacterCard({ bytes: progress.bytes, targetPath: req.directoryPath, overwriteConfirmed: true });
                if (!retried.ok) {
                    return IpcResults.err(FormatIpcError.format(retried.error));
                }
            }
            await clearPromptCachesIfInSessionWorkplace(rt, req.directoryPath);
            return { ok: true, data: "imported" };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
   * 弹框选单个本机文件，只回路径：菜单侧单文件导入的入口。
   *
   * 与 {@link Vfs.pickZip} 同为 noArg，但**不读字节**——真正的导入走既有
   * `VFS_BATCH_INGEST_FROM_PATHS`（两段式 + needs_confirm 协议）。这里不做 scope
   * 解析也无写库动作，故不推 workspaceMutated。
   */
    async filePick(): Promise<IpcResult<VfsFilePickResult>> {
        try {
            // 原 pickHostFileWithDialog 内联：弹框选单个本机文件，只回路径。⚠️ 刻意不传
            // filters——VFS 内容既不限扩展名也不限格式，白名单只会把无扩展名文件挡在门外；
            // 非 UTF-8 的把关在 core 的 importFiles（skippedBinary）。取消/未选返回 null。
            const win = focusedWindow();
            const dialogOpts = { properties: ["openFile" as const] };
            const picked = win ? await dialog.showOpenDialog(win, dialogOpts) : await dialog.showOpenDialog(dialogOpts);
            const path = picked.canceled || picked.filePaths.length === 0 ? null : picked.filePaths[0] ?? null;
            return { ok: true, data: path };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** 单文件另存导出：无库变更，故不推 workspaceMutated。 */
    async fileExport(req: VfsFileExportRequest): Promise<IpcResult<VfsFileExportResult>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            // 原 exportVfsFileWithDialog 内联：单文件「另存为」导出（exportFiles 单条目 → 校验恰好
            // 一条 → 保存框 → utf8 写盘）。⚠️ files.length === 1 是安全闸：exportFiles 收到
            // 目录会递归整棵子树且不报错，多文件目录只取 files[0] 会静默降级成「导出目录里的
            // 某个文件」；不变量靠调用方保证只传文件行路径（目录行走 ZIP 分支）。
            const exported = await rt.vfsIo().exportFiles({ paths: [req.logicalPath] });
            if (!exported.ok) return IpcResults.err(FormatIpcError.format(exported.error));
            const files = exported.value.files;
            if (files.length === 1) {
                const file = files[0]!;
                // 逻辑路径 → 末段文件名（`/a/b.md` → `b.md`；根/空路径报错）。与 VfsZipPath
                // .baseNameFromPath 同款语义，取名单源在 core 的 Path.basename；几行边界
                // 判空留在调用处，测试锁住行为。
                const trimmedExportPath = req.logicalPath.replace(/\/+$/, "");
                const base = trimmedExportPath === "" ? null : Path.basename(trimmedExportPath);
                if (base == null || base === "/") {
                    return IpcResults.err(FormatIpcError.format(new AppError("CLI_INVALID_ARGUMENT", { detail: `无法解析导出文件名：${req.logicalPath}` })));
                }

                const win = focusedWindow();
                const saved = win ? await dialog.showSaveDialog(win, { defaultPath: base }) : await dialog.showSaveDialog({ defaultPath: base });
                if (saved.canceled || saved.filePath == null) {
                    return IpcResults.ok("cancelled");
                }
                await writeFile(saved.filePath, file.content, "utf8");
                return IpcResults.ok("saved");
            }
            return IpcResults.err(FormatIpcError.format(new AppError("CLI_INVALID_ARGUMENT", { detail: `只能导出单个文件（收到 ${files.length} 个条目）：${req.logicalPath}` })));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async batchIngestFromPaths(req: VfsBatchIngestFromPathsRequest): Promise<IpcResult<VfsBatchIngestFromPathsResult>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const ingestOptions = {
                targetDir: req.targetDir,
                hostPaths: req.hostPaths,
                overwriteConfirmed: req.overwriteConfirmed === true,
            };
            const ingested = await ingestBatch(rt, ingestOptions);
            // 批量导入的已知失败沿 Result 到达，就地转码（错误通道迁移四期）。
            if (!ingested.ok) return IpcResults.err(FormatIpcError.format(ingested.error));
            const outcome = ingested.value;
            if (outcome.status === "applied") {
                // 涉及目录去重集合：targetDir 自身 + 全部写入路径的父目录。
                const dirs = new Set<string>([req.targetDir]);
                for (const written of outcome.report.written) {
                    dirs.add(dirnameOf(written));
                }
                pushWorkspaceMutated([...dirs]);
                await clearPromptCachesIfInSessionWorkplace(rt, req.targetDir);
            }
            return { ok: true, data: outcome };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async batchExportStage(req: VfsBatchExportStageRequest): Promise<IpcResult<VfsBatchExportStageResult>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            return IpcResults.from(await VfsBatchService.stage(rt, req.logicalPaths));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async batchClearStaging(req: VfsBatchClearStagingRequest): Promise<IpcResult<void>> {
        try {
            const cleared = await VfsBatchService.clearStaging(req.stagingRoot);
            if (!cleared.ok) return { ok: false, error: FormatIpcError.format(cleared.error) };
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;
