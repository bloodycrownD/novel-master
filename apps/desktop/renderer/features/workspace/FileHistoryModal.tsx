import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { VfsFileHistoryEntryDto } from "@shared/ipc-types";
import { ipcVfsFileHistoryList, ipcVfsFileHistoryRestore, ipcVfsPath } from "@/ipc/client";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { showToast } from "@/components/ui/show-toast";
import { coreT } from "@shared/logic/core-i18n";

/** 文件历史面板的来源列文案（source 枚举 → 中文标签）。 */
const SOURCE_LABELS: Record<VfsFileHistoryEntryDto["source"], string> = {
    agent: "ui.vfs.file_history_source_agent",
    user: "ui.vfs.file_history_source_user",
    import: "ui.vfs.file_history_source_import",
    rename: "ui.vfs.file_history_source_rename",
    rollback: "ui.vfs.file_history_source_rollback",
    restore: "ui.vfs.file_history_source_restore",
    system: "ui.vfs.file_history_source_system",
} as const;

interface FileHistoryModalProps {
    /** 历史目标文件的树内绝对路径；null = 不渲染。 */
    readonly path: string | null;
    readonly onClose: () => void;
    /** 还原成功后回调（调用方刷新树/预览）。 */
    readonly onRestored?: () => void;
}

/**
 * 文件历史列表与单文件还原对话框（变更点 37 界面承载，验收 prd.md:232）。
 * 数据面走 Step 13 的 IPC 通道（合并已在 core 完成，renderer 直接渲染）；
 * 墓碑条目照常渲染（「删除」也是版本），还原按钮对任意条目可用。
 */
export function FileHistoryModal({ path, onClose, onRestored }: FileHistoryModalProps) {
    const [entries, setEntries] = useState<readonly VfsFileHistoryEntryDto[] | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [restoreTarget, setRestoreTarget] = useState<VfsFileHistoryEntryDto | null>(null);
    const [busy, setBusy] = useState(false);
    // 标题/确认文案用「相对归属根」的展示路径，不露内部段（§8.2）：渲染期不能发
    // IPC，effect 里 displayRelative 算好存 state；不属任何业务根回退文件名（basename），
    // 未到位前按空态渲染。
    const [displayTitle, setDisplayTitle] = useState("");

    // 拉历史条目并算展示标题：标题用「相对归属根」路径，不属任何根回退 basename
    const loadHistoryEntries = useCallback(async (targetPath: string, isCancelled: () => boolean): Promise<void> => {
        const [result, relative] = await Promise.all([
            ipcVfsFileHistoryList({ path: targetPath }),
            ipcVfsPath({ op: "displayRelative", path: targetPath }),
        ]);
        if (isCancelled()) {
            return;
        }
        if (relative.ok) {
            if (relative.data.path != null) {
                setDisplayTitle(relative.data.path);
            } else {
                const base = await ipcVfsPath({ op: "basename", path: targetPath });
                if (!isCancelled() && base.ok && base.data.path != null) {
                    setDisplayTitle(base.data.path);
                }
            }
        }
        if (result.ok) {
            setEntries(result.data.entries);
        } else {
            setLoadFailed(true);
        }
    }, []);
    useEffect(() => {
        if (path == null) {
            setEntries(null);
            setLoadFailed(false);
            setRestoreTarget(null);
            return;
        }
        let cancelled = false;
        setEntries(null);
        setLoadFailed(false);
        setRestoreTarget(null);
        void loadHistoryEntries(path, () => cancelled);
        return () => {
            cancelled = true;
        };
    }, [path, loadHistoryEntries]);

    const restore = useCallback(async () => {
        if (path == null || restoreTarget == null) {
            return;
        }
        setBusy(true);
        try {
            const result = await ipcVfsFileHistoryRestore({ path, version: restoreTarget.version });
            if (result.ok) {
                showToast(coreT({key: "ui.vfs.file_history_restored", params: {version: result.data.restoredVersion}}));
                setRestoreTarget(null);
                const reloaded = await ipcVfsFileHistoryList({ path });
                if (reloaded.ok) {
                    setEntries(reloaded.data.entries);
                }
                onRestored?.();
            } else {
                showToast(result.error.message);
            }
        } finally {
            setBusy(false);
        }
    }, [path, restoreTarget, onRestored]);

    if (path == null) {
        return null;
    }

    // 面板体四态（加载失败 / 加载中 / 空历史 / 列表）先算再渲染，不写链式三元。
    let listBody: ReactNode;
    if (loadFailed) {
        listBody = <p className="tree-empty">{coreT({key: "ui.vfs.file_history_load_failed"})}</p>;
    } else if (entries == null) {
        listBody = <p className="tree-empty">{coreT({key: "ui.common.loading"})}</p>;
    } else if (entries.length === 0) {
        listBody = <p className="tree-empty">{coreT({key: "ui.vfs.file_history_empty"})}</p>;
    } else {
        listBody = (
            <ul className="file-history-modal__list">
                {entries.map((entry) => (
                    <li key={entry.version} className="file-history-modal__row">
                        <span className="file-history-modal__version">
                            #{entry.version}
                        </span>
                        <span className="file-history-modal__time">
                            {new Date(entry.mtimeMs).toLocaleString()}
                        </span>
                        <span className="file-history-modal__source">
                            {coreT({key: SOURCE_LABELS[entry.source]})}
                        </span>
                        {entry.status === "deleted" ? (
                            <span className="file-history-modal__badge file-history-modal__badge--deleted">
                                {coreT({key: "ui.vfs.file_history_deleted"})}
                            </span>
                        ) : null}
                        {entry.isCurrent ? (
                            <span className="file-history-modal__badge file-history-modal__badge--current">
                                {coreT({key: "ui.vfs.file_history_current"})}
                            </span>
                        ) : null}
                        <button
                            type="button"
                            className="file-history-modal__restore"
                            disabled={busy}
                            onClick={() => setRestoreTarget(entry)}
                        >
                            {coreT({key: "ui.vfs.file_history_restore"})}
                        </button>
                    </li>
                ))}
            </ul>
        );
    }

    return (
        <>
            <div className="text-prompt-overlay" role="presentation" onClick={onClose}>
                <div
                    className="file-history-modal"
                    role="dialog"
                    aria-modal="true"
                    aria-label={coreT({key: "ui.vfs.file_history_title", params: {path: displayTitle}})}
                    onClick={(e) => e.stopPropagation()}
                >
                    <h3 className="file-history-modal__title">
                        {coreT({key: "ui.vfs.file_history_title", params: {path: displayTitle}})}
                    </h3>
                    {listBody}
                </div>
            </div>
            <ConfirmModal
                open={restoreTarget != null}
                title={coreT({key: "ui.vfs.file_history_restore_confirm_title"})}
                message={
                    restoreTarget == null
                        ? ""
                        : coreT({key: "ui.vfs.file_history_restore_confirm", params: {path: displayTitle, version: restoreTarget.version}})
                }
                confirmLabel={coreT({key: "ui.vfs.file_history_restore"})}
                busy={busy}
                onCancel={() => setRestoreTarget(null)}
                onConfirm={() => void restore()}
            />
        </>
    );
}
