/**
 * 指标条 View 构造与文案（stream-metrics-tokens 起 hook 本体退役——
 * 数据源已由 SessionStreamUnitManager 投影承担，本模块只保留被
 * ChatStreamMetricsBar / ChatStreamMetricsBarLive 复用的纯函数与类型）。
 *
 * 历时分段格式（60s 内一位小数、否则整数）与千分位口径的单源在 core：
 * 本模块不再持有本地实现，文案统一经 core 的 `StreamMetricsLine.build`
 * （内部调用 core 的 `StreamMetricsLine.formatElapsed`）生成。
 */
import {type StreamTokenSource} from '@novel-master/core/model/session-run-state';
import {StreamMetricsLine} from '@novel-master/core/model/chat';
import {coreT} from '@/i18n/core';

/**
 * token 计数来源：usage=基线来自事件真值（run 级累计），读值=基线+增量；
 * heuristic=基线为 0 的纯估算。
 *
 * 复用 core 的中立类型（别名，不再本地重声明联合字面量）——新增来源时
 * 单点改 core，消费端不会漏改。
 */
type AgentStreamTokenSource = StreamTokenSource;

/** 指标快照：历时与 token 计数（文案消费的最小集）。 */
type AgentStreamMetricsSnapshot = {
    readonly elapsedMs: number;
    readonly completionTokens: number;
    readonly tokenSource: AgentStreamTokenSource;
};

export type AgentStreamMetricsView = AgentStreamMetricsSnapshot & {
    readonly running: boolean;
    /** 实时速率（token/秒，slidingTokenRate 产物）；null = 省略速率段。 */
    readonly tokensPerSecond: number | null;
};

export namespace AgentStreamMetrics {
    /** 快照 → 展示 View（冻结态不喂速率，tokensPerSecond 缺省 null）。 */
    export function toView(running: boolean, snap: AgentStreamMetricsSnapshot, tokensPerSecond: number | null = null): AgentStreamMetricsView {
        return {...snap, running, tokensPerSecond};
    }

    /** 构建 metrics 条文案（供 ChatStreamMetricsBar 与单测共用）。 */
    // nm-style: keep-public — use-agent-stream-metrics.test.ts / session-stream-unit-final-rate.test.ts 直接 import 断言 T-M8 文案快照，测试锁名
    export function buildChatLine(metrics: AgentStreamMetricsView): string {
        const parts = StreamMetricsLine.build(metrics);
        return `${coreT(parts.prefix)} · ${parts.elapsed} · ${coreT(parts.body)}`;
    }
}
