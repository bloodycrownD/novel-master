/**
 * Agent 流式生成计时与输出 token 统计（不含 tool 参数计数）。
 *
 * token 口径（与 mobile 同语义）：
 * - 读值 = `max(0, 基线 + 增量估算)`；未收到 usage 时基线为 0，退化成纯估算；
 * - usage 校正：run 级累计真值（EVENT_AGENT_STREAM_USAGE 经 useAgentStream
 *   的 ~250ms 尾随节流到达）到达时把真值设为**基线**（`base = 真值 − 当前
 *   增量估算`）、source 翻转为 usage——此后每个 delta 的增量继续叠在真值上，
 *   数字单调增长（多步 run 的第二步文本流不再冻结在上一 step 的真值上）。
 *   openai 流中零事件段由估算撑显示，step done 补发的终值到达时重锚校正，
 *   节流在途的 pending 由 useAgentStream 在 RUN_FINISHED / RUN_FAILED 前同步
 *   冲刷，收尾冻结读到的即校正当刻的读值。
 * - 增量估算（②）：`createDesktopStreamTokenEstimator(rates)` 建尾窗计数器
 *   （正文/思考各一条），encode 为九桶权重估算（`estimateRaw`）。权重由主进程
 *   随统计响应下发（`PromptChatTokenStatsResponse.rates`），每个 run 起手用
 *   当时的权重建一套；权重还没到位（首个会话首轮、读口未回）时用 gpt 起点权重
 *   建，usage 到达照常重锚，下一个 run 起手即用上新权重。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { SlidingTokenRate, StreamTokenAnchor, formatStreamMetricsLineText, type IncrementalTokenCounterInstance, type StreamTokenSource, type TokenRateSampler } from "@shared/logic/format";
import { TOKEN_ESTIMATE_START_RATES, type TokenEstimateRates } from "@shared/logic/token-estimate";
import { createDesktopStreamTokenEstimator } from "@/hooks/stream-token-estimator";

/**
 * token 计数来源：usage=基线来自事件真值（run 级累计）；heuristic=尚无真值，
 * 读值完全由估算给出。取值口径复用 core 的中立类型（`StreamTokenSource`，与
 * session_run_state 行模型同一份声明），不再本地重写字面量联合（C-3）。
 */
type AgentStreamTokenSource = StreamTokenSource;

type AgentStreamMetricsSnapshot = {
    readonly elapsedMs: number;
    readonly textChars: number;
    readonly thinkingChars: number;
    readonly completionTokens: number;
    readonly tokenSource: AgentStreamTokenSource;
};

export type AgentStreamMetricsView = AgentStreamMetricsSnapshot & {
    readonly running: boolean;
    /** 速率（token/秒）：运行中为实时滑窗值；冻结态为收尾末值；null=省略速率段。 */
    readonly tokensPerSecond: number | null;
};

type MetricsAcc = {
    textChars: number;
    thinkingChars: number;
    completionTokens: number;
    tokenSource: AgentStreamTokenSource;
    /**
   * usage 基线（①）：`completionTokens = max(0, baseTokens + 增量估算)`。
   * 未收到 usage 时为 0；usage 到达时重锚为 `真值 − 当时的增量估算`。
   */
    baseTokens: number;
    startedAtMs: number;
};

function snapshotFromAcc(acc: MetricsAcc, elapsedMs: number): AgentStreamMetricsSnapshot {
    return {
        elapsedMs,
        textChars: acc.textChars,
        thinkingChars: acc.thinkingChars,
        completionTokens: acc.completionTokens,
        tokenSource: acc.tokenSource,
    };
}

function toView(running: boolean, snap: AgentStreamMetricsSnapshot, tokensPerSecond: number | null): AgentStreamMetricsView {
    return { ...snap, running, tokensPerSecond };
}

function emptyAcc(): MetricsAcc {
    return {
        textChars: 0,
        thinkingChars: 0,
        completionTokens: 0,
        tokenSource: "heuristic",
        baseTokens: 0,
        startedAtMs: 0,
    };
}

/**
 * 构建 metrics 条文案（供 AgentStreamMetricsBar 与单测共用）。
 *
 * `tokensPerSecond` 由 hook 的采样器给出（运行中=实时值、冻结态=末值）；
 * null（样本不足）时省略速率段。
 */
// nm-style: keep-local — use-agent-stream-metrics.test 直引断言文案拼装（5 个调用点）；内联会破坏测试锁名。
export function buildAgentStreamMetricsLabel(metrics: AgentStreamMetricsView): string {
    return formatStreamMetricsLineText({
        running: metrics.running,
        elapsedMs: metrics.elapsedMs,
        completionTokens: metrics.completionTokens,
        tokensPerSecond: metrics.tokensPerSecond ?? null,
    });
}

/** 冻结的「上次生成」快照：末值速率随快照一起冻结（见下 running 翻假的收尾分支）。 */
type LastRunSnapshot = {
    readonly snapshot: AgentStreamMetricsSnapshot;
    readonly tokensPerSecond: number | null;
};

/**
 * 运行中 live 统计；结束后保留「上次生成」直至下一轮。
 *
 * `runKey` 是 run 身份（建议 `${sessionId}:${activeRunId}`）：同一会话连续
 * run 时 uiRunning 可能一路保持 true（上一次 RUN_FINISHED 被 stale 守卫拒绝、
 * abort 后立即重发等），只靠 running 边沿重置会让上一轮样本混进新窗口。
 * 身份变化与 running 上升沿一样触发重 seed（对齐 mobile unit 的 `begin()`
 * 先例）。缺省不传时退化为纯 running 边沿语义。
 *
 * `rates`（②）：主进程随统计响应下发的九桶权重。每个 run 起手用当刻的权重
 * 建一套增量估算器（正文/思考各一条）；还没到位（undefined）时用 gpt 起点
 * 权重，usage 到达照常重锚——run 途中权重到达不重建（重建会丢已累计的
 * 尾窗），下一个 run 起手即用上。
 */
// nm-style: keep-local — React hook 本身是状态边界（acc/估算器/采样序列的 ref 生命周期与 250ms tick），use-agent-stream-metrics-hook.test.tsx 动态 import 渲染验证；内联进组件会拆散状态机并破坏测试锁名。
/** hook 的返回契约：metrics 视图 + 三个 delta/usage 记账入口（提名后签名可单行，prettier 对对象字面量返回类型会强拆参数）。 */
type AgentStreamMetricsHook = {
    readonly metrics: AgentStreamMetricsView | null;
    readonly noteTextDelta: (delta: string) => void;
    readonly noteThinkingDelta: (delta: string) => void;
    readonly noteUsage: (completionTokens: number) => void;
};

type StreamEstimatorPair = {
    text: IncrementalTokenCounterInstance;
    thinking: IncrementalTokenCounterInstance;
};

export function useAgentStreamMetrics(running: boolean, runKey?: string | null, rates?: TokenEstimateRates): AgentStreamMetricsHook {
    const accRef = useRef<MetricsAcc>(emptyAcc());
    /** 权重可能随统计响应晚到：用 ref 取最新值，run 起手现读，不进 effect 依赖。 */
    const ratesRef = useRef<TokenEstimateRates | undefined>(rates);
    ratesRef.current = rates;
    /** 实时 token 估算器（正文/思考各一条；默认按起点权重，run 起手换当刻权重）。 */
    const estimatorsRef = useRef<StreamEstimatorPair | null>(null);
    if (estimatorsRef.current === null) {
        estimatorsRef.current = {
            text: createDesktopStreamTokenEstimator(TOKEN_ESTIMATE_START_RATES),
            thinking: createDesktopStreamTokenEstimator(TOKEN_ESTIMATE_START_RATES),
        };
    }
    const estimators: StreamEstimatorPair = estimatorsRef.current;
    /**
   * 速率采样序列（core 共用采样器，经 tokenizer 计量服务构造）：token 变化
   * 才记样本，校正点重 seed（source 翻转与窗口折叠两种情形；翻转/折叠前
   * 末值留作 freeze 回落）。序列由本 hook 持有——live 与冻结读同一份，
   * 冻结值 = 收尾时的末值快照（窗口以最后样本时刻收尾，停顿不拉低；
   * 无样本则省略速率段）。
   *
   * 惰性初始化：`useRef(SlidingTokenRate.createSampler())` 每次渲染
   * 都会白建一个采样器再丢弃，改在首次渲染时按需建（ref 稳定，全生命周期
   * 复用）。
   */
    const rateSamplerRef = useRef<TokenRateSampler | null>(null);
    if (rateSamplerRef.current === null) {
        rateSamplerRef.current = SlidingTokenRate.createSampler();
    }
    const rateSampler: TokenRateSampler = rateSamplerRef.current;
    const [lastRun, setLastRun] = useState<LastRunSnapshot | null>(null);
    const [tick, setTick] = useState(0);

    /** 当前增量估算（不含基线）：正文+思考尾窗估算之和。 */
    const estimateIncrementTokens = useCallback((): number => {
        return estimators.text.tokens + estimators.thinking.tokens;
    }, [estimators]);

    /** 重算 `completionTokens = max(0, 基线 + 增量估算)`（delta 归账后调用）。 */
    const recomputeCompletionTokens = useCallback((): void => {
        const acc = accRef.current;
        acc.completionTokens = StreamTokenAnchor.composeTokens(acc.baseTokens, estimateIncrementTokens());
    }, [estimateIncrementTokens]);

    useEffect(() => {
        if (running) {
            accRef.current = { ...emptyAcc(), startedAtMs: Date.now() };
            // 新 run：用当刻权重（未到位用起点权重）建估算器、采样序列一起重 seed（防跨 run 差分污染首个窗口）。
            const currentRates = ratesRef.current ?? TOKEN_ESTIMATE_START_RATES;
            estimators.text = createDesktopStreamTokenEstimator(currentRates);
            estimators.thinking = createDesktopStreamTokenEstimator(currentRates);
            rateSampler.reset();
            setLastRun(null);
            const id = setInterval(() => setTick((t) => t + 1), 250);
            return () => clearInterval(id);
        }
        const acc = accRef.current;
        if (acc.startedAtMs > 0) {
            setLastRun({
                snapshot: snapshotFromAcc(acc, Math.max(0, Date.now() - acc.startedAtMs)),
                tokensPerSecond: rateSampler.freeze(),
            });
            accRef.current = emptyAcc();
        }
        // 收尾后一并清掉采样序列：冻结值已随 lastRun 取出，序列不再留到下轮。
        rateSampler.reset();
        return undefined;
    }, [running, runKey, rateSampler]);

    const noteTextDelta = useCallback(
        (delta: string) => {
            if (delta.length === 0) {
                return;
            }
            const acc = accRef.current;
            acc.textChars += delta.length;
            estimators.text.push(delta);
            recomputeCompletionTokens();
            rateSampler.sample(acc.completionTokens, acc.tokenSource, Date.now());
        },
        [estimators, rateSampler, recomputeCompletionTokens]
    );

    const noteThinkingDelta = useCallback(
        (delta: string) => {
            if (delta.length === 0) {
                return;
            }
            const acc = accRef.current;
            acc.thinkingChars += delta.length;
            estimators.thinking.push(delta);
            recomputeCompletionTokens();
            rateSampler.sample(acc.completionTokens, acc.tokenSource, Date.now());
        },
        [estimators, rateSampler, recomputeCompletionTokens]
    );

    const noteUsage = useCallback(
        (completionTokens: number) => {
            if (!Number.isFinite(completionTokens) || completionTokens < 0) {
                return;
            }
            const acc = accRef.current;
            // 重锚基线：真值成为基线，后续 delta 的增量继续叠加（①）。
            const inc = estimateIncrementTokens();
            acc.baseTokens = StreamTokenAnchor.reanchorBase(completionTokens, inc);
            acc.completionTokens = Math.max(0, completionTokens);
            acc.tokenSource = "usage";
            rateSampler.sample(acc.completionTokens, acc.tokenSource, Date.now());
        },
        [rateSampler, estimateIncrementTokens]
    );

    void tick;

    let metrics: AgentStreamMetricsView | null = null;
    if (running && accRef.current.startedAtMs > 0) {
        const elapsedMs = Math.max(0, Date.now() - accRef.current.startedAtMs);
        metrics = toView(true, snapshotFromAcc(accRef.current, elapsedMs), rateSamplerRef.current.rateAt(Date.now()));
    } else if (lastRun != null) {
        metrics = toView(false, lastRun.snapshot, lastRun.tokensPerSecond);
    }

    return { metrics, noteTextDelta, noteThinkingDelta, noteUsage };
}
