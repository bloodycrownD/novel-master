/**
 * 项目工作区的文件浏览器：useVfsFileManager 的状态挂在带 key 的内层组件上，
 * key 变化即整体重挂、currentPath 回到根（key 组成照抄原 ChatSessionListPanel
 * 的 project-template-*；v1.5.30~33 的教训）。
 */
import React, {useEffect, useMemo, useRef} from 'react';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {MainTabBarMetrics} from '@/lib/logic/main-tab-bar/main-tab-bar-metrics';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {type VfsModelStateSnapshot} from '@/lib/model/vfs/vfs-file-manager';
import {type VfsServiceHandle, type WorkplaceHandle} from '@/lib/service/files/port/files.port';
import {coreT} from '@/lib/infra/i18n/core';
import {VfsFileManager} from '@/components/vfs/VfsFileManager';

type Props = {
    projectId: string;
    vfs: VfsServiceHandle;
    workplace: WorkplaceHandle;
    onOpenFile: (path: string) => void;
    /** 文件历史屏入口：文件行菜单「历史」项的回调（宿主导航）。 */
    onOpenFileHistory: (path: string) => void;
    /** Android 返回键逐级退目录的句柄落点：项目工作区的句柄 ref（宿主 ChatTabScreen 的 projectVfsRef）。 */
    handleRef: React.RefObject<VfsFileManagerHandle | null>;
    /** 目录变化通知（宿主同步系统返回状态）；不可见时宿主自行置空。 */
    onDirectoryChange?: () => void;
    /** toolbar / batch 变化时的状态镜像通知；null = 浏览器卸载，宿主清掉镜像。ref 不触发渲染，宿主以此驱动标签行重渲染。 */
    onModelState?: (snapshot: VfsModelStateSnapshot | null) => void;
};

export function WorkspaceVfsBrowser({projectId, vfs, workplace, onOpenFile, onOpenFileHistory, handleRef, onDirectoryChange, onModelState}: Props) {
    const insets = useSafeAreaInsets();
    // 项目工作区根按业务编号经核心层 VfsRoots 取（「编号 ↔ 路径」单源），不自拼目录约定。
    const rootPath = VfsRoots.projectWorkplace(projectId);
    const fm = useVfsFileManager({vfs, workplace, rootPath, onOpenFile, onOpenFileHistory, onDirectoryChange, moveTargetLabel: coreT({key: 'ui.vfs.workspace_root'})});

    // 句柄落到宿主 ref：系统返回键按它逐级退目录；卸载时同步清掉，避免悬句柄。
    const handle = fm.handle;
    useEffect(() => {
        handleRef.current = handle;
        return () => {
            if (handleRef.current === handle) {
                handleRef.current = null;
            }
        };
    }, [handle, handleRef]);

    // 快照按标签行消费的展示值判等后才推送：toolbar / batch 的引用链再有不稳定
    // 依赖时，值相同不重复触发宿主 setState（引用噪音在推送端吸收）。
    const {toolbar, batch} = handle;
    const {crumbs, goTo} = fm;
    // 当前目录全部行 id（与壳 hook 的 rowPaths 同源同义）：随快照交给宿主当 BatchMode 的 allIds。
    const rowIds = useMemo(() => fm.rows.map(row => row.path), [fm.rows]);
    const pushedSigRef = useRef('');
    useEffect(() => {
        const moreMenu = toolbar.moreMenu;
        const sig = [toolbar.busy, batch.active, batch.count, batch.canMove, batch.allSelected, rowIds.join(','), crumbs.map(crumb => crumb.path).join(','), moreMenu?.visible ?? false, moreMenu?.items.map(item => `${item.key}${item.disabled ? '!' : ''}`).join(',')].join('|');
        if (pushedSigRef.current === sig) {
            return;
        }
        pushedSigRef.current = sig;
        onModelState?.({toolbar, batch, rowIds, crumbs, goTo});
    }, [toolbar, batch, rowIds, crumbs, goTo, onModelState]);

    // 卸载时清掉宿主的快照镜像：浏览器不挂载后旧快照仍在，标签行会按旧快照渲染
    // 点了无反应的按钮。onModelState 经 ref 桥接，本 effect 只在卸载时跑清理。
    const notifyRef = useRef(onModelState);
    notifyRef.current = onModelState;
    useEffect(() => () => notifyRef.current?.(null), []);

    // 项目工作区显示时底部主导航也在，列表末尾留出胶囊高度（会话内的聊天工作区没有底栏，不传）。
    return <VfsFileManager fm={fm} actionsInHost bottomInset={MainTabBarMetrics.bottomClearance(insets.bottom)} />;
}
