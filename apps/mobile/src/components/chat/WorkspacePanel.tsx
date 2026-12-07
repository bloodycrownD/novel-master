/**
 * 「项目工作区」分支的宿主：项目范围的文件浏览器（无 pull / push）。
 * key 变化即整体重挂内层浏览器、路径回到根（key 组成照抄原 ChatSessionListPanel
 * 的 project-template-*）。
 */
import React from 'react';
import {View} from 'react-native';
import type {VfsService} from '@novel-master/core/vfs';
import type {WorkplaceService} from '@novel-master/core/workplace';
import type {VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import type {VfsModelStateSnapshot} from '@/lib/hooks/vfs/types';
import {workspacePanelStyles} from '@/styles/components/chat/workspace-panel.styles';
import {WorkspaceVfsBrowser} from '@/components/chat/WorkspaceVfsBrowser';

type Props = {
    projectId: string;
    /** 项目 VFS 数据源与工作区服务；由宿主（ChatTabProvider 装配面）注入，本组件不取 runtime。 */
    vfs: VfsService;
    workplace: WorkplaceService;
    /** 工作区 UI 令牌；变化即重挂内层浏览器、路径回到根。 */
    vfsRefreshKey: number;
    onOpenFile: (path: string) => void;
    /** 文件历史屏入口：透传给内层浏览器，文件行菜单挂「历史」项。 */
    onOpenFileHistory: (path: string) => void;
    /** Android 返回键逐级退目录的句柄落点：项目工作区的句柄 ref（宿主 ChatTabScreen 的 projectVfsRef）。 */
    handleRef: React.RefObject<VfsFileManagerHandle | null>;
    /** 目录变化通知（宿主同步系统返回状态）；不可见时宿主自行置空。 */
    onDirectoryChange?: () => void;
    /** toolbar / batch 变化时的状态镜像通知；null = 浏览器卸载（透传给内层浏览器）。 */
    onModelState?: (snapshot: VfsModelStateSnapshot | null) => void;
    /** 当前是否显示在屏幕上（宿主按它隐藏）；隐藏期间不参与父级重渲染。 */
    visible: boolean;
};

export const WorkspacePanel = React.memo(function Panel({projectId, vfs, workplace, vfsRefreshKey, onOpenFile, onOpenFileHistory, handleRef, onDirectoryChange, onModelState}: Props) {
    return (
        <View style={workspacePanelStyles.fill}>
            <WorkspaceVfsBrowser
                key={`project-template-${vfsRefreshKey}`}
                projectId={projectId}
                vfs={vfs}
                workplace={workplace}
                onOpenFile={onOpenFile}
                onOpenFileHistory={onOpenFileHistory}
                handleRef={handleRef}
                onDirectoryChange={onDirectoryChange}
                onModelState={onModelState}
            />
        </View>
    );
}, (prev, next) => !prev.visible && !next.visible);
