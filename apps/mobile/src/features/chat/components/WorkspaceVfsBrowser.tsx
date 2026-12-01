/**
 * 项目工作区的文件浏览器：useVfsFileManager 的状态挂在带 key 的内层组件上，
 * key 变化即整体重挂、currentPath 回到根（key 组成照抄原 ChatSessionListPanel
 * 的 project-template-*；v1.5.30~33 的教训）。
 */
import React, {useEffect, useMemo} from 'react';
import type {VfsScope, VfsService} from '@novel-master/core/vfs';
import type {WorkplaceService} from '@novel-master/core/workplace';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/useVfsFileManager';
import {VfsFileManager} from '@/ui/vfs-file-manager/VfsFileManager';

type Props = {
    projectId: string;
    vfs: VfsService;
    workplace: WorkplaceService;
    onOpenFile: (path: string) => void;
    /** Android 返回键逐级退目录的句柄落点：项目工作区的句柄 ref（宿主 ChatTabScreen 的 projectVfsRef）。 */
    handleRef: React.RefObject<VfsFileManagerHandle | null>;
    /** 目录变化通知（宿主同步系统返回状态）；不可见时宿主自行置空。 */
    onDirectoryChange?: () => void;
};

export function WorkspaceVfsBrowser({projectId, vfs, workplace, onOpenFile, handleRef, onDirectoryChange}: Props) {
    const scope = useMemo<VfsScope>(() => ({kind: 'project', projectId}), [projectId]);
    const fm = useVfsFileManager({scope, vfs, workplace, onOpenFile, rootPath: '/', onDirectoryChange});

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

    return <VfsFileManager fm={fm} />;
}
