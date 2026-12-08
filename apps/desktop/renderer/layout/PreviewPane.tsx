import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { coreT } from "@shared/logic/core-i18n";
import { MermaidMarkdown } from "../components/MermaidMarkdown";
import {
    createTextAnnotator,
    type TextAnnotator,
    type TextAnnotation,
} from "@recogito/text-annotator";
import "@recogito/text-annotator/text-annotator.css";
import { Button } from "../components/ui/Button";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { CodeEditor } from "../components/ui/CodeEditor";
import { ipcVfsRead, ipcVfsResolveRoot, ipcVfsWrite } from "../ipc/client";
import { showToast } from "../components/ui/show-toast";
import { formatVfsErrorForUser } from "@shared/logic/vfs";
import type { AnnotateDraft } from "@shared/logic/chat";
import { useShellNav } from "../providers/ShellNavProvider";
import { annotateDraftService } from "../features/chat/chat-annotate-draft";
import { FileHistoryModal } from "../features/workspace/FileHistoryModal";
import { PreviewEditorTabs } from "./PreviewEditorTabs";
import {
    draftsToRecogitoAnnotations,
    getSelectionOffsetsInElement,
} from "./preview-recogito";
import {
    PreviewAnnotateAddModal,
    PreviewAnnotateDetailModal,
    PreviewAnnotateFloatingBar,
    PreviewAnnotatePickModal,
} from "./PreviewAnnotateUi";

export function PreviewPane() {
    const {
        previewFile,
        projectId,
        sessionId,
        treeRefreshToken,
        notifyWorkspaceMutated,
    } = useShellNav();
    const [mode, setMode] = useState<"read" | "edit">("read");
    const [content, setContent] = useState("");
    const [savedContent, setSavedContent] = useState("");
    const [loading, setLoading] = useState(false);
    const [fileMissing, setFileMissing] = useState(false);
    const [annotateDrafts, setAnnotateDrafts] = useState<readonly AnnotateDraft[]>(
        () => annotateDraftService.list(sessionId),
    );
    const [floating, setFloating] = useState<{
        top: number;
        left: number;
    } | null>(null);
    const [addOpen, setAddOpen] = useState(false);
    const [pendingSelection, setPendingSelection] = useState("");
    const [pendingRenderStart, setPendingRenderStart] = useState<number | null>(
        null,
    );
    const [pendingRenderEnd, setPendingRenderEnd] = useState<number | null>(null);
    const [detailDraft, setDetailDraft] = useState<AnnotateDraft | null>(null);
    const [pickDrafts, setPickDrafts] = useState<AnnotateDraft[] | null>(null);
    const [saving, setSaving] = useState(false);
    const mdRootRef = useRef<HTMLDivElement | null>(null);
    const annotatorRef = useRef<TextAnnotator | null>(null);

    // markdown 预览判定（原 layout/preview-utils.ts 单消费工具整体内联）：
    // 扩展名 .md/.markdown 直接过；有扩展名不按内容猜；无扩展名按内容启发式
    // （front matter / 标题行 / 列表行）。`name` 由行数据带出（§5.3），不再截路径。
    const isMarkdown = useMemo(() => {
        if (previewFile == null) {
            return false;
        }
        if (/\.(md|markdown)$/i.test(previewFile.path)) {
            return true;
        }
        const dot = previewFile.name.lastIndexOf(".");
        if (dot > 0) {
            return false;
        }
        const trimmed = content.trim();
        return trimmed.startsWith("---") || /^#{1,6}\s/m.test(trimmed) || /^[-*+]\s/m.test(trimmed) || /^\d+\.\s/m.test(trimmed);
    }, [previewFile, content]);

    // 批注仅会话工作区文件启用（草稿按 sessionId 存取；统一路径模型下按当前
    // 会话的 workplace 前缀判定，session→project 别名映射已退役）。布尔前缀判定
    // 留在前端（vfs-path-interface §2 允许），前缀来源换成 IPC 解析出的会话工作区
    // 根——界面不自拼 `/projects/{id}/…` 模板；渲染期不能发 IPC，effect 里解析好
    // 存 state，根未到位前批注关闭。
    const [sessionWorkplaceRoot, setSessionWorkplaceRoot] = useState<string | null>(null);
    useEffect(() => {
        if (projectId == null || sessionId == null) {
            setSessionWorkplaceRoot(null);
            return;
        }
        let cancelled = false;
        void ipcVfsResolveRoot({ scope: "sessionWorkplace", projectId, sessionId }).then((result) => {
            if (!cancelled && result.ok) {
                setSessionWorkplaceRoot(result.data.rootPath);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [projectId, sessionId]);
    const annotateEnabled = mode === "read" && sessionWorkplaceRoot != null && previewFile?.path.startsWith(`${sessionWorkplaceRoot}/`) === true && isMarkdown;

    // 文件历史入口（变更点 37）：任意文件可开，数据面走 core FileHistory。
    const [historyPath, setHistoryPath] = useState<string | null>(null);
    useEffect(() => {
        setHistoryPath(null);
    }, [previewFile?.path]);

    const pathDrafts = useMemo(() => {
        if (!annotateEnabled || previewFile == null) {
            return [] as AnnotateDraft[];
        }
        return annotateDrafts.filter((d) => d.path === previewFile.path);
    }, [annotateEnabled, annotateDrafts, previewFile]);

    useEffect(() => {
        setAnnotateDrafts(annotateDraftService.list(sessionId));
        return annotateDraftService.subscribe((changed) => {
            if (changed === sessionId) {
                setAnnotateDrafts(annotateDraftService.list(sessionId));
            }
        });
    }, [sessionId]);

    const loadFile = useCallback(async () => {
        if (!previewFile) {
            setContent("");
            setSavedContent("");
            setFileMissing(false);
            return;
        }
        if (previewFile.isDeleted) {
            setFileMissing(true);
            setLoading(false);
            return;
        }
        setLoading(true);
        setFileMissing(false);
        try {
            const result = await ipcVfsRead({ path: previewFile.path });
            if (result.ok) {
                setContent(result.data.content);
                setSavedContent(result.data.content);
                setFileMissing(false);
            } else if (result.error.code === "VFS_NOT_FOUND") {
                setFileMissing(true);
            }
        } finally {
            setLoading(false);
        }
    }, [previewFile]);

    useEffect(() => {
        void loadFile();
        setMode("read");
    }, [loadFile]);

    useEffect(() => {
        if (previewFile && !previewFile.isDeleted) {
            void loadFile();
        }
    }, [treeRefreshToken, previewFile, loadFile]);

    useEffect(() => {
        if (!annotateEnabled) {
            setFloating(null);
            setAddOpen(false);
            setDetailDraft(null);
            setPickDrafts(null);
            setPendingSelection("");
            setPendingRenderStart(null);
            setPendingRenderEnd(null);
        }
    }, [annotateEnabled]);

    const openDraftsByIds = useCallback(
        (ids: readonly string[]) => {
            const matched = pathDrafts.filter((d) => ids.includes(d.id));
            if (matched.length === 0) {
                return;
            }
            if (matched.length === 1) {
                setDetailDraft(matched[0]!);
                return;
            }
            setPickDrafts(matched);
        },
        [pathDrafts],
    );

    const openDraftsByIdsRef = useRef(openDraftsByIds);
    openDraftsByIdsRef.current = openDraftsByIds;
    const pathDraftsRef = useRef(pathDrafts);
    pathDraftsRef.current = pathDrafts;

    const clearAnnotateSelection = useCallback(() => {
        try {
            annotatorRef.current?.cancelSelected();
        } catch {
            // 宿主差异忽略
        }
    }, []);

    // MD 预览根挂 Recogito（仅投影）；划词新建不走 createAnnotation，避免选区变蓝
    useEffect(() => {
        if (!annotateEnabled || loading || !isMarkdown) {
            if (annotatorRef.current != null) {
                annotatorRef.current.destroy();
                annotatorRef.current = null;
            }
            return;
        }
        const el = mdRootRef.current;
        if (el == null) {
            return;
        }

        // 本组件只会喂入完整 TextAnnotation（带 start/end 的 selector，见
        // draftsToRecogitoAnnotations），显式实例化与 annotatorRef 同形，
        // 免去 createTextAnnotator 默认 TextAnnotationLike 的宽泛回包。
        const anno = createTextAnnotator<TextAnnotation, TextAnnotation>(el, {
            annotatingEnabled: false,
            style: {
                fill: "transparent",
                fillOpacity: 0,
                underlineStyle: "solid",
                underlineThickness: 2,
                underlineOffset: 1,
            },
        });
        annotatorRef.current = anno;

        const onSelectionChanged = (selected: TextAnnotation[]) => {
            if (selected.length === 0) {
                return;
            }
            const draftIds = new Set(pathDraftsRef.current.map((d) => d.id));
            const known = selected
                .map((a) => a.id)
                .filter((id) => draftIds.has(id));
            if (known.length === 0) {
                return;
            }
            // 命中已入库 draft：只开详情，关掉添加弹层与浮动条
            setAddOpen(false);
            setFloating(null);
            openDraftsByIdsRef.current(known);
            // 立刻取消选中：否则二次点击同高亮常不触发 selectionChanged
            try {
                anno.cancelSelected();
            } catch {
                // ignore
            }
        };

        // mouseup 只更新 pending 选区 + 浮动条；禁止直开 AddModal（R6：显式批注、保留复制）
        const onMouseUp = () => {
            if (!annotateEnabled) {
                return;
            }
            const range = getSelectionOffsetsInElement(el);
            if (range == null) {
                setFloating(null);
                return;
            }
            const selection = window.getSelection();
            if (selection == null || selection.rangeCount === 0 || selection.isCollapsed) {
                setFloating(null);
                return;
            }
            const rect = selection.getRangeAt(0).getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) {
                setFloating(null);
                return;
            }
            setPendingSelection(range.quote);
            setPendingRenderStart(range.renderStart);
            setPendingRenderEnd(range.renderEnd);
            setFloating({ top: Math.max(8, rect.top - 8), left: rect.left + rect.width / 2 });
        };

        anno.on("selectionChanged", onSelectionChanged);
        el.addEventListener("mouseup", onMouseUp);

        return () => {
            el.removeEventListener("mouseup", onMouseUp);
            anno.off("selectionChanged", onSelectionChanged);
            anno.destroy();
            if (annotatorRef.current === anno) {
                annotatorRef.current = null;
            }
        };
    }, [annotateEnabled, isMarkdown, loading, content, previewFile?.path]);

    // 草稿 → Recogito 投影；仅 renderStart/End 新稿（R4 / R8）
    useEffect(() => {
        const anno = annotatorRef.current;
        if (anno == null || !annotateEnabled) {
            return;
        }
        anno.setAnnotations(draftsToRecogitoAnnotations(pathDrafts));
    }, [annotateEnabled, pathDrafts]);

    const closeAddModal = useCallback(() => {
        setAddOpen(false);
        setPendingSelection("");
        setPendingRenderStart(null);
        setPendingRenderEnd(null);
    }, []);
    const isDirty = content !== savedContent;
    const lineCount = useMemo(
        () => (content.length === 0 ? 0 : content.split("\n").length),
        [content],
    );

    const save = async () => {
        if (!previewFile || !isDirty || fileMissing) {
            return;
        }
        setSaving(true);
        try {
            const result = await ipcVfsWrite({
                path: previewFile.path,
                content,
                lastKnownContent: savedContent,
            });
            if (result.ok) {
                setSavedContent(content);
                await loadFile();
                notifyWorkspaceMutated();
            } else {
                const msg = formatVfsErrorForUser( { code: result.error.code, message: result.error.message } );
                showToast(`${coreT({key: "ui.common.save_failed"})}：${msg}`);
            }
        } finally {
            setSaving(false);
        }
    };

    const showMissing = fileMissing || previewFile?.isDeleted;

    let paneBody: ReactNode;
    if (!previewFile) {
        paneBody = (
            <div className="preview-body" id="preview-body">
                <p className="preview-empty">
                    {mode === "edit"
                        ? coreT({key: "ui.vfs.select_to_edit"})
                        : coreT({key: "ui.vfs.select_to_preview"})}
                </p>
            </div>
        );
    } else if (showMissing) {
        paneBody = (
            <div className="preview-body" id="preview-body">
                <p className="preview-empty preview-empty--deleted">
                    {coreT({key: "ui.vfs.file_missing"})}
                </p>
            </div>
        );
    } else if (loading) {
        paneBody = (
            <div className="preview-body" id="preview-body">
                <p className="preview-empty">{coreT({key: "ui.common.loading"})}</p>
            </div>
        );
    } else if (mode === "read") {
        if (isMarkdown) {
            if (content) {
                paneBody = (
                    <div className="preview-body" id="preview-body">
                        <div className="preview-markdown" ref={mdRootRef}>
                            <MermaidMarkdown content={content} />
                        </div>
                    </div>
                );
            } else {
                paneBody = (
                    <div className="preview-body" id="preview-body">
                        <p className="preview-empty">{coreT({key: "ui.common.empty_file"})}</p>
                    </div>
                );
            }
        } else {
            paneBody = (
                <div className="preview-body" id="preview-body">
                    <pre className="preview-text">{content || coreT({key: "ui.common.empty_file"})}</pre>
                </div>
            );
        }
    } else {
        paneBody = (
            <div className="preview-editor-shell">
                <CodeEditor
                    id="preview-editor"
                    aria-label={coreT({key: "ui.vfs.editor_title"})}
                    value={content}
                    languagePath={previewFile.path}
                    onChange={setContent}
                    onSave={() => void save()}
                />
                <div className="preview-editor-status">
                    <span>{coreT({key: "ui.vfs.line_count", params: {count: lineCount}})}</span>
                    <div className="preview-editor-status__right">
                        <span className="preview-editor-status__hint">{coreT({key: "ui.vfs.ctrl_s_hint"})}</span>
                        <span
                            className={
                                isDirty ? "preview-editor-status__dirty" : undefined
                            }
                        >
                            {isDirty ? coreT({key: "ui.common.unsaved_title"}) : coreT({key: "ui.common.saved"})}
                        </span>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <>
            <header className="column-header" id="preview-header" aria-label={coreT({key: "ui.vfs.preview_title"})}>
                <PreviewEditorTabs />
                <div className="column-header__actions">
                    {previewFile ? (
                        <Button
                            variant="secondary"
                            onClick={() => setHistoryPath(previewFile.path)}
                        >
                            {coreT({key: "ui.vfs.menu_file_history"})}
                        </Button>
                    ) : null}
                    <SegmentedControl
                        aria-label={coreT({key: "ui.vfs.preview_mode_label"})}
                        value={mode}
                        options={[
                            { value: "read", label: coreT({key: "ui.common.preview"}) },
                            { value: "edit", label: coreT({key: "ui.common.edit"}) },
                        ]}
                        onChange={setMode}
                    />
                    {previewFile && mode === "edit" && !showMissing ? (
                        <Button
                            variant="primary"
                            disabled={!isDirty || saving}
                            onClick={() => void save()}
                        >
                            {saving ? coreT({key: "ui.common.saving"}) : coreT({key: "ui.common.save"})}
                        </Button>
                    ) : null}
                </div>
            </header>
            <section id="preview-pane" aria-label={coreT({key: "ui.vfs.preview_title"})}>
                {paneBody}
            </section>
            <FileHistoryModal
                path={historyPath}
                onClose={() => setHistoryPath(null)}
                onRestored={() => {
                    notifyWorkspaceMutated();
                    void loadFile();
                }}
            />
            {annotateEnabled && floating != null ? (
                <PreviewAnnotateFloatingBar
                    top={floating.top}
                    left={floating.left}
                    onAdd={() => {
                        setAddOpen(true);
                        setFloating(null);
                        setDetailDraft(null);
                        setPickDrafts(null);
                        window.getSelection()?.removeAllRanges();
                    }}
                />
            ) : null}
            {annotateEnabled && previewFile != null && sessionId ? (
                <PreviewAnnotateAddModal
                    open={addOpen}
                    selectedText={pendingSelection}
                    renderStart={pendingRenderStart}
                    renderEnd={pendingRenderEnd}
                    sessionId={sessionId}
                    filePath={previewFile.path}
                    onClose={closeAddModal}
                />
            ) : null}
            {annotateEnabled && sessionId ? (
                <PreviewAnnotateDetailModal
                    open={detailDraft != null}
                    draft={detailDraft}
                    sessionId={sessionId}
                    onClose={() => {
                        setDetailDraft(null);
                        clearAnnotateSelection();
                    }}
                />
            ) : null}
            {annotateEnabled ? (
                <PreviewAnnotatePickModal
                    open={pickDrafts != null}
                    drafts={pickDrafts ?? []}
                    onPick={(d) => {
                        setPickDrafts(null);
                        setDetailDraft(d);
                    }}
                    onClose={() => {
                        setPickDrafts(null);
                        clearAnnotateSelection();
                    }}
                />
            ) : null}
        </>
    );
}
