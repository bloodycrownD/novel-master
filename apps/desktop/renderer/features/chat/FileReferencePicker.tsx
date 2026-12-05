/**
 * 只读文件/目录引用选择器：层级浏览 + 多选文件与目录。
 * 复用 worktree listRows IPC，不嵌 VfsFileManager。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { coreT } from '@shared/logic/core-i18n';
import type { WorkplaceListRowDto } from '@shared/ipc-types';
import { ipcWorkplaceBuildListRows } from '@/ipc/client';
import {
    isDirectChild,
    parentLogicalPath,
} from '@/features/workspace/vfs-tree-utils';
import { composerAtPath } from './composer-at-path';

type FileReferencePickerProps = {
    open: boolean;
    projectId: string;
    sessionId: string;
    onClose: () => void;
    /** 确认后插入正文的 `@path` token（目录带尾 `/`）。 */
    onConfirm: (atPathTokens: string[]) => void;
};

function basename(path: string): string {
    const parts = path.split('/').filter(Boolean);
    return parts[parts.length - 1] ?? path;
}

/** 当前目录下的直子行（不含 cwd 自身；目录与文件均显示，含隐藏文件）。 */
// nm-style: keep-local — file-reference-picker.test 直引断言直子行过滤语义（4 个调用点）；内联会破坏测试锁名。
export function listPickerChildRows( rows: readonly WorkplaceListRowDto[], currentPath: string ): WorkplaceListRowDto[] {
    return rows.filter(r => isDirectChild(currentPath, r.path));
}

export { composerAtPath };

function toggleInSet(prev: Set<string>, path: string): Set<string> {
    const next = new Set(prev);
    if (next.has(path)) {
        next.delete(path);
    } else {
        next.add(path);
    }
    return next;
}

export function FileReferencePicker({
    open,
    projectId,
    sessionId,
    onClose,
    onConfirm,
}: FileReferencePickerProps) {
    // cwd 初始为会话工作区根（rows 是全树绝对路径，从 `/` 起步会列到全库顶层）。
    const workspaceRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;
    const [rows, setRows] = useState<WorkplaceListRowDto[]>([]);
    const [currentPath, setCurrentPath] = useState(workspaceRoot);
    const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
    const [selectedDirs, setSelectedDirs] = useState<Set<string>>(new Set());
    const [error, setError] = useState<string | undefined>();
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(undefined);
        // 文件引用选择器列会话工作区（与 `@` 类型提示同域，决定 A 的面板口径）。
        const result = await ipcWorkplaceBuildListRows({ rootPath: workspaceRoot });
        setLoading(false);
        if (!result.ok) {
            setError(result.error.message);
            setRows([]);
            return;
        }
        setRows(result.data);
    }, [workspaceRoot]);

    useEffect(() => {
        if (!open) {
            return;
        }
        // 打开时重置 cwd 与选中集；仅依赖 open/scope，避免 load 引用抖动导致死循环
        setCurrentPath(workspaceRoot);
        setSelectedFiles(new Set());
        setSelectedDirs(new Set());
        void load();
    }, [open, workspaceRoot]);

    const visibleRows = useMemo(
        () => listPickerChildRows(rows, currentPath),
        [rows, currentPath],
    );

    const parentPath = parentLogicalPath(currentPath);
    const canGoUp = parentPath != null;
    const canConfirm = selectedFiles.size > 0 || selectedDirs.size > 0;
    const currentDirSelected = selectedDirs.has(currentPath);

    const navigateInto = (dirPath: string) => {
        setCurrentPath(dirPath);
    };

    const toggleDirSelect = (dirPath: string) => {
        setSelectedDirs(prev => toggleInSet(prev, dirPath));
    };

    const selectCurrentDir = () => {
        setSelectedDirs(prev => toggleInSet(prev, currentPath));
    };

    const toggleFile = (path: string) => {
        setSelectedFiles(prev => toggleInSet(prev, path));
    };

    if (!open) {
        return null;
    }

    return (
        <div className="file-ref-picker" role="dialog" aria-modal="true">
            <div className="file-ref-picker__backdrop" onClick={onClose} />
            <div className="file-ref-picker__panel">
                <header className="file-ref-picker__head">
                    <h3>{coreT({key: "ui.chat.reference_files"})}</h3>
                    <p className="file-ref-picker__hint">{coreT({key: "ui.chat.file_ref_hint"})}</p>
                    <div className="file-ref-picker__nav">
                        <span className="file-ref-picker__cwd" title={currentPath}>
                            {currentPath}
                        </span>
                        <button
                            type="button"
                            className="file-ref-picker__nav-btn"
                            disabled={!canGoUp}
                            onClick={() => {
                                if (parentPath != null) {
                                    setCurrentPath(parentPath);
                                }
                            }}
                        >
                            {coreT({key: "ui.chat.parent_dir"})}
                        </button>
                        <button
                            type="button"
                            className="file-ref-picker__nav-btn"
                            onClick={selectCurrentDir}
                        >
                            {currentDirSelected ? coreT({key: "ui.chat.deselect_current_folder"}) : coreT({key: "ui.chat.select_current_folder"})}
                        </button>
                    </div>
                </header>
                {error ? <p className="file-ref-picker__error">{error}</p> : null}
                <ul className="file-ref-picker__list">
                    {loading ? <li className="file-ref-picker__empty">{coreT({key: "ui.common.loading"})}</li> : null}
                    {!loading && visibleRows.length === 0 ? (
                        <li className="file-ref-picker__empty">{coreT({key: "ui.chat.pick_file_empty"})}</li>
                    ) : null}
                    {visibleRows.map(row => {
                        const label = basename(row.path) || row.path;
                        if (row.kind === 'dir') {
                            const checked = selectedDirs.has(row.path);
                            return (
                                <li key={`d:${row.path}`}>
                                    <div
                                        className={`file-ref-picker__row file-ref-picker__row--split${checked ? ' is-selected' : ''}`}
                                    >
                                        <button
                                            type="button"
                                            className="file-ref-picker__check"
                                            aria-label={coreT({key: "ui.chat.pick_dir_aria", params: {label}})}
                                            aria-pressed={checked}
                                            onClick={() => toggleDirSelect(row.path)}
                                        >
                                            <span aria-hidden>{checked ? '☑' : '☐'}</span>
                                        </button>
                                        <button
                                            type="button"
                                            className="file-ref-picker__enter"
                                            aria-label={coreT({key: "ui.chat.enter_dir_aria", params: {label}})}
                                            onClick={() => navigateInto(row.path)}
                                        >
                                            <span aria-hidden>📁</span>
                                            <span className="file-ref-picker__label">{label}/</span>
                                            <span className="file-ref-picker__chevron" aria-hidden>
                                                ›
                                            </span>
                                        </button>
                                    </div>
                                </li>
                            );
                        }
                        const checked = selectedFiles.has(row.path);
                        return (
                            <li key={`f:${row.path}`}>
                                <div
                                    className={`file-ref-picker__row file-ref-picker__row--split${checked ? ' is-selected' : ''}`}
                                >
                                    <button
                                        type="button"
                                        className="file-ref-picker__check"
                                        aria-label={coreT({key: "ui.chat.pick_file_aria", params: {label}})}
                                        aria-pressed={checked}
                                        onClick={() => toggleFile(row.path)}
                                    >
                                        <span aria-hidden>{checked ? '☑' : '☐'}</span>
                                    </button>
                                    <button
                                        type="button"
                                        className="file-ref-picker__enter"
                                        aria-label={coreT({key: "ui.chat.pick_file_aria", params: {label}})}
                                        onClick={() => toggleFile(row.path)}
                                    >
                                        <span aria-hidden>📄</span>
                                        <span className="file-ref-picker__label">{label}</span>
                                    </button>
                                </div>
                            </li>
                        );
                    })}
                </ul>
                <footer className="file-ref-picker__foot">
                    <button type="button" onClick={onClose}>
                        {coreT({key: "ui.common.cancel"})}
                    </button>
                    <button
                        type="button"
                        className="file-ref-picker__confirm"
                        disabled={!canConfirm}
                        onClick={() => {
                            const tokens = composerAtPath.tokensFromPickerSelection(selectedDirs, selectedFiles);
                            if (!tokens.ok) {
                                return;
                            }
                            onConfirm(tokens.value);
                            onClose();
                        }}
                    >
                        {coreT({key: "ui.common.confirm_alt"})}
                    </button>
                </footer>
            </div>
        </div>
    );
}
