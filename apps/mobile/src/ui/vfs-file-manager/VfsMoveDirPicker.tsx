/**
 * VfsFileManager 批量移动的目标目录选择弹窗（FileReferencePicker 的定向包装）。
 */
import React from 'react';
import {FileReferencePicker} from '@/components/chat/FileReferencePicker';

type Props = {
    visible: boolean;
    /** 被移动项所在的工作区根绝对路径（浏览边界）。 */
    rootPath: string;
    /** 被移动的源路径集合：自身/祖先目录不可作为目标。 */
    blockedSourcePaths: string[];
    onClose: () => void;
    onConfirmDir: (targetDir: string) => void;
};

export function VfsMoveDirPicker({
    visible,
    rootPath,
    blockedSourcePaths,
    onClose,
    onConfirmDir,
}: Props) {
    return (
        <FileReferencePicker
            visible={visible}
            mode="pick-directory"
            rootPath={rootPath}
            blockedSourcePaths={blockedSourcePaths}
            onClose={onClose}
            onConfirmDir={onConfirmDir}
        />
    );
}
