/**
 * RowList 窗口化行为级测试（init-busy-yield Step 7，T-W1）。
 *
 * 覆盖：窗口外行不进 vnode / 占位高度正确 / 滚动扩缩窗（含滞回）/
 * 上端移动行坐标重映射保读位 / prependPage 锚定补偿（上占位清零 +
 * 下占位行数不变 → scrollHeight 差值恰为新行真实总高）/ append 窗口
 * 跟随贴尾 / applySnapshot stick 窗口贴尾 / measure 平均槽高收敛 /
 * onScroll 集成触发扩窗。
 *
 * 行为级直测（照 rows-click-anchor.test.ts / snapshot-chunk 先例）：
 * renderRows mock 为「真调 RowList() 并应用到 FakeLayout 布局模型」——
 * 布局按「窗口行实际高 ROW_PX、占位高按渲染时的平均槽高估算」计算，
 * 估算误差场景（fallback avg ≠ 实际行高）由此可行为级验证。
 */
jest.mock('../src/web/chat-transcript/webview/runtime/render/row-logic', () => {
    const legacy = {
        renderRows: jest.fn(),
    };
    return {...legacy, RowLogic: {render: legacy.renderRows}};
});
jest.mock('../src/web/chat-transcript/webview/runtime/mermaid', () => {
    const legacy = {
    scheduleMermaidScan: jest.fn(),
};
    return {...legacy, Mermaid: {scheduleScan: legacy.scheduleMermaidScan}};
});
jest.mock('../src/web/chat-transcript/webview/runtime/menu/menu', () => ({
    Menu: {close: jest.fn()},
}));
jest.mock('../src/web/chat-transcript/webview/runtime/bridge', () => ({
    post: jest.fn(),
}));
jest.mock('../src/web/chat-transcript/webview/ui/render/MessageRow', () => {
    const MsgRowStub = (_props: {row: {id: string}}) => null;
    (MsgRowStub as unknown as {__isMsgRowStub: boolean}).__isMsgRowStub = true;
    return {MessageRow: MsgRowStub};
});

/**
 * T-SP11/T-SP13 的组件身份断言要真组件（不被上面的 MessageRow stub 影响）：
 * requireActual 拿到真 MessageRow / StreamingMessageRow / ToolInvokingBar，
 * 只调用函数拿 vnode，不在假 DOM 里 render。
 */
const actualMessageRow = (
    jest.requireActual(
        '../src/web/chat-transcript/webview/ui/render/MessageRow',
    ) as {MessageRow: (props: {row: unknown}) => unknown}
).MessageRow;
const actualStreamingRow = jest.requireActual(
    '../src/web/chat-transcript/webview/ui/stream/StreamingMessageRow',
) as {StreamingMessageRow: (props: {row: unknown}) => unknown};
const ActualToolInvokingBar = (
    jest.requireActual(
        '../src/web/chat-transcript/webview/ui/render/ToolInvokingBar',
    ) as {ToolInvokingBar: unknown}
).ToolInvokingBar;
const realState = (
    jest.requireActual(
        '../src/web/chat-transcript/webview/runtime/state/state',
    ) as {state: {thinkingExpanded: Record<string, boolean>; flags: {richText: boolean}}}
).state;

type VNodeLike = {
    type: unknown;
    key?: string;
    props: Record<string, unknown> & {style?: {height?: string}};
};

type AnyVNode = {
    type: unknown;
    key?: string;
    props?: Record<string, any>;
};

type TranscriptRowData = {
    kind: 'message';
    id: string;
    role: string;
    text: string;
    status?: 'streaming' | 'finished';
};

type RowWindowRange = {start: number; end: number};
type RowWindowMove = {startDelta: number; endDelta: number};
type RowWindowPositioning =
    | {kind: 'tail'}
    | {kind: 'fromBottom'; offsetFromBottom: number; clientHeight: number};

type RowWindowModule = {
    RowWindow: {
        getRange: (total: number) => RowWindowRange;
        planMove: (total: number, start: number, end: number, v: number) => RowWindowMove | null;
        resetForSnapshot: (total: number, positioning: RowWindowPositioning) => void;
        retarget: (total: number, firstRow: number) => void;
        handleScroll: () => boolean;
        measure: () => void;
        getAvgSlotPx: () => number;
        notePrependHeightDelta: (
            heightDeltaPx: number,
            prependedRows: number,
            topSpacerBefore?: {rows: number; spacerPx: number},
        ) => void;
    };
};

type SnapshotPayload = {
    generation: number;
    chunkIndex: number;
    chunkTotal: number;
    sessionKey: string;
    hasMore: boolean;
    rows: TranscriptRowData[];
    scrollIntent: string;
};

type SnapshotModule = {
    Snapshot: {
        applyPrependPage: (payload: {rows: TranscriptRowData[]}) => void;
        applyAppendTailRows: (payload: {rows: TranscriptRowData[]}) => void;
        handlePayload: (payload: SnapshotPayload) => void;
    };
};

type ScrollModule = {
    Scroll: {on: () => void};
};

type StreamModule = {
    Stream: {applyReset: (payload: {streamIds?: string[]}) => void};
};

type TranscriptStateLike = {
    rows: TranscriptRowData[];
    hasMore: boolean;
    nearBottom: boolean;
    streamCheckpoint: {id: string; seq: number; status: 'streaming' | 'finished'} | null;
};

type Modules = {
    windowing: RowWindowModule;
    state: TranscriptStateLike;
    RowList: () => VNodeLike[];
    snapshot: SnapshotModule;
    scroll: ScrollModule;
    stream: StreamModule;
    renderRows: ReturnType<typeof jest.fn>;
    /** isolate 内 bridge post（与 snapshot/scroll 实际引用同一 mock 实例）。 */
    post: ReturnType<typeof jest.fn>;
};

/** 布局常量：按钮高 / 底 padding / 窗口行「实际」渲染高（px）。 */
const BTN_PX = 48;
const PAD_PX = 20;
const ROW_PX = 80;
/** 首测前 fallback 平均槽高（与 row-windowing 常量一致）。 */
const FALLBACK_AVG = 120;
const CLIENT_H = 600;

/**
 * 最小布局模型：scrollHeight / 占位与窗口行位置由「当前渲染输出」推导；
 * scrollTop setter 带浏览器 clamp 语义。
 *
 * `pinnedTail`（spec C19）：下占位之后的钉住行真实占高；`streamTailHeight`
 * 放大流式行高度，用于验证 RowWindow.measure 把贴底流式行排除出平均槽高。
 */
class FakeLayout {
    scrollTop = 0;
    hasMore = false;
    total = 0;
    winStart = 0;
    winEnd = 0;
    winRowIds: string[] = [];
    pinnedIds: string[] = [];
    topSpPx = 0;
    bottomSpPx = 0;
    /** 流式行 id 与真实高度（#stream-tail 的 offsetTop/offsetHeight 依据）。 */
    streamingRowId: string | null = null;
    streamTailHeight = ROW_PX;
    streamTailEl: {offsetTop: number; offsetHeight: number} | null = null;
    /** 最近一次渲染输出的行 id 序列（含首末与钉住行，供断言）。 */
    lastRowIds: string[] = [];

    btnH(): number {
        return this.hasMore ? BTN_PX : 0;
    }

    winRows(): number {
        return Math.max(0, this.winEnd - this.winStart);
    }

    private rowPx(id: string): number {
        return id === this.streamingRowId ? this.streamTailHeight : ROW_PX;
    }

    private windowPx(): number {
        let total = 0;
        for (const id of this.winRowIds) total += this.rowPx(id);
        return total;
    }

    private pinnedPx(): number {
        let total = 0;
        for (const id of this.pinnedIds) total += this.rowPx(id);
        return total;
    }

    get scrollHeight(): number {
        return (
            this.btnH() +
            this.topSpPx +
            this.windowPx() +
            this.bottomSpPx +
            this.pinnedPx() +
            PAD_PX
        );
    }

    clampScroll(v: number): number {
        return Math.min(Math.max(0, v), Math.max(0, this.scrollHeight - CLIENT_H));
    }

    topSpEl(): {offsetTop: number; offsetHeight: number} {
        return {offsetTop: this.btnH(), offsetHeight: this.topSpPx};
    }

    bottomSpEl(): {offsetTop: number; offsetHeight: number} {
        return {
            offsetTop: this.btnH() + this.topSpPx + this.windowPx(),
            offsetHeight: this.bottomSpPx,
        };
    }

    rowEls(): Array<{offsetTop: number; offsetHeight: number}> {
        const els: Array<{offsetTop: number; offsetHeight: number}> = [];
        let top = this.btnH() + this.topSpPx;
        for (const id of this.winRowIds) {
            const height = this.rowPx(id);
            els.push({offsetTop: top, offsetHeight: height});
            top += height;
        }
        top += this.bottomSpPx;
        for (const id of this.pinnedIds) {
            const height = this.rowPx(id);
            els.push({offsetTop: top, offsetHeight: height});
            top += height;
        }
        return els;
    }

    getElementById(id: string): unknown {
        if (id === 'scroller') {
            const self = this;
            return {
                get scrollTop() {
                    return self.scrollTop;
                },
                set scrollTop(v: number) {
                    self.scrollTop = self.clampScroll(v);
                },
                get scrollHeight() {
                    return self.scrollHeight;
                },
                get clientHeight() {
                    return CLIENT_H;
                },
            };
        }
        if (id === 'rows') {
            const self = this;
            return {
                querySelectorAll: (selector: string) =>
                    selector === '[data-id]' ? self.rowEls() : [],
            };
        }
        if (id === 'row-win-top') {
            return this.winStart > 0 ? this.topSpEl() : null;
        }
        if (id === 'row-win-bottom') {
            return this.winEnd < this.total ? this.bottomSpEl() : null;
        }
        if (id === 'stream-tail') {
            return this.streamTailEl;
        }
        return null;
    }

    /** 应用 RowList 渲染输出到布局（renderRows mock 的实现体）。 */
    applyChildren(
        children: VNodeLike[],
        rows: TranscriptRowData[],
        hasMore: boolean,
    ): void {
        let topPx = 0;
        let bottomPx = 0;
        let afterBottom = false;
        const ids: string[] = [];
        const winIds: string[] = [];
        const pinnedIds: string[] = [];
        for (const vnode of children) {
            if (!vnode || typeof vnode !== 'object') continue;
            if (vnode.key === 'row-win-top') {
                topPx = parseFloat(String(vnode.props.style?.height ?? '0'));
            } else if (vnode.key === 'row-win-bottom') {
                bottomPx = parseFloat(String(vnode.props.style?.height ?? '0'));
                afterBottom = true;
            } else if (
                vnode.type != null &&
                (vnode.type as {__isMsgRowStub?: boolean}).__isMsgRowStub === true
            ) {
                const id = (vnode.props.row as {id: string}).id;
                ids.push(id);
                (afterBottom ? pinnedIds : winIds).push(id);
            }
        }
        this.hasMore = hasMore;
        this.total = rows.length;
        this.topSpPx = topPx;
        this.bottomSpPx = bottomPx;
        this.winRowIds = winIds;
        this.pinnedIds = pinnedIds;
        if (winIds.length > 0) {
            this.winStart = Math.max(
                0,
                rows.findIndex(row => row.id === winIds[0]),
            );
            this.winEnd =
                Math.max(
                    0,
                    rows.findIndex(row => row.id === winIds[winIds.length - 1]),
                ) + 1;
        } else {
            this.winStart = 0;
            this.winEnd = 0;
        }
        this.lastRowIds = ids;
        this.recomputeStreamTail();
        this.scrollTop = this.clampScroll(this.scrollTop);
    }

    private recomputeStreamTail(): void {
        this.streamTailEl = null;
        if (this.streamingRowId == null) return;
        const winIndex = this.winRowIds.indexOf(this.streamingRowId);
        if (winIndex >= 0) {
            let top = this.btnH() + this.topSpPx;
            for (let i = 0; i < winIndex; i++) {
                top += this.rowPx(this.winRowIds[i]);
            }
            this.streamTailEl = {offsetTop: top, offsetHeight: this.streamTailHeight};
            return;
        }
        if (this.pinnedIds.indexOf(this.streamingRowId) >= 0) {
            this.streamTailEl = {
                offsetTop:
                    this.btnH() + this.topSpPx + this.windowPx() + this.bottomSpPx,
                offsetHeight: this.streamTailHeight,
            };
        }
    }
}

function makeRows(prefix: string, count: number): TranscriptRowData[] {
    const rows: TranscriptRowData[] = [];
    for (let i = 0; i < count; i++) {
        rows.push({
            kind: 'message',
            id: `${prefix}-${i}`,
            role: 'user',
            text: `${prefix} ${i}`,
        });
    }
    return rows;
}

/** 最后一行是流式行（I1：streaming 行恒为最后一条）。 */
function makeStreamingRows(prefix: string, count: number): TranscriptRowData[] {
    const rows = makeRows(prefix, count);
    if (rows.length > 0) {
        const last = rows[rows.length - 1];
        rows[rows.length - 1] = {...last, role: 'assistant', status: 'streaming'};
    }
    return rows;
}

function isMsgStub(v: VNodeLike): boolean {
    return (v.type as {__isMsgRowStub?: boolean})?.__isMsgRowStub === true;
}

describe('RowList 窗口化（init-busy-yield Step 7, T-W1）', () => {
    let layout: FakeLayout;
    let mods: Modules;
    let rafQueue: Array<() => void>;

    beforeEach(() => {
        jest.clearAllMocks();
        layout = new FakeLayout();
        rafQueue = [];
        (global as unknown as {document?: unknown}).document = {
            getElementById: (id: string) => layout.getElementById(id),
        };
        (
            global as unknown as {requestAnimationFrame?: unknown}
        ).requestAnimationFrame = (cb: () => void) => {
            rafQueue.push(cb);
            return rafQueue.length;
        };
        let loaded: Modules | null = null;
        jest.isolateModules(() => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const windowing = require('../src/web/chat-transcript/webview/runtime/render/row-windowing');
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const stateMod = require('../src/web/chat-transcript/webview/runtime/state/state');
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const rowListMod = require('../src/web/chat-transcript/webview/ui/render/RowList');
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const snapshot = require('../src/web/chat-transcript/webview/runtime/render/snapshot');
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const scroll = require('../src/web/chat-transcript/webview/runtime/scroll/scroll');
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const rowLogic = require('../src/web/chat-transcript/webview/runtime/render/row-logic');
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const bridge = require('../src/web/chat-transcript/webview/runtime/bridge');
            const stream = require('../src/web/chat-transcript/webview/runtime/stream/stream');
            loaded = {
                windowing,
                state: stateMod.state,
                RowList: rowListMod.RowList,
                snapshot,
                scroll,
                stream,
                renderRows: rowLogic.RowLogic.render,
                post: bridge.post,
            } as Modules;
        });
        mods = loaded!;
        // renderRows mock = 真调 RowList() 并应用到布局模型（模拟真实渲染）
        mods.renderRows.mockImplementation(() => {
            layout.applyChildren(
                mods.RowList(),
                mods.state.rows as TranscriptRowData[],
                mods.state.hasMore,
            );
        });
    });

    afterEach(() => {
        delete (global as unknown as {document?: unknown}).document;
        delete (global as unknown as {requestAnimationFrame?: unknown})
            .requestAnimationFrame;
    });

    function flushRaf(): void {
        for (let round = 0; round < 6; round++) {
            const cbs = rafQueue.splice(0, rafQueue.length);
            if (cbs.length === 0) break;
            for (const cb of cbs) cb();
        }
    }

    function scrollSnapshotPostCount(): number {
        return mods.post.mock.calls.filter(
            (call: unknown[]) => call[0] === 'scrollSnapshot',
        ).length;
    }

    describe('vnode 窗口化（窗口外行不进 vnode / 占位高度 / 按钮与尾不回归）', () => {
        it('长列表贴尾：只渲染尾部窗口行，上占位高度 = 未渲染行数 × 平均槽高', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.state.hasMore = true;
            mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'});

            const children = mods.RowList();
            const msgs = children.filter(
                v => (v.type as {__isMsgRowStub?: boolean})?.__isMsgRowStub,
            );
            // 贴尾稳态窗口 [400, 500)（60 行 + 上下缓冲各 20）：窗口外 400 行不进 vnode
            expect(msgs).toHaveLength(100);
            expect(msgs[0]!.key).toBe('r-400');
            expect(msgs[msgs.length - 1]!.key).toBe('r-499');

            const topSp = children.find(v => v.key === 'row-win-top');
            expect(topSp).toBeTruthy();
            // fallback 平均槽高 120 × 400 行
            expect(topSp!.props.style!.height).toBe(`${400 * FALLBACK_AVG}px`);
            // 贴尾无下占位
            expect(children.find(v => v.key === 'row-win-bottom')).toBeFalsy();

            // 「加载更早」按钮保留；流式尾不再是独立兄弟节点（无流式行时也没有）
            const btn = children.find(v => v.key === 'load-older');
            expect(btn).toBeTruthy();
            expect(btn!.props['data-action']).toBe('load-older');
            expect(children.some(v => v.key === 'stream-tail')).toBe(false);
            // 流式行不会再被排除出窗口循环：最后一条普通行也在 vnode 里
            expect(msgs[msgs.length - 1]!.key).toBe('r-499');
        });

        it('短列表（不足一个窗口）：全量渲染、无占位', () => {
            mods.state.rows = makeRows('r', 50) as never;
            mods.windowing.RowWindow.resetForSnapshot(50, {kind: 'tail'});
            const children = mods.RowList();
            const msgs = children.filter(
                v => (v.type as {__isMsgRowStub?: boolean})?.__isMsgRowStub,
            );
            expect(msgs).toHaveLength(50);
            expect(children.find(v => v.key === 'row-win-top')).toBeFalsy();
            expect(children.find(v => v.key === 'row-win-bottom')).toBeFalsy();
        });

        it('空列表：空态保留、无行无占位', () => {
            mods.state.rows = [] as never;
            const children = mods.RowList();
            const msgs = children.filter(
                v => (v.type as {__isMsgRowStub?: boolean})?.__isMsgRowStub,
            );
            expect(msgs).toHaveLength(0);
            expect(children.find(v => v.key === 'empty-state')).toBeTruthy();
            expect(children.find(v => v.key === 'row-win-top')).toBeFalsy();
        });

        it('hasMore=false：无「加载更早」按钮', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.state.hasMore = false;
            mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'});
            const children = mods.RowList();
            expect(children.find(v => v.key === 'load-older')).toBeFalsy();
        });
    });

    describe('流式行并入行列表（T-SP13 / C24）', () => {
        it('贴底：流式行在窗口循环内，唯一 vnode 且无独立 stream-tail 兄弟', () => {
            mods.state.rows = makeStreamingRows('r', 500) as never;
            mods.state.hasMore = false;
            mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'});

            const children = mods.RowList();
            const msgs = children.filter(isMsgStub);
            expect(msgs).toHaveLength(100);
            // 流式行计入 total，且是窗口循环的最后一行
            expect(msgs[msgs.length - 1]!.key).toBe('r-499');
            expect(
                msgs.filter(v => (v.props.row as {id: string}).id === 'r-499'),
            ).toHaveLength(1);
            expect(children.some(v => v.key === 'stream-tail')).toBe(false);
            expect(children.find(v => v.key === 'row-win-bottom')).toBeFalsy();
        });

        it('用户上滚到窗口外：流式行钉在下占位之后、同 MessageRow 类型、下占位少算 1 行', () => {
            mods.state.rows = makeStreamingRows('r', 500) as never;
            mods.windowing.RowWindow.retarget(500, 200); // 窗口 (180, 280)

            const children = mods.RowList();
            const bottomIdx = children.findIndex(v => v.key === 'row-win-bottom');
            expect(bottomIdx).toBeGreaterThan(0);
            // 下占位按 total - win.end - 1 行估算（钉住行不计）
            expect(children[bottomIdx]!.props.style!.height).toBe(
                `${(500 - 280 - 1) * FALLBACK_AVG}px`,
            );
            // 窗口循环里没有流式行；它单独钉在下占位之后
            const windowMsgs = children.slice(0, bottomIdx).filter(isMsgStub);
            expect(
                windowMsgs.some(v => (v.props.row as {id: string}).id === 'r-499'),
            ).toBe(false);
            const pinVNodes = children
                .slice(bottomIdx + 1)
                .filter(
                    v => isMsgStub(v) && (v.props.row as {id: string}).id === 'r-499',
                );
            expect(pinVNodes).toHaveLength(1);
            // 同一组件类型（换成 StreamingMessageRow 会按 type 卸载重建、丢 body 岛）
            expect(pinVNodes[0]!.type).toBe(windowMsgs[0]!.type);

            // 布局：钉住行在下占位之后；窗口范围不变
            mods.renderRows();
            expect(layout.pinnedIds).toEqual(['r-499']);
            expect(layout.winStart).toBe(180);
            expect(layout.winEnd).toBe(280);
            expect(layout.lastRowIds[layout.lastRowIds.length - 1]).toBe('r-499');

            // 窗口跨过流式行前后：vnode key/type 不变（同 id 复用）
            mods.windowing.RowWindow.retarget(500, 260);
            const nextChildren = mods.RowList();
            const nextBottom = nextChildren.findIndex(
                v => v.key === 'row-win-bottom',
            );
            const nextPin = nextChildren
                .slice(nextBottom + 1)
                .filter(
                    v => isMsgStub(v) && (v.props.row as {id: string}).id === 'r-499',
                );
            expect(nextPin).toHaveLength(1);
            expect(nextPin[0]!.key).toBe(pinVNodes[0]!.key);
            expect(nextPin[0]!.type).toBe(pinVNodes[0]!.type);

            // 钉住 → 窗口内（真正跨过流式行）：同一 row 对象 + 同 key/type ⇒ Preact
            // 同一 fiber，StreamBodyHost(sCU=false) 的 fake body 节点引用不变；窗口
            // 循环里只出现一次，下占位消失。
            mods.windowing.RowWindow.retarget(500, 460); // 窗口 (440, 500)
            const acrossChildren = mods.RowList();
            const acrossTail = acrossChildren
                .filter(isMsgStub)
                .filter(v => (v.props.row as {id: string}).id === 'r-499');
            expect(acrossTail).toHaveLength(1);
            expect(acrossTail[0]!.key).toBe(pinVNodes[0]!.key);
            expect(acrossTail[0]!.type).toBe(pinVNodes[0]!.type);
            expect(acrossTail[0]!.props.row).toBe(pinVNodes[0]!.props.row);
            expect(acrossTail[0]!.props.row).toBe(mods.state.rows[499]);
            expect(acrossChildren.some(v => v.key === 'row-win-bottom')).toBe(false);

            // #stream-tail vnode 唯一：RowList 输出里流式行只出现一次，真实组件只给
            // streaming 行挂 id；钉住 / 窗口内两种形态各恰好一个（窗口循环与钉住
            // 分支都不会重复产出）。
            const tailIdCount = (children: VNodeLike[]): number =>
                children
                    .filter(isMsgStub)
                    .map(v => v.props.row as {status?: string})
                    .filter(row => row.status === 'streaming')
                    .map(
                        row =>
                            actualStreamingRow.StreamingMessageRow({
                                row: row as never,
                            }) as unknown as AnyVNode,
                    )
                    .filter(v => v.props?.id === 'stream-tail').length;
            expect(tailIdCount(children)).toBe(1);
            expect(tailIdCount(nextChildren)).toBe(1);
            expect(tailIdCount(acrossChildren)).toBe(1);
        });

        it('RowWindow.measure：贴底流式行排除出测量区间，平均槽高不被放大的流式行拉偏', () => {
            mods.state.rows = makeStreamingRows('r', 500) as never;
            mods.state.hasMore = false;
            layout.streamingRowId = 'r-499';
            // 流式行远高于普通行：不排除会把 avg 拉向 119.8（而非收敛到 80）
            layout.streamTailHeight = 4000;
            mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'});
            mods.renderRows();

            mods.windowing.RowWindow.measure();
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBe(110);
        });
    });

    describe('StreamingMessageRow / MessageRow 分派（T-SP11 / C25/C26）', () => {
        function vnodeChildren(vnode: AnyVNode): AnyVNode[] {
            const out: AnyVNode[] = [];
            const walk = (node: unknown): void => {
                if (node == null) return;
                if (Array.isArray(node)) {
                    node.forEach(walk);
                    return;
                }
                if (typeof node !== 'object') return;
                const n = node as AnyVNode;
                out.push(n);
                if (n.props != null) walk(n.props.children);
            };
            walk(vnode);
            return out;
        }

        function streamingRow(overrides: Record<string, unknown> = {}) {
            return {
                kind: 'message' as const,
                id: 'st:1',
                role: 'assistant',
                status: 'streaming' as const,
                text: '',
                thinking: '',
                hidden: false,
                ...overrides,
            };
        }

        /** 取 vnode 树里的 `.bubble-body`（text host）。 */
        function findBubbleBody(vnode: AnyVNode): AnyVNode | undefined {
            return vnodeChildren(vnode).find(n =>
                String(n.props?.className ?? '')
                    .split(/\s+/)
                    .includes('bubble-body'),
            );
        }

        function countMarker(source: string, marker: string): number {
            return source.split(marker).length - 1;
        }

        it('streaming 行：id=stream-tail、data-* 标记、有生成中条（label 来自 labels）', () => {
            const vnode = actualStreamingRow.StreamingMessageRow({
                row: streamingRow({text: 'hello'}),
            }) as unknown as AnyVNode;
            expect(vnode.props!['data-id']).toBe('st:1');
            expect(vnode.props!['data-stream-id']).toBe('st:1');
            expect(vnode.props!['data-streaming']).toBe('1');
            expect(vnode.props!['data-stream-status']).toBe('streaming');
            expect(vnode.props!.id).toBe('stream-tail');
            const all = vnodeChildren(vnode);
            const bar = all.find(n => n.type === ActualToolInvokingBar);
            expect(bar).toBeTruthy();
            expect(bar!.props!.label).toBe('生成中');
        });

        it('finished 行：无 id=stream-tail / data-streaming、无生成中条、有 DB 菜单行', () => {
            const vnode = actualStreamingRow.StreamingMessageRow({
                row: streamingRow({
                    status: 'finished',
                    messageId: 'db-1',
                    text: 'done',
                }),
            }) as unknown as AnyVNode;
            expect(vnode.props!['data-id']).toBe('st:1');
            expect(vnode.props!['data-stream-id']).toBe('st:1');
            expect(vnode.props!['data-streaming']).toBeUndefined();
            expect(vnode.props!['data-stream-status']).toBe('finished');
            expect(vnode.props!.id).toBeUndefined();
            const all = vnodeChildren(vnode);
            expect(all.some(n => n.type === ActualToolInvokingBar)).toBe(false);
            expect(all.some(n => n.props?.['aria-label'] === '消息操作')).toBe(true);
        });

        it('MessageRow 按 status 分派同一组件类型：streaming→finished 不 remount', () => {
            const StreamingComponent = actualStreamingRow.StreamingMessageRow;
            const active = actualMessageRow({
                row: streamingRow({text: 'x'}) as never,
            }) as unknown as AnyVNode;
            const done = actualMessageRow({
                row: streamingRow({
                    status: 'finished',
                    messageId: 'db-1',
                    text: 'x',
                }) as never,
            }) as unknown as AnyVNode;
            const plain = actualMessageRow({
                row: {kind: 'message', id: 'u1', role: 'user', text: 'hi'} as never,
            }) as unknown as AnyVNode;
            expect(active.type).toBe(StreamingComponent);
            expect(done.type).toBe(StreamingComponent);
            expect(active.key).toBe(done.key);
            expect(plain.type).not.toBe(StreamingComponent);
        });

        it('waiting-first 只渲染行 + 生成中指示，不渲染 .bubble', () => {
            const vnode = actualStreamingRow.StreamingMessageRow({
                row: streamingRow(),
            }) as unknown as AnyVNode;
            expect(vnode.props!.className).toContain('row message');
            expect(vnode.props!.className).toContain('stream');
            expect(vnode.props!.className).toContain('stream--waiting-first');
            const all = vnodeChildren(vnode);
            expect(
                all.some(n =>
                    String(n.props?.className ?? '')
                        .split(/\s+/)
                        .includes('bubble'),
                ),
            ).toBe(false);
            expect(
                all.some(n => n.props?.className === 'stream-waiting-indicator'),
            ).toBe(true);
        });

        it('streaming-content：空正文也挂唯一稳定 .bubble-body；thinking 键为 stream:thinking', () => {
            // tools 先到、正文后到：两种状态下都只有一个 text host（壳稳定）
            const toolsOnly = actualStreamingRow.StreamingMessageRow({
                row: streamingRow({
                    tools: [{name: 'read', status: 'running', toolUseId: 't1'}],
                }),
            }) as unknown as AnyVNode;
            const toolsAndText = actualStreamingRow.StreamingMessageRow({
                row: streamingRow({
                    text: 'hi',
                    tools: [{name: 'read', status: 'running', toolUseId: 't1'}],
                }),
            }) as unknown as AnyVNode;
            for (const vnode of [toolsOnly, toolsAndText]) {
                const bodies = vnodeChildren(vnode).filter(n =>
                    String(n.props?.className ?? '')
                        .split(/\s+/)
                        .includes('bubble-body'),
                );
                expect(bodies).toHaveLength(1);
            }
            const withThinking = actualStreamingRow.StreamingMessageRow({
                row: streamingRow({thinking: 'thought'}),
            }) as unknown as AnyVNode;
            const all = vnodeChildren(withThinking);
            expect(
                all.some(n => n.props?.['data-thinking-key'] === 'stream:thinking'),
            ).toBe(true);
            expect(
                all.find(n => n.props?.action === 'toggle-thinking')?.props?.expanded,
            ).toBe(true);
            expect(
                all.some(n =>
                    String(n.props?.className ?? '')
                        .split(/\s+/)
                        .includes('thinking-body'),
                ),
            ).toBe(true);
            expect(
                all.some(n =>
                    String(n.props?.className ?? '')
                        .split(/\s+/)
                        .includes('bubble-body'),
                ),
            ).toBe(true);
        });

        it('finished 折叠键从 stream:* 切到 msg:<id>（读 state.thinkingExpanded）', () => {
            const key = 'msg:st:1';
            realState.thinkingExpanded[key] = true;
            try {
                const vnode = actualStreamingRow.StreamingMessageRow({
                    row: streamingRow({
                        status: 'finished',
                        messageId: 'db-1',
                        thinking: 'thought',
                    }),
                }) as unknown as AnyVNode;
                const all = vnodeChildren(vnode);
                expect(all.some(n => n.props?.['data-thinking-key'] === key)).toBe(
                    true,
                );
                // expanded=true 时才挂 thinking body
                expect(
                    all.some(n =>
                        String(n.props?.className ?? '')
                            .split(/\s+/)
                            .includes('thinking-body'),
                    ),
                ).toBe(true);
            } finally {
                delete realState.thinkingExpanded[key];
            }
        });

        it('finished 行：plain seed 文本 === row.text；rich seed 为全量 html（多块 marker 各一次），重建不丢已提交块', () => {
            const previousRich = realState.flags.richText;
            try {
                realState.flags.richText = false;
                const plain = actualStreamingRow.StreamingMessageRow({
                    row: streamingRow({
                        status: 'finished',
                        messageId: 'db-1',
                        text: 'B1B2B3',
                    }),
                }) as unknown as AnyVNode;
                const plainBody = findBubbleBody(plain);
                expect(plainBody).toBeTruthy();
                expect(plainBody!.props!.seedText).toBe('B1B2B3');
                expect(plainBody!.props!.seedHtml).toBeNull();

                realState.flags.richText = true;
                const html = '<p>B1</p><p>B2</p><p>B3</p>';
                const richRow = streamingRow({
                    status: 'finished',
                    messageId: 'db-1',
                    text: 'B1B2B3',
                    textHtml: html,
                });
                const rich = actualStreamingRow.StreamingMessageRow({
                    row: richRow,
                }) as unknown as AnyVNode;
                const richBody = findBubbleBody(rich);
                expect(richBody!.props!.seedHtml).toBe(html);
                expect(richBody!.props!.seedText).toBeNull();
                // 多块 rich：每个唯一 marker 恰好一次（不重复、不缺段）
                expect(countMarker(html, 'B1')).toBe(1);
                expect(countMarker(html, 'B2')).toBe(1);
                expect(countMarker(html, 'B3')).toBe(1);

                // 窗口卸载后重建（同一 row 再挂载）：seed 仍取行内全量 html，已提交块不丢
                const rebuilt = actualStreamingRow.StreamingMessageRow({
                    row: richRow,
                }) as unknown as AnyVNode;
                expect(findBubbleBody(rebuilt)!.props!.seedHtml).toBe(html);
            } finally {
                realState.flags.richText = previousRich;
            }
        });

        it('finished 折叠键 msg:<id> 两行互不影响、重建后展开态保持', () => {
            const key1 = 'msg:st:1';
            const key2 = 'msg:st:2';
            const render = (id: string) =>
                actualStreamingRow.StreamingMessageRow({
                    row: streamingRow({
                        id,
                        status: 'finished',
                        messageId: 'db-' + id,
                        thinking: 'thought-' + id,
                    }),
                }) as unknown as AnyVNode;
            const hasThinkingBody = (vnode: AnyVNode, key: string): boolean => {
                const all = vnodeChildren(vnode);
                return (
                    all.some(n => n.props?.['data-thinking-key'] === key) &&
                    all.some(n =>
                        String(n.props?.className ?? '')
                            .split(/\s+/)
                            .includes('thinking-body'),
                    )
                );
            };
            realState.thinkingExpanded[key1] = true;
            realState.thinkingExpanded[key2] = false;
            try {
                expect(hasThinkingBody(render('st:1'), key1)).toBe(true);
                expect(hasThinkingBody(render('st:2'), key2)).toBe(false);

                // 展开另一行不影响本行（键按 msg:<id> 独立）
                realState.thinkingExpanded[key2] = true;
                expect(hasThinkingBody(render('st:1'), key1)).toBe(true);
                expect(hasThinkingBody(render('st:2'), key2)).toBe(true);

                // 折叠/展开状态存在 state，重建（窗口卸载重挂）后保持
                realState.thinkingExpanded[key1] = false;
                expect(hasThinkingBody(render('st:1'), key1)).toBe(false);
                expect(hasThinkingBody(render('st:2'), key2)).toBe(true);
            } finally {
                delete realState.thinkingExpanded[key1];
                delete realState.thinkingExpanded[key2];
            }
        });
    });

    describe('RowWindow.planMove 纯逻辑（扩窗 / 缩窗 / 滞回）', () => {
        function plan(total: number, start: number, end: number, v: number) {
            return mods.windowing.RowWindow.planMove(total, start, end, v);
        }

        it('视口逼近上边界：上扩到 desired', () => {
            expect(plan(500, 420, 500, 415)).toEqual({
                startDelta: -25,
                endDelta: 0,
            });
        });

        it('视口在窗口上方占位区：上扩 + 下缩（两端同时动）', () => {
            const move = plan(500, 420, 500, 100);
            expect(move!.startDelta).toBeLessThan(0);
            expect(move!.endDelta).toBeLessThan(0);
        });

        it('视口在窗口中部缓冲带内：no-op（滞回不抖动）', () => {
            expect(plan(500, 180, 300, 200)).toBeNull();
        });

        it('视口远离上边界超滞回带：上缩', () => {
            const move = plan(500, 100, 300, 200);
            expect(move!.startDelta).toBeGreaterThan(0);
        });

        it('视口逼近下边界：下扩', () => {
            expect(plan(500, 180, 270, 200)!.endDelta).toBeGreaterThan(0);
        });

        it('视口远离下边界超滞回带：下缩', () => {
            expect(plan(500, 180, 330, 200)!.endDelta).toBeLessThan(0);
        });

        it('total=0：no-op', () => {
            expect(plan(0, 0, 0, 0)).toBeNull();
        });
    });

    describe('RowWindow.handleScroll 行为级（扩缩窗 + 行坐标重映射保读位）', () => {
        it('视口滚进上方占位区：上扩+下缩分步渲染，读位按行坐标保持不动', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'});
            mods.renderRows(); // 建立初始布局（贴尾窗口 (400,500)，topSp=48000）
            mods.renderRows.mock.calls.length = 0;
            // 视口滚到估算行 200（无按钮坐标系：windowTop=48000）
            layout.scrollTop = 400 * FALLBACK_AVG + (200 - 400) * FALLBACK_AVG; // = 24000

            const moved = mods.windowing.RowWindow.handleScroll();
            expect(moved).toBe(true);
            // desired(200) = (180, 280)：上端一步（渲染+重映射）、下端一步（渲染）
            expect(mods.windowing.RowWindow.getRange(500)).toEqual({
                start: 180,
                end: 280,
            });
            expect(mods.renderRows).toHaveBeenCalledTimes(2);
            // 行坐标重映射：渲染前后视口的全局行坐标一致 → scrollTop 原样
            expect(layout.scrollTop).toBe(24000);
            expect(layout.winStart).toBe(180);
            expect(layout.winEnd).toBe(280);
            expect(layout.lastRowIds[0]).toBe('r-180');
        });

        it('视口在窗口中部缓冲带内：no-op 不渲染', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.windowing.RowWindow.retarget(500, 440); // 窗口 (420, 500)
            mods.renderRows();
            layout.scrollTop = 420 * FALLBACK_AVG + (440 - 420) * FALLBACK_AVG; // 估算行 440
            expect(mods.windowing.RowWindow.handleScroll()).toBe(false);
            expect(mods.renderRows).toHaveBeenCalledTimes(1);
        });

        it('贴底守卫：视口高度变化的 scrollTop 钳制（打字换行/键盘弹收）不触发上端收缩', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'}); // 窗口 (400,500)=贴底
            mods.renderRows();
            mods.renderRows.mock.calls.length = 0;
            // webview 变矮 → scrollTop 被钳到底 → 估算行被推高到 445（超出
            // start+20 滞回带，正常会计划上缩）——贴底时必须跳过，否则顶部
            // 真实行换估算占位、scrollHeight 突变，视口内容跳一格（打字抖动）。
            layout.scrollTop = 400 * FALLBACK_AVG + 45 * FALLBACK_AVG;

            const moved = mods.windowing.RowWindow.handleScroll();
            expect(moved).toBe(false);
            expect(mods.windowing.RowWindow.getRange(500)).toEqual({
                start: 400,
                end: 500,
            });
            expect(mods.renderRows).toHaveBeenCalledTimes(0);
        });

        it('上端收缩（远离超滞回带）：重映射保读位不跳', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.windowing.RowWindow.retarget(500, 300); // 窗口 (280, 380)
            mods.renderRows();
            // 视口在窗口内深处（估算行 340 > start+40）：scrollTop = 280*120 + 60*120
            layout.scrollTop = 280 * FALLBACK_AVG + 60 * FALLBACK_AVG; // = 40800
            const moved = mods.windowing.RowWindow.handleScroll();
            expect(moved).toBe(true);
            // 上缩生效（start 前移）
            const win = mods.windowing.RowWindow.getRange(500);
            expect(win.start).toBeGreaterThan(280);
            // 读位按行坐标保持（±1px 数值容差）
            expect(layout.scrollTop).toBeCloseTo(40800, 0);
        });
    });

    describe('RowWindow.measure 平均槽高收敛', () => {
        it('实测向真实槽高收敛（EWMA），窗口未变时跳过重测', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'});
            mods.renderRows();
            // 窗口 20 行真实占高 1600 → measured slot 80：120→110
            mods.windowing.RowWindow.measure();
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBe(110);
            // 窗口未变：重复 measure 跳过
            mods.windowing.RowWindow.measure();
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBe(110);
            // 换窗口再测：110→102.5（继续向 80 收敛）
            mods.windowing.RowWindow.retarget(500, 440); // 窗口 (420, 500)
            mods.renderRows();
            mods.windowing.RowWindow.measure();
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBeCloseTo(102.5, 6);
        });

        it('P2-8: 删行后 win.end 超过 total 时按 clamp 后行数做分母（不低估平均槽高）', () => {
            mods.state.rows = makeRows('r', 3) as never;
            mods.windowing.RowWindow.resetForSnapshot(3, {kind: 'tail'});
            mods.renderRows();
            mods.windowing.RowWindow.measure(); // 3 行 × 80 / 3 = 80：avg 120 → 110
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBe(110);

            // 模拟「删一行但窗口未收敛」：win 仍 {0,3}，实际只有 2 行可渲染
            mods.state.rows = makeRows('r', 2) as never;
            mods.windowing.RowWindow.resetForSnapshot(3, {kind: 'tail'});
            mods.renderRows();
            expect(mods.windowing.RowWindow.getRange(2)).toEqual({start: 0, end: 2});
            mods.windowing.RowWindow.measure();
            // 正确分母 2：110 + (80 − 110) × 0.25 = 102.5；未 clamp（分母 3）得 95.83
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBeCloseTo(102.5, 6);
        });

        it('P2-8: applyStreamReset 删行后窗口按当前 rows 重定位（与渲染行数一致）', () => {
            mods.state.rows = makeStreamingRows('r', 500) as never;
            mods.state.hasMore = false;
            mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'});
            mods.renderRows();
            expect(mods.windowing.RowWindow.getRange(500)).toEqual({
                start: 400,
                end: 500,
            });

            // 贴底用户（距底 0）删行：窗口应继续贴尾
            layout.scrollTop = layout.scrollHeight - CLIENT_H;
            mods.state.streamCheckpoint = {id: 'r-499', seq: 1, status: 'streaming'};
            mods.stream.Stream.applyReset({streamIds: ['r-499']});
            expect(mods.state.rows).toHaveLength(499);
            // 删除后 win 不重定位会停在 {400,500}（clamp 后 99 行）；重定位到
            // 稳态尾部 {399,499}，与 RowList 实际渲染行数一致。
            expect(mods.windowing.RowWindow.getRange(499)).toEqual({
                start: 399,
                end: 499,
            });
            expect([layout.winStart, layout.winEnd]).toEqual([399, 499]);
        });

        it('prepend 差值样本并入 EWMA（占位估算校正）', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'});
            mods.renderRows();
            mods.windowing.RowWindow.measure(); // avg=110
            mods.windowing.RowWindow.notePrependHeightDelta(3200, 40); // 新行均值 80
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBeCloseTo(
                110 * 0.75 + 80 * 0.25,
                6,
            );
        });

        it('web/C-1: prepend 前窗口 start>0——上占位置换差被扣除，avgSlotPx 不被拉偏', () => {
            mods.state.rows = makeRows('r', 500) as never;
            // 视口在中部：窗口 (180, 280)，prepend 前上占位 180 行
            mods.windowing.RowWindow.retarget(500, 200);
            mods.renderRows();
            mods.windowing.RowWindow.measure(); // avg: 120 → 110（窗口行真实 80）
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBe(110);

            mods.snapshot.Snapshot.applyPrependPage({rows: makeRows('p', 40) as never});

            // 差值 = 新进窗口行真实高 − 上占位估算高 = 220×80 − 180×110 = −2200；
            // 修复后采样 = (−2200 + 180×110) / (40+180) = 80（真实槽高），
            // EWMA 110 → 102.5。未修复时负差值直接跳过（avg 停留 110）或
            // 不扣分母的错实现会得 440（avg → 192.5），均被此断言拦下。
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBeCloseTo(102.5, 6);
        });
    });

    describe('applyPrependPage 锚定（T-W1 核心：±1 平均行高容差）', () => {
        it('prepend 新页：新行全进窗口、读位补偿恰为真实增量（与平均槽高估算无关）', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.state.hasMore = true;
            mods.windowing.RowWindow.retarget(500, 0); // 视口在顶：窗口 (0, 100)
            mods.renderRows();
            // fallback avg=120 ≠ 实际 80：构造估算误差场景
            expect(mods.windowing.RowWindow.getAvgSlotPx()).toBe(FALLBACK_AVG);
            const scrollHeightBefore = layout.scrollHeight; // 56068
            layout.scrollTop = 60; // 视口顶：行 0 顶(48)之下 12px

            mods.snapshot.Snapshot.applyPrependPage({rows: makeRows('p', 40) as never});

            // 上占位清零（新行全进窗口）、下占位行数不变 → 差值 = 40 行真实高
            expect(layout.scrollHeight - scrollHeightBefore).toBe(40 * ROW_PX);
            // 补偿后视口顶仍显示原内容（旧行 0 = 新行 40 顶 3248 + 12）
            expect(layout.scrollTop).toBe(60 + 40 * ROW_PX);
            const win = mods.windowing.RowWindow.getRange(540);
            expect(win.start).toBe(0);
            // 新行进窗口 + 原视口缓冲带保留；超稳态部分已被收敛步收缩
            expect(win.end).toBeGreaterThanOrEqual(100);
            expect(layout.lastRowIds[0]).toBe('p-0');
            // 读位偏移在 ±1 平均行高容差内（此处恰为 0：差值=真实增量）
            const anchorTarget = 48 + 40 * ROW_PX + 12;
            expect(Math.abs(layout.scrollTop - anchorTarget)).toBeLessThanOrEqual(
                mods.windowing.RowWindow.getAvgSlotPx(),
            );
            expect(scrollSnapshotPostCount()).toBe(1);
        });
    });

    describe('applyAppendTailRows 窗口跟随', () => {
        it('贴底时追加：窗口含新行、stick 贴底、scrollSnapshot 回发一次', () => {
            mods.state.rows = makeRows('r', 500) as never;
            mods.state.nearBottom = true;
            mods.windowing.RowWindow.retarget(500, 495); // 窗口 (475, 500)
            mods.renderRows();
            layout.scrollTop = layout.clampScroll(layout.scrollHeight); // 贴底

            mods.snapshot.Snapshot.applyAppendTailRows({rows: makeRows('a', 2) as never});

            const win = mods.windowing.RowWindow.getRange(502);
            expect(win.end).toBe(502);
            expect(layout.lastRowIds).toContain('a-0');
            expect(layout.lastRowIds).toContain('a-1');
            expect(layout.scrollTop).toBe(layout.clampScroll(layout.scrollHeight));
            expect(scrollSnapshotPostCount()).toBe(1);
        });
    });

    describe('applySnapshot stick 集成', () => {
        it('stick：窗口贴尾、scrollTop 贴底、scrollSnapshot 恰一次', () => {
            mods.snapshot.Snapshot.handlePayload({
                generation: 1,
                chunkIndex: 0,
                chunkTotal: 1,
                sessionKey: 'p1:s1',
                hasMore: true,
                rows: makeRows('r', 500) as never,
                scrollIntent: 'stick',
            });
            flushRaf();
            const win = mods.windowing.RowWindow.getRange(500);
            expect(win.end).toBe(500);
            expect(win.start).toBeGreaterThanOrEqual(400);
            expect(layout.scrollTop).toBe(layout.clampScroll(layout.scrollHeight));
            expect(layout.lastRowIds[layout.lastRowIds.length - 1]).toBe('r-499');
            expect(scrollSnapshotPostCount()).toBe(1);
        });
    });

    describe('onScroll 集成（滚动近界扩窗）', () => {
        it('滚动进上方占位区触发扩窗；未到顶不触发 loadOlder', () => {
            // onScroll 内部排 100ms 防抖 timer（emitScrollSnapshot）：本地 fake
            // timers 冲净，避免 real timer 泄漏到用例外（document 已拆除）。
            jest.useFakeTimers();
            try {
                mods.state.rows = makeRows('r', 500) as never;
                mods.state.hasMore = true;
                mods.windowing.RowWindow.resetForSnapshot(500, {kind: 'tail'});
                mods.renderRows();
                // hasMore=true → 按钮占 48px：windowTop = 48 + 400*120
                layout.scrollTop = 48 + 400 * FALLBACK_AVG - 200 * FALLBACK_AVG; // 估算行 200

                mods.scroll.Scroll.on();

                expect(mods.windowing.RowWindow.getRange(500)).toEqual({
                    start: 180,
                    end: 280,
                });
                // scrollTop 远大于 SCROLL_TOP_LOAD_OLDER(24)：不回发 loadOlder
                expect(mods.post.mock.calls.some(call => call[0] === 'loadOlder')).toBe(
                    false,
                );
                jest.runAllTimers();
            } finally {
                jest.useRealTimers();
            }
        });
    });
});
