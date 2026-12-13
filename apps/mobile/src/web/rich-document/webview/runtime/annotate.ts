/**
 * rich-document 划词批注：仅 Markdown 预览挂 @recogito/text-annotator。
 *
 * Recogito **只负责**已确认草稿的高亮投影与点击打开（annotatingEnabled=false），
 * **禁止**划词即 createAnnotation（否则选区变蓝、抢走原生复制/批注菜单）。
 * 新建批注：RN menuItems「批注」→ inject 采集 → recogitoCreate。
 */
import {createTextAnnotator, type TextAnnotator, type TextAnnotationLike} from '@recogito/text-annotator';
import {post} from './post';
import {AnnotateRecogitoMap, type RecogitoTextAnnotation} from './annotate-recogito-map';
import {AnnotateCollect} from './annotate-collect';

export type AnnotateRenderMark = {
    readonly id: string;
    readonly originalText: string;
    readonly renderStart: number;
    readonly renderEnd: number;
};

export class Annotate {
    /** 是否启用（RN menuItems 开关；关掉时同步销毁 Recogito）。 */
    private static enabled = false;
    /** 宿主下发的已确认批注渲染标记。 */
    private static marks: AnnotateRenderMark[] = [];
    // createTextAnnotator 工厂返回 TextAnnotationLike 形态（未 revive 的注解），字段类型与之对齐
    /** Recogito 实例（null = 未建）。 */
    private static instance: TextAnnotator<TextAnnotationLike, TextAnnotationLike> | null = null;
    /** 已由宿主确认并投影的 draft id；用于 selectionChanged 打开详情。 */
    private static readonly knownDraftIds = new Set<string>();

    static setEnabled(enabled: boolean): void {
        Annotate.enabled = enabled === true;
        if (!Annotate.enabled) {
            Annotate.destroy();
            return;
        }
        Annotate.ensureAnnotator();
        Annotate.applyAnnotationsToAnnotator();
    }

    static setAnnotations(next: readonly AnnotateRenderMark[]): void {
        if (Array.isArray(next)) {
            Annotate.marks = next
                .map(a => ({
                    id: String(a.id ?? ''),
                    originalText: String(a.originalText ?? ''),
                    renderStart: Number(a.renderStart),
                    renderEnd: Number(a.renderEnd),
                }))
                .filter(a => a.id.length > 0 && Number.isFinite(a.renderStart) && Number.isFinite(a.renderEnd) && a.renderStart >= 0 && a.renderEnd > a.renderStart);
        } else {
            Annotate.marks = [];
        }
        Annotate.knownDraftIds.clear();
        for (const a of Annotate.marks) {
            Annotate.knownDraftIds.add(a.id);
        }
        if (!Annotate.enabled) {
            Annotate.destroy();
            return;
        }
        Annotate.ensureAnnotator();
        Annotate.applyAnnotationsToAnnotator();
    }

    /**
   * setDocument 渲染后：重建 Recogito（DOM 已换）。
   * 由 main 的 documentViewSlot.register 回调在 Preact render 之后调用。
   */
    static refreshAfterDocument(): void {
        Annotate.destroy();
        if (!Annotate.enabled) {
            return;
        }
        Annotate.ensureAnnotator();
        Annotate.applyAnnotationsToAnnotator();
    }

    static destroy(): void {
        if (Annotate.instance) {
            try {
                Annotate.instance.destroy();
            } catch {
                // ignore
            }
            Annotate.instance = null;
        }
    }

    /** 生命周期：挂 inject 采集桥；Recogito 在 ensureAnnotator 时挂到 .doc-body。 */
    static bindUi(): void {
        AnnotateCollect.bindBridge();
    }

    private static ensureAnnotator(): void {
        if (Annotate.instance) {
            return;
        }
        const body = document.querySelector('.doc-body');
        if (!(body instanceof HTMLElement)) {
            return;
        }
        const anno = createTextAnnotator(body, {
            // 划词不自动建批注，避免选区变蓝并吞掉系统选区菜单
            annotatingEnabled: false,
            // 已投影批注用下划线，不用大块蓝底
            style: {
                fill: 'transparent',
                fillOpacity: 0,
                underlineStyle: 'solid',
                underlineThickness: 2,
                underlineOffset: 1,
            },
        });
        anno.on('selectionChanged', Annotate.onSelectionChanged);
        Annotate.instance = anno;
    }

    private static applyAnnotationsToAnnotator(): void {
        if (!Annotate.instance) {
            return;
        }
        const list = AnnotateRecogitoMap.draftsToAnnotations(Annotate.marks) as RecogitoTextAnnotation[];
        // Recogito setAnnotations 接受 TextAnnotation[]；映射形状与库一致
        Annotate.instance.setAnnotations(list as Parameters<TextAnnotator['setAnnotations']>[0]);
    }

    private static onSelectionChanged(selected: unknown): void {
        if (!Array.isArray(selected) || selected.length === 0) {
            return;
        }
        const ids: string[] = [];
        for (const item of selected) {
            const id = String((item as {id?: string})?.id ?? '');
            if (id.length > 0 && Annotate.knownDraftIds.has(id)) {
                ids.push(id);
            }
        }
        if (ids.length === 0) {
            return;
        }
        post('annotateOpen', {ids});
        // 立刻取消选中：否则同一批注二次点击不触发 selectionChanged，体感卡死/极慢
        try {
            Annotate.instance?.cancelSelected();
        } catch {
            // ignore
        }
    }

    /** 宿主关弹窗时清选中，避免残留选中态拖慢下一次点击。 */
    static clearSelection(): void {
        try {
            Annotate.instance?.cancelSelected();
        } catch {
            // ignore
        }
    }
}
