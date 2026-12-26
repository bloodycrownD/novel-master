/**
 * MetricsDetailPopover / AgentStreamMetricsBar（metric-detail-sheet Step 3，
 * T-MD4 + T-MD2 端侧同源断言）：
 * - 指标条 button 化：role=button、aria-live 保留、onClick 触发回调；
 * - useSessionUsageDetail：mount 即发 {kind:"sessionDetail", filter:{}} 请求
 *   （filter 必填占位透传）、pending 加载态、响应后渲染数据（mock 拦在
 *   window.novelMasterDesktop.invoke 按 channel 路由，token-usage-stats-view
 *   范式）；
 * - MetricsDetailPanel 两段渲染：最近请求（模型/输入/输出/cache 拆分/命中率
 *   — 态——cache_creation 缺失显示「—」）+ 会话累计（可见消息数/工具调用，
 *   累计输入/输出已移除）+ 口径脚注；
 * - 「上下文占用」行读 DTO 的 contextUsage：两档记号（服务商 = / 启发式 ≈）
 *   按 source 拼，窗口已知带 ` / cw (pct%)`，缺读取数出「—」；
 * - 空态：last 为 null 时出占位行。
 *
 * portal 外壳（createPortal + 定位 + 外点关闭）不在本套件：node:test 无
 * DOM，react-test-renderer 渲不了 portal（与 workspace-push 的 ContextMenu
 * stub 同理），交互面留给真机手工验收（Step 5）。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, it } from "node:test";
import TestRenderer, {
    type ReactTestRenderer,
} from "react-test-renderer";

// 先注册钩子，再动态导入 act 与组件（统一根 react 副本）。
register(new URL("./react-alias-hook.mjs", import.meta.url));
const { act } = await import("react");
const { AgentStreamMetricsBar } = await import(
    "@/features/chat/AgentStreamMetricsBar"
);
const {
    MetricsDetailPanel,
    useSessionUsageDetail,
} = await import("@/features/chat/MetricsDetailPopover");
const { ipcUsageStatsQuery } = await import("@/ipc/client");

/** 递归收集节点文本。 */
function collectText(node: { children?: unknown }): string {
    let out = "";
    for (const child of (node.children as unknown[]) ?? []) {
        if (typeof child === "string") {
            out += child;
        } else if (
            child != null &&
            typeof child === "object" &&
            "children" in child
        ) {
            out += collectText(child as { children?: unknown });
        }
    }
    return out;
}

/** 挂全局 window.novelMasterDesktop（invoke 按 channel 断言形态），返回还原函数。 */
function mockWindow(
    invoke: (channel: string, payload: unknown) => Promise<unknown>
): () => void {
    const g = globalThis as unknown as {
        window?: unknown;
        IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const prevWindow = g.window;
    const prevActEnv = g.IS_REACT_ACT_ENVIRONMENT;
    g.window = { novelMasterDesktop: { invoke } };
    g.IS_REACT_ACT_ENVIRONMENT = true;
    return () => {
        g.window = prevWindow;
        g.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    };
}

const DETAIL_FIXTURE = {
    last: {
        seq: 7,
        modelName: "claude-x",
        provider: "anthropic",
        promptTokens: 1000,
        completionTokens: 4200,
        cacheReadTokens: 2048,
        // openai/gemini 类协议无 cache_creation：null → 展示「—」（T-MD4）
        cacheCreationTokens: null,
        atMs: 1_800_000_000_000,
    },
    visibleMessageCount: 11,
    toolUseCount: 4,
    // 有窗口：`服务商 = 24k / 128k (19%)`（pct = round(24000/128000·100) = 19）。
    contextUsage: { tokenCount: 24_000, contextWindow: 128_000, source: "provider" },
};

describe("AgentStreamMetricsBar button 化（T-MD4）", () => {
    it("根节点为 button：role=button、aria-live 保留、onClick 触发回调", () => {
        let renderer: ReactTestRenderer;
        const clicks: string[] = [];
        act(() => {
            renderer = TestRenderer.create(
                <AgentStreamMetricsBar
                    metrics={{
                        running: false,
                        elapsedMs: 1_500,
                        textChars: 33,
                        thinkingChars: 0,
                        completionTokens: 10,
                        tokenSource: "usage",
                        tokensPerSecond: null,
                    }}
                    onClick={() => clicks.push("open")}
                />
            );
        });
        const button = renderer!.root.findByType("button");
        assert.equal(button.props["aria-live"], "polite");
        act(() => {
            button.props.onClick();
        });
        assert.deepEqual(clicks, ["open"]);
    });
});

describe("useSessionUsageDetail 自取（T-MD4 加载态 + filter 占位）", () => {
    it("mount 即发 kind=sessionDetail + filter:{} 占位请求，pending → 数据落地", async () => {
        const requests: unknown[] = [];
        const restore = mockWindow(async (channel, payload) => {
            if (channel === "nm:usageStats/query") {
                requests.push(payload);
                return { ok: true, data: DETAIL_FIXTURE };
            }
            throw new Error(`unexpected channel: ${channel}`);
        });
        let state:
            | { detail: unknown; loading: boolean; error: string | null }
            | undefined;
        function Probe() {
            state = useSessionUsageDetail("sess-1");
            return null;
        }
        await act(async () => {
            TestRenderer.create(<Probe />);
        });
        // 请求形态：filter 为必填字段，sessionDetail 携带空对象占位。
        assert.deepEqual(requests, [
            { kind: "sessionDetail", sessionId: "sess-1", filter: {} },
        ]);
        assert.equal(state!.loading, false);
        assert.deepEqual(state!.detail, DETAIL_FIXTURE);
        assert.equal(state!.error, null);
        // 独立通道复核：ipcUsageStatsQuery 原样携带 filter:{}。
        const direct = await ipcUsageStatsQuery({
            kind: "sessionDetail",
            sessionId: "sess-1",
            filter: {},
        });
        assert.equal(direct.ok, true);
        restore();
    });

    it("响应失败时落 error 文案而非数据", async () => {
        const restore = mockWindow(async (channel) => {
            if (channel === "nm:usageStats/query") {
                return { ok: false, error: { code: "ERROR", message: "库不可用" } };
            }
            throw new Error(`unexpected channel: ${channel}`);
        });
        let state:
            | { detail: unknown; loading: boolean; error: string | null }
            | undefined;
        function Probe() {
            state = useSessionUsageDetail("sess-2");
            return null;
        }
        await act(async () => {
            TestRenderer.create(<Probe />);
        });
        assert.equal(state!.loading, false);
        assert.equal(state!.error, "库不可用");
        assert.equal(state!.detail, null);
        restore();
    });
});

describe("MetricsDetailPanel 两段渲染（T-MD4 + T-MD2 同源断言）", () => {
    function mountPanel(props?: {
        detail?: unknown;
        loading?: boolean;
        error?: string | null;
    }): ReactTestRenderer {
        let renderer: ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <MetricsDetailPanel
                    detail={(props?.detail ?? DETAIL_FIXTURE) as never}
                    loading={props?.loading ?? false}
                    error={props?.error ?? null}
                />
            );
        });
        return renderer!;
    }

    /** 取 data-row 键的行文本。 */
    function rowText(renderer: ReactTestRenderer, key: string): string {
        const node = renderer.root.findByProps({ "data-row": key });
        return collectText(node);
    }

    it("最近请求段：模型/输入/输出/cache 拆分；cache_creation 缺失显示「—」", () => {
        const renderer = mountPanel();
        assert.ok(rowText(renderer, "last-model").includes("claude-x"));
        // formatTokenCount 紧凑格式：1000→1K、4200→4.2K、2048→2K。
        assert.ok(rowText(renderer, "last-input").includes("1K"));
        assert.ok(rowText(renderer, "last-output").includes("4.2K"));
        assert.ok(rowText(renderer, "last-cache-read").includes("2K"));
        // anthropic 但 cache_creation 列为 null（协议缺失）：出「—」不出 0。
        assert.ok(rowText(renderer, "last-cache-creation").includes("—"));
        // 命中率 = 2048 / (1000 + 2048 + 0) ≈ 67%。
        assert.ok(rowText(renderer, "last-hit-rate").includes("67%"));
    });

    it("会话累计段：可见消息数/工具调用 + 口径脚注（累计输入/输出已移除）", () => {
        const renderer = mountPanel();
        assert.ok(
            rowText(renderer, "totals-visible-messages").includes("11")
        );
        assert.ok(rowText(renderer, "totals-tool-use").includes("4"));
        const text = collectText(renderer.toJSON() as never);
        assert.ok(text.includes("消息数为可见口径 · 工具调用含已隐藏消息"));
        // 口径标注（cr-md-1 desktop 半）：最近请求为单步真值，与指标条整轮读数不同源。
        assert.ok(
            text.includes("最近请求为单步真值，与指标条整轮读数不同源")
        );
        // 累计输入/输出行已随 totals 字段移除（2026-09-29 拍板）——不再出现。
        assert.ok(!text.includes("累计输入"));
        assert.ok(!text.includes("累计输出"));
    });

    it("「上下文占用」行读 DTO：provider 档「服务商 =」+ 窗口占比（与 core 标签口径一致）", () => {
        const renderer = mountPanel();
        assert.ok(rowText(renderer, "context-usage").includes("服务商 = 24k / 128k (19%)"));
    });

    it("「上下文占用」行 heuristic 档「启发式 ≈」，无窗口退化为纯计数 tokens", () => {
        const renderer = mountPanel({
            detail: {
                ...DETAIL_FIXTURE,
                contextUsage: { tokenCount: 2_300, contextWindow: null, source: "heuristic" },
            },
        });
        assert.ok(rowText(renderer, "context-usage").includes("启发式 ≈ 2.3k tokens"));
    });

    it("空态：last 为 null 时出占位行，contextUsage 缺读取数出「—」", () => {
        const renderer = mountPanel({
            detail: {
                last: null,
                visibleMessageCount: 0,
                toolUseCount: 0,
                contextUsage: null,
            },
        });
        assert.ok(rowText(renderer, "last-empty").includes("暂无请求记录"));
        assert.ok(rowText(renderer, "context-usage").includes("—"));
    });

    it("加载态与错误态：loading 出占位文案，error 透出消息", () => {
        const loadingRenderer = mountPanel({ loading: true });
        assert.ok(
            collectText(loadingRenderer.toJSON() as never).includes("加载中")
        );
        const errorRenderer = mountPanel({ error: "查询失败" });
        assert.ok(collectText(errorRenderer.toJSON() as never).includes("查询失败"));
    });
});
