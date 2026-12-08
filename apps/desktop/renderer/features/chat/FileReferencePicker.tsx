/**
 * 只读文件/目录引用选择器：层级浏览 + 多选文件与目录。
 * 复用 worktree listRows IPC，不嵌 VfsFileManager。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { coreT } from '@shared/logic/core-i18n';
import type { WorkplaceListRowDto } from '@shared/ipc-types';
import { ipcVfsPath, ipcVfsResolveRoot, ipcWorkplaceBuildListRows } from '@/ipc/client';
import {
    isDirectChild,
} from '@/features/workspace/vfs-tree-utils';
import { ChatParts } from './composer-at-path';

type FileReferencePickerProps = {
    open: boolean;
    projectId: string;
    sessionId: string;
    onClose: () => void;
    /** 确认后插入正文的 `@path` token（目录带尾 `/`）。 */
    onConfirm: (atPathTokens: string[]) => void;
};

/** 当前目录下的直子行（不含 cwd 自身；目录与文件均显示，含隐藏文件）。 */
// nm-style: keep-local — file-reference-picker.test 直引断言直子行过滤语义（4 个调用点）；内联会破坏测试锁名。
export function listPickerChildRows( rows: readonly WorkplaceListRowDto[], currentPath: string ): WorkplaceListRowDto[] {
    return rows.filter(r => isDirectChild(currentPath, r.path));
}

export { ChatParts };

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
    // 根按业务编号经 IPC 向 main 要（界面不许自拼 `/projects/{id}/…` 模板）；
    // 渲染期不能发 IPC，根未到位前整个面板按空态渲染。
    const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
    const [rows, setRows] = useState<WorkplaceListRowDto[]>([]);
    const [currentPath, setCurrentPath] = useState<string | null>(null);
    const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
    const [selectedDirs, setSelectedDirs] = useState<Set<string>>(new Set());
    const [error, setError] = useState<string | undefined>();
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void ipcVfsResolveRoot({ scope: "sessionWorkplace", projectId, sessionId }).then((result) => {
            if (!cancelled && result.ok) {
                setWorkspaceRoot(result.data.rootPath);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [projectId, sessionId]);

    const load = useCallback(async () => {
        if (workspaceRoot == null) {
            return;
        }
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
        if (!open || workspaceRoot == null) {
            return;
        }
        // 打开时重置 cwd 与选中集；仅依赖 open/根，避免 load 引用抖动导致死循环
        setCurrentPath(workspaceRoot);
        setSelectedFiles(new Set());
        setSelectedDirs(new Set());
        void load();
    }, [open, workspaceRoot]);

    const visibleRows = useMemo(
        () => (currentPath == null ? [] : listPickerChildRows(rows, currentPath)),
        [rows, currentPath],
    );

    // 上级目录与「当前目录相对浏览根」的展示文字都是路径换算，渲染期不许发 IPC
    // （vfs-path-interface §2）：effect 里经 ipcVfsPath 算好存 state，未到位按空态。
    const [parentOfCurrent, setParentOfCurrent] = useState<string | null>(null);
    const [cwdDisplay, setCwdDisplay] = useState("");
    const loadCwdPathLabels = useCallback(async (fromPath: string, rootPath: string, isCancelled: () => boolean): Promise<void> => {
        const parent = await ipcVfsPath({ op: "dirname", path: fromPath });
        if (!isCancelled() && parent.ok && parent.data.path != null) {
            setParentOfCurrent(parent.data.path);
        }
        const relative = await ipcVfsPath({ op: "relative", path: fromPath, relativeTo: rootPath });
        if (!isCancelled() && relative.ok && relative.data.path != null) {
            setCwdDisplay(relative.data.path === "" ? "/" : relative.data.path);
        }
    }, []);
    useEffect(() => {
        if (currentPath == null || workspaceRoot == null) {
            setParentOfCurrent(null);
            setCwdDisplay("");
            return;
        }
        let cancelled = false;
        void loadCwdPathLabels(currentPath, workspaceRoot, () => cancelled);
        return () => {
            cancelled = true;
        };
    }, [currentPath, workspaceRoot, loadCwdPathLabels]);

    const canGoUp = parentOfCurrent != null && parentOfCurrent !== currentPath;
    const canConfirm = selectedFiles.size > 0 || selectedDirs.size > 0;
    const currentDirSelected = currentPath != null && selectedDirs.has(currentPath);

    const navigateInto = (dirPath: string) => {
        setCurrentPath(dirPath);
    };

    const toggleDirSelect = (dirPath: string) => {
        setSelectedDirs(prev => toggleInSet(prev, dirPath));
    };

    const selectCurrentDir = () => {
        if (currentPath != null) {
            setSelectedDirs(prev => toggleInSet(prev, currentPath));
        }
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
                        <span className="file-ref-picker__cwd" title={currentPath ?? undefined}>
                            {cwdDisplay}
                        </span>
                        <button
                            type="button"
                            className="file-ref-picker__nav-btn"
                            disabled={!canGoUp}
                            onClick={() => {
                                if (parentOfCurrent != null) {
                                    setCurrentPath(parentOfCurrent);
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
                        // 文件行读 DTO 的 `name`；目录行（DTO 无名字字段）取末段。
                        const label = row.kind === 'file' ? row.name : row.path.split('/').filter(Boolean).at(-1) ?? row.path;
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
                            const tokens = ChatParts.atPathTokensFromPickerSelection(selectedDirs, selectedFiles);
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
