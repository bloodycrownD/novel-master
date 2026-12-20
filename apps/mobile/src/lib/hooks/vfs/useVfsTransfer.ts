/**
 * 文件浏览器的导入导出子 hook：进行中状态（transfer 任务 + 横幅）与一把 in-flight
 * 守卫（begin/end）覆盖全部传输写入口——导入（标签行菜单 / 行菜单 / 会话工作区）、
 * 导出、模板拉取/推送（经壳把 begin/end 传给 useVfsTemplateSync）。
 *
 * 导入流程：选文件 → 调核心 → 核心回「需要确认」时弹覆盖确认框（zip / 角色卡整棵替换
 * 目标目录；单文件同名冲突）→ 确认后带 overwriteConfirmed 重调；界面确认弹窗、进度横幅与提示保持原样。
 *
 * 进行中允许返回上级、切标签、退出页面：任务继续，完成 toast 由全局 ToastHost 兜底。
 * 只在编排壳 useVfsFileManager 内调用。
 */
import {useCallback, useRef, useState} from 'react';
import {AppError, LogFactory, Path} from '@novel-master/core/common';
import {VfsRoots} from '@novel-master/core/model/vfs';
import type {VfsImportFileEntry} from '@novel-master/core/model/vfs';
import {ToastMessage} from '@/lib/errors/toast-message';
import type {ToastOptions} from '@/ui/toast/toast-context';
import {coreT} from '@/lib/utils/i18n/core';
import {VfsImportCopy} from '@/lib/logic/vfs/vfs-import-copy';
import {Container} from '@/lib/container';
import {type VfsConfirmRequest, type VfsTransferTask} from '@/lib/model/vfs/vfs-file-manager';

/** 导入形式：与导入子菜单 key 对齐（zip / 角色卡 / 单文件）。 */
type VfsImportFormat = 'zip' | 'file' | 'character-card';

/** 根目录导出的备用名（`/` 导出全树，无项目归属可解析）。 */
const WORKSPACE_FALLBACK_ZIP_NAME = 'workspace.zip';
const log = LogFactory.create('vfs.transfer');

/** 单目录导出 ZIP 的默认名：精确项目根取项目名，否则取目录末段，再兜底 workspace.zip。 */
async function resolveDirectoryZipName(directoryPath: string): Promise<string> {
    const projectId = VfsRoots.projectIdOfPath(directoryPath);
    if (projectId != null && directoryPath === VfsRoots.projectRoot(projectId)) {
        const project = await Container.get('projectService').getById(projectId);
        const projectName = project.ok ? project.value.name : null;
        return projectName != null ? `${projectName}.zip` : WORKSPACE_FALLBACK_ZIP_NAME;
    }
    const base = Path.basename(directoryPath);
    return base !== '/' && base !== '' ? `${base}.zip` : WORKSPACE_FALLBACK_ZIP_NAME;
}

/** 多选导出 ZIP 的默认名：按当前目录末段起名，根目录兜底 workspace.zip。 */
function batchZipName(targetPath: string): string {
    const base = Path.basename(targetPath);
    return base !== '/' && base !== '' ? `${base}.zip` : WORKSPACE_FALLBACK_ZIP_NAME;
}

/** {@link useVfsTransfer} 的参数。 */
export type UseVfsTransferParams = {
    readonly reloadVfsListOnly: () => Promise<void>;
    readonly showToast: (message: string, options?: ToastOptions) => void;
    /** 确认请求入队（编排壳持有 confirm 状态）：导入覆盖确认走这里弹 ConfirmDialog。 */
    readonly askConfirm: (request: VfsConfirmRequest) => void;
};

/** 导入导出链路、导入形式 sheet 的开关状态与进行中任务。 */
export type VfsTransfer = {
    /** 导入形式 sheet 的目标目录；null = sheet 关闭。 */
    readonly importSheetTarget: string | null;
    readonly openImportSheet: (target: string) => void;
    readonly closeImportSheet: () => void;
    readonly runImportForm: (form: string) => void;
    /** batchPaths 非空时按选中项集合打 zip（多选导出），否则按 kind 单路径导出。 */
    readonly runExport: (kind: 'zip' | 'file', targetPath: string, batchPaths?: readonly string[]) => void;
    /** 进行中的传输任务；null = 空闲。横幅显示与 toolbar.busy 同源。 */
    readonly task: VfsTransferTask | null;
    /** 全部传输写入口共用的互斥：占用成功返回 true，已有任务在跑返回 false。 */
    readonly begin: (kind: VfsTransferTask) => boolean;
    /** 结束当前任务（成功 / 失败 / 用户取消统一收口）。 */
    readonly end: () => void;
};

// nm-style: keep-public — spec D 节的子 hook 拆分：importSheetTarget/task 状态与 inFlight 互斥 ref 各自成状态边界（连点拦截依赖 ref 不走 state），壳内单点调用是编排壳既定形态；内联回壳会合并 useCallback 依赖图、扩大重挂语义（T-M11）敏感面
export function useVfsTransfer(p: UseVfsTransferParams): VfsTransfer {
    const {reloadVfsListOnly, showToast, askConfirm} = p;
    /**
   * 导入形式选择 sheet 的目标目录；null = sheet 关闭。
   * 记的是「目标路径」而不是来源标记：行菜单来源取 menuPath，more 菜单来源取
   * currentPath，两条分派都在开 sheet 前把目标写进来。
   */
    const [importSheetTarget, setImportSheetTarget] = useState<string | null>(null);
    // 互斥用 ref 不用 state：同一事件循环内的连点必须全部拦下，setState 读不到本帧写入。
    const inFlightRef = useRef(false);
    const [task, setTask] = useState<VfsTransferTask | null>(null);

    const begin = useCallback((kind: VfsTransferTask): boolean => {
        if (inFlightRef.current) {
            return false;
        }
        inFlightRef.current = true;
        setTask(kind);
        return true;
    }, []);

    const end = useCallback(() => {
        inFlightRef.current = false;
        setTask(null);
    }, []);

    const closeImportSheet = useCallback(() => {
        setImportSheetTarget(null);
    }, []);

    /** 导入成功 toast：三种格式文案独立（spec D9）；单文件的跳过数来自 core 计数。 */
    const importSuccessCopy = useCallback((format: VfsImportFormat, skipped: number): string => {
        if (format === 'zip') {
            return coreT({key: "ui.vfs.zip_import_done"});
        }
        if (format === 'character-card') {
            return coreT({key: "ui.vfs.card_import_done"});
        }
        return VfsImportCopy.singleFileImportToast(skipped);
    }, []);

    /** 确认文案按格式分派：zip / 角色卡整棵替换目标目录（同一条覆盖确认文案），单文件按同名冲突数。 */
    const importConfirmCopy = useCallback((format: VfsImportFormat, targetPath: string, conflicts: readonly string[]): {title: string, copy: string} => {
        if (format === 'zip' || format === 'character-card') {
            const title = format === 'zip' ? coreT({key: "ui.vfs.import_zip_title"}) : coreT({key: "ui.vfs.import_card_title"});
            return {title, copy: VfsImportCopy.zipImportConfirmCopy(targetPath)};
        }
        return {title: coreT({key: "ui.vfs.import_single_title"}), copy: VfsImportCopy.singleFileImportConfirmCopy(conflicts.length)};
    }, []);

    /** 导入失败的统一提示。 */
    const showImportFailed = useCallback((err: unknown) => {
        showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), err), {kind: 'error'});
    }, [showToast]);

    /** 弹覆盖确认框 → 用户确认后执行 onConfirm；取消只收尾不写入。 */
    const confirmImport = useCallback((format: VfsImportFormat, targetPath: string, conflicts: readonly string[], onConfirm: () => void) => {
        const {title, copy} = importConfirmCopy(format, targetPath, conflicts);
        askConfirm({
            title,
            message: copy,
            confirmLabel: coreT({key: "ui.common.import"}),
            danger: true,
            onConfirm,
            onCancel: end,
        });
    }, [askConfirm, end, importConfirmCopy]);

    /**
     * 整树导入（zip / 角色卡）：调核心 importZip / importCharacterCard → 需要确认就弹覆盖确认框（确认后带
     * overwriteConfirmed:true 重调）→ 已执行则清会话提示词缓存（目标在会话工作区子树下才清，失败只记日志）
     * → 刷新 + toast；失败 toast、end() 收尾。
     */
    const runTreeImport = useCallback(async (format: 'zip' | 'character-card', targetPath: string, bytes: Uint8Array, overwriteConfirmed: boolean) => {
        try {
            const io = Container.get('vfsIoService');
            const request = {bytes, targetPath, overwriteConfirmed};
            const imported = format === 'zip' ? await io.importZip(request) : await io.importCharacterCard(request);
            if (!imported.ok) {
                showImportFailed(imported.error);
                return;
            }
            if (imported.value.status === 'needs-confirm') {
                // 确认后核心不再回 needs-confirm；防御性收尾，不重复弹框。
                if (!overwriteConfirmed) {
                    confirmImport(format, targetPath, imported.value.conflicts, () => {
                        void runTreeImport(format, targetPath, bytes, true);
                    });
                }
                return;
            }
            const session = VfsRoots.sessionContextOfPath(targetPath);
            if (session != null) {
                const cleared = await Container.get('sessionCacheService').clearPromptCaches(session.sessionId);
                if (!cleared.ok) {
                    log.warn('clear session prompt caches after import failed', {targetPath, error: cleared.error});
                }
            }
            await reloadVfsListOnly();
            showToast(importSuccessCopy(format, 0), {kind: 'success'});
        } catch (err) {
            showImportFailed(err);
        } finally {
            end();
        }
    }, [confirmImport, end, importSuccessCopy, reloadVfsListOnly, showImportFailed, showToast]);

    /** 单文件确认后的写入：带 overwriteConfirmed:true 调 importFiles → 刷新 + toast；失败 toast、end() 收尾。 */
    const applyConfirmedFileImport = useCallback(async (targetPath: string, bytes: Uint8Array, fileName: string) => {
        try {
            const entries: VfsImportFileEntry[] = [{relativePath: fileName, kind: 'file', bytes}];
            const applied = await Container.get('vfsIoService').importFiles({targetDir: targetPath, entries, overwriteConfirmed: true});
            if (!applied.ok) {
                showImportFailed(applied.error);
                return;
            }
            // 确认协议下二次调用不再回 needs-confirm；防御性收尾，不假成功。
            if (applied.value.kind !== 'done') {
                return;
            }
            await reloadVfsListOnly();
            showToast(importSuccessCopy('file', applied.value.skippedBinary.length), {kind: 'success'});
        } catch (err) {
            showImportFailed(err);
        } finally {
            end();
        }
    }, [end, importSuccessCopy, reloadVfsListOnly, showImportFailed, showToast]);

    /** 导入主体：先选文件 → zip / 角色卡调核心，按结果分派确认或收尾；单文件首调 importFiles 探测冲突后分派。 */
    const runImport = useCallback(async (format: VfsImportFormat, targetPath: string) => {
        try {
            const pickKind = format === 'character-card' ? 'characterCard' : format;
            const picked = await Container.get('vfsIoDocumentManager').pickImportBytes(pickKind);
            if (!picked.ok) {
                showImportFailed(picked.error);
                end();
                return;
            }
            // picker 取消静默返回，不弹任何提示。
            if (picked.value.kind === 'cancelled') {
                end();
                return;
            }
            const {bytes, fileName} = picked.value.value;
            const rawTarget = targetPath.trim() === '' ? '/' : targetPath.trim();
            const normalized = Path.normalize(rawTarget);
            if (!normalized.ok) {
                showImportFailed(normalized.error);
                end();
                return;
            }
            const targetDir = normalized.value;
            if (format !== 'file') {
                await runTreeImport(format, targetDir, bytes, false);
                return;
            }
            const entries: VfsImportFileEntry[] = [{relativePath: fileName, kind: 'file', bytes}];
            const first = await Container.get('vfsIoService').importFiles({targetDir, entries, overwriteConfirmed: false});
            if (!first.ok) {
                showImportFailed(first.error);
                end();
                return;
            }
            if (first.value.kind === 'needs-confirm') {
                confirmImport(format, targetDir, first.value.conflicts, () => {
                    void applyConfirmedFileImport(targetDir, bytes, fileName);
                });
                return;
            }
            await reloadVfsListOnly();
            showToast(importSuccessCopy(format, first.value.skippedBinary.length), {kind: 'success'});
            end();
        } catch (err) {
            showImportFailed(err);
            end();
        }
    }, [applyConfirmedFileImport, confirmImport, end, importSuccessCopy, reloadVfsListOnly, runTreeImport, showImportFailed, showToast]);

    /** 导入形式 sheet 的分派：三项各自走对应链路；in-flight 时忽略（守卫在 begin）。 */
    const runImportForm = useCallback((form: string) => {
        const target = importSheetTarget;
        if (target == null) {
            return;
        }
        if (!begin({kind: 'import'})) {
            return;
        }
        void runImport(form as VfsImportFormat, target);
    }, [importSheetTarget, begin, runImport]);

    /**
   * 导出的统一编排：begin 守卫 → 经 vfsIoService 取导出内容 / zip 字节 → vfsIoDocumentManager 另存 → toast → 收尾。
   * ZIP 与单文件两条分支共用同一把守卫与横幅；batchPaths 非空时按选中项集合打 zip（MEXP）。
   */
    const runExport = useCallback((kind: 'zip' | 'file', targetPath: string, batchPaths?: readonly string[]) => {
        if (!begin({kind: 'export'})) {
            return;
        }
        const run = async () => {
            try {
                const io = Container.get('vfsIoService');
                const document = Container.get('vfsIoDocumentManager');
                if (kind === 'file') {
                    const exported = await io.exportFiles({paths: [targetPath]});
                    if (!exported.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), exported.error), {kind: 'error'});
                        return;
                    }
                    const files = exported.value.files;
                    const file = files[0];
                    if (files.length !== 1 || file == null) {
                        const invalid = new AppError('VFS_SINGLE_FILE_EXPORT_TARGET_INVALID', {logicalPath: targetPath});
                        showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), invalid), {kind: 'error'});
                        return;
                    }
                    const bytes = new TextEncoder().encode(file.content);
                    const saved = await document.saveExportBytes(bytes, Path.basename(targetPath));
                    if (!saved.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), saved.error), {kind: 'error'});
                        return;
                    }
                    if (saved.value.kind === 'completed') {
                        showToast(coreT({key: "ui.vfs.file_saved_location"}), {kind: 'success'});
                    }
                    return;
                }
                const rawDirectory = targetPath.trim() === '' ? '/' : targetPath.trim();
                const normalized = Path.normalize(rawDirectory);
                if (!normalized.ok) {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), normalized.error), {kind: 'error'});
                    return;
                }
                const directoryPath = normalized.value;
                const paths: readonly string[] = batchPaths != null && batchPaths.length > 0 ? batchPaths : [directoryPath];
                const exported = await io.exportZip({baseDirectory: directoryPath, paths});
                if (!exported.ok) {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), exported.error), {kind: 'error'});
                    return;
                }
                const zipName = batchPaths != null && batchPaths.length > 0 ? batchZipName(targetPath) : await resolveDirectoryZipName(directoryPath);
                const saved = await document.saveExportBytes(exported.value, zipName);
                if (!saved.ok) {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), saved.error), {kind: 'error'});
                    return;
                }
                if (saved.value.kind === 'completed') {
                    showToast(coreT({key: "ui.common.zip_saved"}), {kind: 'success'});
                }
            } catch (err) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), err), {kind: 'error'});
            } finally {
                end();
            }
        };
        void run();
    }, [begin, end, showToast]);

    return {
        importSheetTarget,
        openImportSheet: setImportSheetTarget,
        closeImportSheet,
        runImportForm,
        runExport,
        task,
        begin,
        end,
    };
}
