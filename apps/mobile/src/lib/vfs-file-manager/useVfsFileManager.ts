/**
 * 文件浏览器的控制器 hook：编排壳。把 5 个子 hook（目录导航 / 条目动作 / 导入
 * 导出 / 模板同步 / 批量多选）组合成一个 Controller 交给 ui/vfs-file-manager 纯
 * 组件渲染，自己不持有业务逻辑；宿主只调这个 hook。
 *
 * **重挂语义**：状态搬进 hook 后只给纯组件加 key 不再重置 hook 状态，所以 hook
 * 不直接挂在长寿的宿主上，而是挂在宿主里一个「带 key 的内层组件」里（key 的
 * 组成照抄原 ChatConversationPanel 的 session-vfs 形态，v1.5.30~33 的教训）。
 * 全部子 hook 在本壳内调用，没有一个被提到宿主层。
 */
import {useCallback, useEffect, useMemo} from 'react';
import {type VfsService} from '@novel-master/core/vfs';
import {userVfsUnifiedToolTurnFlag} from '@novel-master/core/feature-flags';
import {WorkplaceScope} from '@novel-master/core/workplace';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {useRuntime} from '@/hooks/useRuntime';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/useDismissOverlaysOnBlur';
import {useToast} from '@/components/chrome/ToastHost';
import {VfsRowMapper} from '@/lib/vfs/vfs-row-mapper';
import {useVfsBatch} from './use-vfs-batch';
import {useVfsDirNavigation} from './useVfsDirNavigation';
import {useVfsEntryActions} from './useVfsEntryActions';
import {useVfsTransfer} from './useVfsTransfer';
import {useVfsTemplateSync} from './useVfsTemplateSync';
import {type MenuModel, type VfsBatchModel, type VfsFileManagerController, type VfsFileManagerHandle, type VfsFileManagerParams, type VfsToolbarModel} from './types';

export type {VfsFileManagerController, VfsFileManagerHandle, VfsFileManagerParams} from './types';

export function useVfsFileManager(params: VfsFileManagerParams): VfsFileManagerController {
    const {scope, vfs, workplace, onOpenFile, rootPath, pullFromParent, pushToParent, readOnly, onDirectoryChange, isProtectedPath, pathLabel} = params;
    const {showToast} = useToast();
    const runtime = useRuntime();
    // readOnly 模式下全部写入口已隐藏，此转换仅供写路径调用
    // （物理树类型层面无写方法，运行时不可能被写入）。
    const writableVfs = vfs as VfsService;
    const root = rootPath ?? WorkplaceScope.rootLogicalPath(scope);
    const sessionId = scope.kind === 'session' ? scope.sessionId : undefined;
    const useUserVfsTurn = sessionId != null && userVfsUnifiedToolTurnFlag.isEnabled();
    const nav = useVfsDirNavigation({scope, vfs, workplace, runtime, root, sessionId, showToast, onDirectoryChange});
    // 全选范围与 canSelect 都来自当前目录状态：rows 是全选的行集合，只读不进批量。
    // rowPaths 必须用 useMemo 系在 nav.rows 上：渲染体内直接 map 每轮生成新数组，
    // 经 selectAll → batch → batchModel → handle 一路失效到快照推送，宿主以
    // setState 反馈快照时（WorkspaceVfsBrowser 的 onModelState）就是挂载即死循环。
    const rowPaths = useMemo(() => nav.rows.map(row => row.path), [nav.rows]);
    const batch = useVfsBatch({rowPaths, canSelect: !(readOnly ?? false)});
    const transfer = useVfsTransfer({runtime, scope, reloadVfsListOnly: nav.reloadVfsListOnly, showToast});
    const entry = useVfsEntryActions({
        runtime,
        scope,
        vfs: writableVfs,
        workplace,
        sessionId,
        useUserVfsTurn,
        root,
        showToast,
        isProtectedPath,
        currentPath: nav.currentPath,
        setCurrentPath: nav.setCurrentPath,
        rows: nav.rows,
        setRows: nav.setRows,
        reload: nav.reload,
        reloadVfsListOnly: nav.reloadVfsListOnly,
        reloadAfterRuleChange: nav.reloadAfterRuleChange,
        refreshSnapshotQuiet: nav.refreshSnapshotQuiet,
        batch,
        openImportSheet: transfer.openImportSheet,
        runExport: transfer.runExport,
    });
    const sync = useVfsTemplateSync({runtime, pullFromParent, pushToParent, readOnly: readOnly ?? false, showToast, begin: transfer.begin, end: transfer.end});

    // 子 hook 的返回对象每轮换身份，方法先解出再进依赖：exhaustive-deps 对
    // `obj.method()` 调用形态只认根对象，而根对象进 effect 依赖会随勾选等状态
    // 误触发（batch.exit 的稳定引用契约见 use-vfs-batch）；解构后依赖新鲜度不变。
    const {closeOverlays, setMenuPath, setNewMenuOpen, setMoreOpen} = entry;
    const {closeImportSheet, openImportSheet} = transfer;
    const {exit: exitBatch} = batch;

    const dismissAllOverlays = useCallback(() => {
        closeOverlays();
        closeImportSheet();
        exitBatch();
    }, [closeOverlays, closeImportSheet, exitBatch]);
    useDismissOverlaysOnBlur(dismissAllOverlays);

    // 进目录即退出批量态（与旧壳一致：目录变化不保留跨目录勾选）。
    useEffect(() => {
        exitBatch();
    }, [nav.currentPath, exitBatch]);

    // 打开任一菜单前先收起导入子菜单：importSheetTarget 是行菜单与 more 菜单共用的
    // 显隐数据源，上次导入留下的目标不收起，新开的菜单会直接展开成上次的子列表。
    const openRowMenu = useCallback((path: string | null) => {
        closeImportSheet();
        setMenuPath(path);
    }, [closeImportSheet, setMenuPath]);

    const toolbar = useMemo<VfsToolbarModel>(() => {
        if (readOnly ?? false) {
            return {busy: false, canSelect: false, enterBatch: () => undefined, newMenu: null, moreMenu: null};
        }
        // busy 与横幅同源：transfer 任务在跑即 busy（模板同步也走同一把守卫置位）。
        const busy = transfer.task != null;
        const newMenu: MenuModel = {
            visible: entry.newMenuOpen,
            items: [
                {key: 'create-directory', label: coreT({key: 'ui.vfs.menu_create_directory'})},
                {key: 'create-file', label: coreT({key: 'ui.vfs.create_file'})},
            ],
            open: () => {
                closeImportSheet();
                setNewMenuOpen(true);
            },
            close: () => setNewMenuOpen(false),
            onSelect: entry.handleMoreAction,
        };
        const importSubMenu: MenuModel = {
            visible: transfer.importSheetTarget === nav.currentPath,
            items: [
                {key: 'file', label: coreT({key: 'ui.vfs.import_kind_file'})},
                {key: 'zip', label: coreT({key: 'ui.vfs.import_kind_zip'})},
                {key: 'character-card', label: coreT({key: 'ui.vfs.import_kind_card'})},
            ],
            open: () => openImportSheet(nav.currentPath),
            close: closeImportSheet,
            onSelect: transfer.runImportForm,
        };
        // 项目工作区把新建上移到标签行的 newMenu，「更多」只剩导入 / 导出 / 目录规则；
        // 其余宿主（会话工作区、技能页）没有标签行入口，「更多」照旧含新建两项。
        // busy 时传输三项置灰（新建不受影响——不占传输互斥）。
        const projectHost = scope.kind === 'project' && workplace != null;
        const transferItems: MenuModel['items'] = [
            {key: 'import', label: coreT({key: 'ui.common.import'}), disabled: busy, subMenu: importSubMenu},
            {key: 'export', label: coreT({key: 'ui.common.export'}), disabled: busy},
            {key: 'directory-rule', label: coreT({key: 'ui.vfs.menu_directory_rule'}), disabled: busy},
        ];
        const moreMenu: MenuModel = {
            visible: entry.moreOpen,
            items: projectHost
                ? transferItems
                : [
                    {key: 'create-directory', label: coreT({key: 'ui.vfs.menu_create_directory'})},
                    {key: 'create-file', label: coreT({key: 'ui.vfs.create_file'})},
                    ...(workplace != null ? transferItems : []),
                ],
            open: () => {
                closeImportSheet();
                setMoreOpen(true);
            },
            close: () => setMoreOpen(false),
            onSelect: entry.handleMoreAction,
        };
        return {busy, canSelect: true, enterBatch: batch.enterBatch, newMenu, moreMenu};
    }, [readOnly, transfer.task, entry.newMenuOpen, setNewMenuOpen, entry.handleMoreAction, entry.moreOpen, setMoreOpen, batch.enterBatch, closeImportSheet, transfer.importSheetTarget, openImportSheet, transfer.runImportForm, workplace, nav.currentPath, scope.kind]);

    const batchModel = useMemo<VfsBatchModel>(() => ({
        active: batch.active,
        count: batch.selectedCount,
        canMove: batch.selectedCount > 0,
        allSelected: batch.allSelected,
        move: () => batch.setMovePickerOpen(true),
        remove: entry.confirmBatchDelete,
        selectAll: batch.selectAll,
        exit: batch.exit,
    }), [batch, entry.confirmBatchDelete]);

    // 面包屑：根以下每段一级，label 走缓存（查不到回退段名）；只影响展示。
    const crumbs = useMemo(
        () =>
            nav.currentPath
                .split('/')
                .slice(1)
                .filter(Boolean)
                .map((seg, i, all) => {
                    const path = `/${all.slice(0, i + 1).join('/')}`;
                    return {label: nav.labelByPath.get(path) ?? seg, path};
                }),
        [nav.currentPath, nav.labelByPath],
    );

    const handle = useMemo<VfsFileManagerHandle>(
        () => ({
            canGoUp: () => nav.currentPath !== root,
            goUp: nav.goUp,
            reload: nav.reload,
            toolbar,
            batch: batchModel,
        }),
        [nav.currentPath, root, nav.goUp, nav.reload, toolbar, batchModel],
    );

    return {
        rows: nav.rows,
        loading: nav.loading,
        currentPath: nav.currentPath,
        rootPath: root,
        pathText: pathLabel ? pathLabel(nav.currentPath) : VfsRowMapper.pathWithLabels(nav.currentPath, nav.labelByPath),
        crumbs,
        goTo: nav.setCurrentPath,
        canGoUp: nav.canGoUp,
        readOnly: readOnly ?? false,
        hasWorkplace: workplace != null,
        scope,
        batch,
        toolbar,
        transfer: transfer.task,
        menuPath: entry.menuPath,
        menuRow: entry.menuRow,
        importSheetTarget: transfer.importSheetTarget,
        dirRuleOpen: entry.dirRuleOpen,
        dirRuleInitial: entry.dirRuleInitial,
        prompt: entry.prompt,
        movePickerBlockedPaths: [...batch.selectedIds],
        pull: sync.pull,
        push: sync.push,
        actions: {
            onGoUp: nav.goUp,
            onOpenDir: nav.setCurrentPath,
            onOpenFile,
            onRowToggle: batch.toggle,
            // readOnly 不进批量：状态机侧 canSelect=false 长按 no-op；组件侧不挂 onLongPress。
            onRowLongPress: batch.longPress,
            onRowMenuOpen: openRowMenu,
            onEntityMenuSelect: action => {
                entry.handleEntityAction(action).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), err)));
            },
            onImportSheetOpen: transfer.openImportSheet,
            onImportFormSelect: transfer.runImportForm,
            onBatchDelete: entry.confirmBatchDelete,
            onBatchMoveOpen: () => batch.setMovePickerOpen(true),
            onMovePickerClose: () => batch.setMovePickerOpen(false),
            onMovePickerConfirm: targetDir => {
                entry.runBatchMove(targetDir).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), err)));
            },
            onDirRuleClose: () => entry.setDirRuleOpen(false),
            onDirRuleSave: entry.saveDirRule,
            onPromptCancel: () => entry.setPrompt(null),
            onPromptSubmit: entry.submitPrompt,
            onMenuClose: () => entry.setMenuPath(null),
            onImportSheetClose: transfer.closeImportSheet,
        },
        handle,
    };
}
