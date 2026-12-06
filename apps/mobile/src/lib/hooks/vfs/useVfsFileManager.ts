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
import {useCallback, useEffect, useMemo, useState} from 'react';
import {Path} from '@novel-master/core/common';
import {type VfsService} from '@novel-master/core/vfs';
import {userVfsUnifiedToolTurnFlag} from '@novel-master/core/feature-flags';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {useRuntime} from '@/components/app/useRuntime';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useToast} from '@/ui/toast/toast-context';
import {useVfsBatch} from '@/lib/hooks/vfs/use-vfs-batch';
import {useVfsDirNavigation} from '@/lib/hooks/vfs/useVfsDirNavigation';
import {useVfsEntryActions} from '@/lib/hooks/vfs/useVfsEntryActions';
import {useVfsTransfer} from '@/lib/hooks/vfs/useVfsTransfer';
import {useVfsTemplateSync} from '@/lib/hooks/vfs/useVfsTemplateSync';
import {vfsMoveTargetSlot} from '@/lib/hooks/vfs/vfs-move-target-callback';
import {navigationContainerRef} from '@/lib/manager/navigation-container-ref';
import {type MenuModel, type VfsBatchModel, type VfsConfirmRequest, type VfsCrumb, type VfsFileManagerController, type VfsFileManagerHandle, type VfsFileManagerParams, type VfsToolbarModel} from '@/lib/hooks/vfs/types';

export type {VfsFileManagerController, VfsFileManagerHandle, VfsFileManagerParams} from '@/lib/hooks/vfs/types';

export function useVfsFileManager(params: VfsFileManagerParams): VfsFileManagerController {
    const {rootPath, vfs, workplace, sessionId, onOpenFile, pullFromParent, pushToParent, onOpenFileHistory, readOnly, onDirectoryChange, isProtectedPath, pathLabel, moveTargetLabel} = params;
    const {showToast} = useToast();
    const runtime = useRuntime();
    const root = rootPath;
    const useUserVfsTurn = sessionId != null && userVfsUnifiedToolTurnFlag.isEnabled();
    // 确认请求（五处删除/覆盖类确认共用一张 ConfirmDialog）：子 hook 经 askConfirm 入队，
    // 接受/取消都先把请求清空再执行回调（回调里读到的互斥/刷新闭包与弹窗打开时一致）。
    const [confirm, setConfirm] = useState<VfsConfirmRequest | null>(null);
    const acceptConfirm = useCallback(() => {
        const current = confirm;
        setConfirm(null);
        current?.onConfirm();
    }, [confirm]);
    const cancelConfirm = useCallback(() => {
        const current = confirm;
        setConfirm(null);
        current?.onCancel?.();
    }, [confirm]);
    const nav = useVfsDirNavigation({vfs, workplace, runtime, root, sessionId, showToast, onDirectoryChange});
    // 全选范围与 canSelect 都来自当前目录状态：rows 是全选的行集合，只读不进批量。
    // rowPaths 必须用 useMemo 系在 nav.rows 上：渲染体内直接 map 每轮生成新数组，
    // 经 selectAll → batch → batchModel → handle 一路失效到快照推送，宿主以
    // setState 反馈快照时（WorkspaceVfsBrowser 的 onModelState）就是挂载即死循环。
    const rowPaths = useMemo(() => nav.rows.map(row => row.path), [nav.rows]);
    const batch = useVfsBatch({rowPaths, canSelect: !(readOnly ?? false)});
    const transfer = useVfsTransfer({runtime, reloadVfsListOnly: nav.reloadVfsListOnly, showToast, askConfirm: setConfirm});
    const entry = useVfsEntryActions({
        runtime,
        vfs,
        workplace,
        sessionId,
        useUserVfsTurn,
        root,
        onOpenFileHistory,
        showToast,
        isProtectedPath,
        currentPath: nav.currentPath,
        setCurrentPath: nav.setCurrentPath,
        rows: nav.rows,
        setRows: nav.setRows,
        reload: nav.reload,
        reloadQuiet: nav.reloadQuiet,
        reloadVfsListOnly: nav.reloadVfsListOnly,
        reloadAfterRuleChange: nav.reloadAfterRuleChange,
        refreshSnapshotQuiet: nav.refreshSnapshotQuiet,
        batch,
        openImportSheet: transfer.openImportSheet,
        runExport: transfer.runExport,
        askConfirm: setConfirm,
    });
    const sync = useVfsTemplateSync({runtime, pullFromParent, pushToParent, readOnly: readOnly ?? false, showToast, begin: transfer.begin, end: transfer.end, askConfirm: setConfirm});

    // 子 hook 的返回对象每轮换身份，方法先解出再进依赖：exhaustive-deps 对
    // `obj.method()` 调用形态只认根对象，而根对象进 effect 依赖会随勾选等状态
    // 误触发（batch.exit 的稳定引用契约见 use-vfs-batch）；解构后依赖新鲜度不变。
    const {closeOverlays, setMenuPath, setMoreOpen} = entry;
    const {closeImportSheet, openImportSheet} = transfer;
    const {exit: exitBatch} = batch;

    const dismissAllOverlays = useCallback(() => {
        closeOverlays();
        closeImportSheet();
        exitBatch();
        // 确认弹窗在失焦时等同取消（取消回调照跑：如导入确认取消要 end() 收尾）。
        cancelConfirm();
    }, [closeOverlays, closeImportSheet, exitBatch, cancelConfirm]);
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
            return {busy: false, moreMenu: null};
        }
        // busy 与横幅同源：transfer 任务在跑即 busy（模板同步也走同一把守卫置位）。
        const busy = transfer.task != null;
        const importSubMenu: MenuModel = {
            visible: transfer.importSheetTarget === nav.currentPath,
            items: [
                {key: 'file', label: coreT({key: 'ui.vfs.import_kind_file'})},
                {key: 'zip', label: coreT({key: 'ui.vfs.import_kind_zip'})},
                {key: 'character-card', label: coreT({key: 'ui.vfs.import_kind_card'})},
            ],
            open: () => openImportSheet(nav.currentPath),
            // 关子列表连「更多」一起关：标题行的「更多」是锚定浮层菜单（宿主渲染），
            // 进子列表时它仍开着，子列表收起后不该再露出父菜单。
            close: () => {
                closeImportSheet();
                setMoreOpen(false);
            },
            onSelect: transfer.runImportForm,
        };
        // 「更多」= 新建目录 / 新建文件 + （有 workplace 时）导入 / 导出 / 目录规则；各宿主同一张单。
        // busy 时传输三项置灰（新建不受影响——不占传输互斥）。
        const transferItems: MenuModel['items'] = [
            {key: 'import', label: coreT({key: 'ui.common.import'}), disabled: busy, subMenu: importSubMenu},
            {key: 'export', label: coreT({key: 'ui.common.export'}), disabled: busy},
            {key: 'directory-rule', label: coreT({key: 'ui.vfs.menu_directory_rule'}), disabled: busy},
        ];
        const moreMenu: MenuModel = {
            visible: entry.moreOpen,
            items: [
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
        return {busy, moreMenu};
    }, [readOnly, transfer.task, entry.handleMoreAction, entry.moreOpen, setMoreOpen, closeImportSheet, transfer.importSheetTarget, openImportSheet, transfer.runImportForm, workplace, nav.currentPath]);

    // 「移动」入口（批量胶囊 / BatchBar 共用）：写确认回调槽（选择页确认后回本壳
    // 执行 moveBatch）并导航到 VfsMoveTarget 选择页；宿主未给面包屑根名时不接通。
    // 导航走 container ref（React 树外路径的同一条编程式导航），本 hook 不依赖 useNavigation。
    const openMoveTarget = useCallback(() => {
        if (moveTargetLabel == null) {
            return;
        }
        vfsMoveTargetSlot.set(targetDir => {
            entry.runBatchMove(targetDir).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), err), {kind: 'error'}));
        });
        navigationContainerRef.current?.navigate('VfsMoveTarget', {rootPath: root, rootLabel: moveTargetLabel, originDir: nav.currentPath, blockedPaths: [...batch.selectedIds]});
    }, [moveTargetLabel, entry, root, nav.currentPath, batch]);

    const batchModel = useMemo<VfsBatchModel>(() => ({
        active: batch.active,
        count: batch.selectedCount,
        canMove: batch.selectedCount > 0,
        allSelected: batch.allSelected,
        move: openMoveTarget,
        remove: entry.confirmBatchDelete,
        selectAll: batch.selectAll,
        exit: batch.exit,
    }), [batch, entry.confirmBatchDelete, openMoveTarget]);

    // 路径展示只取根以下各级：相对换算走核心层（有 workplace 用 service.relativePath，
    // 否则 vfs.relativePath 相对浏览根），逐级绝对路径回拼走 Path.join，前端不再自己
    // 切片拼模板。label 走缓存（按绝对路径查，查不到回退段名）；只影响展示，跳转仍用绝对路径。
    const belowRoot = useMemo(() => {
        const rel = workplace != null ? workplace.relativePath(nav.currentPath) : vfs.relativePath(nav.currentPath, root);
        if (!rel.ok) {
            return {crumbs: [] as VfsCrumb[], pathText: '/'};
        }
        const segments = rel.value.length === 0 ? [] : rel.value.split('/');
        const crumbs = segments.map((seg, index) => {
            const joined = Path.join(root, ...segments.slice(0, index + 1));
            return joined.ok ? {label: nav.labelByPath.get(joined.value) ?? seg, path: joined.value} : null;
        }).filter((crumb): crumb is VfsCrumb => crumb != null);
        return {crumbs, pathText: `/${crumbs.map(crumb => crumb.label).join('/')}`};
    }, [nav.currentPath, nav.labelByPath, root, workplace, vfs]);
    const goTo = useCallback((path: string) => nav.setCurrentPath(path === '/' ? root : path), [nav.setCurrentPath, root]);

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
        pathText: pathLabel ? pathLabel(nav.currentPath) : belowRoot.pathText,
        crumbs: belowRoot.crumbs,
        goTo,
        canGoUp: nav.canGoUp,
        readOnly: readOnly ?? false,
        hasWorkplace: workplace != null,
        rootPath: root,
        batch,
        toolbar,
        transfer: transfer.task,
        menuPath: entry.menuPath,
        menuRow: entry.menuRow,
        onOpenFileHistory: onOpenFileHistory ?? null,
        importSheetTarget: transfer.importSheetTarget,
        dirRuleOpen: entry.dirRuleOpen,
        dirRuleInitial: entry.dirRuleInitial,
        prompt: entry.prompt,
        confirm,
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
                entry.handleEntityAction(action).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), err), {kind: 'error'}));
            },
            onImportSheetOpen: transfer.openImportSheet,
            onImportFormSelect: transfer.runImportForm,
            onBatchDelete: entry.confirmBatchDelete,
            onBatchMoveOpen: openMoveTarget,
            onDirRuleClose: () => entry.setDirRuleOpen(false),
            onDirRuleSave: entry.saveDirRule,
            onPromptCancel: () => entry.setPrompt(null),
            onPromptSubmit: entry.submitPrompt,
            onConfirmAccept: acceptConfirm,
            onConfirmCancel: cancelConfirm,
            onMenuClose: () => entry.setMenuPath(null),
            // 行菜单的导入子列表收起时连行菜单一起关（行菜单是浮层，进子列表时仍开着）。
            onImportSheetClose: () => {
                transfer.closeImportSheet();
                entry.setMenuPath(null);
            },
        },
        handle,
    };
}
