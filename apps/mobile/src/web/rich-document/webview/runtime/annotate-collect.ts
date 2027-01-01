/**
 * 划词采集：相对 .doc-body 可见文本的半开 offset / 邻域。
 * 新建批注只走 {@link AnnotateCollect.reportCreateFromSelection}（`__nmCollectRecogitoSelection`）。
 */
import {post} from './post';

/**
 * 选区在 element 文本内容中的 0-based 半开偏移（原始未 trim；与 Desktop 量测同构）。
 */
type SelectionOffsets = {readonly start: number; readonly end: number};

export const AnnotateCollect = {
    getSelectionOffsetsInElement: (element: Element, selection: Selection | null | undefined = typeof window !== 'undefined' ? window.getSelection() : null): SelectionOffsets | null => {
        if (selection == null || selection.rangeCount === 0 || selection.isCollapsed) {
            return null;
        }
        const selRange = selection.getRangeAt(0);
        if (!element.contains(selRange.startContainer) || !element.contains(selRange.endContainer)) {
            return null;
        }
        const doc = element.ownerDocument;
        if (doc == null) {
            return null;
        }
        const preRange = doc.createRange();
        preRange.selectNodeContents(element);
        preRange.setEnd(selRange.startContainer, selRange.startOffset);
        const start = preRange.toString().length;
        const selectedLen = selRange.toString().length;
        return {start, end: start + selectedLen};
    },

    /**
     * 供 RN「批注」菜单 injectJavaScript：量测 .doc-body 可见正文半开 offset，
   * 打 recogitoCreate（与 Recogito setAnnotations 同一坐标系）。
   *
   * 策略 (b)：quote 做 trim，并按 leading/trailing 空白收缩 renderStart/renderEnd，
   * 使容器正文 `slice(renderStart, renderEnd) === quote`（R4）。宿主勿二次 trim。
   */
    reportCreateFromSelection: (): void => {
        const sel = typeof window !== 'undefined' ? window.getSelection() : null;
        const rawSelected = sel?.toString() ?? '';
        const normalized = rawSelected.replace(/\u00a0/g, ' ');
        const quote = normalized.trim();
        if (!quote) {
            return;
        }
        const body = document.querySelector('.doc-body');
        if (body == null) {
            return;
        }
        const offsets = AnnotateCollect.getSelectionOffsetsInElement(body, sel);
        if (offsets == null) {
            return;
        }
        const leadingWs = normalized.length - normalized.trimStart().length;
        const trailingWs = normalized.length - normalized.trimEnd().length;
        const renderStart = offsets.start + leadingWs;
        const renderEnd = offsets.end - trailingWs;
        if (renderStart >= renderEnd) {
            return;
        }
        post('recogitoCreate', {
            quote,
            renderStart,
            renderEnd,
        });
    },

    /** 挂到 window，供 RichDocumentWebView.injectJavaScript 触发（仅 Recogito 采集）。 */
    bindBridge: (): void => {
        window.__nmCollectRecogitoSelection = () => {
            AnnotateCollect.reportCreateFromSelection();
        };
    },
} as const;

declare global {
    interface Window {
        /** 生产挂载：RN inject → recogitoCreate。 */
        __nmCollectRecogitoSelection?: () => void;
    }
}
