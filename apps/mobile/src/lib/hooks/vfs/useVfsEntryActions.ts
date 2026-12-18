/**
 * 文件浏览器的条目动作子 hook：行菜单 / 「更多」菜单的动作分派（改名、删除、
 * 纳入切换、目录规则开关与保存、新建文件/目录）、批量删除与批量移动的编排、
 * 内联 prompt 弹窗状态。只在编排壳 useVfsFileManager 内调用。
 */
import {useCallback, useState} from 'react';
import {Path, Result, WorkplaceEval} from '@novel-master/core/common';
import {VfsRoots} from '@novel-master/core/model/vfs';
import type {VfsEntryRule} from '@novel-master/core/model/vfs';
import type {UserVfsTurnExecuteResult} from '@novel-master/core/service/chat';
import {ToastMessage} from '@/lib/errors/toast-message';
import type {ToastOptions} from '@/ui/toast/toast-context';
import {FormatError} from '@/lib/errors/format-error';
import {coreT} from '@/lib/utils/i18n/core';
import {Container} from '@/lib/container';
import {DirRuleForm} from '@/lib/logic/vfs/dir-rule-form';
import {type VfsConfirmRequest, type VfsPromptState} from '@/lib/model/vfs/vfs-file-manager';
import {VfsRowMapper, parentLogicalPath} from '@/lib/logic/vfs/vfs-row-mapper';
import type {MappedVfsRow} from '@/lib/model/vfs/vfs-row';
import {type VfsBatchState} from '@/lib/model/vfs/vfs-batch';
import type {VfsService} from '@/api/vfs/vfs.service';

/** {@link useVfsEntryActions} 的参数：导航与批量状态由壳从其它子 hook 传入。 */
export type UseVfsEntryActionsParams = {
    /** 单树 VFS 服务（readOnly 下写入口全隐藏）。 */
    readonly vfs: VfsService;
    readonly workplaceRootPath?: string;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly root: string;
    /** 文件历史屏入口：传入时文件行菜单出现「历史」项（回调收被点文件的绝对路径）。 */
    readonly onOpenFileHistory?: (path: string) => void;
    readonly showToast: (message: string, options?: ToastOptions) => void;
    readonly isProtectedPath?: (path: string) => string | null;
    readonly currentPath: string;
    readonly setCurrentPath: (path: string) => void;
    readonly rows: readonly MappedVfsRow[];
    readonly setRows: (updater: (prev: MappedVfsRow[]) => MappedVfsRow[]) => void;
    readonly reload: () => Promise<void>;
    readonly reloadQuiet: () => Promise<void>;
    readonly reloadVfsListOnly: () => Promise<void>;
    readonly reloadAfterRuleChange: () => Promise<void>;
    readonly batch: VfsBatchState;
    readonly openImportSheet: (target: string) => void;
    /** batchPaths 非空时按选中项集合打 zip（多选导出），否则按 kind 单路径导出。 */
    readonly runExport: (kind: 'zip' | 'file', targetPath: string, batchPaths?: readonly string[]) => void;
    /** 确认请求入队（编排壳持有 confirm 状态）：删除类确认走这里弹 ConfirmDialog。 */
    readonly askConfirm: (request: VfsConfirmRequest) => void;
};

/** 条目动作与弹窗状态：编排壳组装 Controller 的原料。 */
export type VfsEntryActions = {
    readonly menuPath: string | null;
    readonly menuRow: MappedVfsRow | undefined;
    readonly moreOpen: boolean;
    readonly dirRuleOpen: boolean;
    readonly dirRuleInitial: VfsEntryRule | undefined;
    readonly prompt: VfsPromptState | null;
    /** 关闭本 hook 持有的全部浮层（壳的 dismissAllOverlays 组合项之一）。 */
    readonly closeOverlays: () => void;
    readonly setMenuPath: (path: string | null) => void;
    readonly setMoreOpen: (open: boolean) => void;
    readonly setDirRuleOpen: (open: boolean) => void;
    readonly setPrompt: (prompt: VfsPromptState | null) => void;
    readonly handleEntityAction: (action: string) => Promise<void>;
    readonly handleMoreAction: (action: string) => void;
    readonly submitPrompt: (value: string) => void;
    /** 保存成功返回 true（面板关闭）；失败返回 false（面板保持打开，编辑保留）。 */
    readonly saveDirRule: (rule: VfsEntryRule) => Promise<boolean>;
    readonly confirmBatchDelete: () => void;
    readonly runBatchMove: (targetDir: string) => Promise<void>;
};

// nm-style: keep-public — spec D 节的子 hook 拆分：菜单/弹窗/prompt 五个 useState 各自成状态边界，壳内单点调用是编排壳既定形态；内联回壳会合并 useCallback 依赖图、扩大重挂语义（T-M11）敏感面
export function useVfsEntryActions(p: UseVfsEntryActionsParams): VfsEntryActions {
    const {vfs, workplaceRootPath, sessionId, useUserVfsTurn, root, onOpenFileHistory, showToast, isProtectedPath, currentPath, setCurrentPath, rows, setRows, reload, reloadQuiet, reloadVfsListOnly, reloadAfterRuleChange, batch, openImportSheet, runExport, askConfirm} = p;
    const [menuPath, setMenuPath] = useState<string | null>(null);
    const [moreOpen, setMoreOpen] = useState(false);
    const [dirRuleOpen, setDirRuleOpen] = useState(false);
    const [dirRuleInitial, setDirRuleInitial] = useState<VfsEntryRule | undefined>();
    const [prompt, setPrompt] = useState<VfsPromptState | null>(null);

    const closeOverlays = useCallback(() => {
        setMenuPath(null);
        setMoreOpen(false);
        setDirRuleOpen(false);
        setPrompt(null);
    }, []);

    const openPrompt = useCallback((state: VfsPromptState) => {
        setPrompt(state);
    }, []);

    // 提交内联 prompt：先关弹窗，再执行操作并统一刷新/报错。
    const submitPrompt = useCallback((value: string) => {
        const current = prompt;
        if (!current) {
            return;
        }
        setPrompt(null);
        const submitPromise = current.onSubmit(value);
        submitPromise.then(() => reloadVfsListOnly()).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.failed"}), err), {kind: 'error'}));
    }, [prompt, reloadVfsListOnly, showToast]);

    // 会话操作统一收口：合成结果转 Result；成功后刷新 Composer 状态条投影。
    const runSessionOp = useCallback(async (targetSessionId: string, run: () => Promise<UserVfsTurnExecuteResult>): Promise<Result<void, unknown>> => {
        const result = await run();
        if (!result.ok) {
            return Result.err(result.error);
        }
        await Container.get('userVfsTurnService').refreshComposerStatus(targetSessionId);
        return Result.ok(undefined);
    }, []);

    /** 批量删除主体：逐项删除（单项失败 toast 即止），全部成功退出批量并刷新列表。 */
    const deleteBatchPaths = useCallback(async (paths: string[]) => {
        try {
            for (const path of paths) {
                let deleted: Result<void, unknown>;
                if (useUserVfsTurn && sessionId != null) {
                    deleted = await runSessionOp(sessionId, () => Container.get('userVfsTurnService').delete(sessionId, path, true));
                } else {
                    deleted = await vfs.rm(path, {recursive: true});
                }
                if (!deleted.ok) {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), deleted.error), {kind: 'error'});
                    return;
                }
            }
            batch.exit();
            await reloadVfsListOnly();
        } catch (err) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'});
        }
    }, [batch, reloadVfsListOnly, runSessionOp, showToast, useUserVfsTurn, sessionId, vfs]);

    const confirmBatchDelete = useCallback(() => {
        const paths = [...batch.selectedIds];
        if (paths.length === 0) {
            return;
        }
        const blockedPaths = paths.filter(path => (isProtectedPath ? isProtectedPath(path) : null) != null);
        if (blockedPaths.length > 0) {
            // 受保护路径提示不露内部段：按归属根换相对显示（核心层单源），不属于任何
            // 业务根时回退文件名；单项操作的原因文案见 handleEntityAction。
            const blockedDisplay = VfsRoots.relativeToOwningRoot(blockedPaths[0]!) ?? Path.basename(blockedPaths[0]!);
            showToast(coreT({key: "ui.vfs.protected_path_blocked", params: {path: blockedDisplay}}));
            return;
        }
        askConfirm({
            title: coreT({key: "ui.common.confirm_delete"}),
            message: coreT({key: "ui.common.confirm_count_msg", params: {count: paths.length}}),
            confirmLabel: coreT({key: "ui.common.delete"}),
            danger: true,
            onConfirm: () => {
                void deleteBatchPaths(paths);
            },
        });
    }, [askConfirm, deleteBatchPaths, isProtectedPath]);

    const runBatchMove = useCallback(async (targetDir: string) => {
        const paths = [...batch.selectedIds];
        if (paths.length === 0) {
            return;
        }
        // 手机端自己的拦截（移进自己的子树、受保护路径）放在调用通道之前。
        const movable: string[] = [];
        const targets = new Map<string, string>();
        let blocked = 0;
        for (const sourcePath of paths) {
            if (Path.hasPrefix(targetDir, sourcePath)) {
                showToast(coreT({key: 'ui.vfs.move_self_blocked'}));
                blocked += 1;
                continue;
            }
            const destination = Path.join(targetDir, Path.basename(sourcePath));
            if (!destination.ok) {
                showToast(ToastMessage.toast(coreT({key: 'ui.common.move_failed'}), destination.error));
                blocked += 1;
                continue;
            }
            const newPath = destination.value;
            const protectReason = newPath === sourcePath ? null : isProtectedPath?.(sourcePath) ?? null;
            if (newPath !== sourcePath && protectReason == null) {
                movable.push(sourcePath);
                targets.set(sourcePath, newPath);
                continue;
            }
            if (protectReason != null) {
                showToast(protectReason);
            }
            blocked += 1;
        }
        const movedPaths: string[] = [];
        if (useUserVfsTurn && sessionId != null) {
            if (movable.length > 0) {
                const moved = await Container.get('userVfsTurnService').moveBatch(sessionId, movable, targetDir);
                if (!moved.ok) {
                    showToast(ToastMessage.toast(coreT({key: 'ui.common.move_failed'}), moved.error));
                } else {
                    const batchMove = moved.batchMove ?? {moved: 0, skipped: 0, movedPaths: []};
                    movedPaths.push(...batchMove.movedPaths);
                    if (batchMove.skipped > 0) {
                        showToast(coreT({key: 'ui.vfs.target_exists_skipped'}));
                    }
                }
            }
        } else {
            const batchMove = await vfs.mv(movable, targetDir);
            if (!batchMove.ok) {
                showToast(ToastMessage.toast(coreT({key: 'ui.common.move_failed'}), batchMove.error));
            } else {
                movedPaths.push(...batchMove.value.movedPaths);
                if (batchMove.value.skipped > 0) {
                    showToast(coreT({key: 'ui.vfs.target_exists_skipped'}));
                }
            }
        }
        for (const sourcePath of movedPaths) {
            const isDir = rows.some(row => row.path === sourcePath && row.kind === 'dir');
            if (isDir && (currentPath === sourcePath || currentPath.startsWith(`${sourcePath}/`))) {
                setCurrentPath(Path.remapUnderDir(currentPath, sourcePath, targets.get(sourcePath)!));
            }
        }
        if (useUserVfsTurn && movedPaths.length > 0 && sessionId != null) {
            await Container.get('userVfsTurnService').refreshComposerStatus(sessionId);
        }
        batch.exit();
        await reloadVfsListOnly();
        const movedCount = movedPaths.length;
        const skippedCount = blocked + movable.length - movedPaths.length;
        if (movedCount > 0 && skippedCount > 0) {
            showToast(coreT({key: "ui.vfs.moved_skipped", params: {moved: movedCount, skipped: skippedCount}}));
        } else if (movedCount > 0) {
            showToast(coreT({key: "ui.vfs.moved_count", params: {count: movedCount}}), {kind: 'success'});
        }
    }, [batch, rows, useUserVfsTurn, sessionId, currentPath, reloadVfsListOnly, showToast, isProtectedPath, setCurrentPath, vfs]);

    // 行菜单目标行：rows 即当前目录全集（listDir / ls 直接子项），行菜单只对列表行打开。
    const menuRow = menuPath != null ? rows.find(row => row.path === menuPath) : undefined;

    /** 行菜单确认后的单项目标删除主体：Result 失败进 toast，成功后刷新列表。 */
    const deleteMenuEntry = useCallback(async (path: string) => {
        let deleted: Result<void, unknown>;
        if (useUserVfsTurn && sessionId != null) {
            deleted = await runSessionOp(sessionId, () => Container.get('userVfsTurnService').delete(sessionId, path, true));
        } else {
            deleted = await vfs.rm(path, {recursive: true});
        }
        if (!deleted.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), deleted.error), {kind: 'error'});
            return;
        }
        await reloadVfsListOnly();
    }, [reloadVfsListOnly, runSessionOp, showToast, useUserVfsTurn, sessionId, vfs]);

    const handleEntityAction = useCallback(async (action: string) => {
        if (!menuPath || !menuRow) {
            return;
        }
        // 重命名/删除受保护路径拦截；其余动作不设防
        let protectReason: string | null = null;
        if (action === 'rename' || action === 'delete') {
            protectReason = isProtectedPath ? isProtectedPath(menuPath) : null;
        }
        if (protectReason != null) {
            showToast(protectReason);
            return;
        }
        try {
            if (action === 'toggle-include') {
                // 纳入状态与目录规则开关依赖 workplace；非工作区域（如技能目录）菜单已隐藏，防御双保险
                if (workplaceRootPath != null) {
                    const parent = Path.dirname(menuPath);
                    if (!parent.ok) {
                        showToast(coreT({key: "ui.common.op_failed"}), {kind: 'error'});
                        return;
                    }
                    const siblings = await vfs.ls(parent.value);
                    if (!siblings.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), siblings.error), {kind: 'error'});
                        return;
                    }
                    const meta = siblings.value.find(entry => entry.path === menuPath);
                    if (meta == null) {
                        showToast(coreT({key: "ui.common.op_failed"}), {kind: 'error'});
                        return;
                    }
                    if (meta.rule.kind === 'file') {
                        // 纳入状态切换：先读当前规则、算下一态、再写回；写成功后静默重取列表。
                        const nextRule: VfsEntryRule = {kind: 'file', inclusionMode: WorkplaceEval.nextInclusionMode(meta.rule.inclusionMode)};
                        const saved = await Container.get('vfsMetaService').update(menuPath, nextRule);
                        if (!saved.ok) {
                            showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), saved.error), {kind: 'error'});
                            return;
                        }
                        await reloadQuiet();
                        return;
                    }
                    // 目录规则开关只影响该目录子树内部，当前列表里只有本行徽标变化。
                    const nextEnabled = !meta.rule.enabled;
                    if (!nextEnabled && menuPath === workplaceRootPath) {
                        showToast(coreT({key: "ui.vfs.root_rule_locked"}), {kind: 'error'});
                        return;
                    }
                    const nextRule: VfsEntryRule = {...meta.rule, enabled: nextEnabled};
                    const saved = await Container.get('vfsMetaService').update(menuPath, nextRule);
                    if (!saved.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), saved.error), {kind: 'error'});
                        return;
                    }
                    showToast(nextEnabled ? coreT({key: "ui.vfs.rule_enabled_done"}) : coreT({key: "ui.vfs.rule_disabled_done"}), {kind: 'success'});
                    setRows(prev => prev.map(row => (row.path === menuPath ? VfsRowMapper.patchDirRuleRow(row, nextEnabled) : row)));
                    return;
                }
            }
            if (action === 'rename') {
                openPrompt({
                    title: coreT({key: "ui.common.rename"}),
                    placeholder: coreT({key: "ui.vfs.rename_placeholder"}),
                    defaultValue: menuRow.name,
                    onSubmit: async name => {
                        const trimmed = name.trim();
                        if (!trimmed) {
                            return;
                        }
                        const parent = parentLogicalPath(menuPath) ?? root;
                        const newPath = parent === '/' ? `/${trimmed}` : `${parent}/${trimmed}`;
                        try {
                            let renamed: Result<void, unknown>;
                            if (useUserVfsTurn && sessionId != null) {
                                renamed = await runSessionOp(sessionId, () => Container.get('userVfsTurnService').rename(sessionId, menuPath, newPath));
                            } else {
                                renamed = await vfs.mv(menuPath, newPath);
                            }
                            if (!renamed.ok) {
                                // 重命名失败的文案由 core 的文件树文案表给出（ALREADY_EXISTS → 名称不能重复），与 desktop 同一份映射。
                                showToast(FormatError.format(renamed.error), {kind: 'error'});
                                return;
                            }
                            if (menuRow.kind === 'dir' && (currentPath === menuPath || currentPath.startsWith(`${menuPath}/`))) {
                                setCurrentPath(Path.remapUnderDir(currentPath, menuPath, newPath));
                            }
                            await reloadVfsListOnly();
                        } catch (err) {
                            showToast(FormatError.format(err), {kind: 'error'});
                        }
                    },
                });
                return;
            }
            if (action === 'delete') {
                askConfirm({
                    title: coreT({key: "ui.common.confirm_delete"}),
                    message: coreT({key: "ui.common.delete_named_confirm", params: {name: menuRow.name}}),
                    confirmLabel: coreT({key: "ui.common.delete"}),
                    danger: true,
                    onConfirm: () => {
                        // 确认后异步体：Result 失败进 toast，异常走 catch 收尾。
                        void deleteMenuEntry(menuPath).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
                    },
                });
                return;
            }
            if (action === 'file-history') {
                // 文件历史屏入口（变更点 38）：仅文件行挂菜单项，回调由宿主注入导航。
                onOpenFileHistory?.(menuPath);
                return;
            }
            if (action === 'export') {
                // dir 行导出 ZIP，file 行导出单文件——同一「导出」按行类型分流
                // （menuRow 在闭包内有效，见入口守卫时序注释）。
                runExport(menuRow.kind === 'file' ? 'file' : 'zip', menuPath);
                return;
            }
            if (action === 'import') {
                openImportSheet(menuPath);
            }
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), error), {kind: 'error'});
        }
    }, [menuPath, menuRow, isProtectedPath, showToast, vfs, workplaceRootPath, currentPath, openPrompt, sessionId, useUserVfsTurn, root, onOpenFileHistory, reload, reloadQuiet, reloadVfsListOnly, runExport, openImportSheet, setCurrentPath, setRows, askConfirm, deleteMenuEntry, runSessionOp]);

    /** 打开目录规则 sheet：从条目元信息读当前规则换算表单初值。 */
    const openDirRuleSheet = useCallback(async () => {
        if (workplaceRootPath == null) {
            return;
        }
        try {
            const parent = Path.dirname(currentPath);
            if (!parent.ok) {
                showToast(coreT({key: "ui.vfs.rule_load_failed"}), {kind: 'error'});
                return;
            }
            const listed = await vfs.ls(parent.value);
            if (!listed.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.vfs.rule_load_failed"}), listed.error), {kind: 'error'});
                return;
            }
            const meta = listed.value.find(entry => entry.path === currentPath);
            if (meta == null || meta.rule.kind !== 'directory') {
                showToast(coreT({key: "ui.vfs.rule_load_failed"}), {kind: 'error'});
                return;
            }
            setDirRuleInitial(DirRuleForm.toForm(meta.rule));
            setDirRuleOpen(true);
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.vfs.rule_load_failed"}), error), {kind: 'error'});
        }
    }, [vfs, workplaceRootPath, currentPath, showToast]);

    const handleMoreAction = useCallback((action: string) => {
        if (action === 'create-file') {
            openPrompt({
                title: coreT({key: "ui.vfs.create_file"}),
                placeholder: coreT({key: "ui.vfs.create_file_placeholder"}),
                defaultValue: '',
                onSubmit: async name => {
                    const trimmed = name.trim();
                    if (!trimmed) {
                        return;
                    }
                    const path = currentPath === '/' ? `/${trimmed}` : `${currentPath}/${trimmed}`;
                    let created: Result<void, unknown>;
                    if (useUserVfsTurn && sessionId != null) {
                        created = await runSessionOp(sessionId, () => Container.get('userVfsTurnService').createFile(sessionId, path));
                    } else {
                        created = await vfs.write(path, "");
                    }
                    if (!created.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.failed"}), created.error), {kind: 'error'});
                        return;
                    }
                    await reloadVfsListOnly();
                },
            });
            return;
        }
        if (action === 'create-directory') {
            openPrompt({
                title: coreT({key: "ui.vfs.menu_create_directory"}),
                placeholder: coreT({key: "ui.vfs.create_directory_placeholder"}),
                defaultValue: '',
                onSubmit: async name => {
                    const trimmed = name.trim();
                    if (!trimmed) {
                        return;
                    }
                    const path = currentPath === '/' ? `/${trimmed}` : `${currentPath}/${trimmed}`;
                    let created: Result<void, unknown>;
                    if (useUserVfsTurn && sessionId != null) {
                        const normalized = path.endsWith('/') ? path.slice(0, -1) : path;
                        created = await runSessionOp(sessionId, () => Container.get('userVfsTurnService').mkdir(sessionId, normalized));
                    } else {
                        created = await vfs.mkdir(path);
                    }
                    if (!created.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.failed"}), created.error), {kind: 'error'});
                        return;
                    }
                    if (workplaceRootPath != null) {
                        await reloadAfterRuleChange();
                    } else {
                        await reloadVfsListOnly();
                    }
                },
            });
            return;
        }
        if (action === 'directory-rule') {
            void openDirRuleSheet();
            return;
        }
        if (action === 'import') {
            openImportSheet(currentPath);
            return;
        }
        if (action === 'export') {
            // 多选导出（MEXP）按选中内容分流：没选 → 当前目录整包 zip（现状）；
            // 恰好一个文件 → 单文件导出（与行菜单一致）；其余（多项 / 含目录）→
            // 选中项集合打成一个 zip，包内相对路径按当前目录去前缀。
            const selected = [...batch.selectedIds];
            if (selected.length === 0) {
                runExport('zip', currentPath);
                return;
            }
            const onlyKind = selected.length === 1 ? rows.find(row => row.path === selected[0])?.kind : undefined;
            if (onlyKind === 'file') {
                runExport('file', selected[0]);
                return;
            }
            runExport('zip', currentPath, selected);
        }
    }, [openPrompt, currentPath, sessionId, useUserVfsTurn, showToast, reloadVfsListOnly, workplaceRootPath, reloadAfterRuleChange, root, runExport, openImportSheet, batch, rows, openDirRuleSheet, vfs, runSessionOp]);

    /** 目录规则 sheet 保存：写规则 → 记初值 → 刷新 + 规则快照；失败 toast 后返回 false（面板保持打开）。 */
    const saveDirRule = useCallback(async (rule: VfsEntryRule): Promise<boolean> => {
        if (workplaceRootPath != null) {
            const saved = await Container.get('vfsMetaService').update(currentPath, rule);
            if (!saved.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), saved.error), {kind: 'error'});
                return false;
            }
            setDirRuleInitial(rule);
            await reloadAfterRuleChange();
            return true;
        }
        return false;
    }, [workplaceRootPath, currentPath, reloadAfterRuleChange, showToast]);

    return {
        menuPath,
        menuRow,
        moreOpen,
        dirRuleOpen,
        dirRuleInitial,
        prompt,
        closeOverlays,
        setMenuPath,
        setMoreOpen,
        setDirRuleOpen,
        setPrompt,
        handleEntityAction,
        handleMoreAction,
        submitPrompt,
        saveDirRule,
        confirmBatchDelete,
        runBatchMove,
    };
}
