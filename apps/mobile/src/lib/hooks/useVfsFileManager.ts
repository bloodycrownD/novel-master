/**
 * 文件浏览器的控制器 hook：持有 currentPath / rows / loading / 批量选择 / 弹窗
 * 开关，调 manager 与 repository，处理 Alert、toast、confirm 闭包。宿主只调这个
 * hook 再渲染 `ui/vfs-file-manager` 纯组件。
 *
 * **重挂语义**：状态搬进 hook 后只给纯组件加 key 不再重置 hook 状态，所以 hook
 * 不直接挂在长寿的宿主上，而是挂在宿主里一个「带 key 的内层组件」里（key 的
 * 组成照抄原 ChatConversationPanel 的 session-vfs 形态，v1.5.30~33 的教训）。
 */
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Alert} from 'react-native';
import {type PhysicalVfsService, type VfsScope, type VfsService} from '@novel-master/core/vfs';
import {userVfsUnifiedToolTurnFlag} from '@novel-master/core/feature-flags';
import {type SetDirRuleInput, type WorkplaceListRow, type WorkplaceService} from '@novel-master/core/workplace';
import {Result} from '@novel-master/core/errors';
import {ToastMessage} from '@/lib/errors/toast-message';
import {FormatError} from '@/lib/errors/format-error';
import {coreT} from '@/i18n/core';
import {useRuntime} from '@/hooks/useRuntime';
import {useDismissOverlaysOnBlur} from '@/hooks/useDismissOverlaysOnBlur';
import {useToast} from '@/components/chrome/ToastHost';
import {VfsCharacterCardService, VfsSingleFileService, VfsZipService} from '@/lib/repository/vfs-io.repository';
import {VfsRepository} from '@/lib/repository/vfs.repository';
import {VfsFileManager as VfsFileManagerManager, type MoveBatchParams} from '@/lib/manager/vfs-file.manager';
import {DirRuleForm} from '@/ui/vfs-file-manager/dir-rule-form';
import {type VfsPromptState} from '@/ui/vfs-file-manager/VfsPromptModal';
import {type VfsBatchState, useVfsBatch} from './use-vfs-batch';
import {parentLogicalPath, VfsRowMapper, type MappedVfsRow} from '@/lib/vfs/vfs-row-mapper';

/** 供父组件控制系统返回时逐级退出目录，并在切入工作区时刷新列表。 */
export type VfsFileManagerHandle = {
    canGoUp: () => boolean;
    goUp: () => void;
    reload: () => Promise<void>;
};

/** hook 的入参：与原 VfsFileManager 组件 props 同形（除 ref）。 */
export type VfsFileManagerParams = {
    scope: VfsScope;
    /**
   * 列表数据源：单 scope VFS，或只读物理树（配合 readOnly 使用）。
   * 物理树只有 list/read，写操作入口由 readOnly 分支整体隐藏。
   */
    vfs: VfsService | PhysicalVfsService;
    /**
   * 工作区服务（纳入状态/目录规则/排序元数据）。可选：非工作区域（如技能目录）
   * 不传，列表退化为纯 VFS 排序，纳入/目录规则相关菜单自动隐藏。
   */
    workplace?: WorkplaceService;
    onOpenFile: (path: string) => void;
    rootPath?: string;
    /** 会话域：从项目工作区拉取模板（仅 session 域，project 域 pull 已拆除）。 */
    pullFromParent?: {
        scope: {kind: 'session'; sessionId: string};
        onPulled?: () => void;
    };
    /** 推送到项目工作区：与 pullFromParent 对称，工具栏并排渲染。 */
    pushToParent?: {
        scope: {kind: 'session'; sessionId: string};
        onPushed?: () => void;
    };
    /** 当前目录变化时通知父组件（用于同步系统返回状态）。 */
    onDirectoryChange?: () => void;
    /**
   * 只读模式：隐藏新建/重命名/删除/移动/ZIP 导入导出/批量/规则与
   * 「更多」菜单等全部写操作入口，仅保留目录导航与文件打开。
   */
    readOnly?: boolean;
    /**
   * 路径保护钩子：返回非空字符串 = 拒绝删除/重命名/移动的原因（如技能入口
   * SKILL.md）；返回 null/undefined = 不保护。仅拦截变更操作，不影响浏览。
   */
    isProtectedPath?: (path: string) => string | null;
    /**
   * 顶栏路径显示替换钩子：如技能目录把 `/meta/skills/foo` 前缀隐藏为 `/`。
   * 只改显示，不影响导航与逻辑路径。
   */
    pathLabel?: (path: string) => string;
};

/** 渲染给纯组件的状态与动作（props 契约定义在 ui/vfs-file-manager/VfsFileManager）。 */
export type VfsFileManagerController = {
    readonly rows: readonly MappedVfsRow[];
    readonly loading: boolean;
    readonly currentPath: string;
    readonly rootPath: string;
    readonly pathText: string;
    readonly canGoUp: boolean;
    readonly readOnly: boolean;
    readonly hasWorkplace: boolean;
    readonly pathLabel?: (path: string) => string;
    readonly scope: VfsScope;
    readonly batch: VfsBatchState;
    readonly menuPath: string | null;
    readonly menuRow: MappedVfsRow | undefined;
    readonly moreOpen: boolean;
    readonly importSheetOpen: boolean;
    readonly dirRuleOpen: boolean;
    readonly dirRuleInitial: Partial<SetDirRuleInput> | undefined;
    readonly prompt: VfsPromptState | null;
    readonly movePickerBlockedPaths: string[];
    readonly pull: {readonly busy: boolean; readonly onPress: () => void} | null;
    readonly push: {readonly busy: boolean; readonly onPress: () => void} | null;
    readonly actions: {
        readonly onGoUp: () => void;
        readonly onOpenDir: (path: string) => void;
        readonly onOpenFile: (path: string) => void;
        readonly onRowToggle: (path: string) => void;
        readonly onRowLongPress: (path: string) => void;
        readonly onRowMenuOpen: (path: string) => void;
        readonly onMoreOpen: () => void;
        readonly onEntityMenuSelect: (action: string) => void;
        readonly onMoreMenuSelect: (action: string) => void;
        readonly onImportFormSelect: (form: string) => void;
        readonly onBatchDelete: () => void;
        readonly onBatchMoveOpen: () => void;
        readonly onMovePickerClose: () => void;
        readonly onMovePickerConfirm: (targetDir: string) => void;
        readonly onDirRuleClose: () => void;
        readonly onDirRuleSave: (input: SetDirRuleInput) => Promise<void>;
        readonly onPromptCancel: () => void;
        readonly onPromptSubmit: (value: string) => void;
        readonly onMenuClose: () => void;
        readonly onMoreClose: () => void;
        readonly onImportSheetClose: () => void;
    };
    readonly handle: VfsFileManagerHandle;
};

/** 批量导入（ZIP / 角色卡）的形态：三种导入各自的文案独立，不共用（spec D9）。 */
type BulkImportKind = 'zip' | 'character-card';

export function useVfsFileManager(params: VfsFileManagerParams): VfsFileManagerController {
    const {scope, vfs, workplace, onOpenFile, rootPath, pullFromParent, pushToParent, readOnly, onDirectoryChange, isProtectedPath, pathLabel} = params;
    const {showToast} = useToast();
    const runtime = useRuntime();
    // readOnly 模式下全部写入口已隐藏，此转换仅供写路径调用
    // （物理树类型层面无写方法，运行时不可能被写入）。
    const writableVfs = vfs as VfsService;
    const root = rootPath ?? VfsRepository.scopeRootPath(scope);
    const sessionId = scope.kind === 'session' ? scope.sessionId : undefined;
    const useUserVfsTurn = sessionId != null && userVfsUnifiedToolTurnFlag.isEnabled();
    const [currentPath, setCurrentPath] = useState(root);
    const [rows, setRows] = useState<MappedVfsRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [menuPath, setMenuPath] = useState<string | null>(null);
    const [moreOpen, setMoreOpen] = useState(false);
    const [dirRuleOpen, setDirRuleOpen] = useState(false);
    const [dirRuleInitial, setDirRuleInitial] = useState<Partial<SetDirRuleInput> | undefined>();
    const [prompt, setPrompt] = useState<VfsPromptState | null>(null);
    /**
   * 导入形式选择 sheet 的目标目录；null = sheet 关闭。
   * 记的是「目标路径」而不是来源标记：行菜单来源取 menuPath，more 菜单来源取
   * currentPath，两条分派都在开 sheet 前把目标写进来。
   */
    const [importSheetTarget, setImportSheetTarget] = useState<string | null>(null);
    /**
   * 导出 in-flight 守卫：ZIP 导出与单文件导出共用一个 boolean，两者互斥，
   * 防止用户连点重复拉起系统导出面板（spec D7）。
   */
    const [exporting, setExporting] = useState(false);
    const [pullBusy, setPullBusy] = useState(false);
    const [pushBusy, setPushBusy] = useState(false);
    const batch = useVfsBatch();

    const [worktreeRows, setWorktreeRows] = useState<WorkplaceListRow[]>([]);
    const vfsRef = useRef(vfs);
    const workplaceRef = useRef(workplace);
    const scopeRef = useRef(scope);
    const reloadInFlightRef = useRef(false);
    // 面包屑名字缓存：导航中每次 list 的合成目录行携带 label（项目名/会话名），
    // 逐段累积，供顶栏路径展示替换 UUID；只影响展示，不参与导航。
    const labelByPathRef = useRef(new Map<string, string>());
    vfsRef.current = vfs;
    workplaceRef.current = workplace;
    scopeRef.current = scope;

    const dismissAllOverlays = useCallback(() => {
        setMenuPath(null);
        setMoreOpen(false);
        setDirRuleOpen(false);
        setPrompt(null);
        setImportSheetTarget(null);
        batch.exit();
    }, [batch.exit]);
    useDismissOverlaysOnBlur(dismissAllOverlays);

    useEffect(() => {
        setCurrentPath(root);
    }, [root]);

    useEffect(() => {
        onDirectoryChange?.();
    }, [currentPath, onDirectoryChange]);

    const goUp = useCallback(() => {
        const parent = parentLogicalPath(currentPath);
        if (parent != null) {
            setCurrentPath(parent);
        }
    }, [currentPath]);

    const reload = useCallback(async () => {
        if (reloadInFlightRef.current) {
            return;
        }
        reloadInFlightRef.current = true;
        setLoading(true);
        try {
            const loaded = await VfsFileManagerManager.reloadRows({vfs: vfsRef.current, workplace: workplaceRef.current, smartSortRule: runtime.smartSortRule, path: currentPath, labelByPath: labelByPathRef.current});
            if (!loaded.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), loaded.error));
                return;
            }
            setWorktreeRows(loaded.value.worktreeRows);
            setRows(loaded.value.rows);
        } finally {
            reloadInFlightRef.current = false;
            setLoading(false);
        }
    }, [currentPath, runtime, showToast, workplace]);

    /** 刷新会话规则快照（session 域才有；失败静默，不阻断列表刷新）。 */
    const refreshSnapshotQuiet = useCallback(async () => {
        if (sessionId == null || workplace == null) {
            return;
        }
        try {
            await VfsRepository.refreshRuleSnapshot({sessionId, sessionKkv: runtime.sessionKkv, workplace});
        } catch {
            // ignore
        }
    }, [runtime, sessionId, workplace]);

    const reloadAfterRuleChange = useCallback(async () => {
        await reload();
        await refreshSnapshotQuiet();
    }, [reload, refreshSnapshotQuiet]);

    const reloadVfsListOnly = useCallback(async () => {
        await reload();
    }, [reload]);

    /** 纳入状态切换后的可见行刷新：不整页 reload，只按新 worktree 元数据重映射。 */
    const refreshVisibleRowsFromWorktree = useCallback(async (): Promise<Result<void, unknown>> => {
        const allRows = await VfsFileManagerManager.fetchWorktreeRows(workplaceRef.current);
        if (!allRows.ok) return Result.err(allRows.error);
        setWorktreeRows(allRows.value);
        setRows(prev => VfsRowMapper.remapDirectChildRows(prev, currentPath, allRows.value));
        return Result.ok(undefined);
    }, [currentPath]);

    useEffect(() => {
        reload().catch(() => undefined);
    }, [reload]);

    useEffect(() => {
        batch.exit();
    }, [currentPath, batch.exit]);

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
        submitPromise.then(() => reloadVfsListOnly()).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.failed"}), err)));
    }, [prompt, reloadVfsListOnly, showToast]);

    const confirmBatchDelete = useCallback(() => {
        const paths = [...batch.selectedIds];
        if (paths.length === 0) {
            return;
        }
        const blocked = paths.map(p => (isProtectedPath ? isProtectedPath(p) : null)).filter((reason): reason is string => reason != null);
        if (blocked.length > 0) {
            showToast(coreT({key: "ui.vfs.protected_path_blocked", params: {path: blocked[0]}}));
            return;
        }
        Alert.alert(coreT({key: "ui.common.confirm_delete"}), coreT({key: "ui.common.confirm_count_msg", params: {count: paths.length}}), [
            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
            {
                text: coreT({key: "ui.common.delete"}),
                style: 'destructive',
                onPress: () => {
                    (async () => {
                        try {
                            for (const path of paths) {
                                const deleted = await VfsFileManagerManager.deleteEntry({runtime, scope, vfs: writableVfs, path, recursive: true, useUserVfsTurn, sessionId});
                                if (!deleted.ok) {
                                    showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), deleted.error));
                                    return;
                                }
                            }
                            batch.exit();
                            await reloadVfsListOnly();
                        } catch (err) {
                            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err));
                        }
                    })();
                },
            },
        ]);
    }, [batch, writableVfs, reloadVfsListOnly, showToast, runtime, scope, useUserVfsTurn, sessionId, isProtectedPath]);

    const canGoUp = currentPath !== root;
    const metaForMenu = menuPath ? worktreeRows.find(r => r.path === menuPath) : undefined;
    let menuRow: MappedVfsRow | undefined;
    if (menuPath != null) {
        // 行菜单优先用 VFS 列表里的行；没进列表（如物理树合成行）再按 worktree 元数据映射。
        menuRow = rows.find(r => r.path === menuPath);
        if (menuRow == null && metaForMenu != null) {
            menuRow = VfsRowMapper.mapWorktreeRow(metaForMenu, VfsRowMapper.countFilesInDir(worktreeRows, menuPath));
        }
    }

    const runBatchMove = useCallback(async (targetDir: string) => {
        const paths = [...batch.selectedIds];
        if (paths.length === 0) {
            return;
        }
        const moveParams: MoveBatchParams = {
            runtime,
            scope,
            vfs: writableVfs,
            workplace,
            sessionId,
            useUserVfsTurn,
            paths,
            targetDir,
            kindByPath: new Map(rows.map(r => [r.path, r.kind] as const)),
            dirPathSet: new Set(rows.filter(r => r.kind === 'dir').map(r => r.path)),
            currentPath,
            isProtectedPath,
            notify: showToast,
            // MoveBatchParams 回调槽位：目录改名波及当前目录时由 moveBatch 回调重映射 currentPath。
            onDirRemapped: (fromDir, toDir) => {
                setCurrentPath(VfsFileManagerManager.remapPathUnderDir(currentPath, fromDir, toDir));
            },
        };
        const result = await VfsFileManagerManager.moveBatch(moveParams);
        batch.exit();
        await reloadVfsListOnly();
        if (result.moved > 0 && result.skipped > 0) {
            showToast(coreT({key: "ui.vfs.moved_skipped", params: {moved: result.moved, skipped: result.skipped}}));
        } else if (result.moved > 0) {
            showToast(coreT({key: "ui.vfs.moved_count", params: {count: result.moved}}));
        }
    }, [batch, rows, useUserVfsTurn, runtime, scope, sessionId, writableVfs, workplace, currentPath, reloadVfsListOnly, showToast, isProtectedPath]);

    /** ZIP / 角色卡导入的共用流程：Alert 确认 → 调对应服务 → 刷新列表 → toast。
   * 文案三份独立（spec D9）；目录规则默认开启由 Core 导入链路在事务内统一保证。 */
    const runImport = useCallback((kind: BulkImportKind, targetPath: string) => {
        const title = kind === 'zip' ? coreT({key: "ui.vfs.import_zip_title"}) : coreT({key: "ui.vfs.import_card_title"});
        const successToast = kind === 'zip' ? coreT({key: "ui.vfs.zip_import_done"}) : coreT({key: "ui.vfs.card_import_done"});
        const confirmCopy = kind === 'zip' ? VfsFileManagerManager.zipImportConfirmCopy(targetPath) : VfsFileManagerManager.characterCardImportConfirmCopy(targetPath);
        Alert.alert(title, confirmCopy, [
            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
            {
                text: coreT({key: "ui.common.import"}),
                style: 'destructive',
                onPress: () => {
                    (async () => {
                        try {
                            if (kind === 'zip') {
                                const imported = await VfsZipService.importZip(runtime, scope, {confirmed: true, directoryPath: targetPath});
                                if (!imported.ok) {
                                    showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), imported.error));
                                    return;
                                }
                            } else {
                                const imported = await VfsCharacterCardService.import(runtime, scope, {confirmed: true, directoryPath: targetPath});
                                if (!imported.ok) {
                                    showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), imported.error));
                                    return;
                                }
                            }
                            await reloadVfsListOnly();
                            showToast(successToast);
                        } catch (err) {
                            showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), err));
                        }
                    })();
                },
            },
        ]);
    }, [runtime, scope, reloadVfsListOnly, showToast]);

    /**
   * 单文件导入：调单文件服务 → 有同名冲突先 Alert 确认（确认走服务挂在结果上的
   * confirm 闭包，保证写的就是用户看到的那个文件）→ 刷新列表 → toast。
   * picker 取消静默返回，不弹任何提示。
   */
    const runImportFile = useCallback(async (targetPath: string) => {
        try {
            const imported = await VfsSingleFileService.importFile(runtime, scope, {targetDir: targetPath});
            if (!imported.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), imported.error));
                return;
            }
            const result = imported.value;
            if (result.status === 'cancelled') {
                return;
            }
            if (result.status === 'needs-confirm') {
                const {conflictCount, confirm} = result;
                Alert.alert(coreT({key: "ui.vfs.import_single_title"}), VfsFileManagerManager.singleFileImportConfirmCopy(conflictCount), [
                    {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
                    {
                        text: coreT({key: "ui.common.import"}),
                        style: 'destructive',
                        onPress: () => {
                            (async () => {
                                try {
                                    const applied = await confirm();
                                    if (!applied.ok) {
                                        showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), applied.error));
                                        return;
                                    }
                                    await reloadVfsListOnly();
                                    showToast(VfsFileManagerManager.singleFileImportToast(applied.value.skippedBinary));
                                } catch (err) {
                                    showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), err));
                                }
                            })();
                        },
                    },
                ]);
                return;
            }
            await reloadVfsListOnly();
            showToast(VfsFileManagerManager.singleFileImportToast(result.skippedBinary));
        } catch (err) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), err));
        }
    }, [runtime, scope, reloadVfsListOnly, showToast]);

    /** 导入形式 sheet 的分派：三项各自走对应链路（单文件不与批量共用 Alert）。 */
    const handleImportFormAction = useCallback((form: string) => {
        const target = importSheetTarget;
        if (target == null) {
            return;
        }
        if (form === 'file') {
            runImportFile(target);
            return;
        }
        if (form === 'zip') {
            runImport('zip', target);
            return;
        }
        if (form === 'character-card') {
            runImport('character-card', target);
        }
    }, [importSheetTarget, runImport, runImportFile]);

    /**
   * 导出的统一编排：exporting 守卫 → 按 kind 分流到服务 → toast → 清状态。
   * ZIP 与单文件两条分支的骨架完全同形，共用同一把守卫（spec D7）。
   */
    const runExport = useCallback((kind: 'zip' | 'file', targetPath: string) => {
        if (exporting) {
            return;
        }
        setExporting(true);
        const task = kind === 'zip' ? VfsZipService.exportZip(runtime, scope, {directoryPath: targetPath}) : VfsSingleFileService.exportFile(runtime, scope, targetPath);
        task
            .then(result => {
                if (!result.ok) {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), result.error));
                    return;
                }
                if (result.value === 'saved') {
                    showToast(kind === 'zip' ? coreT({key: "ui.common.zip_saved"}) : coreT({key: "ui.vfs.file_saved_location"}));
                }
            })
            .catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), err)))
            .finally(() => setExporting(false));
    }, [exporting, runtime, scope, showToast]);

    const handleEntityAction = useCallback(async (action: string) => {
        if (!menuPath || !menuRow) {
            return;
        }
        const meta = worktreeRows.find(r => r.path === menuPath);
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
            if (action === 'toggle-include' && meta) {
                // 纳入状态依赖 workplace；非工作区域（如技能目录）菜单已隐藏，防御双保险
                if (workplace == null) {
                    return;
                }
                if (menuRow.kind === 'file' && meta.kind === 'file') {
                    // 纳入状态切换：规则写失败先提示，不刷新可见行。
                    const cycled = await VfsFileManagerManager.cycleFileInclusion(workplace, menuPath, meta.inclusionMode);
                    if (!cycled.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), cycled.error));
                        return;
                    }
                    const refreshed = await refreshVisibleRowsFromWorktree();
                    if (!refreshed.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), refreshed.error));
                        return;
                    }
                    await refreshSnapshotQuiet();
                    return;
                }
                if (menuRow.kind === 'dir') {
                    const nextEnabledResult = await VfsFileManagerManager.toggleDirRuleEnabled(workplace, menuPath, menuRow.ruleEnabled);
                    if (!nextEnabledResult.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), nextEnabledResult.error));
                        return;
                    }
                    const nextEnabled = nextEnabledResult.value;
                    showToast(nextEnabled ? coreT({key: "ui.vfs.rule_enabled_done"}) : coreT({key: "ui.vfs.rule_disabled_done"}));
                    setWorktreeRows(prev => prev.map(row => (row.path === menuPath && row.kind === 'dir' ? {...row, ruleState: nextEnabled ? 'rule_on' : 'rule_off'} : row)));
                    setRows(prev => prev.map(row => (row.path === menuPath ? VfsRowMapper.patchDirRuleRow(row, nextEnabled) : row)));
                    // WHY: child file inclusion/display only changes inside the toggled dir.
                    if (currentPath === menuPath || currentPath.startsWith(`${menuPath}/`)) {
                        await reload();
                    }
                    await refreshSnapshotQuiet();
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
                            const renamed = await VfsFileManagerManager.renameEntry({runtime, vfs: writableVfs, workplace, sessionId, useUserVfsTurn, oldPath: menuPath, newPath, isDir: menuRow.kind === 'dir'});
                            if (!renamed.ok) {
                                // WHY: 重命名失败的文案统一走 core formatVfsErrorForUser
                                // 的 code 文案表（ALREADY_EXISTS → 名称不能重复），与
                                // desktop 收敛到同一份映射，不再本地分支。
                                showToast(FormatError.formatVfsForUser(renamed.error));
                                return;
                            }
                            if (menuRow.kind === 'dir' && (currentPath === menuPath || currentPath.startsWith(`${menuPath}/`))) {
                                setCurrentPath(VfsFileManagerManager.remapPathUnderDir(currentPath, menuPath, newPath));
                            }
                            await reloadVfsListOnly();
                        } catch (err) {
                            showToast(FormatError.formatVfsForUser(err));
                        }
                    },
                });
                return;
            }
            if (action === 'delete') {
                Alert.alert(coreT({key: "ui.common.confirm_delete"}), coreT({key: "ui.common.delete_named_confirm", params: {name: menuRow.name}}), [
                    {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
                    {
                        text: coreT({key: "ui.common.delete"}),
                        style: 'destructive',
                        onPress: () => {
                            // Alert onPress 内定义即调的 async 体：Result 失败进 toast，异常走 catch 收尾。
                            const runDelete = async () => {
                                const deleted = await VfsFileManagerManager.deleteEntry({runtime, scope, vfs: writableVfs, path: menuPath, recursive: true, useUserVfsTurn, sessionId});
                                if (!deleted.ok) {
                                    showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), deleted.error));
                                    return;
                                }
                                await reloadVfsListOnly();
                            };
                            runDelete().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err)));
                        },
                    },
                ]);
                return;
            }
            if (action === 'export') {
                // dir 行导出 ZIP，file 行导出单文件——同一「导出」按行类型分流
                // （menuRow 在闭包内有效，见入口守卫时序注释）。
                runExport(menuRow.kind === 'file' ? 'file' : 'zip', menuPath);
                return;
            }
            if (action === 'import') {
                setImportSheetTarget(menuPath);
                return;
            }
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), error));
        }
    }, [menuPath, menuRow, worktreeRows, isProtectedPath, showToast, workplace, refreshVisibleRowsFromWorktree, refreshSnapshotQuiet, currentPath, reload, openPrompt, runtime, writableVfs, sessionId, useUserVfsTurn, root, reloadVfsListOnly, runExport]);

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
                    const created = await VfsFileManagerManager.createFile({runtime, vfs: writableVfs, sessionId, useUserVfsTurn, path});
                    if (!created.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.failed"}), created.error));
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
                    const created = await VfsFileManagerManager.createDirectory({runtime, vfs: writableVfs, workplace, sessionId, useUserVfsTurn, path, dirRule: workplace != null ? DirRuleForm.defaults(path) : undefined});
                    if (!created.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.failed"}), created.error));
                        return;
                    }
                    if (workplace != null) {
                        await reloadAfterRuleChange();
                    } else {
                        await reloadVfsListOnly();
                    }
                },
            });
            return;
        }
        if (action === 'directory-rule') {
            if (workplace == null) {
                return;
            }
            (async () => {
                try {
                    const existingRule = await VfsRepository.getDirRule(workplace, currentPath);
                    if (!existingRule.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.vfs.rule_load_failed"}), existingRule.error));
                        return;
                    }
                    const existing = existingRule.value;
                    const listRow = worktreeRows.find(r => r.path === currentPath && r.kind === 'dir');
                    let initialForm: Partial<SetDirRuleInput>;
                    if (existing != null) {
                        initialForm = DirRuleForm.toForm(existing);
                    } else {
                        initialForm = {...DirRuleForm.empty(currentPath), ruleEnabled: listRow?.kind === 'dir' ? listRow.ruleState === 'rule_on' : currentPath === root};
                    }
                    setDirRuleInitial(initialForm);
                    setDirRuleOpen(true);
                } catch (error) {
                    showToast(ToastMessage.toast(coreT({key: "ui.vfs.rule_load_failed"}), error));
                }
            })();
            return;
        }
        if (action === 'import') {
            setImportSheetTarget(currentPath);
            return;
        }
        if (action === 'export') {
            // more 菜单只出现在目录列表里，目标恒为当前目录 → ZIP 导出。
            runExport('zip', currentPath);
        }
    }, [openPrompt, currentPath, runtime, writableVfs, sessionId, useUserVfsTurn, showToast, reloadVfsListOnly, workplace, reloadAfterRuleChange, worktreeRows, root, runExport]);

    /** 目录规则 sheet 保存：写规则 → 记初值 → 刷新 + 规则快照。 */
    const saveDirRule = useCallback(async (input: SetDirRuleInput) => {
        if (workplace == null) {
            return;
        }
        const saved = await VfsRepository.setDirRule(workplace, input);
        if (!saved.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), saved.error));
            return;
        }
        setDirRuleInitial(input);
        await reloadAfterRuleChange();
    }, [workplace, reloadAfterRuleChange, showToast]);

    /** 模板拉取：确认 → sessions.pullSessionTemplate → toast（回调由宿主注入）。 */
    const runPull = useCallback(async () => {
        if (pullFromParent == null) {
            return;
        }
        setPullBusy(true);
        try {
            const pulled = await VfsRepository.pullSessionTemplate(runtime.sessions, pullFromParent.scope.sessionId);
            if (!pulled.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.sync_failed"}), pulled.error));
                return;
            }
            pullFromParent.onPulled?.();
            showToast(coreT({key: "ui.vfs.sync_done"}));
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.sync_failed"}), error));
        } finally {
            setPullBusy(false);
        }
    }, [pullFromParent, runtime, showToast]);

    const confirmPull = useCallback(() => {
        Alert.alert(coreT({key: "ui.vfs.sync_menu_title"}), coreT({key: "ui.vfs.pull_confirm"}), [
            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
            {
                text: coreT({key: "ui.vfs.sync_action"}),
                style: 'destructive',
                onPress: () => runPull().catch(() => undefined),
            },
        ]);
    }, [runPull]);

    /** 模板回推：确认 → sessions.pushSessionTemplate → toast（与 pull 镜像）。 */
    const runPush = useCallback(async () => {
        if (pushToParent == null) {
            return;
        }
        setPushBusy(true);
        try {
            const pushed = await VfsRepository.pushSessionTemplate(runtime.sessions, pushToParent.scope.sessionId);
            if (!pushed.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.push_failed"}), pushed.error));
                return;
            }
            pushToParent.onPushed?.();
            showToast(coreT({key: "ui.cloud_sync.push_done"}));
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.push_failed"}), error));
        } finally {
            setPushBusy(false);
        }
    }, [pushToParent, runtime, showToast]);

    const confirmPush = useCallback(() => {
        Alert.alert(coreT({key: "ui.vfs.push_project_title"}), coreT({key: "ui.vfs.push_confirm_mobile"}), [
            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
            {
                text: coreT({key: "ui.cloud_sync.push_action"}),
                style: 'destructive',
                onPress: () => runPush().catch(() => undefined),
            },
        ]);
    }, [runPush]);

    const handle = useMemo<VfsFileManagerHandle>(
        () => ({
            canGoUp: () => currentPath !== root,
            goUp,
            reload,
        }),
        [currentPath, root, goUp, reload],
    );

    return {
        rows,
        loading,
        currentPath,
        rootPath: root,
        pathText: pathLabel ? pathLabel(currentPath) : VfsRowMapper.pathWithLabels(currentPath, labelByPathRef.current),
        canGoUp,
        readOnly: readOnly ?? false,
        hasWorkplace: workplace != null,
        pathLabel,
        scope,
        batch,
        menuPath,
        menuRow,
        moreOpen,
        importSheetOpen: importSheetTarget != null,
        dirRuleOpen,
        dirRuleInitial,
        prompt,
        movePickerBlockedPaths: [...batch.selectedIds],
        pull: !readOnly && pullFromParent != null ? {busy: pullBusy, onPress: confirmPull} : null,
        push: !readOnly && pushToParent != null ? {busy: pushBusy, onPress: confirmPush} : null,
        actions: {
            onGoUp: goUp,
            onOpenDir: setCurrentPath,
            onOpenFile,
            onRowToggle: batch.toggle,
            // readOnly 下长按不进批量：动作占位，组件侧按 readOnly 直接不挂 onLongPress。
            onRowLongPress: readOnly ? () => undefined : batch.longPress,
            onRowMenuOpen: setMenuPath,
            onMoreOpen: () => setMoreOpen(true),
            onEntityMenuSelect: action => {
                handleEntityAction(action);
            },
            onMoreMenuSelect: handleMoreAction,
            onImportFormSelect: handleImportFormAction,
            onBatchDelete: confirmBatchDelete,
            onBatchMoveOpen: () => batch.setMovePickerOpen(true),
            onMovePickerClose: () => batch.setMovePickerOpen(false),
            onMovePickerConfirm: targetDir => {
                runBatchMove(targetDir).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), err)));
            },
            onDirRuleClose: () => setDirRuleOpen(false),
            onDirRuleSave: saveDirRule,
            onPromptCancel: () => setPrompt(null),
            onPromptSubmit: submitPrompt,
            onMenuClose: () => setMenuPath(null),
            onMoreClose: () => setMoreOpen(false),
            onImportSheetClose: () => setImportSheetTarget(null),
        },
        handle,
    };
}
