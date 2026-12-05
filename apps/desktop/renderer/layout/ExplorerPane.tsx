import { useCallback, useEffect, useState } from "react";
import { coreT } from "@shared/logic/core-i18n";
import { WorkspaceHeaderActions } from "../features/workspace/WorkspaceHeaderActions";
import {
    WorkspaceTree,
    type WorkspaceContextTarget,
} from "../features/workspace/WorkspaceTree";
import { useShellNav } from "../providers/ShellNavProvider";

import { ConfirmModal } from "../components/ui/ConfirmModal";
import {
    confirmAndApplyBatchIngest,
    ensureStartDragFailureToast,
    handleTreeDrop,
    moveVfsPathsToDir,
    type BatchIngestConfirmRequest,
} from "../features/workspace/workspace-batch-dnd";
import {
    decodeVfsDragPayload,
    NM_VFS_PATHS_MIME,
} from "../features/workspace/vfs-tree-dnd";
import { batchIngestOverwriteMessage } from "../features/workspace/workspace-context";

interface ExplorerPaneProps {
    onOpenContextMenu: (target: WorkspaceContextTarget) => void;
    onBlankContextMenu: (target: Extract<WorkspaceContextTarget, { kind: "blank" }>) => void;
}

export function ExplorerPane({
    onOpenContextMenu,
    onBlankContextMenu,
}: ExplorerPaneProps) {
    const {
        workspaceRoot,
        viewId,
        treeRefreshToken,
        notifyWorkspaceMutated,
        syncPreviewTabsFromFileRows,
    } = useShellNav();
    let title: string;
    if (viewId === "projects") title = coreT({key: "ui.nav.file_browser"});
    else if (viewId === "conversation" || viewId === "subagent-conversation") title = coreT({key: "ui.nav.workspace_chat"});
    else title = coreT({key: "ui.nav.workspace_session"});
    const [dropHighlightRoot, setDropHighlightRoot] = useState(false);
    const [ingestConfirm, setIngestConfirm] =
        useState<BatchIngestConfirmRequest | null>(null);
    const [ingestBusy, setIngestBusy] = useState(false);



    useEffect(() => ensureStartDragFailureToast(), []);

    const handleBlankDragOver = useCallback((e: React.DragEvent) => {
        if ((e.target as HTMLElement).closest(".tree-node")) {
            return;
        }
        const types = Array.from(e.dataTransfer.types);
        if (types.includes("Files") || types.includes(NM_VFS_PATHS_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = types.includes(NM_VFS_PATHS_MIME) ? "move" : "copy";
            setDropHighlightRoot(true);
        }
    }, []);

    const handleBlankDrop = useCallback(
        async (e: React.DragEvent) => {
            if ((e.target as HTMLElement).closest(".tree-node")) {
                return;
            }
            if (workspaceRoot == null) {
                return;
            }
            e.preventDefault();
            setDropHighlightRoot(false);

            const mimeRaw = e.dataTransfer.getData(NM_VFS_PATHS_MIME);
            const mimePayload = mimeRaw ? decodeVfsDragPayload(mimeRaw) : null;
            if (mimePayload != null) {
                await moveVfsPathsToDir({
                    targetDir: "/",
                    sourcePaths: mimePayload.paths,
                    onMoved: notifyWorkspaceMutated,
                });
                return;
            }

            await handleTreeDrop({
                targetDir: "/",
                dataTransfer: e.dataTransfer,
                onNeedsConfirm: setIngestConfirm,
                onMutated: notifyWorkspaceMutated,
            });
        },
        [workspaceRoot, notifyWorkspaceMutated],
    );

    return (
        <>
            <header className="column-header" id="explorer-header" aria-label={coreT({key: "ui.nav.workspace"})}>
                <span className="column-header__title" id="workspace-title">
                    {title}
                </span>
                <WorkspaceHeaderActions
                    onRefresh={notifyWorkspaceMutated}
                />
            </header>
            <section id="explorer-pane" aria-label={coreT({key: "ui.nav.workspace"})}>
                <div className="workspace-trees">
                    <div
                        className="workspace-tree-panel is-visible"
                        data-workspace-panel={workspaceRoot ?? "none"}
                    >
                        <div
                            className={`explorer-tree${dropHighlightRoot && workspaceRoot != null ? " is-drop-target" : ""}`}
                            data-tree="workspace"
                            id="workspace-tree"
                            onPointerDown={(e) => {
                                // 树节点按下时不 refresh，避免 reload 替换 DOM 导致 macOS 单击丢失
                                if ((e.target as HTMLElement).closest(".tree-node")) {
                                    return;
                                }
                                notifyWorkspaceMutated();
                            }}
                            onDragOver={workspaceRoot == null ? undefined : handleBlankDragOver}
                            onDragLeave={() => setDropHighlightRoot(false)}
                            onDrop={workspaceRoot == null ? undefined : (e) => void handleBlankDrop(e)}
                            onContextMenu={(e) => {
                                if (workspaceRoot == null) {
                                    return;
                                }
                                if ((e.target as HTMLElement).closest(".tree-node")) {
                                    return;
                                }
                                e.preventDefault();
                                onBlankContextMenu({
                                    kind: "blank",
                                    rootPath: workspaceRoot,
                                    x: e.clientX,
                                    y: e.clientY,
                                });
                            }}
                        >
                            <WorkspaceTree
                                rootPath={workspaceRoot}
                                refreshToken={treeRefreshToken}
                                onOpenContextMenu={onOpenContextMenu}
                                onRowsLoaded={syncPreviewTabsFromFileRows}
                            />
                        </div>
                    </div>
                </div>
                <div
                    id="workspace-footer"
                    className={`workspace-footer${viewId === "conversation" ? "" : " hidden"}`}
                    hidden={viewId !== "conversation"}
                />
            </section>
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
                        await confirmAndApplyBatchIngest(
                            ingestConfirm,
                            notifyWorkspaceMutated,
                        );
                        setIngestConfirm(null);
                    } finally {
                        setIngestBusy(false);
                    }
                }}
            />
        </>
    );
}

export type { WorkspaceContextTarget };
