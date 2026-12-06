/**
 * Markdown file preview with Front Matter card and themed body rendering.
 * 划词批注：仅 MD Tab + annotateEnabled；干净 HTML setDocument 后 WebView 内 Recogito。
 * plain/文本 Tab：禁用批注入口与投影。
 */
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import {FrontMatter, Text as CommonText} from '@novel-master/core/common';
import type {AnnotateDraft} from '@novel-master/core/chat';
import type {ThemeTokens} from '@/ui/theme/tokens';
import {useNovelMaster} from '@/components/app/novel-master-context';
import {VfsMarkdownPreviewEngine} from '@/lib/service/files/vfs-markdown-preview-engine';
import {chatAnnotateDraftStore} from '@novel-master/core/chat';
import {ChatComposerDraft} from '@/lib/manager/chat-composer-draft';
import {RichContentBody} from '@/ui/rich-content/RichContentBody';
import {TranscriptRichHtml} from '@/lib/logic/rich-content/prepare-transcript-rich-html';
import {RichContentLimits} from '@/lib/logic/rich-content/rich-content-limits';
import {MessageEditModal} from '@/components/chat/MessageEditModal';
import {FrontMatterDocumentHtml} from '../../lib/logic/vfs/build-front-matter-document-html';
import type {RichDocumentAnnotationMark, RichDocumentRecogitoCreatePayload} from '@/ui/webview-host/rich-document/RichDocumentBridge';
import {AnnotatePickModal} from '@/ui/vfs-file-manager/AnnotatePickModal';
import {RichDocumentWebView} from '@/ui/webview-host/rich-document/RichDocumentWebView';
import {coreT} from '@/i18n/core';

const MARKDOWN_PATH = /\.(md|markdown)$/i;

// 偏离登记：文件名 FileMarkdownPreview 与组件同名，tsx helper namespace 不得撞组件名；
// helper 主体是 markdown 预览档位判定，按内容主体起名 MarkdownPreview。
export namespace MarkdownPreview {
    // nm-style: keep-public — 预览档位判定谓词（FileEditorScreen 消费）
    export function isPath(path: string): boolean {
        return MARKDOWN_PATH.test(path);
    }
}

/**
 * 渲染档位：
 * - `markdown`：文档档，走 front-matter 拆分 + markdown 管线；
 * - `txt`：文本档（也是非 md 文件的兜底），纯文本铺开可长按复制；
 * - `rich`：富文本直读档（提示词轮/叶子全屏用）。**跳过 front-matter 拆分与
 *   扩展名判定**，直接进 WebView 富文本管线——刻意不做「伪 .md 路径」那条路：
 *   `FrontMatter.splitMarkdown` 会把 `---` 开头的正文误当 YAML，
 *   markdown-it 的 linkify 又会把 `[段名]` 渲染成坏链。
 */
export type PreviewRenderKind = 'markdown' | 'txt' | 'rich';

interface FileMarkdownPreviewProps {
    path: string;
    content: string;
    tokens: ThemeTokens;
    /** When true, WebView body expands (flex:1) — caller must not wrap WebView in ScrollView. */
    previewFill?: boolean;
    /** Tab selection: 'txt' shows raw source; 'markdown' runs the preview pipeline. */
    renderKind?: PreviewRenderKind;
    /**
   * 划词批注入口。仅 FileEditorScreen 在预览态且带会话身份（sessionId）时打开。
   * 非会话文件 / 编辑态必须为 false。plain Tab 即使为 true 也不挂 Recogito。
   */
    annotateEnabled?: boolean;
    /** annotateEnabled 时必填：写入 core 批注草稿 store 会话 Map。 */
    sessionId?: string;
}

function newAnnotateId(): string {
    return `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Wrap plain/RN markdown in ScrollView when previewFill — WebView paths skip this. */
function PreviewScrollWrap({previewFill, children}: {previewFill: boolean; children: React.ReactNode}) {
    if (!previewFill) {
        return <>{children}</>;
    }
    return (
        <ScrollView style={styles.rnBodyScroll} contentContainerStyle={styles.rnBodyContent} keyboardShouldPersistTaps="handled">
            {children}
        </ScrollView>
    );
}

export function FileMarkdownPreview({path, content, tokens, previewFill = false, renderKind = 'markdown', annotateEnabled = false, sessionId}: FileMarkdownPreviewProps) {
    const {appUi} = useNovelMaster();
    const [previewEngine, setPreviewEngine] = useState<VfsMarkdownPreviewEngine>(VfsMarkdownPreviewEngine.default());
    /** store 变更时递增，驱动 pathDrafts 同步重算（禁止仅靠滞后 useEffect 派生）。 */
    const [draftTick, setDraftTick] = useState(0);
    const [clearAnnotateSelectionSignal, setClearAnnotateSelectionSignal] = useState(0);
    const [addVisible, setAddVisible] = useState(false);
    const [pendingOriginalText, setPendingOriginalText] = useState('');
    const [pendingRenderRange, setPendingRenderRange] = useState<{renderStart: number; renderEnd: number} | null>(null);
    const [detailVisible, setDetailVisible] = useState(false);
    const [detailDraft, setDetailDraft] = useState<AnnotateDraft | null>(null);
    const [editVisible, setEditVisible] = useState(false);
    const [editingDraft, setEditingDraft] = useState<AnnotateDraft | null>(null);
    const [pickDrafts, setPickDrafts] = useState<AnnotateDraft[] | null>(null);

    const refreshPreviewEngine = useCallback(async () => {
        setPreviewEngine(await VfsMarkdownPreviewEngine.read(appUi));
    }, [appUi]);

    useEffect(() => {
        refreshPreviewEngine().catch(() => undefined);
    }, [refreshPreviewEngine]);

    const onScreenFocus = useCallback(() => {
        refreshPreviewEngine().catch(() => undefined);
    }, [refreshPreviewEngine]);
    useFocusEffect(onScreenFocus);

    /**
   * path/session 变化时在 render 期同步派生当前文件草稿。
   * 避免 useEffect 滞后一帧导致新 path 错配旧 path 的 annotations。
   */
    const pathDrafts = useMemo((): AnnotateDraft[] => {
        if (!annotateEnabled || sessionId == null || sessionId === '') {
            return [];
        }
        return chatAnnotateDraftStore.list(sessionId).filter(d => d.path === path);
    }, [annotateEnabled, sessionId, path, draftTick]);

    // 仅成对 renderStart/renderEnd 的草稿可投影（R8）。
    const recogitoMarks = useMemo((): RichDocumentAnnotationMark[] => {
        const out: RichDocumentAnnotationMark[] = [];
        for (const d of pathDrafts) {
            if (typeof d.renderStart !== 'number' || typeof d.renderEnd !== 'number' || d.renderStart < 0 || d.renderEnd <= d.renderStart) {
                continue;
            }
            out.push({
                id: d.id,
                originalText: d.originalText,
                renderStart: d.renderStart,
                renderEnd: d.renderEnd,
            });
        }
        return out;
    }, [pathDrafts]);

    useEffect(() => {
        if (!annotateEnabled || sessionId == null || sessionId === '') {
            return;
        }
        return chatAnnotateDraftStore.subscribe(changed => {
            if (changed === sessionId) {
                setDraftTick(t => t + 1);
            }
        });
    }, [annotateEnabled, sessionId]);

    const handleRecogitoCreate = useCallback((payload: RichDocumentRecogitoCreatePayload) => {
        // 采集侧已 trim（策略 b）；此处勿二次 trim，以免与 renderStart/End 错位
        const quote = payload.quote;
        if (!quote) {
            return;
        }
        setPendingOriginalText(quote);
        setPendingRenderRange({
            renderStart: payload.renderStart,
            renderEnd: payload.renderEnd,
        });
        setAddVisible(true);
    }, []);

    const handleAddConfirm = useCallback(
        async (userAnnotation: string) => {
            if (!annotateEnabled || sessionId == null || sessionId === '') {
                return;
            }
            const range = pendingRenderRange;
            chatAnnotateDraftStore.add(sessionId, {
                id: newAnnotateId(),
                path,
                originalText: pendingOriginalText,
                userAnnotation,
                ...(range
                    ? {
                            renderStart: range.renderStart,
                            renderEnd: range.renderEnd,
                        }
                    : {}),
            });
            ChatComposerDraft.refreshComposerAnnotateChips(sessionId);
            setPendingRenderRange(null);
        },
        [annotateEnabled, sessionId, path, pendingOriginalText, pendingRenderRange],
    );

    const handleAnnotateOpen = useCallback(
        (ids: readonly string[]) => {
            const matched = pathDrafts.filter(d => ids.includes(d.id));
            if (matched.length === 0) {
                return;
            }
            if (matched.length === 1) {
                setDetailDraft(matched[0]!);
                setDetailVisible(true);
                return;
            }
            setPickDrafts(matched);
        },
        [pathDrafts],
    );

    const handleDetailDelete = useCallback(() => {
        if (!sessionId || !detailDraft) {
            return;
        }
        chatAnnotateDraftStore.remove(sessionId, detailDraft.id);
        ChatComposerDraft.refreshComposerAnnotateChips(sessionId);
        setDetailVisible(false);
        setDetailDraft(null);
    }, [sessionId, detailDraft]);

    const handleDetailEdit = useCallback(() => {
        if (!detailDraft) {
            return;
        }
        setEditingDraft(detailDraft);
        setDetailVisible(false);
        setEditVisible(true);
    }, [detailDraft]);

    const handleEditConfirm = useCallback(
        async (userAnnotation: string) => {
            if (!sessionId || !editingDraft) {
                return;
            }
            chatAnnotateDraftStore.update(sessionId, editingDraft.id, {userAnnotation});
            ChatComposerDraft.refreshComposerAnnotateChips(sessionId);
            setEditingDraft(null);
        },
        [sessionId, editingDraft],
    );

    const isMdPath = MarkdownPreview.isPath(path);
    const split = useMemo(() => (isMdPath ? FrontMatter.splitMarkdown(content) : null), [content, isMdPath]);

    const fmLines = split?.frontMatterLines ?? null;
    const showFrontMatter = isMdPath && fmLines !== null;
    const fmFields = showFrontMatter ? FrontMatter.parseFields(fmLines) : [];

    /** 干净 MD 正文（禁止源串插锚注再渲染）。 */
    const mdBody = useMemo(() => {
        return isMdPath ? (split?.body ?? '').trim() : '';
    }, [isMdPath, split?.body]);

    // WebView 引擎走浏览器整页渲染，用放宽阈值（20 万字）；rn 兜底引擎维持
    // RenderHTML 的 12k FlatList 护栏（RichContentBody 内部同款判定）。
    const overLimitFor = previewEngine === 'webview' ? RichContentLimits.isWebViewDocumentOverLimit : RichContentLimits.isOverLimit;
    const mdOverLimit = overLimitFor(mdBody);

    const mdBodyHtml = useMemo(() => {
        if (!mdBody || mdOverLimit || previewEngine !== 'webview') {
            return undefined;
        }
        try {
            return TranscriptRichHtml.prepare(mdBody);
        } catch {
            return undefined;
        }
    }, [mdBody, mdOverLimit, previewEngine]);

    const mdUseWebViewPreview = previewEngine === 'webview' && isMdPath && (mdBody.length > 0 || showFrontMatter);

    const frontMatterHtml = useMemo(() => {
        if (!mdUseWebViewPreview || !showFrontMatter) {
            return undefined;
        }
        return FrontMatterDocumentHtml.build({
            fields: fmFields,
            empty: fmLines.length === 0,
        });
    }, [mdUseWebViewPreview, showFrontMatter, fmFields, fmLines]);

    /** 仅 MD Tab 挂 Recogito；plain 永不 annotate。 */
    const mdAnnotateActive = annotateEnabled === true && renderKind === 'markdown';

    const bumpClearAnnotateSelection = useCallback(() => {
        setClearAnnotateSelectionSignal(n => n + 1);
    }, []);

    const activeAnnotateWebProps = {
        annotateEnabled: true as const,
        annotations: recogitoMarks,
        onRecogitoCreate: handleRecogitoCreate,
        onAnnotateOpen: handleAnnotateOpen,
        clearAnnotateSelectionSignal,
    };
    const annotateWebProps = mdAnnotateActive ? activeAnnotateWebProps : {annotateEnabled: false as const};

    const annotateModals = (
        <>
            <MessageEditModal
                visible={addVisible}
                title={coreT({key: "ui.vfs.annotate"})}
                label={CommonText.truncate(pendingOriginalText, 80)}
                placeholder={coreT({key: "ui.vfs.annotate_desc_placeholder"})}
                confirmLabel={coreT({key: "ui.common.add"})}
                onClose={() => {
                    setAddVisible(false);
                    setPendingRenderRange(null);
                    // 取消时靠 draftTick / setAnnotations 清掉 Recogito 临时高亮（无新稿）
                    setDraftTick(t => t + 1);
                    bumpClearAnnotateSelection();
                }}
                onConfirm={handleAddConfirm}
            />
            <MessageEditModal
                visible={detailVisible}
                title={coreT({key: "ui.vfs.annotate"})}
                initialValue={detailDraft?.userAnnotation ?? ''}
                readOnly
                onClose={() => {
                    setDetailVisible(false);
                    setDetailDraft(null);
                    bumpClearAnnotateSelection();
                }}
                onEdit={handleDetailEdit}
                onDelete={handleDetailDelete}
            />
            <MessageEditModal
                visible={editVisible}
                title={coreT({key: "ui.vfs.edit_annotate_title"})}
                label={editingDraft ? CommonText.truncate(editingDraft.originalText, 80) : undefined}
                placeholder={coreT({key: "ui.vfs.annotate_desc_placeholder"})}
                initialValue={editingDraft?.userAnnotation ?? ''}
                confirmLabel={coreT({key: "ui.common.save"})}
                onClose={() => {
                    setEditVisible(false);
                    setEditingDraft(null);
                    bumpClearAnnotateSelection();
                }}
                onConfirm={handleEditConfirm}
            />
            <AnnotatePickModal
                visible={pickDrafts != null}
                drafts={pickDrafts ?? []}
                onPick={d => {
                    setPickDrafts(null);
                    setDetailDraft(d);
                    setDetailVisible(true);
                }}
                onClose={() => {
                    setPickDrafts(null);
                    bumpClearAnnotateSelection();
                }}
            />
        </>
    );

    if (!content.trim()) {
        return <Text style={[styles.empty, {color: tokens.textSecondary}]}>{coreT({key: "ui.common.empty_file"})}</Text>;
    }

    // rich 档：跳过 front-matter 拆分与扩展名判定，整段进 WebView 富文本管线。
    // 分支必须**插在下面的 plain 兜底判定之前**——`turn-1` 这类伪 path 不是 md
    // 路径，落到 `!isMdPath` 就被吃掉退化成纯文本了。
    // 200k 超限降级与 rn 引擎回退沿用既有语义（与 md 档同一套阈值/引擎开关）。
    if (renderKind === 'rich') {
        const richOverLimit = RichContentLimits.isWebViewDocumentOverLimit(content);
        if (previewEngine === 'webview') {
            let richHtml: string | undefined;
            if (!richOverLimit) {
                try {
                    richHtml = TranscriptRichHtml.prepare(content);
                } catch {
                    richHtml = undefined;
                }
            }
            return (
                <View style={[styles.root, previewFill && styles.fillRoot]}>
                    <RichDocumentWebView key={path} html={richHtml} plain={content} overLimit={richOverLimit} style={previewFill ? styles.webBody : undefined} />
                </View>
            );
        }
        return (
            <PreviewScrollWrap previewFill={previewFill}>
                <RichContentBody content={content} tokens={tokens} />
            </PreviewScrollWrap>
        );
    }

    // plain 渲染：文本 Tab，以及非 md 文件的 Markdown Tab（2026-09-19 拍板：非 md
    // 不再 markdown 化全文——# 注释变标题、缩进折叠、内嵌 html 执行等错乱不复存在，
    // 与文本 Tab 同款纯文本）。plain 不挂批注（无 WebView annotate / 无 Recogito）。
    if (renderKind === 'txt' || !isMdPath) {
        const plain = (
            <Text selectable style={[styles.plain, {color: tokens.text}]}>
                {content}
            </Text>
        );
        return <PreviewScrollWrap previewFill={previewFill}>{plain}</PreviewScrollWrap>;
    }

    // WebView（批注/富预览）优先；有正文平铺渲染正文；无正文但前元数据存在则只出前元卡片加空正文提示
    let mdNode: React.ReactNode = null;
    if (mdUseWebViewPreview || mdAnnotateActive) {
        mdNode = (
            <RichDocumentWebView
                key={path}
                html={mdBodyHtml}
                plain={mdBody}
                overLimit={mdOverLimit}
                frontMatterHtml={frontMatterHtml}
                style={previewFill ? styles.webBody : undefined}
                {...annotateWebProps}
            />
        );
    } else if (mdBody) {
        mdNode = (
            <>
                {showFrontMatter ? <FrontMatterCard tokens={tokens} fields={fmFields} empty={fmLines.length === 0} /> : null}
                <PreviewScrollWrap previewFill={previewFill}>
                    <RichContentBody content={mdBody} tokens={tokens} />
                </PreviewScrollWrap>
            </>
        );
    } else if (showFrontMatter) {
        mdNode = (
            <>
                <FrontMatterCard tokens={tokens} fields={fmFields} empty={fmLines.length === 0} />
                <Text style={{color: tokens.textSecondary, fontSize: 14}}>{coreT({key: "ui.vfs.markdown_empty_body"})}</Text>
            </>
        );
    }

    return (
        <View style={[styles.root, previewFill && mdUseWebViewPreview && styles.fillRoot, previewFill && mdAnnotateActive && styles.fillRoot]}>
            {mdNode}
            {mdAnnotateActive ? annotateModals : null}
        </View>
    );
}

interface FrontMatterCardProps {
    tokens: ThemeTokens;
    fields: {key: string; value: string}[];
    empty: boolean;
}

function FrontMatterCard({tokens, fields, empty}: FrontMatterCardProps) {
    return (
        <View
            style={[
                styles.fmCard,
                {
                    backgroundColor: tokens.bgSecondary,
                    borderColor: tokens.border,
                },
            ]}
        >
            <Text style={[styles.fmTitle, {color: tokens.textSecondary}]}>Front Matter</Text>
            {empty ? <Text style={{color: tokens.textSecondary, fontSize: 13}}>{coreT({key: "ui.vfs.fm_empty"})}</Text> : null}
            {!empty
                ? fields.map((field, index) => (
                        <View key={`${field.key}-${index}`} style={styles.fmRow}>
                            {field.key ? (
                                <Text style={[styles.fmKey, {color: tokens.textSecondary}]} numberOfLines={1}>
                                    {field.key}
                                </Text>
                            ) : null}
                            <Text style={[styles.fmValue, {color: tokens.text}]}>{field.value}</Text>
                        </View>
                    ))
                : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {gap: 16},
    fillRoot: {flex: 1, minHeight: 0},
    webBody: {flex: 1, minHeight: 0},
    rnBodyScroll: {flex: 1, minHeight: 0},
    rnBodyContent: {flexGrow: 1},
    empty: {fontSize: 14},
    plain: {fontFamily: 'monospace', fontSize: 14, lineHeight: 20},
    fmCard: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        padding: 12,
        gap: 8,
    },
    fmTitle: {
        fontSize: 12,
        fontWeight: '600',
        textTransform: 'uppercase',
        letterSpacing: 0.5,
    },
    fmRow: {gap: 2},
    fmKey: {fontSize: 12, fontWeight: '500'},
    fmValue: {fontSize: 15, lineHeight: 21},
});
