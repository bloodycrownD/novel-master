import { useCallback, useEffect, useState } from "react";
import { coreT } from "@shared/logic/core-i18n";
import { useShellNav } from "../providers/ShellNavProvider";
import { previewTabKey } from "./preview-tab-utils";
import { ipcVfsPath } from "../ipc/client";

export function PreviewEditorTabs() {
    const {
        previewTabs,
        activePreviewKey,
        selectPreviewFile,
        closePreviewTab,
    } = useShellNav();

    // 悬停标题显示「相对归属根」的路径（§8.2，不再裸露整条绝对路径）：渲染期
    // 不能发 IPC，effect 里逐 tab 经 ipcVfsPath displayRelative 算好存 state；
    // 未到位前按空标题渲染。
    const [titles, setTitles] = useState<Record<string, string>>({});
    // 逐 tab 的悬停标题：displayRelative 展示路径，不属任何业务根回退 tab 名。
    const loadTabTitles = useCallback(async (isCancelled: () => boolean): Promise<void> => {
        const entries = await Promise.all(previewTabs.map(async (tab) => {
            const rel = await ipcVfsPath({ op: "displayRelative", path: tab.path });
            return [previewTabKey(tab.path), rel.ok && rel.data.path != null ? rel.data.path : tab.name] as const;
        }));
        if (!isCancelled()) {
            setTitles(Object.fromEntries(entries));
        }
    }, [previewTabs]);
    useEffect(() => {
        let cancelled = false;
        void loadTabTitles(() => cancelled);
        return () => {
            cancelled = true;
        };
    }, [previewTabs, loadTabTitles]);

    if (previewTabs.length === 0) {
        return <div className="preview-editor-tabs preview-editor-tabs--empty" />;
    }

    return (
        <div
            className="preview-editor-tabs"
            role="tablist"
            aria-label={coreT({key: "ui.vfs.tabs_title"})}
        >
            {previewTabs.map((tab) => {
                const key = previewTabKey(tab.path);
                const isActive = key === activePreviewKey;
                const isDeleted = tab.isDeleted === true;
                return (
                    <div
                        key={key}
                        className={`preview-editor-tabs__tab${isActive ? " is-active" : ""}${isDeleted ? " is-deleted" : ""}`}
                        role="presentation"
                    >
                        <button
                            type="button"
                            className="preview-editor-tabs__label"
                            role="tab"
                            aria-selected={isActive}
                            title={isDeleted ? coreT({key: "ui.vfs.tab_deleted_suffix", params: {path: titles[key] ?? ""}}) : titles[key] ?? ""}
                            onClick={() => selectPreviewFile(tab.path, tab.name)}
                        >
                            {tab.name}
                        </button>
                        <button
                            type="button"
                            className="preview-editor-tabs__close"
                            aria-label={coreT({key: "ui.common.close"})}
                            onClick={(event) => {
                                event.stopPropagation();
                                closePreviewTab(tab.path);
                            }}
                        >
                            ×
                        </button>
                    </div>
                );
            })}
        </div>
    );
}
