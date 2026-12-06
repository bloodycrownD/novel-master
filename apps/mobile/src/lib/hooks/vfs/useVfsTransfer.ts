/**
 * 文件浏览器的导入导出子 hook：进行中状态（transfer 任务 + 横幅）与一把 in-flight
 * 守卫（begin/end）覆盖全部传输写入口——导入（标签行菜单 / 行菜单 / 会话工作区）、
 * 导出、模板拉取/推送（经壳把 begin/end 传给 useVfsTemplateSync）。
 *
 * 导入走两段式（spec R5）：选文件 → importBytes(confirmed:false) → needs-confirm
 * 时按格式弹既有确认文案 → 同一份字节 importBytes(confirmed:true)。确认框因此从
 * 「选文件之前」变为「选文件之后、写入之前」。
 *
 * 进行中允许返回上级、切标签、退出页面：任务继续，完成 toast 由全局 ToastHost 兜底。
 * 只在编排壳 useVfsFileManager 内调用。
 */
import {useCallback, useRef, useState} from 'react';
import {type VfsImportFormat} from '@novel-master/core/vfs';
import {ToastMessage} from '@/lib/errors/toast-message';
import type {ToastOptions} from '@/ui/toast/toast-context';
import {coreT} from '@/i18n/core';
import {Repositories} from '@/lib/repository/repositories';
import {VfsImportCopy} from '@/lib/logic/vfs/vfs-import-copy';
import {type ExportBytesParams} from '@/lib/repository/port/vfs-io.port';
import {type VfsConfirmRequest, type VfsTransferTask} from '@/lib/hooks/vfs/types';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

/** {@link useVfsTransfer} 的参数。 */
export type UseVfsTransferParams = {
    readonly runtime: MobileNovelMasterRuntime;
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
    const {runtime, reloadVfsListOnly, showToast, askConfirm} = p;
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

    /** 确认文案按格式分派：zip / 角色卡覆盖目标目录，单文件按同名冲突数（既有文案不变）。 */
    const importConfirmCopy = useCallback((format: VfsImportFormat, targetPath: string, conflicts: readonly string[]): {title: string; copy: string} => {
        if (format === 'zip') {
            return {title: coreT({key: "ui.vfs.import_zip_title"}), copy: VfsImportCopy.zipImportConfirmCopy(targetPath)};
        }
        if (format === 'character-card') {
            return {title: coreT({key: "ui.vfs.import_card_title"}), copy: VfsImportCopy.characterCardImportConfirmCopy(targetPath)};
        }
        return {title: coreT({key: "ui.vfs.import_single_title"}), copy: VfsImportCopy.singleFileImportConfirmCopy(conflicts.length)};
    }, []);

    /** 导入失败的统一提示。 */
    const showImportFailed = useCallback((err: unknown) => {
        showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), err), {kind: 'error'});
    }, [showToast]);

    /** 弹确认框 → 用户确认后用同一份字节 confirmed:true 写入 → 刷新 + toast；取消只收尾不写入。 */
    const confirmImport = useCallback((format: VfsImportFormat, targetPath: string, bytes: Uint8Array, fileName: string, conflicts: readonly string[]) => {
        const {title, copy} = importConfirmCopy(format, targetPath, conflicts);
        askConfirm({
            title,
            message: copy,
            confirmLabel: coreT({key: "ui.common.import"}),
            danger: true,
            onConfirm: () => {
                (async () => {
                    try {
                        const applied = await Repositories.get().vfsIo.importBytes({io: runtime.vfsIo(), format, targetDir: targetPath, bytes, fileName, confirmed: true});
                        if (!applied.ok) {
                            showImportFailed(applied.error);
                            return;
                        }
                        // 确认协议下二次调用不再回 needs-confirm；防御性收尾，不假成功。
                        if (applied.value.kind !== 'done') {
                            return;
                        }
                        await reloadVfsListOnly();
                        showToast(importSuccessCopy(format, applied.value.skipped), {kind: 'success'});
                    } catch (err) {
                        showImportFailed(err);
                    } finally {
                        end();
                    }
                })();
            },
            onCancel: end,
        });
    }, [askConfirm, end, importConfirmCopy, importSuccessCopy, reloadVfsListOnly, runtime, showImportFailed, showToast]);

    /** 两段式导入主体：首调探测冲突（zip / 角色卡恒 needs-confirm 且不解析字节）→ 分派确认或收尾。 */
    const runImport = useCallback(async (format: VfsImportFormat, targetPath: string) => {
        try {
            const picked = await Repositories.get().vfsIo.pickImportBytes(format);
            if (!picked.ok) {
                showImportFailed(picked.error);
                end();
                return;
            }
            // picker 取消静默返回，不弹任何提示。
            if (picked.value == null) {
                end();
                return;
            }
            const {bytes, fileName} = picked.value;
            const first = await Repositories.get().vfsIo.importBytes({io: runtime.vfsIo(), format, targetDir: targetPath, bytes, fileName, confirmed: false});
            if (!first.ok) {
                showImportFailed(first.error);
                end();
                return;
            }
            if (first.value.kind === 'needs-confirm') {
                confirmImport(format, targetPath, bytes, fileName, first.value.conflicts);
                return;
            }
            await reloadVfsListOnly();
            showToast(importSuccessCopy(format, first.value.skipped), {kind: 'success'});
            end();
        } catch (err) {
            showImportFailed(err);
            end();
        }
    }, [confirmImport, end, importSuccessCopy, reloadVfsListOnly, runtime, showImportFailed, showToast]);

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
   * 导出的统一编排：begin 守卫 → 经 Repositories.get().vfsIo.exportBytes 落盘 → toast → 收尾。
   * ZIP 与单文件两条分支共用同一把守卫与横幅；batchPaths 非空时按选中项集合打 zip（MEXP）。
   */
    const runExport = useCallback((kind: 'zip' | 'file', targetPath: string, batchPaths?: readonly string[]) => {
        if (!begin({kind: 'export'})) {
            return;
        }
        const params: ExportBytesParams = batchPaths != null && batchPaths.length > 0 ? {io: runtime.vfsIo(), format: kind, path: targetPath, paths: batchPaths} : {io: runtime.vfsIo(), format: kind, path: targetPath};
        Repositories.get().vfsIo.exportBytes(params)
            .then(result => {
                if (!result.ok) {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), result.error), {kind: 'error'});
                    return;
                }
                if (result.value === 'saved') {
                    showToast(kind === 'zip' ? coreT({key: "ui.common.zip_saved"}) : coreT({key: "ui.vfs.file_saved_location"}), {kind: 'success'});
                }
            })
            .catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), err), {kind: 'error'}))
            .finally(() => end());
    }, [begin, end, runtime, showToast]);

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
