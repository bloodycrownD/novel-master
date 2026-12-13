/**
 * composer-input 编辑器核心（web 单引擎 overlay；纯 TS + 原生 DOM，不引框架）。
 *
 * 结构：高亮层 div（流内、document 高度真源、pointer-events:none）+ 透明 textarea
 * （absolute inset:0 上层）。滚动同步、高度测量全在同一内核内完成，无跨引擎时序差。
 *
 * 真源口径（对齐 code-editor 受控桥）：打字时 web 自持真源——input → 原子删拦截 →
 * `post('change')` 上报，RN 收 change 只更新草稿、**不回写**（v1.5.9 的 IME 防线）；
 * 只有外部变化（水化 / typeahead 点选 / chips 插入 / 发送清空 / 全屏回填）才走
 * `ComposerEditor.applyText`，内部 suppressChange 包裹 + 内容相同短路防回环。
 *
 * 兼容约束：老 Android WebView 解析期即报 SyntaxError，禁用 lookbehind 等 ES2018 之后
 * 的正则/语法特性；target es2018（build-webview.mjs）。
 *
 * 文件名 editor.ts 按内容主体起名 ComposerEditor：与 code-editor 的同名
 * editor.ts（CodeEditor）区分，域前缀自解释。
 */
import {ComposerHighlight} from '@/lib/logic/chat/composer-highlight';
import {type AtomicDeleteRange, AtomicRangeDelete} from '@/lib/logic/webview-host/composer-input/atomic-range-delete';
import {Html} from '@/lib/logic/webview-host/composer-input/html';
import {PromptMacroInput} from '@/lib/logic/agents/prompt-macro-input';
import {ClampIndex} from '@web/shared/clamp-index';
import {post} from './bridge';
import type {ComposerMetrics, ComposerMode, ComposerTheme, InitPayload} from './model';

/** 高度上报死区：变化不超过该值不发消息（防亚像素抖动刷消息）。 */
const HEIGHT_EPSILON = 0.5;

/** init 未达前的封顶兜底（metrics.maxHeight 缺省时回落）。 */
const DEFAULT_MAX_HEIGHT = 160;

/** init 未达前的兜底口径；init 一到即被宿主 metrics 覆盖。 */
const DEFAULT_METRICS: ComposerMetrics = {
    fontSize: 16,
    lineHeight: 22,
    paddingH: 4,
    paddingV: 6,
    minHeight: 56,
    maxHeight: DEFAULT_MAX_HEIGHT,
};

/* ------------------------------------------------------------------ *
 * 纯函数层（jest 直测；不触碰 DOM）
 * ------------------------------------------------------------------ */

/** 高亮段统一形状（token 与宏两源归一，渲染只有一份）。 */
type HighlightSegment = {
    readonly highlighted: boolean;
    readonly text: string;
};

type ComposerEditorState = {
    readonly root: HTMLDivElement;
    readonly highlight: HTMLDivElement;
    readonly input: HTMLTextAreaElement;
    mode: ComposerMode;
    /** 外部写入期间置位：input 一律不上报 change（程序化赋值本不触发 input，双保险）。 */
    suppressChange: boolean;
    metrics: ComposerMetrics;
    /** 上次真源（打字序列的对账基准）。 */
    lastText: string;
    /** 上次上报的高度；null = 尚未上报过（init 后首发一次）。 */
    lastHeight: number | null;
    /** 上次选区（去重：同一位置不重复上报）。 */
    lastSelection: {start: number; end: number} | null;
    measureScheduled: boolean;
    /** init 到齐后才测高上报：init 前是兜底口径，报出去只会多一次抖动。 */
    initialized: boolean;
    /** 高度上报闸门（工厂参数 heightReport）：false 时整条测高链在 scheduleMeasure 一层就关掉。 */
    heightReport: boolean;
};

/** 挂载选项：仅 heightReport 一项（其余装配口径不变）。 */
type MountComposerEditorOptions = {
    /**
   * 是否上报 heightChange（缺省 true = 旧包行为）。
   * 关闭后闸门在 `scheduleMeasure` 一层就关掉整条测高链：input / keyup / applyText
   * 的每键调用直接早退（连 rAF 都不排），ResizeObserver 也不注册——用于高度改由
   * 文档内布局消化的宿主（合成包 dock）。
   */
    readonly heightReport?: boolean;
};

export class ComposerEditor {
    /** composer 编辑器运行时槽（模块内 holder，对象管理）。 */
    private static readonly composerRuntime = {
        /** 当前挂载的编辑器实例状态（null = 未挂载）。 */
        active: null as ComposerEditorState | null,
        /** 事件解绑钩子栈（destroy 时先逐个调用再清空）。 */
        unbinds: [] as Array<() => void>,
    };

    /** 按区间切分正文：区间外照原文，区间内标高亮（区间互不重叠且按序）。 */
    private static segmentsFromRanges(text: string, ranges: readonly AtomicDeleteRange[]): HighlightSegment[] {
        if (ranges.length === 0) {
            return [{highlighted: false, text}];
        }
        const segments: HighlightSegment[] = [];
        let cursor = 0;
        for (const range of ranges) {
            if (cursor < range.start) {
                segments.push({
                    highlighted: false,
                    text: text.slice(cursor, range.start),
                });
            }
            segments.push({
                highlighted: true,
                text: text.slice(range.start, range.end),
            });
            cursor = range.end;
        }
        if (cursor < text.length) {
            segments.push({highlighted: false, text: text.slice(cursor)});
        }
        return segments;
    }

    /** 双模式分段来源：token 走 splitComposerTokenSegments，宏走 findWhitelistMacroRanges。 */
    private static highlightSegments(text: string, mode: ComposerMode): readonly HighlightSegment[] {
        if (mode === 'prompt-macro') {
            return ComposerEditor.segmentsFromRanges(text, PromptMacroInput.findWhitelistMacroRanges(text));
        }
        return ComposerHighlight.splitTokenSegments(text).map(segment => ({
            highlighted: segment.kind === 'token',
            text: segment.text,
        }));
    }

    /**
   * 高亮层 HTML（桌面 `renderComposerAtPathHighlightHtml` / `renderPromptMacroHighlightHtml`
   * 逐项照搬，双模式仅分段来源不同）：非高亮段转义 + 高亮段 span；
   * 末尾换行在 pre-wrap 下需占位，否则与 textarea 高度错位；空串用零宽空格撑住行盒。
   */
    static renderHighlightHtml(text: string, mode: ComposerMode): string {
        if (text === '') {
            return '&#8203;';
        }
        let html = '';
        for (const segment of ComposerEditor.highlightSegments(text, mode)) {
            html += segment.highlighted ? `<span class="composer-input__token">${Html.escape(segment.text)}</span>` : Html.escape(segment.text);
        }
        if (text.endsWith('\n')) {
            html += '<br/>';
        }
        return html;
    }

    /** 按 mode 取原子删候选区间：chat 链 = token 区间，宏链 = 白名单宏区间。 */
    static atomicDeleteRanges(text: string, mode: ComposerMode): readonly AtomicDeleteRange[] {
        return mode === 'prompt-macro' ? PromptMacroInput.findWhitelistMacroRanges(text) : ComposerHighlight.tokenRanges(text);
    }

    /**
   * 单次删除命中高亮区间时整段摘除（web 侧原子删，RN 侧零变换逻辑）。
   * @returns 整段删除后的新串；无需拦截时返回 null（走内核默认差分）
   */
    static resolveAtomicDelete(prev: string, next: string, mode: ComposerMode): string | null {
        return AtomicRangeDelete.tryAtomicRangeDelete(prev, next, ComposerEditor.atomicDeleteRanges(prev, mode));
    }

    private static commonPrefixLength(a: string, b: string): number {
        const max = Math.min(a.length, b.length);
        let index = 0;
        while (index < max && a[index] === b[index]) {
            index++;
        }
        return index;
    }

    /**
   * 原子删改写后的光标落点：删除窗起点与高亮区间起点取前。
   *
   * 两个公共前缀即可精确得到：`prev↔raw` 的前缀长 = 删除窗起点，
   * `prev↔resolved` 的前缀长 = 被摘除区间的起点（区间整段消失，差异必从此处开始）。
   * 命中区间时两者都合法，取前不会把光标推到被删内容右侧。
   */
    static resolveAtomicCaret(prev: string, raw: string, resolved: string): number {
        return Math.min(ComposerEditor.commonPrefixLength(prev, raw), ComposerEditor.commonPrefixLength(prev, resolved));
    }

    /** change 上报闸门：suppressChange 期间、或文本与上次真源相同 → 短路（防回环）。 */
    static shouldReportChange(next: string, last: string, suppress: boolean): boolean {
        return !suppress && next !== last;
    }

    /**
   * 内容高度按 metrics 归一：封顶后 textarea 自身内滚。
   * @returns 需上报的高度；null 表示本帧不上报（maxHeight=null 的不限高模式
   * 无生产消费方，不下发）
   */
    static resolveReportedHeight(contentHeight: number, metrics: ComposerMetrics): number | null {
        if (metrics.maxHeight == null) {
            return null;
        }
        return Math.min(metrics.maxHeight, Math.max(metrics.minHeight, contentHeight));
    }

    /* ------------------------------------------------------------------ *
   * DOM 层（webview 内单实例）
   * ------------------------------------------------------------------ */

    private static listen(target: EventTarget, type: string, handler: (event: Event) => void): () => void {
        const listener = handler as EventListener;
        target.addEventListener(type, listener);
        return () => target.removeEventListener(type, listener);
    }

    private static finiteOr(value: unknown, fallback: number): number {
        return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    }

    /** payload 宽松取值：坏字段回落兜底，不让宿主一处笔误打挂输入区。 */
    private static coerceMetrics(value: unknown): ComposerMetrics {
        const raw = (value ?? {}) as Partial<ComposerMetrics>;
        return {
            fontSize: ComposerEditor.finiteOr(raw.fontSize, DEFAULT_METRICS.fontSize),
            lineHeight: ComposerEditor.finiteOr(raw.lineHeight, DEFAULT_METRICS.lineHeight),
            paddingH: ComposerEditor.finiteOr(raw.paddingH, DEFAULT_METRICS.paddingH),
            paddingV: ComposerEditor.finiteOr(raw.paddingV, DEFAULT_METRICS.paddingV),
            minHeight: ComposerEditor.finiteOr(raw.minHeight, DEFAULT_METRICS.minHeight),
            // null = 不限高（全屏）为显式语义，只在字段缺失时才回落默认封顶
            maxHeight: raw.maxHeight === null ? null : ComposerEditor.finiteOr(raw.maxHeight, DEFAULT_MAX_HEIGHT),
        };
    }

    /** 高亮重渲：内容与滚动位置一起对齐（渲染后行宽可能变化）。 */
    private static renderHighlight(state: ComposerEditorState): void {
        state.highlight.innerHTML = ComposerEditor.renderHighlightHtml(state.input.value, state.mode);
        ComposerEditor.syncScroll(state);
    }

    /** 同引擎滚动同步：高亮层跟随 textarea（零跨引擎时序差）。 */
    private static syncScroll(state: ComposerEditorState): void {
        state.highlight.scrollTop = state.input.scrollTop;
    }

    private static measureByClamp(state: ComposerEditorState): void {
        // 上报闸门的第一道（与 scheduleMeasure 的早退同口径，保留是为了让本函数被
        // bindViewportCaretGuard 直接调用时也不误上报）：heightReport:false 时本函数
        // 整体早退。真正的空转大头在上一层的 scheduleMeasure——那里已经把 rAF 与
        // ResizeObserver 一并关掉了。
        if (!state.heightReport) {
            return;
        }
        if (!state.initialized) {
            return;
        }
        const reported = ComposerEditor.resolveReportedHeight(state.highlight.scrollHeight, state.metrics);
        if (reported == null) {
            return;
        }
        if (state.lastHeight != null && Math.abs(reported - state.lastHeight) <= HEIGHT_EPSILON) {
            return;
        }
        state.lastHeight = reported;
        post('heightChange', {height: reported});
    }

    /** rAF 合并测高：一帧内多次内容变化只测量一次。 */
    private static scheduleMeasure(state: ComposerEditorState): void {
        // 测高闸门就在这一层：heightReport:false 时 input / keyup / applyText /
        // applyMetrics 的逐次调用直接早退，连 rAF 都不排（否则每键一次空回调）。
        // ResizeObserver 在 bindEditorEvents 里按同一开关条件注册，两处合起来才是
        // 「整条测高链关掉」，不是「只关掉最后那发消息」。
        if (!state.heightReport) {
            return;
        }
        if (state.measureScheduled) {
            return;
        }
        state.measureScheduled = true;
        requestAnimationFrame(() => {
            state.measureScheduled = false;
            if (ComposerEditor.composerRuntime.active === state) {
                ComposerEditor.measureByClamp(state);
            }
        });
    }

    /** 记录当前 DOM 选区但不上报（外部写入时宿主已知，避免回环）。 */
    private static rememberSelection(state: ComposerEditorState): void {
        state.lastSelection = {
            start: state.input.selectionStart,
            end: state.input.selectionEnd,
        };
    }

    private static reportSelection(state: ComposerEditorState): void {
        const next = {
            start: state.input.selectionStart,
            end: state.input.selectionEnd,
        };
        const last = state.lastSelection;
        if (last != null && last.start === next.start && last.end === next.end) {
            return;
        }
        state.lastSelection = next;
        post('selectionChange', next);
    }

    /* ---- host 下行应用的对外入口 ---- */

    /** 不限高模式（当前无生产消费方，保留为协议能力）：容器铺满视口（CSS 类），textarea 与高亮层去掉封顶。 */
    static resolveUnbounded(metrics: ComposerMetrics): boolean {
        return metrics.maxHeight == null;
    }

    static applyMetrics(metrics: ComposerMetrics): void {
        const state = ComposerEditor.composerRuntime.active;
        if (state == null) {
            return;
        }
        state.metrics = metrics;
        state.root.style.fontSize = `${metrics.fontSize}px`;
        state.root.style.lineHeight = `${metrics.lineHeight}px`;
        const padding = `${metrics.paddingV}px ${metrics.paddingH}px`;
        state.highlight.style.padding = padding;
        state.input.style.padding = padding;
        state.highlight.style.minHeight = `${metrics.minHeight}px`;
        // 不限高（全屏）时交给 flex 全高容器：去掉封顶，textarea 自身仍可内滚
        state.highlight.style.maxHeight = metrics.maxHeight == null ? 'none' : `${metrics.maxHeight}px`;
        // 容器高度=内容高度的流式布局在限高模式正确；全屏须显式撑满视口，否则
        // 触摸区只到内容底部（`.composer-input` 默认无高度，靠 CSS 类补 height:100%）。
        state.root.classList.toggle('composer-input--unbounded', ComposerEditor.resolveUnbounded(metrics));
        ComposerEditor.scheduleMeasure(state);
    }

    static applyTheme(theme: ComposerTheme | null | undefined): void {
        const state = ComposerEditor.composerRuntime.active;
        if (state == null || theme == null) {
            return;
        }
        const root = document.documentElement;
        if (theme.background) {
            root.style.setProperty('--bg', theme.background);
        }
        if (theme.text) {
            root.style.setProperty('--text', theme.text);
        }
        if (theme.textSecondary) {
            root.style.setProperty('--text-secondary', theme.textSecondary);
        }
        if (theme.primary) {
            root.style.setProperty('--primary', theme.primary);
        }
        // primaryMuted / selection 现已进入 shared/host-theme 的 HostTheme 超集
        // （chat-conversation 合成包 9 键超集把 selection 并入 THEME_VARS）。本包仍保留
        // 直写并行分支：旧链的 `ComposerEditor.applyTheme` 口径冻结、不改走 HostTheme.apply（行为零变化）。
        if (theme.primaryMuted) {
            root.style.setProperty('--primary-muted', theme.primaryMuted);
        }
        if (theme.selection) {
            root.style.setProperty('--selection', theme.selection);
        }
    }

    static applyDisabled(disabled: boolean): void {
        const state = ComposerEditor.composerRuntime.active;
        if (state == null) {
            return;
        }
        // readOnly 而非 disabled：文本仍可选中/滚动，光标与键盘链路保持现状
        state.input.readOnly = disabled;
        state.root.classList.toggle('composer-input--disabled', disabled);
    }

    static applyPlaceholder(placeholder: string | null | undefined): void {
        const state = ComposerEditor.composerRuntime.active;
        if (state == null) {
            return;
        }
        state.input.placeholder = typeof placeholder === 'string' ? placeholder : '';
    }

    static applyMode(mode: ComposerMode): void {
        const state = ComposerEditor.composerRuntime.active;
        if (state == null) {
            return;
        }
        state.mode = mode === 'prompt-macro' ? 'prompt-macro' : 'composer-token';
        ComposerEditor.renderHighlight(state);
    }

    /**
   * 外部写入（水化 / 点选 / chips / 清空 / 回填）：内容相同短路，suppressChange 包裹。
   * @param selectionStart 省略则保持内核写值后的光标位置
   */
    static applyText(text: string, selectionStart?: number, selectionEnd?: number): void {
        const state = ComposerEditor.composerRuntime.active;
        if (state == null) {
            return;
        }
        const next = typeof text === 'string' ? text : '';
        if (state.input.value !== next) {
            state.suppressChange = true;
            try {
                state.input.value = next;
            } finally {
                state.suppressChange = false;
            }
            state.lastText = next;
            ComposerEditor.renderHighlight(state);
            ComposerEditor.scheduleMeasure(state);
            // 外部写入后广播文本变化：同文档内的合成包 dock 靠它重渲 typeahead 浮层
            // （否则 setText 之后浮层停在旧候选上）。纯本地 CustomEvent，不走 postMessage
            // 跨桥；旧包内没有监听方，空发无害。
            document.dispatchEvent(new CustomEvent('composer:text-changed', {detail: next}));
        }
        if (selectionStart != null) {
            ComposerEditor.applySelection(selectionStart, selectionEnd ?? selectionStart);
        } else {
            ComposerEditor.rememberSelection(state);
        }
    }

    /** 纯光标设置（value 不动；宏链挂载置顶 {0,0} 一拍）。 */
    static applySelection(start: number, end: number): void {
        const state = ComposerEditor.composerRuntime.active;
        if (state == null) {
            return;
        }
        const length = state.input.value.length;
        const from = ClampIndex.clamp(start, length);
        const to = ClampIndex.clamp(end, length);
        state.input.setSelectionRange(from, Math.max(from, to));
        ComposerEditor.rememberSelection(state);
    }

    static applyInit(payload: Partial<InitPayload> | null | undefined): void {
        const state = ComposerEditor.composerRuntime.active;
        if (state == null) {
            return;
        }
        const init = payload ?? {};
        ComposerEditor.applyMetrics(ComposerEditor.coerceMetrics(init.metrics));
        ComposerEditor.applyTheme(init.theme);
        ComposerEditor.applyPlaceholder(init.placeholder);
        ComposerEditor.applyDisabled(init.disabled === true);
        ComposerEditor.applyMode(init.mode === 'prompt-macro' ? 'prompt-macro' : 'composer-token');
        state.initialized = true;
        // 首发高度：init 之前只有兜底口径（报出去反而多一次抖动），init 到齐后主动测一次
        ComposerEditor.scheduleMeasure(state);
    }

    static blur(): void {
        ComposerEditor.composerRuntime.active?.input.blur();
    }

    /* ---- 事件装配 ---- */

    private static bindEditorEvents(state: ComposerEditorState): Array<() => void> {
        const {input, highlight} = state;
        const unbind: Array<() => void> = [];

        const onInput = () => {
            const prev = state.lastText;
            const raw = input.value;
            const resolved = ComposerEditor.resolveAtomicDelete(prev, raw, state.mode);
            if (resolved != null) {
                const caret = ComposerEditor.resolveAtomicCaret(prev, raw, resolved);
                input.value = resolved;
                input.setSelectionRange(caret, caret);
            }
            const text = resolved ?? raw;
            state.lastText = text;
            ComposerEditor.renderHighlight(state);
            if (ComposerEditor.shouldReportChange(text, prev, state.suppressChange)) {
                post('change', {text});
            }
            ComposerEditor.reportSelection(state);
            ComposerEditor.scheduleMeasure(state);
        };

        const onFocus = () => {
            post('focus', {});
        };
        const onBlur = () => {
            // 失焦清去重基准：下次聚焦的同位置选区仍需上报
            state.lastSelection = null;
            post('blur', {});
        };
        const onScroll = () => {
            ComposerEditor.syncScroll(state);
        };

        const unsubscribers = [
            ComposerEditor.listen(input, 'input', onInput),
            ComposerEditor.listen(input, 'focus', onFocus),
            ComposerEditor.listen(input, 'blur', onBlur),
            ComposerEditor.listen(input, 'scroll', onScroll),
            // select/keyup/click 与 document 级 selectionchange（IME 与点选）共同驱动上报；
            // reportSelection 内部去重，重复触发不会刷消息
            ComposerEditor.listen(input, 'select', () => ComposerEditor.reportSelection(state)),
            ComposerEditor.listen(input, 'keyup', () => ComposerEditor.reportSelection(state)),
            ComposerEditor.listen(input, 'click', () => ComposerEditor.reportSelection(state)),
            ComposerEditor.listen(document, 'selectionchange', () => {
                if (document.activeElement === input) {
                    ComposerEditor.reportSelection(state);
                }
            }),
        ];
        unbind.push(...unsubscribers);

        // 测高闸门（scheduleMeasure 那层）之外的第二处：heightReport:false 时干脆不注册
        // RO——否则每次布局变化都产出一条只会立刻早退的空回调，Android WebView 上是纯开销。
        if (state.heightReport && typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(() => ComposerEditor.scheduleMeasure(state));
            observer.observe(highlight);
            unbind.push(() => observer.disconnect());
        }
        return unbind;
    }

    /**
   * 键盘/视口变化的保守光标可见策略。
   *
   * textarea 不暴露「滚动到光标」API，插入符可见性由内核自身保证（spike 双轨已验）；
   * 这里只做一件不抢滚动的事：内核重排（键盘起落引发的高度变化）偶尔把 scrollTop
   * 归零，导致光标被滚出可视区——「焦点仍在 + 高度刚变 + 之前确在滚动位置」三条件
   * 同时成立时复原 scrollTop。其余情况完全交给内核，不主动 scrollIntoView。
   */
    private static bindViewportCaretGuard(state: ComposerEditorState): Array<() => void> {
        let lastScrollTop = state.input.scrollTop;
        let lastClientHeight = state.input.clientHeight;
        let pending = false;

        const apply = () => {
            if (pending) {
                return;
            }
            pending = true;
            requestAnimationFrame(() => {
                pending = false;
                if (ComposerEditor.composerRuntime.active !== state) {
                    return;
                }
                const {input} = state;
                const heightChanged = input.clientHeight !== lastClientHeight;
                if (heightChanged && document.activeElement === input && input.scrollTop === 0 && lastScrollTop > 0) {
                    input.scrollTop = lastScrollTop;
                }
                lastScrollTop = input.scrollTop;
                lastClientHeight = input.clientHeight;
                ComposerEditor.syncScroll(state);
                ComposerEditor.measureByClamp(state);
            });
        };

        const unbind = [ComposerEditor.listen(window, 'resize', apply), ComposerEditor.listen(window, 'orientationchange', apply)];
        const viewport = window.visualViewport;
        if (viewport != null) {
            unbind.push(ComposerEditor.listen(viewport, 'resize', apply), ComposerEditor.listen(viewport, 'scroll', apply));
        }
        return unbind;
    }

    /* ---- 生命周期 ---- */

    /** 装配高亮层 + 透明 textarea（单实例；重复调用先拆旧实例）。 */
    static mount(parent: HTMLElement, options: MountComposerEditorOptions = {}): void {
        ComposerEditor.destroy();
        const heightReport = options.heightReport !== false;

        const root = document.createElement('div');
        root.className = 'composer-input';

        const highlight = document.createElement('div');
        highlight.className = 'composer-input__highlight';
        highlight.setAttribute('aria-hidden', 'true');

        const input = document.createElement('textarea');
        input.className = 'composer-input__input';
        // e2e 直采选择器（变更 13：WEBVIEW context 内 textarea[data-testid="composer-input"]）
        input.setAttribute('data-testid', 'composer-input');
        input.spellcheck = false;
        input.setAttribute('autocapitalize', 'none');
        input.setAttribute('autocorrect', 'off');
        input.setAttribute('autocomplete', 'off');

        root.appendChild(highlight);
        root.appendChild(input);
        parent.appendChild(root);

        const state: ComposerEditorState = {
            root,
            highlight,
            input,
            mode: 'composer-token',
            suppressChange: false,
            metrics: DEFAULT_METRICS,
            lastText: '',
            lastHeight: null,
            lastSelection: null,
            measureScheduled: false,
            initialized: false,
            heightReport,
        };
        ComposerEditor.composerRuntime.active = state;

        ComposerEditor.applyMetrics(DEFAULT_METRICS);
        ComposerEditor.renderHighlight(state);
        ComposerEditor.composerRuntime.unbinds = [...ComposerEditor.bindEditorEvents(state), ...ComposerEditor.bindViewportCaretGuard(state)];
    }

    static destroy(): void {
        for (const off of ComposerEditor.composerRuntime.unbinds) {
            off();
        }
        ComposerEditor.composerRuntime.unbinds = [];
        if (ComposerEditor.composerRuntime.active != null) {
            ComposerEditor.composerRuntime.active.root.remove();
            ComposerEditor.composerRuntime.active = null;
        }
    }
}
