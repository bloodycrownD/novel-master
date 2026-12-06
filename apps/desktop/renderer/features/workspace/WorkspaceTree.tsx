import { useCallback, useEffect, useMemo, useState } from "react";
import type { WorkplaceListRowDto } from "@shared/ipc-types";
import { ipcWorkplaceBuildListRows } from "@/ipc/client";
import { useShellNav } from "@/providers/ShellNavProvider";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { batchIngestOverwriteMessage, type WorkspaceContextTarget } from "./workspace-context";
import { coreT } from "@shared/logic/core-i18n";
import {
    entryName,
    ancestorDirPaths,
    isTreeRowVisible,
    pathDepth,
    vfsEntryStatusText,
} from "./vfs-tree-utils";
import {
    confirmAndApplyBatchIngest,
    finalizeRowDrag,
    handleTreeDrop,
    moveVfsPathsToDir,
    prefetchExportStage,
    startPrefetchedNativeDrag,
    type BatchIngestConfirmRequest,
} from "./workspace-batch-dnd";
import {
    decodeVfsDragPayload,
    encodeVfsDragPayload,
    NM_VFS_PATHS_MIME,
    resolveDropTargetDir,
} from "./vfs-tree-dnd";

export type { WorkspaceContextTarget } from "./workspace-context";

interface WorkspaceTreeProps {
    /** 面板绑定的子树根绝对路径；null = 无可展示工作区（未选会话），渲染空态。 */
    rootPath: string | null;
    refreshToken: number;
    onOpenContextMenu: (target: WorkspaceContextTarget) => void;
    /** 列表重载成功后回调，用于同步预览 tab 删除态 */
    onRowsLoaded?: (rows: WorkplaceListRowDto[]) => void;
    /** Blank-area menu is handled on `.explorer-tree` in ExplorerPane. */
    onBlankContextMenu?: (target: Extract<WorkspaceContextTarget, { kind: "blank" }>) => void;
}

export function WorkspaceTree({
    rootPath,
    refreshToken,
    onOpenContextMenu,
    onRowsLoaded,
}: WorkspaceTreeProps) {
    const {
        previewFile,
        selectPreviewFile,
        treeExpandRequest,
        notifyWorkspaceMutated,
    } = useShellNav();
    const [rows, setRows] = useState<WorkplaceListRowDto[]>([]);
    const [expandedDirs, setExpandedDirs] = useState<Set<string>>(
        () => new Set(["/"]),
    );
    const [loading, setLoading] = useState(true);
    const [dropHighlight, setDropHighlight] = useState<string | null>(null);
    const [ingestConfirm, setIngestConfirm] =
        useState<BatchIngestConfirmRequest | null>(null);
    const [ingestBusy, setIngestBusy] = useState(false);

    const reload = useCallback(async () => {
        if (rootPath == null) {
            setRows([]);
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            const result = await ipcWorkplaceBuildListRows({ rootPath });
            if (result.ok) {
                setRows(result.data);
                onRowsLoaded?.(result.data);
                setExpandedDirs( new Set( result.data .filter((row) => row.kind === "dir") .map((row) => row.path) ) );
            }
        } finally {
            setLoading(false);
        }
    }, [rootPath, onRowsLoaded]);

    useEffect(() => {
        void reload();
    }, [reload, refreshToken]);

    useEffect(() => {
        if (!treeExpandRequest) {
            return;
        }
        setExpandedDirs((prev) => {
            const next = new Set(prev);
            for (const dir of ancestorDirPaths(treeExpandRequest.path)) {
                next.add(dir);
            }
            return next;
        });
    }, [treeExpandRequest]);

    const visibleRows = useMemo(
        () => rows.filter((row) => isTreeRowVisible(row.path, expandedDirs)),
        [rows, expandedDirs],
    );

    const toggleDir = useCallback((dirPath: string) => {
        setExpandedDirs((prev) => {
            const next = new Set(prev);
            if (next.has(dirPath)) {
                next.delete(dirPath);
            } else {
                next.add(dirPath);
            }
            return next;
        });
    }, []);

    const onMutated = useCallback(() => {
        notifyWorkspaceMutated();
    }, [notifyWorkspaceMutated]);

    const handleRowDragOver = useCallback(
        (e: React.DragEvent, row: WorkplaceListRowDto) => {
            const types = Array.from(e.dataTransfer.types);
            if (
                types.includes("Files") ||
                types.includes(NM_VFS_PATHS_MIME)
            ) {
                e.preventDefault();
                e.dataTransfer.dropEffect = types.includes(NM_VFS_PATHS_MIME) ? "move" : "copy";
                setDropHighlight(resolveDropTargetDir(row));
            }
        },
        [],
    );

    const handleRowDrop = useCallback(
        async (e: React.DragEvent, row: WorkplaceListRowDto) => {
            e.preventDefault();
            e.stopPropagation();
            setDropHighlight(null);
            const targetDir = resolveDropTargetDir(row);

            const mimeRaw = e.dataTransfer.getData(NM_VFS_PATHS_MIME);
            const mimePayload = mimeRaw ? decodeVfsDragPayload(mimeRaw) : null;
            if (mimePayload != null) {
                await moveVfsPathsToDir({
                    targetDir,
                    sourcePaths: mimePayload.paths,
                    onMoved: onMutated,
                });
                return;
            }

            await handleTreeDrop({
                targetDir,
                dataTransfer: e.dataTransfer,
                onNeedsConfirm: setIngestConfirm,
                onMutated,
            });
        },
        [onMutated],
    );

    const handleRowPointerDown = useCallback(
        (e: React.PointerEvent, row: WorkplaceListRowDto) => {
            e.stopPropagation();
            // 失败时 prefetchExportStage 内部已 toast
            void prefetchExportStage({ logicalPath: row.path });
        },
        [],
    );

    const handleRowDragStart = useCallback(
        (e: React.DragEvent, row: WorkplaceListRowDto) => {
            try {
                e.dataTransfer.setData( NM_VFS_PATHS_MIME, encodeVfsDragPayload([row.path]) );
                e.dataTransfer.effectAllowed = "copyMove";
            } catch {
                // ignore
            }
            // 主验收路径：同步 startDrag（依赖 pointerdown prefetch）
            startPrefetchedNativeDrag({
                logicalPath: row.path,
                dragEvent: e.nativeEvent,
            });
        },
        [],
    );

    if (rootPath == null) {
        return (
            <div className="explorer-tree__body explorer-tree__body--fill">
                <p className="tree-empty">{coreT({key: "ui.nav.no_session_workspace"})}</p>
            </div>
        );
    }

    if (loading) {
        return (
            <div className="explorer-tree__body explorer-tree__body--fill">
                <p className="tree-empty">{coreT({key: "ui.common.loading"})}</p>
            </div>
        );
    }

    return (
        <div className="explorer-tree__body explorer-tree__body--fill">
            {rows.length === 0 ? (
                <p className="tree-empty">{coreT({key: "ui.vfs.empty_dir"})}</p>
            ) : (
                visibleRows.map((row) => {
                    const isDir = row.kind === "dir";
                    const depth = pathDepth(row.path);
                    const expanded = isDir && expandedDirs.has(row.path);
                    const active = previewFile?.path === row.path;
                    const targetDir = resolveDropTargetDir(row);
                    const isDropTarget = dropHighlight === targetDir;
                    return (
                        <div
                            key={row.path}
                            className={`tree-node${isDir ? " tree-node--folder" : ""}${active ? " is-active" : ""}${isDropTarget ? " is-drop-target" : ""}`}
                            data-vfs-kind={row.kind}
                            style={{ paddingLeft: `${10 + depth * 14}px` }}
                            role="button"
                            tabIndex={0}
                            draggable
                            aria-expanded={isDir ? expanded : undefined}
                            onPointerDown={(e) => handleRowPointerDown(e, row)}
                            onDragStart={(e) => handleRowDragStart(e, row)}
                            onDragEnd={() => {
                                finalizeRowDrag(row.path);
                                setDropHighlight(null);
                            }}
                            onDragOver={(e) => handleRowDragOver(e, row)}
                            onDragLeave={() => setDropHighlight(null)}
                            onDrop={(e) => {
                                void handleRowDrop(e, row);
                            }}
                            onClick={() => {
                                if (isDir) {
                                    toggleDir(row.path);
                                    return;
                                }
                                selectPreviewFile(row.path, row.name);
                            }}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                onOpenContextMenu({
                                    kind: "row",
                                    rootPath,
                                    row,
                                    x: e.clientX,
                                    y: e.clientY,
                                });
                            }}
                            onKeyDown={(e) => {
                                if (e.key !== "Enter" && e.key !== " ") {
                                    return;
                                }
                                e.preventDefault();
                                if (isDir) {
                                    toggleDir(row.path);
                                    return;
                                }
                                selectPreviewFile(row.path, row.name);
                            }}
                        >
                            <span
                                className={`tree-node__chevron${isDir ? "" : " tree-node__chevron--leaf"}${expanded ? "" : " tree-node__chevron--collapsed"}`}
                                aria-hidden
                            >
                                {isDir ? "▾" : ""}
                            </span>
                            <span className="tree-node__icon">{isDir ? "📁" : "📄"}</span>
                            <span className="tree-node__label">{(row.kind === 'dir' && row.label) || (row.kind === 'file' ? row.name : entryName(row.path))}</span>
                            <span className="tree-node__meta">
                                {vfsEntryStatusText(row)}
                            </span>
                        </div>
                    );
                })
            )}
            <ConfirmModal
                open={ingestConfirm != null}
                title={coreT({key: "ui.common.overwrite_confirm_title"})}
                message={
                    ingestConfirm == null
                        ? ""
                        : batchIngestOverwriteMessage(ingestConfirm.conflictCount)
                }
                confirmLabel={coreT({key: "ui.common.overwrite"})}
                danger
                busy={ingestBusy}
                onCancel={() => setIngestConfirm(null)}
                onConfirm={async () => {
                    if (ingestConfirm == null) {
                        return;
                    }
                    setIngestBusy(true);
                    try {
                        await confirmAndApplyBatchIngest(ingestConfirm, onMutated);
                        setIngestConfirm(null);
                    } finally {
                        setIngestBusy(false);
                    }
                }}
            />
        </div>
    );
}
